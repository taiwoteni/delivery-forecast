import { DAY_MS, WEEK_MS, type WorkItem } from '../src/core/history.ts';
import { seeded } from '../src/core/random.ts';

export const AS_OF = new Date('2026-06-01T00:00:00Z');

/** A finished item: the synthetic histories here only make finished ones, unless said otherwise. */
export type Done = WorkItem & { readonly completedAt: Date };

/** Items completed at noon on the given days before `asOf` (1 = the day before). */
export function daysAgo(asOf: Date, ...days: number[]): Done[] {
  return days.map((d) => ({ completedAt: new Date(asOf.getTime() - d * DAY_MS + DAY_MS / 2) }));
}

/** `perWeek[i]` items in the i-th week before `asOf` (index 0 = the most recent week), mid-week. */
export function weekly(asOf: Date, perWeek: number[]): Done[] {
  const items: Done[] = [];
  perWeek.forEach((count, weeksBack) => {
    for (let i = 0; i < count; i++) {
      items.push({ completedAt: new Date(asOf.getTime() - weeksBack * WEEK_MS - WEEK_MS / 2) });
    }
  });
  return items;
}

/**
 * A synthetic history where the truth is known: each week's throughput is drawn independently from the
 * same distribution (0 to `max` items, uniformly), and items land at random times within the week.
 */
export function stationaryHistory(start: Date, weeks: number, max: number, seed: number): Done[] {
  const random = seeded(seed);
  const items: Done[] = [];
  for (let w = 0; w < weeks; w++) {
    const count = random.below(max + 1);
    for (let i = 0; i < count; i++) {
      items.push({
        completedAt: new Date(start.getTime() + w * WEEK_MS + random.next() * WEEK_MS),
      });
    }
  }
  return items.sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime());
}

export interface GrowingBacklog {
  /** What the forecast sees: finished items, and the items still open at `asOf` (no completedAt). */
  readonly items: WorkItem[];
  readonly asOf: Date;
  /** Items open at `asOf`: the remaining work to forecast. */
  readonly remaining: number;
  /** The day (counted from `asOf`, as the engine counts) the backlog really emptied. */
  readonly actualDay: number;
}

/**
 * A backlog that grows while it is worked on, where the truth is known. Every week, past and future,
 * draws its completions (0 to `maxDone`) and its new items (0 to `maxNew`) independently from the same
 * distributions. Items are completed oldest first. The future is played out the way the engine counts
 * a finish, so a forecast and the truth are measured on the same scale.
 */
export function growingBacklog(options: {
  weeks: number;
  backlog: number;
  maxDone: number;
  maxNew: number;
  seed: number;
}): GrowingBacklog {
  const { weeks, backlog, maxDone, maxNew, seed } = options;
  const random = seeded(seed);
  const start = AS_OF.getTime() - weeks * WEEK_MS;
  const at = (week: number) => start + week * WEEK_MS + random.next() * WEEK_MS;

  const open: number[] = Array.from({ length: backlog }, () => start - DAY_MS);
  const items: WorkItem[] = [];
  for (let w = 0; w < weeks; w++) {
    const done = random.below(maxDone + 1);
    const created = random.below(maxNew + 1);
    const finishes = Array.from({ length: done }, () => at(w)).sort((a, b) => a - b);
    for (const time of finishes) {
      const createdAt = open.shift();
      if (createdAt === undefined) throw new Error('the synthetic backlog ran dry; make it bigger');
      items.push({ completedAt: new Date(time), createdAt: new Date(createdAt) });
    }
    for (let i = 0; i < created; i++) open.push(at(w));
  }
  for (const createdAt of open) items.push({ completedAt: null, createdAt: new Date(createdAt) });

  let left = open.length;
  let actualDay = Infinity;
  for (let week = 0; week < 2000; week++) {
    const done = random.below(maxDone + 1);
    const created = random.below(maxNew + 1);
    if (done >= left) {
      actualDay = week * 7 + Math.max(1, Math.ceil((7 * left) / done));
      break;
    }
    left += created - done;
  }
  return { items, asOf: AS_OF, remaining: open.length, actualDay };
}
