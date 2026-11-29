// Today's CI, both workflows. The table of seconds per test file that CI keeps in the Actions cache,
// never in git (issue 2479). scheduled.yaml's report job merges a green full run's reports into the
// newest table and saves it; check.yaml's changes job and every next leg restore it, and
// vitest.shards.ts reads it before the git seed. No installed dependencies and no type stripping,
// like scheduled.mjs, so the report job runs it on the runner's own Node.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isMap, readReports } from "./scheduled.mjs";

/** Where the table lives under RUNNER_TEMP, in every job that restores or saves it. */
export const PATH = "shard-times/table.json";

/** The key prefix every restore matches; a save adds `<run_id>-<run_attempt>`. */
export const PREFIX = "shard-times-";

/**
 * A table: an object with at least one row, each an own key and a finite number of seconds, zero or
 * more. Anything else is undefined. Rows are built with Object.fromEntries, so a `__proto__` key
 * stays a row of its own.
 * @param {unknown} value
 * @returns {Readonly<Record<string, number>> | undefined}
 */
export const decode = (value) => {
  if (!isMap(value)) {
    return undefined;
  }

  /** @type {[string, number][]} */
  const rows = [];

  for (const [path, seconds] of Object.entries(value)) {
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
      return undefined;
    }

    rows.push([path, seconds]);
  }

  return rows.length > 0 ? Object.fromEntries(rows) : undefined;
};

/**
 * Where a run's rows came from, for the note legs.ts prints.
 * @typedef {{ readonly _tag: "cache"; readonly rows: number }
 *   | { readonly _tag: "seed"; readonly reason: "no cache" | "not a table" }} Source
 */

/**
 * The cached table's text: `$RUNNER_TEMP/<PATH>` when the variable is set and the file can be read,
 * else undefined.
 * @param {Readonly<Record<string, string | undefined>>} env
 * @returns {string | undefined}
 */
export const readCached = (env) => {
  const temp = env["RUNNER_TEMP"];

  if (temp === undefined || temp === "") {
    return undefined;
  }

  try {
    return readFileSync(join(temp, PATH), "utf8");
  } catch {
    return undefined;
  }
};

/**
 * The rows a run at `at` splits and orders by, and where they came from. At full depth the cached
 * table `text` when it decodes, as its own rows and not laid over the seed, since a warm cache has a
 * row for every file a green full run ran; else the seed, a file's full row over its merge-line row.
 * At fast depth the merge-line rows alone, since the cache holds full-depth seconds.
 * It lives here, not in vitest.shards.ts, because lint:dead's code graph skips every dot folder and
 * so cannot see this function's readers under .github/ci.
 * @param {"fast" | "full"} at
 * @param {string | undefined} text
 * @param {{ readonly measured: Readonly<Record<string, number>>; readonly full: Readonly<Record<string, number>> }} seed
 * @returns {{ readonly table: Readonly<Record<string, number>>; readonly source: Source }}
 */
export const tableFor = (at, text, seed) => {
  if (at !== "full") {
    return { table: seed.measured, source: { _tag: "seed", reason: "no cache" } };
  }

  const both = { ...seed.measured, ...seed.full };

  if (text === undefined) {
    return { table: both, source: { _tag: "seed", reason: "no cache" } };
  }

  /** @type {Readonly<Record<string, number>> | undefined} */
  let table;

  try {
    table = decode(JSON.parse(text));
  } catch {
    table = undefined;
  }

  return table === undefined
    ? { table: both, source: { _tag: "seed", reason: "not a table" } }
    : { table, source: { _tag: "cache", rows: Object.keys(table).length } };
};

/**
 * @typedef {{ readonly _tag: "merged"; readonly table: Readonly<Record<string, number>>; readonly read: number; readonly unread: number; readonly fresh: number }
 *   | { readonly _tag: "nothing"; readonly reason: "no report" | "no row" }} Merged
 */

/**
 * One report's rows, or undefined when it is not Vitest's JSON: `testResults` an array, each entry
 * with a string `name` and finite `startTime` and `endTime`. A report is read whole or not at all.
 * A name outside `root` is no row.
 * @param {unknown} report
 * @param {string} root
 * @returns {Map<string, number> | undefined}
 */
const rowsOf = (report, root) => {
  if (!isMap(report) || !Array.isArray(report["testResults"])) {
    return undefined;
  }

  /** @type {Map<string, number>} */
  const rows = new Map();

  for (const file of report["testResults"]) {
    if (
      !isMap(file) ||
      typeof file["name"] !== "string" ||
      typeof file["startTime"] !== "number" ||
      !Number.isFinite(file["startTime"]) ||
      typeof file["endTime"] !== "number" ||
      !Number.isFinite(file["endTime"])
    ) {
      return undefined;
    }

    const path = relative(root, file["name"]);

    if (
      path === "" ||
      path === ".." ||
      path.startsWith(`..${sep}`) ||
      path.startsWith(sep) ||
      /^[A-Za-z]:/.test(path)
    ) {
      continue;
    }

    const seconds = Number((Math.max(0, file["endTime"] - file["startTime"]) / 1000).toFixed(1));

    rows.set(path, Math.max(rows.get(path) ?? 0, seconds));
  }

  return rows;
};

/**
 * The previous table with every row of the reports laid over it: a report's row wins, one decimal,
 * a file in two reports takes the larger. A report is read whole or not at all, as time-table.ts's
 * readFiles reads it: `testResults`, each with a string `name` and finite `startTime` and `endTime`;
 * seconds are max(0, end - start) / 1000. A name outside `root` is no row.
 * @param {Readonly<Record<string, number>> | undefined} previous
 * @param {readonly unknown[]} reports
 * @param {string} root
 * @returns {Merged}
 */
export const merge = (previous, reports, root) => {
  const read = reports.map((report) => rowsOf(report, root)).filter((rows) => rows !== undefined);

  if (read.length === 0) {
    return { _tag: "nothing", reason: "no report" };
  }

  /** @type {Map<string, number>} */
  const fresh = new Map();

  for (const rows of read) {
    for (const [path, seconds] of rows) {
      fresh.set(path, Math.max(fresh.get(path) ?? 0, seconds));
    }
  }

  if (fresh.size === 0) {
    return { _tag: "nothing", reason: "no row" };
  }

  const before = previous === undefined ? [] : Object.entries(previous);
  const known = new Set(before.map(([path]) => path));
  const table = Object.fromEntries([...before.filter(([path]) => !fresh.has(path)), ...fresh]);

  return {
    _tag: "merged",
    table,
    read: read.length,
    unread: reports.length - read.length,
    fresh: [...fresh.keys()].filter((path) => !known.has(path)).length,
  };
};

/**
 * The whole step: reads `$RUNNER_TEMP/<PATH>` (absent or broken: no previous table) and the reports
 * under RESULTS, writes the merged table back and answers the line it prints with code 0. When
 * nothing can be saved it writes no file and answers why with code 1, so the save step, which
 * reads this step's outcome, saves nothing.
 * @param {Readonly<Record<string, string | undefined>>} env
 * @returns {{ readonly code: 0 | 1; readonly line: string }}
 */
export const program = (env) => {
  const temp = env["RUNNER_TEMP"];

  if (temp === undefined || temp === "") {
    return { code: 1, line: "shard-cache: nothing saved, RUNNER_TEMP is not set" };
  }

  const file = join(temp, PATH);
  /** @type {Readonly<Record<string, number>> | undefined} */
  let previous;

  try {
    previous = existsSync(file) ? decode(JSON.parse(readFileSync(file, "utf8"))) : undefined;
  } catch {
    previous = undefined;
  }

  const merged = merge(previous, readReports(env["RESULTS"] ?? ""), env["GITHUB_WORKSPACE"] || process.cwd());

  if (merged._tag === "nothing") {
    return {
      code: 1,
      line: `shard-cache: nothing saved, ${merged.reason === "no report" ? "no report could be read" : "no report held a row"}`,
    };
  }

  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(merged.table));

  const rows = Object.keys(merged.table);

  return {
    code: 0,
    line: `shard-cache: ${rows.length} rows (${merged.fresh} new) from ${merged.read} of ${merged.read + merged.unread} reports, ${previous === undefined ? "with no previous table" : "over the previous table"}`,
  };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { code, line } = program(process.env);

  if (code === 0) {
    console.log(line);
  } else {
    console.error(line);
  }

  process.exitCode = code;
}
