import { describe, expect, it } from 'vitest';
import { run, VERSION, type Io } from '../src/cli/main.ts';
import { toCsv } from '../src/io/input.ts';
import { fakeGitHub, pull } from './fake-github.ts';
import { AS_OF, stationaryHistory } from './helpers.ts';

/** An in-memory Io: files in a map, output collected, the clock fixed at AS_OF. */
function memoryIo(files: Record<string, string> = {}, fetch?: typeof globalThis.fetch) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    readText: (path) => {
      const text = files[path];
      if (text === undefined) {
        return Promise.reject(
          Object.assign(new Error(`ENOENT: no such file, open '${path}'`), { code: 'ENOENT' }),
        );
      }
      return Promise.resolve(text);
    },
    writeText: (path, text) => {
      files[path] = text;
      return Promise.resolve();
    },
    now: () => AS_OF,
    fetch: fetch ?? (() => Promise.reject(new Error('no network in tests'))),
  };
  return { io, out, err, files };
}

const history = toCsv(stationaryHistory(new Date('2025-06-01T00:00:00Z'), 52, 8, 3));

describe('the forecast command', () => {
  it('prints the percentile dates, and the same ones every time for a seed', async () => {
    const first = memoryIo({ 'items.csv': history });
    expect(await run(['--input', 'items.csv', '--remaining', '40'], {}, first.io)).toBe(0);
    const text = first.out.join('\n');
    expect(text).toMatch(/50% chance done by/);
    expect(text).toMatch(/85% chance done by/);
    expect(text).toMatch(/95% chance done by/);
    const again = memoryIo({ 'items.csv': history });
    await run(['--input', 'items.csv', '--remaining', '40'], {}, again.io);
    expect(again.out).toEqual(first.out);
  });

  it('prints JSON and writes the HTML report when asked', async () => {
    const m = memoryIo({ 'items.csv': history });
    const code = await run(
      ['--input', 'items.csv', '--remaining', '40', '--json', '--html', 'out/report.html'],
      {},
      m.io,
    );
    expect(code).toBe(0);
    const json = JSON.parse(m.out.join('\n')) as { percentiles: { level: number; date: string }[] };
    expect(json.percentiles.map((p) => p.level)).toEqual([0.5, 0.85, 0.95]);
    expect(json.percentiles[1]?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(m.files['out/report.html']).toMatch(/^<!doctype html>/i);
  });

  it('answers usage mistakes with exit code 2 and data problems with 1', async () => {
    const m = memoryIo({ 'items.csv': history, 'bad.csv': 'completed_at\nyesterday\n' });
    expect(await run(['--input', 'items.csv'], {}, m.io)).toBe(2);
    expect(m.err.at(-1)).toContain('Missing --remaining');
    expect(m.err.at(-1)).toContain('no open items');
    expect(await run(['--input', 'items.csv', '--remaining', 'ten'], {}, m.io)).toBe(2);
    expect(
      await run(['--input', 'items.csv', '--remaining', '5', '--growth', '-1'], {}, m.io),
    ).toBe(2);
    expect(await run(['--input', 'items.csv', '--remaining', '5', '--nope'], {}, m.io)).toBe(2);
    expect(await run(['--input', 'bad.csv', '--remaining', '5'], {}, m.io)).toBe(1);
    expect(m.err.at(-1)).toContain('not an ISO 8601 date');
    expect(await run(['--input', 'missing.csv', '--remaining', '5'], {}, m.io)).toBe(1);
    expect(await run(['frobnicate'], {}, m.io)).toBe(2);
  });

  it('shows help and the version', async () => {
    const m = memoryIo();
    expect(await run([], {}, m.io)).toBe(0);
    expect(m.out[0]).toContain('Usage: forecast');
    expect(await run(['--version'], {}, m.io)).toBe(0);
    expect(m.out.at(-1)).toBe(VERSION);
  });
});

describe('the backtest command', () => {
  it('prints a calibration table, or explains that the history is too short', async () => {
    const m = memoryIo({ 'items.csv': history });
    const code = await run(
      ['backtest', '--input', 'items.csv', '--windows', '12', '--horizons', '4'],
      {},
      m.io,
    );
    expect(code).toBe(0);
    expect(m.out.join('\n')).toContain('P85 met');

    const short = memoryIo({
      'items.csv': toCsv(stationaryHistory(new Date('2026-04-01T00:00:00Z'), 8, 8, 3)),
    });
    expect(await run(['backtest', '--input', 'items.csv'], {}, short.io)).toBe(1);
    expect(short.err.at(-1)).toContain('Not enough history');
  });
});

describe('the github command', () => {
  it('writes merged pull requests as CSV using the token from the environment', async () => {
    const github = fakeGitHub([pull('2026-05-01T00:00:00Z'), pull('2026-05-02T00:00:00Z')]);
    const m = memoryIo({}, github.fetch);
    const code = await run(['github', 'owner/repo', '--out', 'prs.csv'], { GH_TOKEN: 't' }, m.io);
    expect(code).toBe(0);
    expect(m.files['prs.csv']?.split('\n')[0]).toBe('completed_at,created_at');
    expect(m.err.at(-1)).toContain('2 merged pull requests written to prs.csv');
  });

  it('asks for a token when there is none', async () => {
    const m = memoryIo();
    expect(await run(['github', 'owner/repo'], {}, m.io)).toBe(1);
    expect(m.err.at(-1)).toContain('token is needed');
  });
});
