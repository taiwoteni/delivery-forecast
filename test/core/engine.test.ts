import { describe, expect, it } from 'vitest';
import {
  DEFAULTS,
  forecast,
  ForecastError,
  type ForecastOptions,
} from '../../src/core/forecast.ts';
import { HistoryError, weeksOf, type WorkItem } from '../../src/core/history.ts';
import { seeded } from '../../src/core/random.ts';
import { cumulative, percentile, simulate, SimulationError } from '../../src/core/simulate.ts';
import { AS_OF, daysAgo, weekly } from '../helpers.ts';

const options = (overrides: Partial<ForecastOptions> = {}): ForecastOptions => ({
  ...DEFAULTS,
  remaining: 10,
  asOf: AS_OF,
  ...overrides,
});

describe('seeded random numbers', () => {
  it('repeat exactly for the same seed and differ for another', () => {
    const a = seeded(42);
    const b = seeded(42);
    const c = seeded(43);
    const first = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(first);
    expect(Array.from({ length: 5 }, () => c.next())).not.toEqual(first);
  });

  it('draw every index about equally often', () => {
    const random = seeded(7);
    const counts = new Array<number>(10).fill(0);
    for (let i = 0; i < 100_000; i++) counts[random.below(10)]! += 1;
    for (const count of counts) expect(count).toBeGreaterThan(9_500);
    for (const count of counts) expect(count).toBeLessThan(10_500);
  });
});

describe('weeks of history', () => {
  it('count back from the forecast date and keep weeks with nothing done', () => {
    // History starts at the first item, 19.5 days back: three weeks, the middle one empty.
    const weeks = weeksOf([...daysAgo(AS_OF, 1, 2, 3), ...daysAgo(AS_OF, 20)], AS_OF, 4);
    expect(weeks.map((w) => w.completed)).toEqual([1, 0, 3]);
    expect(weeks.at(-1)?.end).toEqual(AS_OF);
  });

  it('ignore anything completed at or after the forecast date', () => {
    const items = [...daysAgo(AS_OF, 1), { completedAt: AS_OF }, ...daysAgo(AS_OF, -3)];
    expect(weeksOf(items, AS_OF, 4).map((w) => w.completed)).toEqual([1]);
  });

  it('use what exists when the window is longer than the history', () => {
    expect(weeksOf(daysAgo(AS_OF, 1, 9), AS_OF, 12)).toHaveLength(2);
    expect(weeksOf(daysAgo(AS_OF, 1, 30), AS_OF, 'all')).toHaveLength(5);
  });

  it('count created items in the week they were created', () => {
    const created: WorkItem = {
      completedAt: daysAgo(AS_OF, 1)[0]!.completedAt,
      createdAt: daysAgo(AS_OF, 10)[0]!.completedAt,
    };
    expect(weeksOf([created, ...daysAgo(AS_OF, 13)], AS_OF, 2).map((w) => w.created)).toEqual([
      1, 0,
    ]);
  });

  it('refuse a history with nothing before the forecast date', () => {
    expect(() => weeksOf(daysAgo(AS_OF, -1), AS_OF, 4)).toThrow(HistoryError);
  });
});

describe('the simulation', () => {
  const run = (throughput: number[], remaining: number, arrivals?: number[]) =>
    simulate({ throughput, arrivals, remaining, trials: 200, maxWeeks: 52, random: seeded(1) });

  it('finishes on a predictable day when every week is the same', () => {
    // 5 a week: 10 items take two full weeks; 7 take a week and 2/5 of the next (day 10).
    expect(new Set(run([5, 5, 5], 10))).toEqual(new Set([14]));
    expect(new Set(run([5], 7))).toEqual(new Set([10]));
    expect(new Set(run([5], 1))).toEqual(new Set([2]));
  });

  it('only finishes on days that some mix of past weeks allows', () => {
    // Weeks of 0 or 10: 10 items finish at the end of the first week that drew a 10.
    const days = run([0, 10], 10);
    for (const day of days) expect(day % 7).toBe(0);
    expect(days[0]).toBe(7);
  });

  it('never finishes when new work arrives as fast as it is done', () => {
    expect(run([3, 3], 10, [3, 3]).every((d) => d === Infinity)).toBe(true);
  });

  it('refuses a history with no completions, and a remaining count that is not a whole positive number', () => {
    expect(() => run([0, 0], 5)).toThrow(SimulationError);
    expect(() => run([1], 0)).toThrow(SimulationError);
    expect(() => run([1], 2.5)).toThrow(SimulationError);
    expect(() => run([1, 2], 3, [1])).toThrow(SimulationError);
  });

  it('reads percentiles by nearest rank and builds the cumulative curve', () => {
    const days = Float64Array.from([1, 2, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(percentile(days, 0.5)).toBe(4);
    expect(percentile(days, 0.85)).toBe(8);
    expect(percentile(days, 0.95)).toBe(9);
    expect(cumulative(Float64Array.from([2, 2, 5, Infinity]))).toEqual([
      { day: 2, probability: 0.5 },
      { day: 5, probability: 0.75 },
    ]);
  });
});

describe('a forecast', () => {
  const history = weekly(AS_OF, [4, 6, 5, 3, 7, 5, 4, 6, 5, 5, 6, 4]);

  it('gives ordered percentile dates and repeats exactly for the same seed', () => {
    const first = forecast(history, options({ remaining: 30 }));
    const again = forecast(history, options({ remaining: 30 }));
    expect(again.percentiles).toEqual(first.percentiles);
    const [p50, p85, p95] = first.percentiles.map((p) => p.day);
    expect(p50).toBeLessThanOrEqual(p85!);
    expect(p85).toBeLessThanOrEqual(p95!);
    // About 5 a week: 30 items take about six weeks.
    expect(p50).toBeGreaterThanOrEqual(35);
    expect(p95).toBeLessThanOrEqual(56);
    expect(first.percentiles[0]?.date?.toISOString()).toBe(
      new Date(AS_OF.getTime() + p50! * 86_400_000).toISOString(),
    );
    expect(first.curve.at(-1)?.probability).toBe(1);
  });

  it('is later with scope growth, and never finishes if growth matches throughput', () => {
    const fixed = forecast(history, options({ remaining: 30 }));
    const growing = forecast(
      history,
      options({ remaining: 30, growth: { kind: 'rate', perWeek: 2 } }),
    );
    expect(growing.percentiles[1]!.day).toBeGreaterThan(fixed.percentiles[1]!.day);

    const stuck = forecast(
      history,
      options({ remaining: 30, maxWeeks: 30, growth: { kind: 'rate', perWeek: 9 } }),
    );
    expect(stuck.percentiles[0]?.date).toBeNull();
    expect(stuck.unfinished).toBeGreaterThan(0);
    expect(stuck.warnings.join(' ')).toContain('had not finished');
  });

  it('takes growth from creation dates only when the input has them', () => {
    expect(() => forecast(history, options({ growth: { kind: 'history' } }))).toThrow(
      ForecastError,
    );
    const withCreated = history.map((item) => ({ ...item, createdAt: item.completedAt }));
    const result = forecast(
      withCreated,
      options({ remaining: 30, maxWeeks: 60, growth: { kind: 'history' } }),
    );
    // Everything created was also completed in the same week, so the backlog never shrinks.
    expect(result.unfinished).toBe(DEFAULTS.trials);
  });

  it('warns about a short history and a recent lull', () => {
    const result = forecast(daysAgo(AS_OF, 20, 21, 25), options({ remaining: 3 }));
    expect(result.warnings.join('\n')).toMatch(/Only 4 weeks of history/);
    expect(result.warnings.join('\n')).toMatch(/Nothing was completed in the last 2 weeks/);
  });
});
