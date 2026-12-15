import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { backtest, BACKTEST_DEFAULTS } from '../core/backtest.ts';
import { DEFAULTS, forecast, ForecastError, type Forecast, type Growth } from '../core/forecast.ts';
import { HistoryError, type Window, type WorkItem } from '../core/history.ts';
import { SimulationError } from '../core/simulate.ts';
import { buildCorpus, CorpusError, reportCorpus } from '../corpus/corpus.ts';
import { GitHubError, lastTwoYears, mergedPulls } from '../io/github.ts';
import { formatOf, InputError, parseDate, parseItems, toCsv } from '../io/input.ts';
import { calibrationTable } from '../report/backtest.ts';
import { isoDate, text } from '../report/format.ts';
import { htmlReport } from '../report/html.ts';

export const VERSION = '0.1.0';

const HELP = `Usage: forecast --input FILE --remaining N [options]
       forecast github OWNER/REPO [--out FILE] [--since DATE] [--until DATE] [--include-bots]
       forecast backtest --input FILE [--windows LIST] [--horizons LIST] [--step N]
       forecast corpus fetch|report [--dir DIR] [--out FILE]

Forecast (the default command):
  --input FILE       CSV or JSON of items: completed_at, and created_at if known. A row with
                     created_at and no completed_at is still open (used by --growth history)
  --remaining N      Items left to do (default: the open items in the input, if it lists any)
  --as-of DATE       Forecast from this date instead of now (ISO 8601)
  --window N|all     Weeks of history to resample (default ${DEFAULTS.window})
  --trials N         Simulated futures (default ${DEFAULTS.trials.toLocaleString('en-US')})
  --seed N           Random seed, so a forecast can be repeated exactly (default ${DEFAULTS.seed})
  --growth RATE      New items added per week, or "history" to resample them from created_at
  --html FILE        Also write a self-contained HTML report with charts
  --json             Print JSON instead of text

github: merged pull requests of a public repo as CSV (needs GITHUB_TOKEN or GH_TOKEN).
  Defaults to the two years up to now; bot pull requests are left out unless --include-bots.

backtest: replay history and report how often each percentile date was met.
  --windows LIST     Windows to compare (default ${BACKTEST_DEFAULTS.windows.join(',')})
  --horizons LIST    Question sizes, in weeks of typical throughput (default ${BACKTEST_DEFAULTS.horizons.join(',')})
  --step N           Weeks between replayed forecasts (default ${BACKTEST_DEFAULTS.stepWeeks})

corpus: the public-repo calibration behind the README's number.
  fetch              Select repos by the stated rule and save their merge dates (needs a token)
  report             Backtest every saved repo and write docs/backtest.md (or --out)`;

export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
  readText: (path: string) => Promise<string>;
  writeText: (path: string, text: string) => Promise<void>;
  now: () => Date;
  fetch: typeof fetch;
}

const nodeIo: Io = {
  out: (t) => process.stdout.write(`${t}\n`),
  err: (t) => process.stderr.write(`${t}\n`),
  readText: (path) => readFile(path, 'utf8'),
  writeText: async (path, t) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, t);
  },
  now: () => new Date(),
  fetch: (...args) => fetch(...args),
};

class UsageError extends Error {
  override name = 'UsageError';
}

/** Runs one command and returns the exit code. Free of process.exit, so it can be tested. */
export async function run(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
  io: Io = nodeIo,
): Promise<number> {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        input: { type: 'string' },
        remaining: { type: 'string' },
        'as-of': { type: 'string' },
        window: { type: 'string' },
        trials: { type: 'string' },
        seed: { type: 'string' },
        growth: { type: 'string' },
        html: { type: 'string' },
        json: { type: 'boolean' },
        out: { type: 'string' },
        since: { type: 'string' },
        until: { type: 'string' },
        'include-bots': { type: 'boolean' },
        windows: { type: 'string' },
        horizons: { type: 'string' },
        step: { type: 'string' },
        dir: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean' },
      },
    });

    if (values.version) {
      io.out(VERSION);
      return 0;
    }
    const [command, ...rest] = positionals;
    if (
      values.help ||
      command === 'help' ||
      (command === undefined && values.input === undefined)
    ) {
      io.out(HELP);
      return 0;
    }

    switch (command) {
      case undefined: {
        const items = await readItems(io, required(values.input, '--input'));
        const result = forecast(items, {
          remaining: remainingOf(values.remaining, items),
          asOf: values['as-of'] ? date(values['as-of'], '--as-of') : io.now(),
          window: values.window ? windowOf(values.window) : DEFAULTS.window,
          trials: values.trials ? wholeNumber(values.trials, '--trials', 100) : DEFAULTS.trials,
          seed: values.seed ? wholeNumber(values.seed, '--seed', 0) : DEFAULTS.seed,
          growth: values.growth ? growthOf(values.growth) : DEFAULTS.growth,
          maxWeeks: DEFAULTS.maxWeeks,
        });
        io.out(values.json ? JSON.stringify(toJson(result), null, 2) : text(result));
        if (values.html) {
          await io.writeText(values.html, htmlReport(result, `delivery-forecast ${VERSION}`));
          if (!values.json) io.out(`\nReport written to ${values.html}`);
        }
        return 0;
      }

      case 'github': {
        const repo = required(rest[0], 'a repository, like owner/name,');
        const until = values.until ? date(values.until, '--until') : io.now();
        const since = values.since ? date(values.since, '--since') : lastTwoYears(until).since;
        const { items, bots } = await mergedPulls(repo, {
          token: env['GITHUB_TOKEN'] ?? env['GH_TOKEN'] ?? '',
          since,
          until,
          includeBots: values['include-bots'] ?? false,
          fetch: io.fetch,
          onRequest: (q) => {
            io.err(`GitHub: ${q}`);
          },
        });
        const csv = toCsv(items);
        if (values.out) {
          await io.writeText(values.out, csv);
          io.err(
            `${items.length} merged pull requests written to ${values.out}${bots ? ` (${bots} from bots left out)` : ''}.`,
          );
        } else {
          io.out(csv.trimEnd());
        }
        return 0;
      }

      case 'backtest': {
        const items = await readItems(io, required(values.input, '--input'));
        const windows = values.windows
          ? values.windows.split(',').map(windowOf)
          : [...BACKTEST_DEFAULTS.windows];
        const horizons = values.horizons
          ? values.horizons.split(',').map((h) => wholeNumber(h, '--horizons', 1))
          : [...BACKTEST_DEFAULTS.horizons];
        const cases = backtest(items, {
          ...BACKTEST_DEFAULTS,
          windows,
          horizons,
          stepWeeks: values.step
            ? wholeNumber(values.step, '--step', 1)
            : BACKTEST_DEFAULTS.stepWeeks,
          seed: values.seed ? wholeNumber(values.seed, '--seed', 0) : BACKTEST_DEFAULTS.seed,
        });
        if (cases.length === 0) {
          io.err(
            `Not enough history to backtest: it needs ${BACKTEST_DEFAULTS.warmupWeeks} weeks before the first replayed ` +
              `forecast and ${2 * Math.max(...horizons)} weeks after the last.`,
          );
          return 1;
        }
        if (values.json) {
          io.out(
            JSON.stringify(
              cases.map((c) => ({ ...c, cut: isoDate(c.cut) })),
              finite,
              2,
            ),
          );
        } else {
          const dates = new Set(cases.map((c) => c.cut.getTime())).size;
          io.out(`Replayed ${dates} forecast dates.\n`);
          if (dates < 10) {
            io.out(
              'That is too few to judge calibration: each percentile is met or missed only a handful of times, ' +
                'so the rates below can swing by tens of points. A longer history gives more.\n',
            );
          }
          io.out(calibrationTable(cases, windows, horizons, true));
          io.out(
            '\nA calibrated forecast meets P50 about half the time, P85 about 85% and P95 about 95%.',
          );
        }
        return 0;
      }

      case 'corpus': {
        const dir = values.dir ?? 'data/corpus';
        if (rest[0] === 'fetch') {
          await buildCorpus({
            dir,
            token: env['GITHUB_TOKEN'] ?? env['GH_TOKEN'] ?? '',
            snapshot: io.now(),
            fetch: io.fetch,
            writeText: io.writeText,
            log: io.err,
          });
          return 0;
        }
        if (rest[0] === 'report') {
          const path = values.out ?? 'docs/backtest.md';
          await io.writeText(path, await reportCorpus({ dir, readText: io.readText, log: io.err }));
          io.err(`Written to ${path}.`);
          return 0;
        }
        throw new UsageError('corpus needs "fetch" or "report".');
      }

      default:
        throw new UsageError(`Unknown command: ${command}`);
    }
  } catch (error) {
    if (
      error instanceof UsageError ||
      error instanceof InputError ||
      error instanceof ForecastError ||
      error instanceof HistoryError ||
      error instanceof SimulationError ||
      error instanceof GitHubError ||
      error instanceof CorpusError
    ) {
      io.err(error.message);
      return error instanceof UsageError ? 2 : 1;
    }
    if (isNodeError(error) && error.code.startsWith('ERR_PARSE_ARGS')) {
      io.err(`${error.message}\n\n${HELP}`);
      return 2;
    }
    if (isNodeError(error) && error.code === 'ENOENT') {
      io.err(error.message);
      return 1;
    }
    throw error;
  }
}

function isNodeError(error: unknown): error is Error & { code: string } {
  return error instanceof Error && typeof (error as { code?: unknown }).code === 'string';
}

async function readItems(io: Io, path: string) {
  return parseItems(await io.readText(path), formatOf(path));
}

function required(value: string | undefined, name: string): string {
  if (value === undefined || value === '')
    throw new UsageError(`Missing ${name}. Run with --help for usage.`);
  return value;
}

function wholeNumber(text: string, name: string, min: number): number {
  const value = Number(text);
  if (!/^\d+$/.test(text.trim()) || value < min) {
    throw new UsageError(`${name} must be a whole number, at least ${min}; got "${text}".`);
  }
  return value;
}

/** --remaining, or else the number of open items the input lists. */
function remainingOf(text: string | undefined, items: readonly WorkItem[]): number {
  if (text !== undefined) return wholeNumber(text, '--remaining', 1);
  const open = items.filter((item) => item.completedAt === null).length;
  if (open === 0) {
    throw new UsageError(
      'Missing --remaining, and the input lists no open items to count. Run with --help for usage.',
    );
  }
  return open;
}

function windowOf(text: string): Window {
  return text.trim() === 'all' ? 'all' : wholeNumber(text, '--window', 1);
}

function growthOf(text: string): Growth {
  if (text === 'history') return { kind: 'history' };
  const perWeek = Number(text);
  if (text.trim() === '' || !Number.isFinite(perWeek) || perWeek < 0) {
    throw new UsageError(
      `--growth must be a number of items per week, or "history"; got "${text}".`,
    );
  }
  return { kind: 'rate', perWeek };
}

function date(text: string, name: string): Date {
  const problems: string[] = [];
  const parsed = parseDate(text, name, problems);
  if (parsed === undefined) throw new UsageError(problems.join('; '));
  return parsed;
}

/** JSON can't hold Infinity: "never within the limit" becomes null. */
function finite(_key: string, value: unknown): unknown {
  return typeof value === 'number' && !Number.isFinite(value) ? null : value;
}

function toJson(result: Forecast): unknown {
  const { options } = result;
  return JSON.parse(
    JSON.stringify(
      {
        asOf: options.asOf,
        remaining: options.remaining,
        window: options.window,
        trials: options.trials,
        seed: options.seed,
        growth: options.growth,
        percentiles: result.percentiles.map((p) => ({
          level: p.level,
          days: p.day,
          date: p.date ? isoDate(p.date) : null,
        })),
        history: result.weeks.map((w) => ({
          weekEnding: isoDate(new Date(w.end.getTime() - 1)),
          completed: w.completed,
          created: w.created,
        })),
        unfinished: result.unfinished,
        warnings: result.warnings,
      },
      finite,
    ),
  ) as unknown;
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2));
}
