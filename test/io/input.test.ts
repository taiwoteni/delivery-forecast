import { describe, expect, it } from 'vitest';
import { formatOf, InputError, parseItems, toCsv } from '../../src/io/input.ts';

describe('reading CSV', () => {
  it('reads dates and timestamps, ignores other columns, and sorts by completion', () => {
    const items = parseItems(
      'id,title,completed_at,created_at\n' +
        '2,"Fix, quoted ""title""",2026-03-14T09:30:00Z,2026-03-01\n' +
        '1,First,2026-03-02,\n',
      'csv',
    );
    expect(items).toEqual([
      { completedAt: new Date('2026-03-02T00:00:00Z') },
      {
        completedAt: new Date('2026-03-14T09:30:00Z'),
        createdAt: new Date('2026-03-01T00:00:00Z'),
      },
    ]);
  });

  it('accepts a byte-order mark, CRLF line endings, blank lines and offsets', () => {
    const items = parseItems('\uFEFFCompleted_At\r\n2026-03-14T10:00:00+01:00\r\n\r\n', 'csv');
    expect(items[0]?.completedAt?.toISOString()).toBe('2026-03-14T09:00:00.000Z');
  });

  it('lists every problem with its line instead of guessing', () => {
    const text =
      'completed_at,created_at\n03/04/2026,\n2026-02-30,\n2026-03-01,2026-03-05\n,2026-01-01\n';
    expect(() => parseItems(text, 'csv')).toThrow(InputError);
    try {
      parseItems(text, 'csv');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('3 problem(s)');
      expect(message).toContain('line 2, completed_at: "03/04/2026" is not an ISO 8601 date');
      expect(message).toContain('line 3, completed_at: "2026-02-30" is not a real date');
      expect(message).toContain('line 4: created after it was completed');
      expect(message).not.toContain('line 5');
    }
  });

  it('reads a row with only created_at as an item still open', () => {
    const items = parseItems(
      'completed_at,created_at\n,2026-01-01\n2026-01-09,2026-01-02\n',
      'csv',
    );
    expect(items).toHaveLength(2);
    expect(items[0]?.completedAt?.toISOString()).toBe('2026-01-09T00:00:00.000Z');
    expect(items[1]?.completedAt).toBeNull();
    expect(items[1]?.createdAt?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    const json = parseItems('[{"completed_at": null, "created_at": "2026-01-01"}]', 'json');
    expect(json[0]?.completedAt).toBeNull();
  });

  it('rejects a row with neither date', () => {
    expect(() => parseItems('completed_at,created_at,title\n,,orphan\n', 'csv')).toThrow(
      'line 2: has neither completed_at nor created_at',
    );
  });

  it('names the columns it found when completed_at is missing', () => {
    expect(() => parseItems('done,when\n1,2\n', 'csv')).toThrow('Found: done, when');
    expect(() => parseItems('', 'csv')).toThrow('empty');
    expect(() => parseItems('completed_at\n', 'csv')).toThrow('no items');
    expect(() => parseItems('completed_at\n"2026-01-01\n', 'csv')).toThrow('never closed');
  });
});

describe('reading JSON', () => {
  it('accepts snake_case and camelCase fields', () => {
    const items = parseItems(
      JSON.stringify([
        { completed_at: '2026-01-02' },
        { completedAt: '2026-01-01', createdAt: null },
      ]),
      'json',
    );
    expect(items.map((i) => i.completedAt?.toISOString().slice(0, 10))).toEqual([
      '2026-01-01',
      '2026-01-02',
    ]);
  });

  it('explains what is wrong with the shape or the items', () => {
    expect(() => parseItems('{nope', 'json')).toThrow('not valid JSON');
    expect(() => parseItems('{"a":1}', 'json')).toThrow('array of items');
    expect(() => parseItems('[{"id":1}]', 'json')).toThrow(
      'item 0: has neither completed_at nor created_at',
    );
  });
});

describe('formats', () => {
  it('chooses the parser from the file extension', () => {
    expect(formatOf('history.JSON')).toBe('json');
    expect(formatOf('history.csv')).toBe('csv');
  });

  it('writes CSV that reads back to the same items', () => {
    const items = parseItems(
      'completed_at,created_at\n2026-03-14T09:30:00Z,2026-03-01\n2026-03-15,\n',
      'csv',
    );
    expect(parseItems(toCsv(items), 'csv')).toEqual(items);
  });
});
