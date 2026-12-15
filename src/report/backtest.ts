import type { BacktestCase, Calibration } from '../core/backtest.ts';
import { calibrate } from '../core/backtest.ts';
import type { Window } from '../core/history.ts';
import { percent } from './format.ts';

export function windowName(window: Window): string {
  return window === 'all' ? 'all history' : `${window} weeks`;
}

/** A Markdown table of hit rates: one row per window (and horizon, when asked). */
export function calibrationTable(
  cases: readonly BacktestCase[],
  windows: readonly Window[],
  horizons: readonly number[],
  byHorizon: boolean,
): string {
  const rows: string[] = [
    `| Window${byHorizon ? ' | Horizon' : ''} | Cases | P50 met | P85 met | P95 met | Median P50 error |`,
    `| ---${byHorizon ? ' | ---' : ''} | ---: | ---: | ---: | ---: | ---: |`,
  ];
  for (const window of windows) {
    const groups = byHorizon ? horizons.map((h) => [h] as const) : [horizons];
    for (const group of groups) {
      const subset = cases.filter((c) => c.window === window && group.includes(c.horizon));
      const result = calibrate(subset);
      rows.push(
        `| ${windowName(window)}${byHorizon ? ` | ${group[0]} weeks` : ''} | ${judgedCount(result)} | ` +
          `${rate(result, 0.5)} | ${rate(result, 0.85)} | ${rate(result, 0.95)} | ${errorDays(result.medianErrorDays)} |`,
      );
    }
  }
  return rows.join('\n');
}

function judgedCount(result: Calibration): string {
  return `${result.judged[0.85]}${result.refused ? ` (+${result.refused} refused)` : ''}`;
}

function rate(result: Calibration, level: 0.5 | 0.85 | 0.95): string {
  return Number.isNaN(result.hitRate[level]) ? 'n/a' : percent(result.hitRate[level]);
}

export function errorDays(days: number): string {
  if (Number.isNaN(days)) return 'n/a';
  if (days === 0) return '0 days';
  return `${days > 0 ? '+' : ''}${days} day${Math.abs(days) === 1 ? '' : 's'}`;
}
