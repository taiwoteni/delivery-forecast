import type { Forecast } from '../core/forecast.ts';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** "Thu 12 Mar 2026", in UTC, without depending on the machine's locale data. */
export function longDate(date: Date): string {
  return `${WEEKDAYS[date.getUTCDay()]} ${shortDate(date)}`;
}

/** "12 Mar 2026". */
export function shortDate(date: Date): string {
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** "12 Mar". */
export function dayMonth(date: Date): string {
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** "6.1 weeks" from a number of days. */
export function weeks(days: number): string {
  const w = days / 7;
  return `${w < 10 ? w.toFixed(1) : Math.round(w)} weeks`;
}

export function percent(share: number, digits = 0): string {
  if (Number.isNaN(share)) return 'n/a';
  return `${(share * 100).toFixed(digits)}%`;
}

/** The forecast's percentiles as plain text, for the terminal. */
export function text(result: Forecast): string {
  const { options, weeks: history } = result;
  const completed = history.reduce((sum, w) => sum + w.completed, 0);
  const lines = [
    `Forecast for ${options.remaining} remaining item${options.remaining === 1 ? '' : 's'}, as of ${longDate(options.asOf)}`,
    `History: ${completed} items completed in the last ${history.length} weeks ` +
      `(${(completed / history.length).toFixed(1)} a week)${growthNote(result)}`,
    '',
  ];
  for (const p of result.percentiles) {
    const label = `${Math.round(p.level * 100)}% chance done by`;
    lines.push(
      p.date === null
        ? `  ${label.padEnd(22)} not within ${options.maxWeeks} weeks`
        : `  ${label.padEnd(22)} ${longDate(p.date).padEnd(16)} (${weeks(p.day)})`,
    );
  }
  for (const warning of result.warnings) lines.push('', `Note: ${warning}`);
  lines.push('', `${options.trials.toLocaleString('en-US')} trials, seed ${options.seed}.`);
  return lines.join('\n');
}

export function growthNote(result: Forecast): string {
  const growth = result.options.growth;
  if (growth.kind === 'rate') return `; ${growth.perWeek} new items added a week`;
  if (growth.kind === 'history') {
    const created = result.weeks.reduce((sum, w) => sum + w.created, 0);
    return `; ${(created / result.weeks.length).toFixed(1)} new items a week, resampled from history`;
  }
  return '';
}
