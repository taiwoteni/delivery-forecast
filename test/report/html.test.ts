import { describe, expect, it } from 'vitest';
import { DEFAULTS, forecast } from '../../src/core/forecast.ts';
import { htmlReport } from '../../src/report/html.ts';
import { AS_OF, stationaryHistory } from '../helpers.ts';

const items = stationaryHistory(new Date('2025-06-01T00:00:00Z'), 52, 8, 4);
const result = forecast(items, { ...DEFAULTS, remaining: 40, asOf: AS_OF, trials: 2000 });

describe('the HTML report', () => {
  const html = htmlReport(result, 'test <script>alert(1)</script>');

  it('is one file that loads nothing from anywhere else', () => {
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).not.toMatch(/\b(src|href)="(https?:)?\/\//);
    expect(html).not.toMatch(/<link\b/);
    expect(html).not.toMatch(/@import/);
  });

  it('escapes text it did not write itself', () => {
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&#60;script&#62;alert(1)&#60;/script&#62;');
  });

  it('shows the three percentile dates and has a table for each chart', () => {
    for (const p of result.percentiles) expect(html).toContain(`P${Math.round(p.level * 100)}`);
    const tables = html.match(/<table\b/g) ?? [];
    expect(tables).toHaveLength(2);
    const throughputRows =
      /<table[^>]*>(?:(?!<\/table>)[\s\S])*Completed(?:(?!<\/table>)[\s\S])*<\/table>/.exec(
        html,
      )?.[0];
    expect((throughputRows?.match(/<tr>/g) ?? []).length).toBe(result.weeks.length + 1);
  });

  it('keeps chart data in an inert JSON block that parses', () => {
    const json = /<script type="application\/json" id="points">([\s\S]*?)<\/script>/.exec(
      html,
    )?.[1];
    expect(json).toBeDefined();
    expect(() => JSON.parse(json ?? '') as unknown).not.toThrow();
  });
});
