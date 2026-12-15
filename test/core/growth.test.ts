import { describe, expect, it } from 'vitest';
import { forecast, LEVELS, type Growth } from '../../src/core/forecast.ts';
import { growingBacklog } from '../helpers.ts';

/**
 * Real projects can't check scope growth: public pull requests don't say which backlog they belonged
 * to. So it is checked here, on synthetic backlogs that grow while they are worked on, where the real
 * finish is known. Each history is 26 weeks of 0-12 items done and 0-4 new items a week.
 */
describe('scope growth from history, on synthetic growing backlogs', () => {
  const HISTORIES = 80;

  function hitRates(growth: Growth): number[] {
    const hits = LEVELS.map(() => 0);
    for (let seed = 1; seed <= HISTORIES; seed++) {
      const backlog = growingBacklog({ weeks: 26, backlog: 160, maxDone: 12, maxNew: 4, seed });
      const result = forecast(backlog.items, {
        remaining: backlog.remaining,
        asOf: backlog.asOf,
        window: 26,
        trials: 2000,
        seed,
        maxWeeks: 520,
        growth,
      });
      result.percentiles.forEach((p, i) => {
        if (backlog.actualDay <= p.day) hits[i]! += 1;
      });
    }
    return hits.map((h) => h / HISTORIES);
  }

  it('contains the real finish about as often as each percentile says', () => {
    const [p50, p85, p95] = hitRates({ kind: 'history' });
    expect(p50).toBeGreaterThan(0.4);
    expect(p50).toBeLessThan(0.65);
    expect(p85).toBeGreaterThan(0.75);
    expect(p85).toBeLessThan(0.93);
    expect(p95).toBeGreaterThan(0.88);
  });

  it('is far too early when the growth is left out', () => {
    const [, p85] = hitRates({ kind: 'none' });
    expect(p85).toBeLessThan(0.4);
  });
});
