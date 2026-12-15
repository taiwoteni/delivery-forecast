import { z } from 'zod';
import { byCompletion, DAY_MS, type WorkItem } from '../core/history.ts';

export class GitHubError extends Error {
  override name = 'GitHubError';
}

export interface GitHubOptions {
  /** A token that can read public repositories (`gh auth token` gives one). */
  readonly token: string;
  readonly since: Date;
  readonly until: Date;
  /** Keep pull requests opened by bots (Dependabot, Renovate and the like). Off by default. */
  readonly includeBots?: boolean;
  readonly fetch?: typeof fetch;
  /** Called before each request, to report progress. */
  readonly onRequest?: (description: string) => void;
  /** Waits between retries; replaced in tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface MergedPulls {
  readonly items: WorkItem[];
  /** Merged pull requests left out because a bot opened them. */
  readonly bots: number;
}

const ENDPOINT = 'https://api.github.com/graphql';
/** GitHub search returns at most 1,000 results per query, so busy ranges are split until they fit. */
const SEARCH_LIMIT = 1_000;
const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

const QUERY = `query($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: 100, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { createdAt mergedAt author { __typename login } } }
  }
  rateLimit { remaining resetAt }
}`;

const response = z.object({
  data: z
    .object({
      search: z.object({
        issueCount: z.number(),
        pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
        nodes: z.array(
          z.object({
            createdAt: z.string().optional(),
            mergedAt: z.string().nullable().optional(),
            author: z.object({ __typename: z.string(), login: z.string() }).nullable().optional(),
          }),
        ),
      }),
      rateLimit: z.object({ remaining: z.number(), resetAt: z.string() }).nullable().optional(),
    })
    .nullable()
    .optional(),
  errors: z.array(z.object({ message: z.string(), type: z.string().optional() })).optional(),
});

/**
 * Fetches the merged pull requests of a public repository between two dates. Only the creation and merge
 * times are kept: no titles, no authors.
 */
export async function mergedPulls(repo: string, options: GitHubOptions): Promise<MergedPulls> {
  if (!REPO.test(repo))
    throw new GitHubError(`"${repo}" is not a repository name like owner/name.`);
  if (options.token.trim() === '') {
    throw new GitHubError(
      'A GitHub token is needed: set GITHUB_TOKEN or GH_TOKEN (for example, GH_TOKEN=$(gh auth token)).',
    );
  }

  const items: WorkItem[] = [];
  let bots = 0;
  const pending: [number, number][] = [[options.since.getTime(), options.until.getTime()]];
  for (let range = pending.shift(); range !== undefined; range = pending.shift()) {
    const [from, to] = range;
    const q = `repo:${repo} is:pr is:merged merged:${iso(from)}..${iso(to)}`;
    let after: string | null = null;
    let first = true;
    do {
      const search = await request(q, after, options);
      if (first && search.issueCount > SEARCH_LIMIT && to - from > 1_000) {
        const mid = Math.floor((from + to) / 2);
        pending.unshift([from, mid], [mid + 1_000, to]);
        break;
      }
      first = false;
      for (const node of search.nodes) {
        if (node.mergedAt == null || node.createdAt === undefined) continue;
        if (!options.includeBots && isBot(node.author)) {
          bots++;
          continue;
        }
        const completedAt = new Date(node.mergedAt);
        const createdAt = new Date(node.createdAt);
        // GitHub has a few pull requests recorded as merged before they were created. The merge is
        // what counts as throughput, so it is kept and the contradictory creation time is dropped.
        items.push(createdAt > completedAt ? { completedAt } : { completedAt, createdAt });
      }
      after = search.pageInfo.hasNextPage ? search.pageInfo.endCursor : null;
    } while (after !== null);
  }

  items.sort(byCompletion);
  return { items, bots };
}

/** GitHub Apps are typed as bots; some bots are plain accounts named like one. */
export function isBot(author: { __typename: string; login: string } | null | undefined): boolean {
  if (author == null) return false;
  return (
    author.__typename === 'Bot' ||
    /(\[bot\]|-bot)$/i.test(author.login) ||
    /^(dependabot|renovate)/i.test(author.login)
  );
}

/** GitHub's search accepts second-precision UTC timestamps in a range. */
function iso(time: number): string {
  return new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

type Search = NonNullable<z.infer<typeof response>['data']>['search'];

async function request(q: string, after: string | null, options: GitHubOptions): Promise<Search> {
  const doFetch = options.fetch ?? fetch;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  options.onRequest?.(after === null ? q : `${q} (next page)`);

  for (let attempt = 1; ; attempt++) {
    const res = await doFetch(ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${options.token}`,
        'content-type': 'application/json',
        'user-agent': 'delivery-forecast',
      },
      body: JSON.stringify({ query: QUERY, variables: { q, after } }),
    });

    if (res.status === 401)
      throw new GitHubError('GitHub refused the token (401). Check it is valid.');
    const limited = res.status === 403 || res.status === 429 || res.status >= 500;
    if (limited) {
      if (attempt >= 5)
        throw new GitHubError(
          `GitHub kept answering ${res.status}; gave up after ${attempt} tries.`,
        );
      await sleep(retryDelay(res, attempt));
      continue;
    }
    if (!res.ok) throw new GitHubError(`GitHub answered ${res.status} ${res.statusText}.`);

    const parsed = response.safeParse(await res.json());
    if (!parsed.success) throw new GitHubError('GitHub sent a response in an unexpected shape.');
    const { data, errors } = parsed.data;
    if (errors?.some((e) => e.type === 'RATE_LIMITED') && attempt < 5) {
      await sleep(retryDelay(res, attempt));
      continue;
    }
    if (errors && errors.length > 0)
      throw new GitHubError(`GitHub: ${errors.map((e) => e.message).join('; ')}`);
    if (!data) throw new GitHubError('GitHub sent no data.');
    const rate = data.rateLimit;
    if (rate && rate.remaining < 10)
      await sleep(Math.max(0, Date.parse(rate.resetAt) - Date.now()) + 1_000);
    return data.search;
  }
}

function retryDelay(res: Response, attempt: number): number {
  const retryAfter = Number(res.headers.get('retry-after'));
  if (retryAfter > 0) return retryAfter * 1_000;
  const reset = Number(res.headers.get('x-ratelimit-reset'));
  if (reset > 0) return Math.max(0, reset * 1_000 - Date.now()) + 1_000;
  return Math.min(60_000, 2 ** attempt * 1_000);
}

/** The window the corpus and the `github` command fetch by default: two years up to `until`. */
export function lastTwoYears(until: Date): { since: Date; until: Date } {
  return { since: new Date(until.getTime() - 730 * DAY_MS), until };
}
