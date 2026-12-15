import type { Random } from './random.ts';

export interface SimulationInput {
  /** Items completed in each week of history. */
  readonly throughput: readonly number[];
  /**
   * Items added to the remaining work in each week of history, aligned with `throughput`. Leave out to
   * assume the remaining work is fixed.
   */
  readonly arrivals?: readonly number[] | undefined;
  readonly remaining: number;
  readonly trials: number;
  /** Trials still unfinished after this many weeks stop there and count as "later than that". */
  readonly maxWeeks: number;
  readonly random: Random;
}

export class SimulationError extends Error {
  override name = 'SimulationError';
}

/**
 * The Monte Carlo step. Each trial replays the future one week at a time, drawing a random past week
 * for each: that week's completed items come off the remaining work, and (with arrivals) its new items
 * go on. A week is drawn whole, so a week that was busy for arrivals and slow for completions stays so.
 *
 * Returns, for each trial, the day (counted from the forecast date, 1 = the first day) on which the
 * last item is done, sorted ascending; `Infinity` for a trial that had not finished by `maxWeeks`.
 * Within the final week, work is assumed to be spread evenly: needing 2 of that week's 7 items puts
 * the finish on day 2 of the week.
 */
export function simulate(input: SimulationInput): Float64Array {
  const { throughput, arrivals, remaining, trials, maxWeeks, random } = input;
  if (!Number.isInteger(remaining) || remaining < 1) {
    throw new SimulationError(
      `remaining must be a whole number of items, at least 1; got ${remaining}`,
    );
  }
  if (throughput.length === 0 || throughput.every((count) => count === 0)) {
    throw new SimulationError(
      'Nothing was completed in the weeks of history used, so there is no throughput to project from.',
    );
  }
  if (arrivals !== undefined && arrivals.length !== throughput.length) {
    throw new SimulationError('arrivals must have one entry per week of throughput');
  }

  const weeks = throughput.length;
  const finish = new Float64Array(trials);
  for (let trial = 0; trial < trials; trial++) {
    let left = remaining;
    let day = Infinity;
    for (let week = 0; week < maxWeeks; week++) {
      const drawn = random.below(weeks);
      const done = throughput[drawn] ?? 0;
      if (done >= left) {
        day = week * 7 + Math.max(1, Math.ceil((7 * left) / done));
        break;
      }
      left += (arrivals?.[drawn] ?? 0) - done;
    }
    finish[trial] = day;
  }
  return finish.sort();
}

/**
 * The day by which a share `p` of trials had finished (nearest rank): the P85 day is the first day on
 * which at least 85% of trials were done. `Infinity` when that share never finished.
 */
export function percentile(sortedDays: Float64Array, p: number): number {
  if (sortedDays.length === 0) throw new SimulationError('no trials to take a percentile of');
  const rank = Math.max(1, Math.ceil(p * sortedDays.length));
  return sortedDays[rank - 1] ?? Infinity;
}

/** The share of trials finished by each day, from the first finishing day to the last. */
export function cumulative(sortedDays: Float64Array): { day: number; probability: number }[] {
  const points: { day: number; probability: number }[] = [];
  const n = sortedDays.length;
  for (let i = 0; i < n; i++) {
    const day = sortedDays[i] ?? Infinity;
    if (day === Infinity) break;
    if (i + 1 === n || sortedDays[i + 1] !== day) points.push({ day, probability: (i + 1) / n });
  }
  return points;
}
