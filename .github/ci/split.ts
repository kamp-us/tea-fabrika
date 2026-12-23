// The plan job's split of turbo's test tasks over parallel test jobs (ticket 3552).
// Turbo's own dry run says which tasks a change reaches and what each depends on, so the list of tasks is never kept
// by hand: a new package lands in a job the day it appears. Each task that misses the cache weighs 1 and a cache hit
// weighs nothing (ticket 3663: no task time was ever kept, so every task weighed the same guess). A task turbo keeps no
// result of, as an integration task, weighs a full job: it runs whole every time, and beside a slow plain task it ran out
// of the job's time (ticket 4359). The heaviest unit goes first, each to the job with the least so far. A dry run it cannot read, or an id the shell could misread, refuses the
// split, so the plan job fails and no test job runs on nothing.
//
//   node .github/ci/split.ts --dry <dry.json> --most <jobs> --per-job <tasks> [--ignore-cache]
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { Result, Schema } from "effect";

/** The tasks of `turbo run test --dry=json` the split reads. A task with no script is listed with this command. */
const NONE = "<NONEXISTENT>";

/** A task id as it may reach a shell word and a log line: `<package>#<task>`, lowercase, no space or quote. */
const ID = /^[@a-z0-9][a-z0-9._/@-]*#[a-z0-9][a-z0-9:._-]*$/;

const Dry = Schema.Struct({
  tasks: Schema.Array(
    Schema.Struct({
      taskId: Schema.String,
      command: Schema.String,
      dependencies: Schema.Array(Schema.String),
      cache: Schema.Struct({ status: Schema.Literals(["HIT", "MISS"]) }),
      resolvedTaskDefinition: Schema.Struct({ cache: Schema.Boolean }),
    }),
  ),
});

/** What one run may be told: the most test jobs, the uncached tasks a job aims for, and whether a cache hit weighs. */
export type Settings = {
  readonly most: number;
  readonly perJob: number;
  readonly ignoreCache: boolean;
};

/** One test job's work: the ids it passes to `turbo run`, and what those that miss the cache weigh together. */
export type TestJob = {
  readonly job: number;
  readonly tasks: readonly string[];
  readonly weight: number;
};

/** The split, or why it was refused. */
export type Split =
  | { readonly _tag: "split"; readonly jobs: readonly TestJob[] }
  | { readonly _tag: "refused"; readonly error: string };

/**
 * Turbo's dry run, split into at most `settings.most` jobs of about `settings.perJob` uncached tasks. Each task with a
 * script goes in a job with every task with a script it reaches, so turbo's own order holds inside a job.
 */
export const split = (dry: unknown, settings: Settings): Split => {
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

  /** A task weighs 1, nothing when it is a cache hit the run honors, or a full job when turbo keeps no result of it. */
  const weight = (id: string): number => {
    const task = byId.get(id);

    if (task?.cache.status === "HIT" && !settings.ignoreCache) {
      return 0;
    }

    return task?.resolvedTaskDefinition.cache === false ? settings.perJob : 1;
  };

  const units = [...pieces.values()]
    .map((ids) => ({
      tasks: ids.toSorted(),
      weight: ids.reduce((sum, id) => sum + weight(id), 0),
    }))
    .toSorted((a, b) => b.weight - a.weight || (a.tasks[0] ?? "").localeCompare(b.tasks[0] ?? ""));

  const total = units.reduce((sum, unit) => sum + unit.weight, 0);
  const count =
    units.length === 0
      ? 1
      : Math.min(Math.max(Math.ceil(total / settings.perJob), 1), settings.most, units.length);
  const jobs = Array.from({ length: count }, (_, at) => ({
    job: at + 1,
    tasks: [] as string[],
    weight: 0,
  }));

  // Heaviest first, each to the job with the least weight; a tie goes to the one with fewest tasks, then the lowest
  // number, so units of no weight spread out and no job is left empty.
  for (const unit of units) {
    const least = jobs.reduce((best, job) =>
      job.weight < best.weight ||
      (job.weight === best.weight && job.tasks.length < best.tasks.length)
        ? job
        : best,
    );
    least.tasks.push(...unit.tasks);
    least.weight += unit.weight;
  }

  return { _tag: "split", jobs: jobs.map((job) => ({ ...job, tasks: job.tasks.toSorted() })) };
};

/** The workflow's matrix, as the text a job output holds: one entry per test job, its ids as one word list. */
export const matrix = (jobs: readonly TestJob[]): string =>
  JSON.stringify({ include: jobs.map((job) => ({ job: job.job, tasks: job.tasks.join(" ") })) });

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
      most: { type: "string" },
      "per-job": { type: "string" },
      "ignore-cache": { type: "boolean", default: false },
    },
  });
  const result = split(readJson(values.dry), {
    most: Number(values.most),
    perJob: Number(values["per-job"]),
    ignoreCache: values["ignore-cache"],
  });

  if (result._tag === "refused") {
    console.log(`::error::${result.error}`);
    process.exitCode = 1;
  } else {
    const table = [
      "### Test jobs",
      "",
      "| job | weight | tasks |",
      "| --- | --- | --- |",
      ...result.jobs.map((job) => `| ${job.job} | ${job.weight} | ${job.tasks.join(" ")} |`),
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
