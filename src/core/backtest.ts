import { forecast, LEVELS, type Level } from './forecast.ts';
import { SimulationError } from './simulate.ts';
import { DAY_MS, WEEK_MS, type Window, type WorkItem } from './history.ts';

export interface BacktestOptions {
  /** Windows to compare. Every window is tried at the same cut dates, so they are compared fairly. */
  readonly windows: readonly Window[];
  /** Forecast horizons in weeks: the size of each question is set so it should take about this long. */
  readonly horizons: readonly number[];
  /** Weeks between cut dates. */
  readonly stepWeeks: number;
  /** History needed before the first cut, so even the longest window has something to use. */
  readonly warmupWeeks: number;
  readonly trials: number;
  readonly seed: number;
  /** The end of the data: completions after it are unknown, not absent. Defaults to the last completion. */
  readonly dataEnd?: Date | undefined;
}

export const BACKTEST_DEFAULTS = {
  windows: [6, 12, 26, 'all'],
  horizons: [4, 8, 13],
  stepWeeks: 4,
  warmupWeeks: 26,
  trials: 2_000,
  seed: 1,
} as const satisfies Partial<BacktestOptions>;

/** One replayed forecast: "standing at `cut`, when will the next `remaining` items be done?" */
export interface BacktestCase {
  readonly cut: Date;
  readonly window: Window;
  readonly horizon: number;
  readonly remaining: number;
  /**
   * Days from the cut to each forecast percentile; `Infinity` when beyond the simulation's limit. Null
   * when the window held no completed items, so the engine refused to forecast.
   */
  readonly forecastDay: Readonly<Record<Level, number>> | null;
  /** Days from the cut until the `remaining`-th item was really done; `Infinity` if not within the data. */
  readonly actualDay: number;
  /** Days of data after the cut: an unfinished case is only a miss once a percentile date has passed. */
  readonly observedDays: number;
}

/**
 * Replays history. At each cut date it forecasts the next K completions using only items completed
 * before the cut, then looks up when the K-th one really happened. K is the mean weekly throughput of
 * the 26 weeks before the cut, times the horizon, so the question is the same size for every window.
 */
export function backtest(items: readonly WorkItem[], options: BacktestOptions): BacktestCase[] {
  const times = items
    .flatMap((item) => (item.completedAt === null ? [] : [item.completedAt.getTime()]))
    .sort((a, b) => a - b);
  const first = times[0];
  const last = times.at(-1);
  if (first === undefined || last === undefined) return [];
  const dataEnd = options.dataEnd?.getTime() ?? last;
  const longest = Math.max(...options.horizons);

  const cases: BacktestCase[] = [];
  let caseIndex = 0;
  for (
    let cut = first + options.warmupWeeks * WEEK_MS;
    cut + 2 * longest * WEEK_MS <= dataEnd;
    cut += options.stepWeeks * WEEK_MS
  ) {
    const before = countBetween(times, cut - BASELINE_WEEKS * WEEK_MS, cut);
    const firstAfter = lowerBound(times, cut);
    for (const horizon of options.horizons) {
      const remaining = Math.round((before / BASELINE_WEEKS) * horizon);
      if (remaining < 1) continue;
      const kth = times[firstAfter + remaining - 1];
      const actualDay = kth !== undefined && kth <= dataEnd ? dayAfter(cut, kth) : Infinity;

      for (const window of options.windows) {
        caseIndex++;
        let forecastDay: Record<Level, number> | null = null;
        try {
          const result = forecast(items, {
            remaining,
            asOf: new Date(cut),
            window,
            trials: options.trials,
            seed: options.seed + caseIndex,
            growth: { kind: 'none' },
            maxWeeks: 520,
          });
          forecastDay = Object.fromEntries(
            result.percentiles.map((p) => [p.level, p.day]),
          ) as Record<Level, number>;
        } catch (error) {
          if (!(error instanceof SimulationError)) throw error;
        }
        cases.push({
          cut: new Date(cut),
          window,
          horizon,
          remaining,
          forecastDay,
          actualDay,
          observedDays: Math.floor((dataEnd - cut) / DAY_MS),
        });
      }
    }
  }
  return cases;
}

/** The weeks before a cut used to size the question. Fixed, so it does not depend on the window tried. */
export const BASELINE_WEEKS = 26;

export interface Calibration {
  readonly cases: number;
  /** Cases where the window had no completions, so no forecast was made. Not in the hit rates. */
  readonly refused: number;
  /** For each level: the share of cases done by that percentile's date (ideal: the level itself). */
  readonly hitRate: Readonly<Record<Level, number>>;
  /** Cases whose outcome at that level was known; unfinished cases count once the date has passed. */
  readonly judged: Readonly<Record<Level, number>>;
  /** Median of (actual - P50) in days: positive means work took longer than the median forecast. */
  readonly medianErrorDays: number;
}

export function calibrate(cases: readonly BacktestCase[]): Calibration {
  const hitRate = {} as Record<Level, number>;
  const judged = {} as Record<Level, number>;
  for (const level of LEVELS) {
    let hits = 0;
    let known = 0;
    for (const c of cases) {
      if (c.forecastDay === null) continue;
      const day = c.forecastDay[level];
      if (Number.isFinite(c.actualDay)) {
        known++;
        if (c.actualDay <= day) hits++;
      } else if (Number.isFinite(day) && day <= c.observedDays) {
        known++; // not done within the data, and the percentile date has passed: a miss
      }
    }
    hitRate[level] = known === 0 ? Number.NaN : hits / known;
    judged[level] = known;
  }
  const errors: number[] = [];
  for (const c of cases) {
    const p50 = c.forecastDay?.[0.5];
    if (p50 !== undefined && Number.isFinite(p50) && Number.isFinite(c.actualDay))
      errors.push(c.actualDay - p50);
  }
  errors.sort((a, b) => a - b);
  const refused = cases.filter((c) => c.forecastDay === null).length;
  return { cases: cases.length, refused, hitRate, judged, medianErrorDays: median(errors) };
}

function median(sorted: readonly number[]): number {
  if (sorted.length === 0) return Number.NaN;
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? Number.NaN)
    : ((sorted[mid - 1] ?? Number.NaN) + (sorted[mid] ?? Number.NaN)) / 2;
}

function dayAfter(cut: number, time: number): number {
  return Math.max(1, Math.ceil((time - cut) / DAY_MS));
}

/** Index of the first time >= value. */
function lowerBound(sorted: readonly number[], value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((sorted[mid] ?? Infinity) < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function countBetween(sorted: readonly number[], from: number, to: number): number {
  return lowerBound(sorted, to) - lowerBound(sorted, from);
}
