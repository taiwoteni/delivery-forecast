/** A stand-in for GitHub's GraphQL search, shared by the adapter and corpus tests. */

export interface Pull {
  createdAt: string;
  mergedAt: string;
  author: { __typename: string; login: string } | null;
}

export const SINCE = new Date('2026-01-01T00:00:00Z');
export const UNTIL = new Date('2026-03-01T00:00:00Z');

export function pull(merged: string, login = 'someone', typename = 'User'): Pull {
  return {
    createdAt: '2025-12-30T00:00:00Z',
    mergedAt: merged,
    author: { __typename: typename, login },
  };
}

export function reply(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * A stand-in for GitHub's search: answers from `pulls`, filtered by the merged range in the query,
 * with pages of `pageSize` and the real 1,000-result cap reported through `issueCount`.
 */
export function fakeGitHub(pulls: Pull[], pageSize = 100, cap = 1000) {
  const queries: string[] = [];
  const fetch = (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const { variables } = JSON.parse(init?.body as string) as {
      variables: { q: string; after: string | null };
    };
    queries.push(variables.q);
    const range = /merged:(\S+)\.\.(\S+)/.exec(variables.q);
    const from = Date.parse(range?.[1] ?? '');
    const to = Date.parse(range?.[2] ?? '');
    const matching = pulls.filter((p) => {
      const t = Date.parse(p.mergedAt);
      return t >= from && t <= to + 999;
    });
    const start = Number(variables.after ?? 0);
    const visible = matching.slice(0, cap);
    const page = visible.slice(start, start + pageSize);
    const next = start + pageSize < visible.length;
    return Promise.resolve(
      reply({
        data: {
          search: {
            issueCount: matching.length,
            pageInfo: { hasNextPage: next, endCursor: next ? String(start + pageSize) : null },
            nodes: page,
          },
          rateLimit: { remaining: 5000, resetAt: '2026-03-01T00:00:00Z' },
        },
      }),
    );
  };
  return { fetch, queries };
}
