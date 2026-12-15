import { describe, expect, it } from 'vitest';
import {
  backtest,
  BACKTEST_DEFAULTS,
  calibrate,
  type BacktestOptions,
} from '../../src/core/backtest.ts';
import { WEEK_MS, type WorkItem } from '../../src/core/history.ts';
import { stationaryHistory } from '../helpers.ts';

const START = new Date('2022-01-03T00:00:00Z');

const options = (overrides: Partial<BacktestOptions> = {}): BacktestOptions => ({
  ...BACKTEST_DEFAULTS,
  trials: 1_000,
  ...overrides,
});

describe('the backtest', () => {
  it('scores a perfectly steady history as always on time', () => {
    // Exactly 5 a week, evenly spaced: every forecast is right to the day.
    const items: WorkItem[] = [];
    for (let i = 0; i < 5 * 80; i++)
      items.push({ completedAt: new Date(START.getTime() + (i + 0.5) * (WEEK_MS / 5)) });
    const cases = backtest(items, options({ windows: [12], horizons: [4] }));
    expect(cases.length).toBeGreaterThan(5);
    for (const c of cases) expect(c.remaining).toBe(20);
    const result = calibrate(cases);
    expect(result.hitRate[0.85]).toBe(1);
    expect(Math.abs(result.medianErrorDays)).toBeLessThanOrEqual(1);
  });

  it('is calibrated when throughput really is random and stable', () => {
    // The method's own assumption holds here, so P85 should be met about 85% of the time. This is the
    // check that the simulation, percentiles and scoring agree. One history is not enough: its cases
    // overlap, so a single history's score swings by several points (0.78 to 0.89 at P85 over seeds 1
    // to 5). The mean over eight independent histories is stable.
    const rates = { 0.5: 0, 0.85: 0, 0.95: 0 };
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
    for (const seed of seeds) {
      const items = stationaryHistory(START, 260, 10, seed);
      const result = calibrate(
        backtest(items, options({ windows: ['all'], horizons: [4, 8], stepWeeks: 2 })),
      );
      expect(result.cases).toBeGreaterThan(150);
      for (const level of [0.5, 0.85, 0.95] as const)
        rates[level] += result.hitRate[level] / seeds.length;
    }
    expect(rates[0.5]).toBeGreaterThan(0.45);
    expect(rates[0.5]).toBeLessThan(0.65);
    expect(rates[0.85]).toBeGreaterThan(0.79);
    expect(rates[0.85]).toBeLessThan(0.9);
    expect(rates[0.95]).toBeGreaterThan(0.9);
    expect(rates[0.95]).toBeLessThan(0.99);
  });

  it('uses only items completed before each cut', () => {
    // A history that doubles its pace half-way: forecasts made before the change cannot know it.
    const slow = stationaryHistory(START, 60, 4, 3);
    const fast = stationaryHistory(new Date(START.getTime() + 60 * WEEK_MS), 60, 12, 4);
    const cases = backtest([...slow, ...fast], options({ windows: [12], horizons: [4] }));
    const early = cases.filter((c) => c.cut.getTime() < START.getTime() + 55 * WEEK_MS);
    // Before the change, the question is sized from the slow pace.
    for (const c of early) expect(c.remaining).toBeLessThanOrEqual(12);
  });

  it('counts a forecast still unfinished at the end of the data as a miss only once its date has passed', () => {
    const items = stationaryHistory(START, 40, 6, 5);
    const end = items.at(-1)!.completedAt;
    const [c] = backtest(items, options({ windows: [12], horizons: [4] }));
    const base = { ...c!, forecastDay: { 0.5: 10, 0.85: 20, 0.95: 30 }, actualDay: Infinity };
    expect(calibrate([{ ...base, observedDays: 25 }]).judged).toEqual({ 0.5: 1, 0.85: 1, 0.95: 0 });
    expect(calibrate([{ ...base, observedDays: 25 }]).hitRate[0.85]).toBe(0);
    expect(end.getTime()).toBeGreaterThan(c!.cut.getTime());
  });

  it('reports windows with nothing completed as refused, outside the hit rates', () => {
    const busy = stationaryHistory(START, 30, 8, 6);
    const quiet = stationaryHistory(new Date(START.getTime() + 40 * WEEK_MS), 40, 8, 7);
    const result = calibrate(
      backtest([...busy, ...quiet], options({ windows: [6], horizons: [4], stepWeeks: 1 })),
    );
    expect(result.refused).toBeGreaterThan(0);
  });

  it('has nothing to say about an empty history', () => {
    expect(backtest([], options())).toEqual([]);
  });
});
