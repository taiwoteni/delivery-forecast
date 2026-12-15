import { z } from 'zod';
import { byCompletion, type WorkItem } from '../core/history.ts';

export class InputError extends Error {
  override name = 'InputError';
}

const COMPLETED = 'completed_at';
const CREATED = 'created_at';

/**
 * Reads completed work items from CSV or JSON text.
 *
 * CSV needs a header row with a `completed_at` column; `created_at` is optional and other columns are
 * ignored. A row with `created_at` and no `completed_at` is an item still open: it counts only as new
 * work arriving, for `--growth history`. JSON is an array of objects with `completed_at` (or `completedAt`) and optionally
 * `created_at` (or `createdAt`). Dates are ISO 8601: `2026-03-14` (midnight UTC) or a full timestamp
 * with a zone, like `2026-03-14T09:30:00Z`. Every problem is reported, with its line or index.
 */
export function parseItems(text: string, format: 'csv' | 'json'): WorkItem[] {
  return format === 'json' ? parseJson(text) : parseCsv(text);
}

export function formatOf(path: string): 'csv' | 'json' {
  return path.toLowerCase().endsWith('.json') ? 'json' : 'csv';
}

function parseCsv(text: string): WorkItem[] {
  const rows = csvRows(text);
  const header = rows.shift();
  if (header === undefined) throw new InputError('The input is empty.');
  const columns = header.cells.map((cell) => cell.trim().toLowerCase());
  const completedIndex = columns.indexOf(COMPLETED);
  const createdIndex = columns.indexOf(CREATED);
  if (completedIndex === -1) {
    throw new InputError(
      `The header has no "${COMPLETED}" column. Found: ${columns.join(', ') || 'nothing'}.`,
    );
  }

  const items: WorkItem[] = [];
  const problems: string[] = [];
  for (const row of rows) {
    if (row.cells.every((cell) => cell.trim() === '')) continue;
    const where = `line ${row.line}`;
    const completedText = (row.cells[completedIndex] ?? '').trim();
    const createdText = createdIndex === -1 ? '' : (row.cells[createdIndex] ?? '').trim();
    const parsed = item(completedText, createdText, where, problems);
    if (parsed) items.push(parsed);
  }
  return finish(items, problems);
}

const jsonItem = z.looseObject({
  completed_at: z.string().nullish(),
  completedAt: z.string().nullish(),
  created_at: z.string().nullish(),
  createdAt: z.string().nullish(),
});

function parseJson(text: string): WorkItem[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new InputError(`The input is not valid JSON: ${(error as Error).message}`);
  }
  const parsed = z.array(jsonItem).safeParse(data);
  if (!parsed.success) {
    throw new InputError(`The JSON must be an array of items:\n${z.prettifyError(parsed.error)}`);
  }

  const items: WorkItem[] = [];
  const problems: string[] = [];
  parsed.data.forEach((raw, index) => {
    const where = `item ${index}`;
    const completedText = (raw.completed_at ?? raw.completedAt ?? '').trim();
    const createdText = (raw.created_at ?? raw.createdAt ?? '').trim();
    const parsed = item(completedText, createdText, where, problems);
    if (parsed) items.push(parsed);
  });
  return finish(items, problems);
}

/** One item from its two date fields; an empty completion date means the item is still open. */
function item(
  completedText: string,
  createdText: string,
  where: string,
  problems: string[],
): WorkItem | undefined {
  if (completedText === '' && createdText === '') {
    problems.push(`${where}: has neither ${COMPLETED} nor ${CREATED}`);
    return undefined;
  }
  const before = problems.length;
  const completedAt =
    completedText === '' ? null : parseDate(completedText, `${where}, ${COMPLETED}`, problems);
  const createdAt =
    createdText === '' ? undefined : parseDate(createdText, `${where}, ${CREATED}`, problems);
  if (problems.length > before || completedAt === undefined) return undefined;
  if (completedAt !== null && createdAt !== undefined && createdAt > completedAt) {
    problems.push(`${where}: created after it was completed`);
    return undefined;
  }
  return createdAt === undefined ? { completedAt } : { completedAt, createdAt };
}

function finish(items: WorkItem[], problems: string[]): WorkItem[] {
  if (problems.length > 0) {
    const shown = problems.slice(0, 20).map((p) => `  ${p}`);
    if (problems.length > 20) shown.push(`  ...and ${problems.length - 20} more`);
    throw new InputError(`The input has ${problems.length} problem(s):\n${shown.join('\n')}`);
  }
  if (items.length === 0) throw new InputError('The input has no items.');
  return items.sort(byCompletion);
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i;

/** Parses an ISO 8601 date or zoned timestamp; anything else (like 03/04/2026) is a problem, not a guess. */
export function parseDate(
  text: string | undefined,
  where: string,
  problems: string[],
): Date | undefined {
  const value = (text ?? '').trim();
  if (value === '') {
    problems.push(`${where}: empty`);
    return undefined;
  }
  if (!DATE_ONLY.test(value) && !TIMESTAMP.test(value)) {
    problems.push(
      `${where}: "${value}" is not an ISO 8601 date like 2026-03-14 or 2026-03-14T09:30:00Z`,
    );
    return undefined;
  }
  const date = new Date(DATE_ONLY.test(value) ? `${value}T00:00:00Z` : value);
  if (
    Number.isNaN(date.getTime()) ||
    (DATE_ONLY.test(value) && date.toISOString().slice(0, 10) !== value)
  ) {
    problems.push(`${where}: "${value}" is not a real date`);
    return undefined;
  }
  return date;
}

/** Splits CSV into rows of cells (RFC 4180: quoted fields, doubled quotes, newlines inside quotes). */
function csvRows(text: string): { line: number; cells: string[] }[] {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  const input = text.startsWith('\uFEFF') ? text.slice(1) : text;

  for (let i = 0; i < input.length; i++) {
    const ch = input.charAt(i);
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      cells.push(cell);
      rows.push({ line: rowLine, cells });
      cells = [];
      cell = '';
      line++;
      rowLine = line;
    } else {
      cell += ch;
    }
  }
  if (quoted) throw new InputError(`Line ${rowLine}: a quoted field is never closed.`);
  if (cell !== '' || cells.length > 0) {
    cells.push(cell);
    rows.push({ line: rowLine, cells });
  }
  return rows;
}

/** Writes items as CSV with the columns `parseItems` reads. */
export function toCsv(items: readonly WorkItem[]): string {
  const lines = [`${COMPLETED},${CREATED}`];
  for (const i of items)
    lines.push(`${i.completedAt?.toISOString() ?? ''},${i.createdAt?.toISOString() ?? ''}`);
  return `${lines.join('\n')}\n`;
}
