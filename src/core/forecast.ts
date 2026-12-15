import { DAY_MS, weeksOf, type Week, type Window, type WorkItem } from './history.ts';
import { seeded } from './random.ts';
import { cumulative, percentile, simulate } from './simulate.ts';

/** How new work arriving during delivery is modelled. */
export type Growth =
  | { readonly kind: 'none' }
  /** A fixed number of items added every week. */
  | { readonly kind: 'rate'; readonly perWeek: number }
  /** Resample the weekly count of created items alongside the completed ones (needs creation dates). */
  | { readonly kind: 'history' };

export interface ForecastOptions {
  readonly remaining: number;
  readonly asOf: Date;
  readonly window: Window;
  readonly trials: number;
  readonly seed: number;
  readonly growth: Growth;
  readonly maxWeeks: number;
}

export const DEFAULTS = {
  window: 12,
  trials: 10_000,
  seed: 1,
  maxWeeks: 520,
  growth: { kind: 'none' },
} as const satisfies Partial<ForecastOptions>;

export const LEVELS = [0.5, 0.85, 0.95] as const;
export type Level = (typeof LEVELS)[number];

export interface Percentile {
  readonly level: Level;
  /** Days after the forecast date; `Infinity` if that share of trials never finished. */
  readonly day: number;
  /** The finish date, or null when it is beyond `maxWeeks`. */
  readonly date: Date | null;
}

export interface Forecast {
  readonly options: ForecastOptions;
  /** The weeks of history that were resampled, oldest first. */
  readonly weeks: readonly Week[];
  readonly percentiles: readonly Percentile[];
  /** Chance of being done by each day; only days on which some trial finished. */
  readonly curve: readonly { day: number; date: Date; probability: number }[];
  /** Trials that had not finished after `maxWeeks`. */
  readonly unfinished: number;
  readonly warnings: readonly string[];
}

export class ForecastError extends Error {
  override name = 'ForecastError';
}

/** Projects when `remaining` items will be done, from the throughput of past weeks. */
export function forecast(items: readonly WorkItem[], options: ForecastOptions): Forecast {
  const weeks = weeksOf(items, options.asOf, options.window);
  const warnings: string[] = [];
  if (typeof options.window === 'number' && weeks.length < options.window) {
    warnings.push(
      `Only ${weeks.length} week${weeks.length === 1 ? '' : 's'} of history before the forecast date; ` +
        `the window asked for ${options.window}.`,
    );
  }
  const lastCompletion = Math.max(
    ...weeks.filter((w) => w.completed > 0).map((w) => w.end.getTime()),
    0,
  );
  const quietWeeks = Math.floor((options.asOf.getTime() - lastCompletion) / (7 * DAY_MS));
  if (quietWeeks >= 2) {
    warnings.push(
      `Nothing was completed in the last ${quietWeeks} weeks; the forecast includes that lull.`,
    );
  }

  const throughput = weeks.map((w) => w.completed);
  const arrivals = arrivalsFor(options.growth, weeks, items);
  const days = simulate({
    throughput,
    arrivals,
    remaining: options.remaining,
    trials: options.trials,
    maxWeeks: options.maxWeeks,
    random: seeded(options.seed),
  });

  const at = (day: number) => new Date(options.asOf.getTime() + day * DAY_MS);
  const percentiles = LEVELS.map((level) => {
    const day = percentile(days, level);
    return { level, day, date: Number.isFinite(day) ? at(day) : null };
  });
  const unfinishedCount = days.filter((day) => day === Infinity).length;
  if (unfinishedCount > 0) {
    warnings.push(
      `${unfinishedCount} of ${days.length} trials had not finished after ${options.maxWeeks} weeks: ` +
        'new work arrives about as fast as it is completed.',
    );
  }

  return {
    options,
    weeks,
    percentiles,
    curve: cumulative(days).map((point) => ({ ...point, date: at(point.day) })),
    unfinished: unfinishedCount,
    warnings,
  };
}

function arrivalsFor(
  growth: Growth,
  weeks: readonly Week[],
  items: readonly WorkItem[],
): number[] | undefined {
  switch (growth.kind) {
    case 'none':
      return undefined;
    case 'rate':
      if (!(growth.perWeek >= 0))
        throw new ForecastError('the growth rate must be zero or more items per week');
      return weeks.map(() => growth.perWeek);
    case 'history':
      if (!items.some((item) => item.createdAt !== undefined)) {
        throw new ForecastError(
          'Growth from history needs creation dates: add a created_at column, or give a rate instead.',
        );
      }
      return weeks.map((w) => w.created);
  }
}
