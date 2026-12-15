import type { Forecast } from '../core/forecast.ts';
import { DAY_MS } from '../core/history.ts';
import { dayMonth, growthNote, longDate, percent, shortDate, weeks } from './format.ts';

const W = 720;
const PAD = { left: 48, right: 20, top: 20, bottom: 36 };

/** One position a reader can hover or step to with the arrow keys: where it is, and what it says. */
interface Point {
  x: number;
  y: number;
  value: string;
  label: string;
}

/**
 * A self-contained HTML report: no scripts or styles from anywhere else, so it can be emailed, attached
 * to a ticket or opened offline. Every value in a chart is also in a table under it.
 */
export function htmlReport(result: Forecast, generator: string): string {
  const { options } = result;
  const completed = result.weeks.reduce((sum, w) => sum + w.completed, 0);
  const title = `Delivery forecast: ${options.remaining} items`;
  const curve = curveChart(result);
  const bars = throughputChart(result);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main class="viz-root">
<header>
<p class="eyebrow">Delivery forecast</p>
<h1>${options.remaining} items remaining, as of ${esc(longDate(options.asOf))}</h1>
<p class="sub">Projected from ${completed} items completed in the last ${result.weeks.length} weeks (${(completed / result.weeks.length).toFixed(1)} a week)${esc(growthNote(result))}.</p>
</header>

<section class="tiles" aria-label="Finish dates">
${result.percentiles
  .map(
    (p) => `<div class="tile${p.level === 0.85 ? ' key' : ''}">
<div class="tile-label">${Math.round(p.level * 100)}% chance done by</div>
<div class="tile-value">${p.date ? esc(longDate(p.date)) : 'Not within the limit'}</div>
<div class="tile-note">${p.date ? esc(weeks(p.day)) : `More than ${options.maxWeeks} weeks`}</div>
</div>`,
  )
  .join('\n')}
</section>
${result.warnings.length ? `<section class="notes" aria-label="Notes">${result.warnings.map((w) => `<p>${esc(w)}</p>`).join('')}</section>` : ''}

<figure>
<figcaption><h2>Chance of being done, by date</h2><p>The share of ${options.trials.toLocaleString('en-US')} simulated futures that had finished by each day.</p></figcaption>
${curve.svg}
<details><summary>Show as a table</summary>${curve.table}</details>
</figure>

<figure>
<figcaption><h2>Items completed each week</h2><p>The history the simulation draws from, one bar per week.</p></figcaption>
${bars.svg}
<details><summary>Show as a table</summary>${bars.table}</details>
</figure>

<footer>
<h2>How this was made</h2>
<p>Each simulated future replays the coming weeks one at a time. For every week it picks one of the past ${result.weeks.length} weeks at random and assumes the same number of items gets done${options.growth.kind === 'none' ? '' : ', and the same number of new items arrives'}. Repeating that ${options.trials.toLocaleString('en-US')} times gives a spread of finish dates. A percentile date is the day by which that share of futures had finished. It assumes the coming weeks look like the past ones: if the team, the work or the way it is split changes, the forecast does not know.</p>
<p class="meta">Window: ${options.window === 'all' ? 'all history' : `${options.window} weeks`} · Trials: ${options.trials.toLocaleString('en-US')} · Seed: ${options.seed} · ${esc(generator)}</p>
</footer>
</main>
<script type="application/json" id="points">${json({ curve: curve.points, bars: bars.points })}</script>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

function curveChart(result: Forecast) {
  const H = 300;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const p95 = result.percentiles.find((p) => p.level === 0.95)?.day ?? Infinity;
  const lastDay = result.curve.at(-1)?.day ?? 7;
  const span = Math.max(
    7,
    Number.isFinite(p95) ? Math.min(lastDay, Math.ceil(p95 * 1.25) + 3) : lastDay,
  );
  const x = (day: number) => PAD.left + (day / span) * plotW;
  const y = (share: number) => PAD.top + (1 - share) * plotH;
  const probabilityOn = stepLookup(result.curve);

  let line = `M${x(0)},${y(0)}`;
  for (const point of result.curve) {
    if (point.day > span) break;
    line += `H${x(point.day)}V${y(point.probability)}`;
  }
  line += `H${x(span)}`;
  const area = `${line}V${y(0)}H${x(0)}Z`;

  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map(
      (share) =>
        `<line class="grid" x1="${PAD.left}" x2="${W - PAD.right}" y1="${y(share)}" y2="${y(share)}"/>` +
        `<text class="tick" x="${PAD.left - 8}" y="${y(share) + 4}" text-anchor="end">${percent(share)}</text>`,
    )
    .join('');
  const step = 7 * Math.max(1, Math.ceil(span / 7 / 6));
  const at = (day: number) => new Date(result.options.asOf.getTime() + day * DAY_MS);
  const ticks: string[] = [];
  for (let day = 0; day <= span; day += step) {
    ticks.push(
      `<text class="tick" x="${x(day)}" y="${H - 12}" text-anchor="middle">${esc(dayMonth(at(day)))}</text>`,
    );
  }

  const markers = result.percentiles
    .filter((p) => Number.isFinite(p.day) && p.day <= span)
    .map((p) => {
      const px = x(p.day);
      const py = y(p.level);
      const right = px < PAD.left + plotW * 0.62;
      const label = `P${Math.round(p.level * 100)} · ${p.date ? dayMonth(p.date) : ''}`;
      return (
        `<line class="ref" x1="${px}" x2="${px}" y1="${y(0)}" y2="${py}"/>` +
        `<circle class="dot" cx="${px}" cy="${py}" r="4"/>` +
        `<text class="ref-label" x="${px + (right ? 10 : -10)}" y="${py + 4}" text-anchor="${right ? 'start' : 'end'}">${esc(label)}</text>`
      );
    })
    .join('');

  const points: Point[] = [];
  for (let day = 0; day <= span; day++) {
    const share = probabilityOn(day);
    points.push({ x: x(day), y: y(share), value: percent(share), label: longDate(at(day)) });
  }

  const svg = `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" data-points="curve"
aria-label="Chance of being done by each date, rising from 0% on ${esc(shortDate(result.options.asOf))}. ${esc(summary(result))} Use the left and right arrow keys to read values.">
${grid}
<line class="axis" x1="${PAD.left}" x2="${W - PAD.right}" y1="${y(0)}" y2="${y(0)}"/>
${ticks.join('')}
<path class="area" d="${area}"/>
<path class="line" d="${line}"/>
${markers}
<line class="crosshair" x1="0" x2="0" y1="${PAD.top}" y2="${y(0)}" style="display:none"/>
<rect class="hit" x="${PAD.left}" y="${PAD.top}" width="${plotW}" height="${plotH}"/>
</svg><div class="tooltip" role="status" hidden></div></div>`;

  // One row per week: the last point of each week of the curve.
  const rows = result.curve
    .filter((point, i, all) => {
      const next = all[i + 1];
      return next === undefined || Math.floor(next.day / 7) !== Math.floor(point.day / 7);
    })
    .map((p) => `<tr><td>${esc(longDate(p.date))}</td><td>${percent(p.probability, 1)}</td></tr>`)
    .join('');
  const table = `<table><thead><tr><th scope="col">Done by</th><th scope="col">Chance</th></tr></thead><tbody>${rows}</tbody></table>`;
  return { svg, table, points };
}

function throughputChart(result: Forecast) {
  const H = 240;
  const weeksOfHistory = result.weeks;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const max = Math.max(1, ...weeksOfHistory.map((w) => w.completed));
  const top = niceCeiling(max);
  const slot = plotW / weeksOfHistory.length;
  const barW = Math.max(1, Math.min(24, slot - 2));
  const y = (count: number) => PAD.top + (1 - count / top) * plotH;
  const mean = weeksOfHistory.reduce((sum, w) => sum + w.completed, 0) / weeksOfHistory.length;

  const gridValues = [0, top / 2, top];
  const grid = gridValues
    .map(
      (v) =>
        `<line class="grid" x1="${PAD.left}" x2="${W - PAD.right}" y1="${y(v)}" y2="${y(v)}"/>` +
        `<text class="tick" x="${PAD.left - 8}" y="${y(v) + 4}" text-anchor="end">${formatCount(v)}</text>`,
    )
    .join('');

  const points: Point[] = [];
  const bars = weeksOfHistory
    .map((week, i) => {
      const cx = PAD.left + slot * (i + 0.5);
      const label = `Week to ${longDate(new Date(week.end.getTime() - DAY_MS))}`;
      points.push({ x: cx, y: y(week.completed), value: `${week.completed} completed`, label });
      if (week.completed === 0) return '';
      return `<path class="bar" data-index="${i}" d="${roundedTop(cx - barW / 2, y(week.completed), barW, y(0) - y(week.completed))}"/>`;
    })
    .join('');

  const labelEvery = Math.max(1, Math.ceil(weeksOfHistory.length / 6));
  const ticks = weeksOfHistory
    .map((week, i) =>
      (weeksOfHistory.length - 1 - i) % labelEvery === 0
        ? `<text class="tick" x="${PAD.left + slot * (i + 0.5)}" y="${H - 12}" text-anchor="middle">${esc(dayMonth(new Date(week.end.getTime() - DAY_MS)))}</text>`
        : '',
    )
    .join('');

  const svg = `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" data-points="bars"
aria-label="Items completed in each of the last ${weeksOfHistory.length} weeks, averaging ${mean.toFixed(1)} a week, from ${Math.min(...weeksOfHistory.map((w) => w.completed))} to ${max}. Use the left and right arrow keys to read values.">
${grid}
<line class="axis" x1="${PAD.left}" x2="${W - PAD.right}" y1="${y(0)}" y2="${y(0)}"/>
${ticks}
${bars}
<line class="ref" x1="${PAD.left}" x2="${W - PAD.right}" y1="${y(mean)}" y2="${y(mean)}"/>
<text class="ref-label" x="${W - PAD.right}" y="${y(mean) - 6}" text-anchor="end">Average ${mean.toFixed(1)}</text>
<rect class="hit" x="${PAD.left}" y="${PAD.top}" width="${plotW}" height="${plotH}"/>
</svg><div class="tooltip" role="status" hidden></div></div>`;

  const rows = weeksOfHistory
    .map(
      (w) =>
        `<tr><td>${esc(shortDate(w.start))} to ${esc(shortDate(new Date(w.end.getTime() - DAY_MS)))}</td><td>${w.completed}</td>${result.options.growth.kind === 'history' ? `<td>${w.created}</td>` : ''}</tr>`,
    )
    .join('');
  const createdHead =
    result.options.growth.kind === 'history' ? '<th scope="col">Created</th>' : '';
  const table = `<table><thead><tr><th scope="col">Week</th><th scope="col">Completed</th>${createdHead}</tr></thead><tbody>${rows}</tbody></table>`;
  return { svg, table, points };
}

function summary(result: Forecast): string {
  return result.percentiles
    .map(
      (p) => `${Math.round(p.level * 100)}% by ${p.date ? shortDate(p.date) : 'beyond the limit'}.`,
    )
    .join(' ');
}

/** The cumulative probability on a day, from the step curve. */
function stepLookup(curve: Forecast['curve']): (day: number) => number {
  return (day) => {
    let share = 0;
    for (const point of curve) {
      if (point.day > day) break;
      share = point.probability;
    }
    return share;
  };
}

/** A bar with 4px rounded corners at the data end and square corners on the baseline. */
function roundedTop(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function niceCeiling(value: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * magnitude >= value) return step * magnitude;
  return 10 * magnitude;
}

function formatCount(value: number): string {
  if (value >= 10_000) return `${Math.round(value / 1_000)}K`;
  return Number.isInteger(value) ? value.toLocaleString('en-US') : value.toFixed(1);
}

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** JSON that is safe inside a script element. */
function json(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

const STYLE = `
:root{color-scheme:light;--surface-1:#ffffff;--page:#f9f9f9;--text-primary:#191919;--text-secondary:#666666;
--grid:#e7e7e7;--axis:#c2c2c2;--series-1:#257de0;--border:rgba(11,11,11,.10);--note:#fff8e6;--note-ink:#5c4400}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--surface-1:#191919;--page:#0b0b0b;--text-primary:#efefef;
--text-secondary:#9c9c9c;--grid:#303030;--axis:#474747;--series-1:#338ced;--border:rgba(255,255,255,.10);--note:#2a2316;--note-ink:#f2d595}}
*{box-sizing:border-box}
body{margin:0;background:var(--page)}
.viz-root{background:var(--page);color:var(--text-primary);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;
max-width:820px;margin:0 auto;padding:40px 24px 56px;min-height:100vh}
.eyebrow{margin:0;color:var(--text-secondary);font-size:13px;letter-spacing:.04em;text-transform:uppercase}
h1{margin:6px 0 8px;font-size:26px;line-height:1.25;font-weight:600}
h2{margin:0;font-size:16px;font-weight:600}
.sub{margin:0;color:var(--text-secondary)}
.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:28px 0}
.tile{background:var(--surface-1);border:1px solid var(--border);border-radius:12px;padding:16px 18px}
.tile.key{box-shadow:inset 0 3px 0 var(--series-1)}
.tile-label{color:var(--text-secondary);font-size:13px}
.tile-value{font-size:20px;font-weight:600;margin-top:4px}
.tile-note{color:var(--text-secondary);font-size:13px;margin-top:2px}
.notes{background:var(--note);color:var(--note-ink);border-radius:10px;padding:4px 16px;margin:0 0 28px}
.notes p{margin:10px 0}
figure{margin:0 0 28px;background:var(--surface-1);border:1px solid var(--border);border-radius:12px;padding:18px 18px 12px}
figcaption p{margin:2px 0 8px;color:var(--text-secondary);font-size:14px}
.chart{position:relative;overflow-x:auto}
svg{display:block;width:100%;min-width:520px;height:auto;font:12px system-ui,-apple-system,"Segoe UI",sans-serif}
svg:focus-visible{outline:2px solid var(--series-1);outline-offset:4px;border-radius:4px}
.grid{stroke:var(--grid);stroke-width:1}
.axis{stroke:var(--axis);stroke-width:1}
.tick{fill:var(--text-secondary);font-variant-numeric:tabular-nums}
.line{fill:none;stroke:var(--series-1);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.area{fill:var(--series-1);fill-opacity:.1;stroke:none}
.bar{fill:var(--series-1)}
.bar.active{fill-opacity:.7}
.ref{stroke:var(--text-secondary);stroke-width:1.5;stroke-dasharray:6 4}
.ref-label{fill:var(--text-secondary);font-size:12px;paint-order:stroke;stroke:var(--surface-1);stroke-width:4px;stroke-linejoin:round}
.dot{fill:var(--series-1);stroke:var(--surface-1);stroke-width:2}
.crosshair{stroke:var(--text-secondary);stroke-width:1}
.hit{fill:transparent;cursor:crosshair}
.tooltip{position:absolute;pointer-events:none;background:var(--surface-1);border:1px solid var(--border);border-radius:8px;
padding:6px 10px;box-shadow:0 4px 14px rgba(0,0,0,.12);font-size:13px;white-space:nowrap}
.tooltip strong{display:block;font-size:14px}
.tooltip span{color:var(--text-secondary)}
details{margin-top:8px;color:var(--text-secondary);font-size:14px}
summary{cursor:pointer;padding:4px 0}
table{border-collapse:collapse;margin:8px 0;font-variant-numeric:tabular-nums;color:var(--text-primary)}
th,td{text-align:left;padding:4px 16px 4px 0;border-bottom:1px solid var(--grid)}
th{color:var(--text-secondary);font-weight:500}
footer{color:var(--text-secondary);font-size:14px;margin-top:36px}
footer h2{color:var(--text-primary);font-size:14px}
.meta{font-size:13px}
@media (max-width:640px){.tiles{grid-template-columns:1fr}h1{font-size:22px}}
`;

/** Hover and arrow-key readout. Values go in with textContent: no HTML is built from data. */
const SCRIPT = `
(() => {
  const data = JSON.parse(document.getElementById('points').textContent);
  for (const svg of document.querySelectorAll('svg[data-points]')) {
    const points = data[svg.dataset.points];
    const tip = svg.parentElement.querySelector('.tooltip');
    const cross = svg.querySelector('.crosshair');
    const bars = svg.querySelectorAll('.bar');
    let index = -1;
    const show = (i) => {
      index = Math.max(0, Math.min(points.length - 1, i));
      const p = points[index];
      const box = svg.getBoundingClientRect();
      const frame = svg.parentElement;
      const origin = frame.getBoundingClientRect();
      const scale = box.width / svg.viewBox.baseVal.width;
      tip.replaceChildren();
      const strong = document.createElement('strong');
      strong.textContent = p.value;
      const span = document.createElement('span');
      span.textContent = p.label;
      tip.append(strong, span);
      tip.hidden = false;
      // Position within the chart frame, which may be scrolled sideways on a narrow screen.
      const dx = box.left - origin.left + frame.scrollLeft;
      const dy = box.top - origin.top;
      const x = dx + p.x * scale;
      const flip = x + 12 + tip.offsetWidth > dx + box.width;
      tip.style.left = (flip ? x - 12 - tip.offsetWidth : x + 12) + 'px';
      tip.style.top = Math.max(0, dy + p.y * scale - tip.offsetHeight - 10) + 'px';
      if (cross) { cross.setAttribute('x1', p.x); cross.setAttribute('x2', p.x); cross.style.display = ''; }
      bars.forEach((b) => b.classList.toggle('active', Number(b.dataset.index) === index));
    };
    const hide = () => { tip.hidden = true; if (cross) cross.style.display = 'none'; bars.forEach((b) => b.classList.remove('active')); };
    svg.addEventListener('pointermove', (e) => {
      const box = svg.getBoundingClientRect();
      const x = (e.clientX - box.left) * (svg.viewBox.baseVal.width / box.width);
      let best = 0;
      for (let i = 1; i < points.length; i++) if (Math.abs(points[i].x - x) < Math.abs(points[best].x - x)) best = i;
      show(best);
    });
    svg.addEventListener('pointerleave', hide);
    svg.addEventListener('blur', hide);
    svg.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        show(index < 0 ? 0 : index + (e.key === 'ArrowRight' ? 1 : -1));
      } else if (e.key === 'Escape') hide();
    });
  }
})();
`;
