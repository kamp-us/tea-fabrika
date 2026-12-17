// Today's CI, serving both versions. The times job's merge of what the test jobs measured into the times file the next
// plan reads (ticket 3552). Each test job's fast-times upload holds turbo's run summaries; a task with a script that
// the cache missed has a real duration there, and a replay takes about a second, so only a miss writes. The times live
// in the Actions cache, saved from main alone (decision 2523: no times file in git). No installed dependencies, like
// required.mjs: the runner's own Node runs it, so the checks are by hand.
//
//   node .github/ci/times.mjs --old <times.json> --summaries <folder> --out <times.json>
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** A turbo dry run lists a task the package has no script for under this command. */
const NONE = "<NONEXISTENT>";

/** @typedef {{ version: 1, seconds: Record<string, number> }} Times */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isMap = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** @param {unknown} value @returns {value is number} */
const isSeconds = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * The times file's seconds when it reads; none otherwise. A file that does not read is treated as empty: times are
 * advice, and the next main run writes a good one.
 * @param {unknown} old
 * @returns {Record<string, number>}
 */
const readOld = (old) => {
  if (!isMap(old) || old["version"] !== 1 || !isMap(old["seconds"])) {
    return {};
  }

  const entries = Object.entries(old["seconds"]);

  return entries.every(([, seconds]) => isSeconds(seconds))
    ? /** @type {Record<string, number>} */ (old["seconds"])
    : {};
};

/**
 * The measures one summary holds: each task with a script that the cache missed, its seconds and when it ended. An
 * unreadable summary, or one with a task that does not read, gives none.
 * @param {unknown} summary
 * @returns {{ id: string, end: number, seconds: number }[]}
 */
const measures = (summary) => {
  if (!isMap(summary) || !Array.isArray(summary["tasks"])) {
    return [];
  }

  /** @type {{ id: string, end: number, seconds: number }[]} */
  const found = [];

  for (const task of summary["tasks"]) {
    const run = isMap(task) && isMap(task["execution"]) ? task["execution"] : undefined;
    const cache = isMap(task) && isMap(task["cache"]) ? task["cache"] : undefined;

    if (
      !isMap(task) ||
      typeof task["taskId"] !== "string" ||
      typeof task["command"] !== "string" ||
      (cache?.["status"] !== "HIT" && cache?.["status"] !== "MISS") ||
      typeof run?.["startTime"] !== "number" ||
      typeof run["endTime"] !== "number" ||
      !(run["endTime"] >= run["startTime"])
    ) {
      return [];
    }

    if (task["command"] !== NONE && cache["status"] === "MISS") {
      found.push({
        id: task["taskId"],
        end: run["endTime"],
        seconds: (run["endTime"] - run["startTime"]) / 1000,
      });
    }
  }

  return found;
};

/**
 * The old times with each task a summary measured written over: a MISS with a script, end minus start, in seconds.
 * A HIT, a task with no script or a summary that does not read changes nothing, and old ids stay. A task measured
 * twice (a rerun) keeps the one that ended last, the later summary on a tie.
 * @param {unknown} old
 * @param {readonly unknown[]} summaries
 * @returns {Times}
 */
export const merge = (old, summaries) => {
  /** @type {Map<string, { end: number, seconds: number }>} */
  const best = new Map();

  for (const measure of summaries.flatMap(measures)) {
    const seen = best.get(measure.id);

    if (seen === undefined || measure.end >= seen.end) {
      best.set(measure.id, measure);
    }
  }

  return {
    version: 1,
    seconds: {
      ...readOld(old),
      ...Object.fromEntries([...best].map(([id, measure]) => [id, measure.seconds])),
    },
  };
};

/** A file's JSON, or `undefined` when there is no file or it is not JSON. @param {string} path */
const readJson = (path) => {
  try {
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
  } catch {
    return undefined;
  }
};

/** @param {string[]} args @param {string} name */
const flag = (args, name) => args[args.indexOf(name) + 1];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const folder = flag(args, "--summaries") ?? ".";
  const before = readOld(readJson(flag(args, "--old") ?? ""));
  const summaries = (
    existsSync(folder) ? readdirSync(folder, { recursive: true, encoding: "utf8" }) : []
  )
    .filter((path) => path.endsWith(".json"))
    .map((path) => readJson(join(folder, path)));
  const merged = merge({ version: 1, seconds: before }, summaries);
  const changed = Object.entries(merged.seconds).filter(([id, seconds]) => before[id] !== seconds);

  writeFileSync(flag(args, "--out") ?? "times.json", JSON.stringify(merged));

  const text = [
    "### Test times",
    "",
    `${changed.length} of ${Object.keys(merged.seconds).length} times measured this run.`,
    "",
    "| task | before | now |",
    "| --- | --- | --- |",
    ...changed.map(
      ([id, seconds]) => `| ${id} | ${before[id] ?? "none"} | ${Math.round(seconds)} |`,
    ),
    "",
  ].join("\n");

  console.log(text);

  if (process.env["GITHUB_STEP_SUMMARY"]) {
    appendFileSync(process.env["GITHUB_STEP_SUMMARY"], text);
  }
}
