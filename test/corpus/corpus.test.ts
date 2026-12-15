import { describe, expect, it } from 'vitest';
import type { BacktestCase } from '../../src/core/backtest.ts';
import { DAY_MS } from '../../src/core/history.ts';
import { bootstrap, buildCorpus, reportCorpus, RULE } from '../../src/corpus/corpus.ts';
import { toCsv } from '../../src/io/input.ts';
import { fakeGitHub, pull, reply, type Pull } from '../fake-github.ts';
import { stationaryHistory } from '../helpers.ts';

const SNAPSHOT = new Date('2026-06-01T15:30:00Z');

/** Merges spread evenly over the corpus's two years. */
function merges(count: number): Pull[] {
  const end = Date.parse('2026-06-01T00:00:00Z');
  const span = RULE.years * 365 * DAY_MS;
  return Array.from({ length: count }, (_, i) =>
    pull(new Date(end - span + ((i + 0.5) / count) * span).toISOString()),
  );
}

describe('building the corpus', () => {
  it('follows the rule: most-starred first, skipping forks, archives and quiet repos', async () => {
    const perRepo = new Map<string, ReturnType<typeof fakeGitHub>>();
    const searches: string[] = [];
    const fetch = ((url: string, init?: RequestInit) => {
      if (url.includes('/search/repositories')) {
        const language = /language%3A(\w+)/.exec(url)?.[1] ?? '';
        searches.push(language);
        const repo = (name: string, extra = {}) => ({
          full_name: `${language.toLowerCase()}/${name}`,
          stargazers_count: 1000,
          fork: false,
          archived: false,
          ...extra,
        });
        return Promise.resolve(
          reply({
            items: [
              repo('fork', { fork: true }),
              repo('quiet'),
              ...['a', 'b', 'c', 'd', 'e'].map((n) => repo(n)),
            ],
          }),
        );
      }
      const { variables } = JSON.parse(init?.body as string) as { variables: { q: string } };
      const name = /repo:(\S+)/.exec(variables.q)?.[1] ?? '';
      let github = perRepo.get(name);
      if (!github) {
        github = fakeGitHub(merges(name.endsWith('/quiet') ? 20 : RULE.minMerged));
        perRepo.set(name, github);
      }
      return github.fetch(url, init);
    }) as typeof globalThis.fetch;

    const files: Record<string, string> = {};
    const manifest = await buildCorpus({
      dir: 'corpus',
      token: 't',
      snapshot: SNAPSHOT,
      fetch,
      writeText: (path, text) => {
        files[path] = text;
        return Promise.resolve();
      },
      log: () => undefined,
    });

    expect(searches).toEqual([...RULE.languages]);
    expect(manifest.snapshot).toBe('2026-06-01T00:00:00.000Z');
    expect(manifest.repos).toHaveLength(RULE.languages.length * RULE.perLanguage);
    expect(manifest.repos.map((r) => r.name)).not.toContain('go/e');
    expect(manifest.skipped.find((s) => s.name === 'go/fork')?.reason).toBe('fork');
    expect(manifest.skipped.find((s) => s.name === 'go/quiet')?.reason).toContain('20 merged');
    expect(files['corpus/go__a.csv']?.split('\n')).toHaveLength(RULE.minMerged + 2);
    expect(JSON.parse(files['corpus/manifest.json'] ?? '')).toEqual(manifest);
  });
});

describe('reporting on the corpus', () => {
  it('writes the headline, the tables and a row per repository', async () => {
    const start = new Date('2024-06-01T00:00:00Z');
    const files: Record<string, string> = {
      'c/a__one.csv': toCsv(stationaryHistory(start, 104, 8, 1)),
      'c/b__two.csv': toCsv(stationaryHistory(start, 104, 12, 2)),
      'c/c__new.csv': toCsv(stationaryHistory(new Date('2026-01-01T00:00:00Z'), 20, 30, 3)),
      'c/manifest.json': JSON.stringify({
        snapshot: '2026-06-01T00:00:00.000Z',
        since: start.toISOString(),
        rule: 'Test rule.',
        repos: [
          { name: 'a/one', language: 'Go', stars: 1, merged: 400, bots: 0, file: 'a__one.csv' },
          { name: 'b/two', language: 'Rust', stars: 1, merged: 600, bots: 3, file: 'b__two.csv' },
          { name: 'c/new', language: 'Java', stars: 1, merged: 300, bots: 0, file: 'c__new.csv' },
        ],
        skipped: [],
      }),
    };
    const report = await reportCorpus({
      dir: 'c',
      readText: (path) => Promise.resolve(files[path] ?? ''),
      log: () => undefined,
    });
    expect(report).toContain('## Headline');
    expect(report).toMatch(/the P85 date was met in \*\*\d+%\*\* of \d+ replayed forecasts/);
    expect(report).toMatch(/95% interval \d+% to \d+%/);
    expect(report).toContain('| a/one | Go |');
    expect(report).toContain('| b/two | Rust |');
    expect(report).toContain('c/new has too little history');
    expect(report).toContain('| c/new | Java | 300 | 0 | n/a | n/a | n/a |');
    expect(report).not.toContain('NaN');
  }, 30_000);
});

describe('the bootstrap interval', () => {
  const judged = (hits: number, of: number): BacktestCase[] =>
    Array.from({ length: of }, (_, i) => ({
      cut: new Date(0),
      window: 12,
      horizon: 4,
      remaining: 10,
      forecastDay: { 0.5: 10, 0.85: 10, 0.95: 10 },
      actualDay: i < hits ? 5 : 20,
      observedDays: 100,
    }));

  it('is a single point when every repository agrees, and wide when they disagree', () => {
    expect(bootstrap([judged(8, 10), judged(8, 10), judged(8, 10)], 0.85)).toEqual([0.8, 0.8]);
    const [low, high] = bootstrap([judged(10, 10), judged(2, 10), judged(6, 10)], 0.85);
    expect(low).toBeLessThan(0.5);
    expect(high).toBeGreaterThan(0.7);
  });
});
