import { describe, expect, it } from 'vitest';
import { GitHubError, isBot, lastTwoYears, mergedPulls } from '../../src/io/github.ts';
import { fakeGitHub, pull, reply, SINCE, UNTIL } from '../fake-github.ts';

const options = { token: 't', since: SINCE, until: UNTIL, sleep: () => Promise.resolve() };

describe('fetching merged pull requests', () => {
  it('follows pages and keeps only the dates, oldest first', async () => {
    const pulls = Array.from({ length: 250 }, (_, i) =>
      pull(new Date(SINCE.getTime() + (250 - i) * 60_000).toISOString()),
    );
    const github = fakeGitHub(pulls);
    const result = await mergedPulls('owner/repo', { ...options, fetch: github.fetch });
    expect(result.items).toHaveLength(250);
    expect(github.queries).toHaveLength(3);
    expect(Object.keys(result.items[0]!)).toEqual(['completedAt', 'createdAt']);
    expect(result.items[0]!.completedAt!.getTime()).toBeLessThan(
      result.items[249]!.completedAt!.getTime(),
    );
  });

  it('splits a range with more than 1,000 results until every part fits', async () => {
    const span = UNTIL.getTime() - SINCE.getTime();
    const pulls = Array.from({ length: 2500 }, (_, i) =>
      pull(new Date(SINCE.getTime() + Math.floor(((i + 0.5) / 2500) * span)).toISOString()),
    );
    const github = fakeGitHub(pulls);
    const result = await mergedPulls('owner/repo', { ...options, fetch: github.fetch });
    expect(result.items).toHaveLength(2500);
    expect(new Set(result.items.map((i) => i.completedAt!.getTime())).size).toBe(2500);
  });

  it('leaves out pull requests opened by bots unless asked to keep them', async () => {
    const pulls = [
      pull('2026-02-01T00:00:00Z'),
      pull('2026-02-02T00:00:00Z', 'dependabot', 'Bot'),
      pull('2026-02-03T00:00:00Z', 'renovate[bot]'),
      pull('2026-02-04T00:00:00Z', 'release-bot'),
      { ...pull('2026-02-05T00:00:00Z'), author: null },
    ];
    const github = fakeGitHub(pulls);
    expect(await mergedPulls('owner/repo', { ...options, fetch: github.fetch })).toMatchObject({
      bots: 3,
      items: { length: 2 },
    });
    const all = await mergedPulls('owner/repo', {
      ...options,
      fetch: github.fetch,
      includeBots: true,
    });
    expect(all).toMatchObject({ bots: 0, items: { length: 5 } });
  });

  it('drops a creation time that comes after the merge, and keeps the merge', async () => {
    const odd = { ...pull('2026-02-01T09:08:50Z'), createdAt: '2026-02-01T09:43:07Z' };
    const github = fakeGitHub([odd, pull('2026-02-02T00:00:00Z')]);
    const { items } = await mergedPulls('owner/repo', { ...options, fetch: github.fetch });
    expect(items[0]).toEqual({ completedAt: new Date('2026-02-01T09:08:50Z') });
    expect(items[1]?.createdAt).toBeDefined();
  });

  it('retries when rate limited or GitHub fails, then gives up', async () => {
    let calls = 0;
    const waits: number[] = [];
    const flaky = fakeGitHub([pull('2026-02-01T00:00:00Z')]);
    const fetch = ((url: string, init?: RequestInit) => {
      calls++;
      if (calls === 1) return Promise.resolve(reply({}, 429, { 'retry-after': '3' }));
      if (calls === 2) return Promise.resolve(reply({}, 502));
      return flaky.fetch(url, init);
    }) as typeof globalThis.fetch;
    const sleep = (ms: number) => {
      waits.push(ms);
      return Promise.resolve();
    };
    const result = await mergedPulls('owner/repo', { ...options, fetch, sleep });
    expect(result.items).toHaveLength(1);
    expect(waits[0]).toBe(3000);
    expect(waits).toHaveLength(2);

    const down = (() => Promise.resolve(reply({}, 503))) as typeof globalThis.fetch;
    await expect(mergedPulls('owner/repo', { ...options, fetch: down })).rejects.toThrow(
      'gave up after 5 tries',
    );
  });

  it('explains a refused token, a GraphQL error, and a bad repository name', async () => {
    const refused = (() => Promise.resolve(reply({}, 401))) as typeof globalThis.fetch;
    await expect(mergedPulls('owner/repo', { ...options, fetch: refused })).rejects.toThrow(
      'refused the token',
    );
    const missing = (() =>
      Promise.resolve(
        reply({ data: null, errors: [{ message: 'Could not resolve to a Repository' }] }),
      )) as typeof globalThis.fetch;
    await expect(mergedPulls('owner/nope', { ...options, fetch: missing })).rejects.toThrow(
      'Could not resolve',
    );
    await expect(mergedPulls('not a repo', options)).rejects.toThrow(GitHubError);
    await expect(mergedPulls('owner/repo', { ...options, token: ' ' })).rejects.toThrow(
      'token is needed',
    );
  });
});

describe('telling bots apart', () => {
  it('goes by the account type and by bot-like names', () => {
    expect(isBot({ __typename: 'Bot', login: 'anything' })).toBe(true);
    expect(isBot({ __typename: 'User', login: 'github-actions[bot]' })).toBe(true);
    expect(isBot({ __typename: 'User', login: 'renovate-approve' })).toBe(true);
    expect(isBot({ __typename: 'User', login: 'abbott' })).toBe(false);
    expect(isBot(null)).toBe(false);
  });

  it('fetches two years by default', () => {
    const { since, until } = lastTwoYears(UNTIL);
    expect(until).toBe(UNTIL);
    expect((until.getTime() - since.getTime()) / 86_400_000).toBe(730);
  });
});
