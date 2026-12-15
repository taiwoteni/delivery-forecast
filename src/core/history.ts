/** A piece of work. Only the dates matter: every item counts as one unit. */
export interface WorkItem {
  /** When it was finished; null for an item still open, which only counts as new work arriving. */
  readonly completedAt: Date | null;
  /** When the item was opened, if known. Used to measure how fast new work arrives. */
  readonly createdAt?: Date | undefined;
}

export const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;

/** One seven-day period of history, counted back from the forecast date. */
export interface Week {
  /** Inclusive. */
  readonly start: Date;
  /** Exclusive. */
  readonly end: Date;
  /** Items completed in the week. */
  readonly completed: number;
  /** Items created in the week, counting only items that have a creation date. */
  readonly created: number;
}

/** How many weeks of history to resample: a number of recent weeks, or everything since the first item. */
export type Window = number | 'all';

export class HistoryError extends Error {
  override name = 'HistoryError';
}

/**
 * Buckets items into the seven-day periods that end at `asOf`, oldest first. Weeks are counted back from
 * `asOf` rather than aligned to calendar weeks, so there is never a partial week at the end. Weeks with
 * nothing completed are kept: dropping them would overstate throughput (see docs/decisions/0004).
 * Items completed at or after `asOf` are ignored, which is what lets the backtest replay the past.
 */
export function weeksOf(items: readonly WorkItem[], asOf: Date, window: Window): Week[] {
  const end = asOf.getTime();
  const past: number[] = [];
  for (const item of items) {
    const time = item.completedAt?.getTime();
    if (time !== undefined && time < end) past.push(time);
  }
  if (past.length === 0) {
    throw new HistoryError(
      'No items were completed before the forecast date, so there is no history to use.',
    );
  }

  // A loop, not Math.min(...spread): a long history would exceed the engine's argument limit.
  let first = end;
  for (const time of past) first = Math.min(first, time);
  const available = Math.ceil((end - first) / WEEK_MS) || 1;
  const count = window === 'all' ? available : Math.min(window, available);
  const start = end - count * WEEK_MS;

  const completed = new Array<number>(count).fill(0);
  const created = new Array<number>(count).fill(0);
  const index = (time: number) => count - 1 - Math.floor((end - 1 - time) / WEEK_MS);

  for (const time of past) {
    if (time >= start) completed[index(time)] = (completed[index(time)] ?? 0) + 1;
  }
  for (const item of items) {
    const time = item.createdAt?.getTime();
    if (time !== undefined && time >= start && time < end) {
      created[index(time)] = (created[index(time)] ?? 0) + 1;
    }
  }

  return completed.map((done, i) => ({
    start: new Date(start + i * WEEK_MS),
    end: new Date(start + (i + 1) * WEEK_MS),
    completed: done,
    created: created[i] ?? 0,
  }));
}

/** Weeks of history before `asOf`, counting from the first completed item. */
export function historyWeeks(items: readonly WorkItem[], asOf: Date): number {
  return weeksOf(items, asOf, 'all').length;
}

/** Orders items by completion, open items last. */
export function byCompletion(a: WorkItem, b: WorkItem): number {
  return (a.completedAt?.getTime() ?? Infinity) - (b.completedAt?.getTime() ?? Infinity);
}
