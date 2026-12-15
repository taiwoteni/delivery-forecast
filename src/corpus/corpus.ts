import { join } from 'node:path';
import { z } from 'zod';
import { backtest, BACKTEST_DEFAULTS, calibrate, type BacktestCase } from '../core/backtest.ts';
import { DEFAULTS } from '../core/forecast.ts';
import { DAY_MS } from '../core/history.ts';
import { seeded } from '../core/random.ts';
import { mergedPulls } from '../io/github.ts';
import { parseItems, toCsv } from '../io/input.ts';
import { calibrationTable, errorDays, windowName } from '../report/backtest.ts';
import { isoDate, percent, shortDate } from '../report/format.ts';

export class CorpusError extends Error {
  override name = 'CorpusError';
}

/**
 * The selection rule, fixed before any result was seen. It is mechanical so nobody, including me, can
 * pick the repos that happen to forecast well.
 */
export const RULE = {
  languages: ['TypeScript', 'Python', 'Go', 'Rust', 'Java'],
  perLanguage: 4,
  /** Candidates looked at per language, most-starred first. */
  candidates: 30,
  minMerged: 300,
  years: 2,
} as const;

export const RULE_TEXT =
  `For each of ${RULE.languages.join(', ')}: GitHub's most-starred repositories in that language ` +
  `(not forks, not archived), taken in order, keeping the first ${RULE.perLanguage} with at least ` +
  `${RULE.minMerged} pull requests merged in the ${RULE.years} years before the snapshot, not counting ` +
  'pull requests opened by bots.';

const manifestSchema = z.object({
  snapshot: z.string(),
  since: z.string(),
  rule: z.string(),
  repos: z.array(
    z.object({
      name: z.string(),
      language: z.string(),
      stars: z.number(),
      merged: z.number(),
      bots: z.number(),
      file: z.string(),
    }),
  ),
  skipped: z.array(
    z.object({ name: z.string(), language: z.string(), stars: z.number(), reason: z.string() }),
  ),
});
export type Manifest = z.infer<typeof manifestSchema>;

const searchSchema = z.object({
  items: z.array(
    z.object({
      full_name: z.string(),
      stargazers_count: z.number(),
      fork: z.boolean(),
      archived: z.boolean(),
    }),
  ),
});

export interface BuildOptions {
  readonly dir: string;
  readonly token: string;
  readonly snapshot: Date;
  readonly fetch: typeof fetch;
  /** Writes a file, creating its folder if needed. */
  readonly writeText: (path: string, text: string) => Promise<void>;
  readonly log: (line: string) => void;
}

/** Selects the repositories by RULE and saves each one's merge dates, plus a manifest of what was chosen and why. */
export async function buildCorpus(options: BuildOptions): Promise<Manifest> {
  const until = new Date(Math.floor(options.snapshot.getTime() / DAY_MS) * DAY_MS);
  const since = new Date(until.getTime() - RULE.years * 365 * DAY_MS);

  const manifest: Manifest = {
    snapshot: until.toISOString(),
    since: since.toISOString(),
    rule: RULE_TEXT,
    repos: [],
    skipped: [],
  };
  for (const language of RULE.languages) {
    const candidates = await mostStarred(language, options);
    let kept = 0;
    for (const candidate of candidates) {
      if (kept === RULE.perLanguage) break;
      const record = { name: candidate.full_name, language, stars: candidate.stargazers_count };
      if (candidate.fork || candidate.archived) {
        manifest.skipped.push({ ...record, reason: candidate.fork ? 'fork' : 'archived' });
        continue;
      }
      options.log(`${language}: ${candidate.full_name}`);
      let requests = 0;
      const { items, bots } = await mergedPulls(candidate.full_name, {
        token: options.token,
        since,
        until,
        fetch: options.fetch,
        onRequest: () => {
          requests++;
          if (requests % 50 === 0)
            options.log(`  ${candidate.full_name}: ${requests} requests so far`);
        },
      });
      if (items.length < RULE.minMerged) {
        manifest.skipped.push({
          ...record,
          reason: `${items.length} merged pull requests, below ${RULE.minMerged}`,
        });
        continue;
      }
      const file = `${candidate.full_name.replace('/', '__')}.csv`;
      await options.writeText(join(options.dir, file), toCsv(items));
      manifest.repos.push({ ...record, merged: items.length, bots, file });
      kept++;
    }
    if (kept < RULE.perLanguage)
      options.log(`${language}: only ${kept} repositories met the rule.`);
  }
  await options.writeText(
    join(options.dir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  options.log(`Saved ${manifest.repos.length} repositories to ${options.dir}.`);
  return manifest;
}

async function mostStarred(language: string, options: BuildOptions) {
  const q = encodeURIComponent(`language:${language} fork:false archived:false`);
  const url = `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=${RULE.candidates}`;
  const res = await options.fetch(url, {
    headers: {
      authorization: `Bearer ${options.token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'delivery-forecast',
    },
  });
  if (!res.ok)
    throw new CorpusError(`GitHub repository search answered ${res.status} for ${language}.`);
  const parsed = searchSchema.safeParse(await res.json());
  if (!parsed.success) throw new CorpusError('GitHub repository search sent an unexpected shape.');
  return parsed.data.items;
}

export interface ReportOptions {
  readonly dir: string;
  readonly readText: (path: string) => Promise<string>;
  readonly log: (line: string) => void;
}

interface RepoCases {
  readonly repo: Manifest['repos'][number];
  readonly cases: BacktestCase[];
}

/** Backtests every saved repository and writes the results as Markdown: the source of the README's number. */
export async function reportCorpus(options: ReportOptions): Promise<string> {
  const manifest = manifestSchema.parse(
    JSON.parse(await options.readText(join(options.dir, 'manifest.json'))),
  );
  if (manifest.repos.length === 0)
    throw new CorpusError('The corpus has no repositories; run `corpus fetch` first.');
  const dataEnd = new Date(manifest.snapshot);
  const { windows, horizons } = BACKTEST_DEFAULTS;

  const results: RepoCases[] = [];
  for (const repo of manifest.repos) {
    options.log(`Backtesting ${repo.name}`);
    const items = parseItems(await options.readText(join(options.dir, repo.file)), 'csv');
    results.push({ repo, cases: backtest(items, { ...BACKTEST_DEFAULTS, dataEnd }) });
  }
  const all = results.flatMap((r) => r.cases);
  const headline = DEFAULTS.window;
  const atDefault = (r: RepoCases) => r.cases.filter((c) => c.window === headline);
  const overall = calibrate(all.filter((c) => c.window === headline));
  const interval = bootstrap(results.map(atDefault), 0.85);

  const lines = [
    '# Backtest on public repositories',
    '',
    `Generated by \`forecast corpus report\` from the snapshot in \`${options.dir}\` (merged pull requests from ` +
      `${shortDate(new Date(manifest.since))} to ${shortDate(dataEnd)}).`,
    '',
    '## Selection rule',
    '',
    manifest.rule,
    '',
    `${manifest.repos.length} repositories met it. Every candidate looked at and the reason any was passed over are in \`manifest.json\`.`,
    ...tooShort(results),
    '',
    '## Method',
    '',
    `Every ${BACKTEST_DEFAULTS.stepWeeks} weeks, starting ${BACKTEST_DEFAULTS.warmupWeeks} weeks into each repository's history, ` +
      'the backtest stands at that date and asks "when will the next K pull requests be merged?", using only merges ' +
      `before it. K is the average weekly throughput of the previous 26 weeks times a horizon of ${horizons.join(', ')} ` +
      'weeks, so the questions are about the same size for a slow repository and a busy one. It then looks up when the ' +
      `K-th merge really happened. A forecast date is "met" if the work was done by it. ` +
      `${BACKTEST_DEFAULTS.trials.toLocaleString('en-US')} trials per forecast; the last ${2 * Math.max(...horizons)} weeks of data are only used to see outcomes.`,
    '',
    '## Headline',
    '',
    `With the default window (${windowName(headline)}), the P85 date was met in **${percent(overall.hitRate[0.85])}** of ` +
      `${overall.judged[0.85]} replayed forecasts (95% interval ${percent(interval[0])} to ${percent(interval[1])}, ` +
      'from resampling whole repositories, since forecasts from one repository are not independent). ' +
      `P50 was met ${percent(overall.hitRate[0.5])} of the time and P95 ${percent(overall.hitRate[0.95])}. ` +
      `The median gap between the real finish and the P50 date was ${errorDays(overall.medianErrorDays)} ` +
      '(positive means the work finished after the P50 date).',
    '',
    '## By window',
    '',
    calibrationTable(all, windows, horizons, false),
    '',
    '## By window and horizon',
    '',
    calibrationTable(all, windows, horizons, true),
    '',
    `## By repository (window: ${windowName(headline)})`,
    '',
    '| Repository | Language | Merged PRs | Cases | P50 met | P85 met | P95 met |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: |',
    ...results.map((r) => {
      const c = calibrate(atDefault(r));
      return `| ${r.repo.name} | ${r.repo.language} | ${r.repo.merged.toLocaleString('en-US')} | ${c.judged[0.85]} | ${percent(c.hitRate[0.5])} | ${percent(c.hitRate[0.85])} | ${percent(c.hitRate[0.95])} |`;
    }),
    '',
    `Snapshot taken ${isoDate(dataEnd)}.`,
    '',
  ];
  return lines.join('\n');
}

/** A note naming kept repositories whose history was too short for any replay date. */
function tooShort(results: readonly RepoCases[]): string[] {
  const names = results.filter((r) => r.cases.length === 0).map((r) => r.repo.name);
  if (names.length === 0) return [];
  const need = BACKTEST_DEFAULTS.warmupWeeks + 2 * Math.max(...BACKTEST_DEFAULTS.horizons);
  return [
    '',
    `${names.join(', ')} ${names.length === 1 ? 'has' : 'have'} too little history for a replayed forecast ` +
      `(${need} weeks are needed after the first merge), so ${names.length === 1 ? 'it adds' : 'they add'} no cases. ` +
      'The rule keeps them anyway, rather than replacing them by hand.',
  ];
}

/** A 95% interval for the pooled hit rate at `level`, resampling repositories with replacement. */
export function bootstrap(
  groups: readonly BacktestCase[][],
  level: 0.5 | 0.85 | 0.95,
  resamples = 2_000,
): [number, number] {
  const perRepo = groups.map((cases) => {
    const c = calibrate(cases);
    return { hits: Math.round(c.hitRate[level] * c.judged[level]) || 0, judged: c.judged[level] };
  });
  const random = seeded(2026);
  const rates: number[] = [];
  for (let i = 0; i < resamples; i++) {
    let hits = 0;
    let judged = 0;
    for (let j = 0; j < perRepo.length; j++) {
      const pick = perRepo[random.below(perRepo.length)] ?? { hits: 0, judged: 0 };
      hits += pick.hits;
      judged += pick.judged;
    }
    if (judged > 0) rates.push(hits / judged);
  }
  rates.sort((a, b) => a - b);
  return [
    rates[Math.floor(rates.length * 0.025)] ?? Number.NaN,
    rates[Math.floor(rates.length * 0.975)] ?? Number.NaN,
  ];
}
