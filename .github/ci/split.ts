// Today's CI, serving both versions. The plan job's split of turbo's test tasks over parallel test jobs (ticket 3552).
// Turbo's own dry run says which tasks a change reaches and what each depends on, so the list of tasks is never kept
// by hand: a new package lands in a job the day it appears. The tasks are split by the seconds each took last time on
// main (times.mjs saves them), longest first, each to the job with the least so far. Wrong or missing times only make
// the split uneven, never leave a task out. A dry run it cannot read, or an id the shell could misread, refuses the
// split, so the plan job fails and no test job runs on nothing.
//
//   node .github/ci/split.ts --dry <dry.json> [--times <times.json>] --most <jobs> --aim <seconds> [--ignore-cache]
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { Result, Schema } from "effect";

/** The tasks of `turbo run test --dry=json` the split reads. A task with no script is listed with this command. */
const NONE = "<NONEXISTENT>";

/** The seconds a task with no known time weighs when the dry run holds no known time at all. */
const GUESS = 60;

/** A task id as it may reach a shell word and a log line: `<package>#<task>`, lowercase, no space or quote. */
const ID = /^[@a-z0-9][a-z0-9._/@-]*#[a-z0-9][a-z0-9:._-]*$/;

const Dry = Schema.Struct({
  tasks: Schema.Array(
    Schema.Struct({
      taskId: Schema.String,
      command: Schema.String,
      dependencies: Schema.Array(Schema.String),
      cache: Schema.Struct({ status: Schema.Literals(["HIT", "MISS"]) }),
    }),
  ),
});

/** The times file: the seconds each task took on its last measured run on main. */
const Times = Schema.Struct({
  version: Schema.Literals([1]),
  seconds: Schema.Record(Schema.String, Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
});

/** What one run may be told: the most test jobs, the seconds a job aims for, and whether a cache hit weighs full. */
export type Settings = {
  readonly most: number;
  readonly aim: number;
  readonly ignoreCache: boolean;
};

/** One test job's work: the ids it passes to `turbo run`, and the seconds the split expects it to take. */
export type TestJob = {
  readonly job: number;
  readonly tasks: readonly string[];
  readonly seconds: number;
};

/** The split, or why it was refused. `guessed` and `notes` are for the job summary. */
export type Split =
  | {
      readonly _tag: "split";
      readonly jobs: readonly TestJob[];
      readonly guessed: readonly string[];
      readonly notes: readonly string[];
    }
  | { readonly _tag: "refused"; readonly error: string };

/** The middle of the numbers: the mean of the two middle ones when there are two. */
const median = (numbers: readonly number[]): number | undefined => {
  const sorted = numbers.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;

  return sorted.length === 0
    ? undefined
    : sorted.length % 2 === 1
      ? sorted[middle]
      : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

/**
 * Turbo's dry run and the times file, split into at most `settings.most` jobs of about `settings.aim` seconds. Each
 * task with a script goes in a job with every task with a script it reaches, so turbo's own order holds inside a job.
 */
export const split = (dry: unknown, times: unknown, settings: Settings): Split => {
  const decoded = Schema.decodeUnknownResult(Dry)(dry);

  if (Result.isFailure(decoded)) {
    return {
      _tag: "refused",
      error: "turbo's dry run does not read as a list of tasks, so no test job can be planned",
    };
  }

  const tasks = decoded.success.tasks;
  const odd = tasks.find((task) => !ID.test(task.taskId));

  if (odd !== undefined) {
    return {
      _tag: "refused",
      error: `the task id ${JSON.stringify(odd.taskId)} is not <package>#<task> in lowercase`,
    };
  }

  const byId = new Map(tasks.map((task) => [task.taskId, task]));
  const scripts = tasks.filter((task) => task.command !== NONE).map((task) => task.taskId);

  /** The tasks with a script that `id` reaches through any dependencies. */
  const reach = (id: string): string[] => {
    const seen = new Set<string>();
    const todo = [...(byId.get(id)?.dependencies ?? [])];

    for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
      if (!seen.has(next)) {
        seen.add(next);
        todo.push(...(byId.get(next)?.dependencies ?? []));
      }
    }

    return [...seen].filter(
      (dep) => byId.get(dep)?.command !== undefined && byId.get(dep)?.command !== NONE,
    );
  };

  // Units: tasks that share a script task, or reach each other, run in one job.
  const root = new Map(scripts.map((id) => [id, id]));
  const find = (id: string): string => {
    const up = root.get(id) ?? id;

    return up === id ? id : find(up);
  };

  for (const id of scripts) {
    for (const dep of reach(id)) {
      root.set(find(id), find(dep));
    }
  }

  const pieces = new Map<string, string[]>();

  for (const id of scripts) {
    pieces.set(find(id), [...(pieces.get(find(id)) ?? []), id]);
  }

  const read = Schema.decodeUnknownResult(Times)(times);
  const known = Result.isSuccess(read)
    ? new Map(Object.entries(read.success.seconds))
    : new Map<string, number>();
  const notes =
    times === undefined || Result.isSuccess(read)
      ? []
      : ["the times file does not read, so every task was weighed as if no time were known"];
  const guess = median(scripts.flatMap((id) => known.get(id) ?? [])) ?? GUESS;

  const weight = new Map<string, number>();
  const guessed: string[] = [];

  for (const id of scripts) {
    const free = byId.get(id)?.cache.status === "HIT" && !settings.ignoreCache;
    weight.set(id, free ? 0 : (known.get(id) ?? guess));

    if (!free && !known.has(id)) {
      guessed.push(id);
    }
  }

  const units = [...pieces.values()]
    .map((ids) => ({
      tasks: ids.toSorted(),
      seconds: ids.reduce((sum, id) => sum + (weight.get(id) ?? 0), 0),
    }))
    .toSorted(
      (a, b) => b.seconds - a.seconds || (a.tasks[0] ?? "").localeCompare(b.tasks[0] ?? ""),
    );

  const total = units.reduce((sum, unit) => sum + unit.seconds, 0);
  const count =
    units.length === 0
      ? 1
      : Math.min(Math.max(Math.ceil(total / settings.aim), 1), settings.most, units.length);
  const jobs = Array.from({ length: count }, (_, at) => ({
    job: at + 1,
    tasks: [] as string[],
    seconds: 0,
  }));

  // Longest first, each to the job with the fewest seconds; a tie goes to the one with fewest tasks, then the lowest
  // number, so units of no weight spread out and no job is left empty.
  for (const unit of units) {
    const least = jobs.reduce((best, job) =>
      job.seconds < best.seconds ||
      (job.seconds === best.seconds && job.tasks.length < best.tasks.length)
        ? job
        : best,
    );
    least.tasks.push(...unit.tasks);
    least.seconds += unit.seconds;
  }

  return {
    _tag: "split",
    jobs: jobs.map((job) => ({ ...job, tasks: job.tasks.toSorted() })),
    guessed: guessed.toSorted(),
    notes,
  };
};

/** The workflow's matrix, as the text a job output holds: one entry per test job, its ids as one word list. */
export const matrix = (jobs: readonly TestJob[]): string =>
  JSON.stringify({
    include: jobs.map((job) => ({
      job: job.job,
      tasks: job.tasks.join(" "),
      seconds: Math.round(job.seconds),
    })),
  });

/** A file's JSON, its text when it is not JSON, or `undefined` when there is no such file. */
const readJson = (path: string | undefined): unknown => {
  if (path === undefined || !existsSync(path)) {
    return undefined;
  }

  const text = readFileSync(path, "utf8");

  return Result.getOrElse(
    Result.try(() => JSON.parse(text) as unknown),
    () => text,
  );
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      dry: { type: "string" },
      times: { type: "string" },
      most: { type: "string" },
      aim: { type: "string" },
      "ignore-cache": { type: "boolean", default: false },
    },
  });
  const result = split(readJson(values.dry), readJson(values.times), {
    most: Number(values.most),
    aim: Number(values.aim),
    ignoreCache: values["ignore-cache"],
  });

  if (result._tag === "refused") {
    console.log(`::error::${result.error}`);
    process.exitCode = 1;
  } else {
    const table = [
      "### Test jobs",
      "",
      "| job | expected seconds | tasks |",
      "| --- | --- | --- |",
      ...result.jobs.map(
        (job) => `| ${job.job} | ${Math.round(job.seconds)} | ${job.tasks.join(" ")} |`,
      ),
      ...(result.guessed.length === 0
        ? []
        : ["", `Weighed by a guess, no time known: ${result.guessed.join(" ")}`]),
      ...result.notes.map((note) => `\n${note}`),
      "",
    ].join("\n");

    console.log(table);

    if (process.env["GITHUB_OUTPUT"]) {
      appendFileSync(process.env["GITHUB_OUTPUT"], `matrix=${matrix(result.jobs)}\n`);
    }

    if (process.env["GITHUB_STEP_SUMMARY"]) {
      appendFileSync(process.env["GITHUB_STEP_SUMMARY"], table);
    }
  }
}
