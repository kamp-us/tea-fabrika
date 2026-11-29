// Today's CI, serving both versions. The caches (C1 to C5): saved on main only, the shared setup
// never saves, full-history checkouts are blobless, the typecheck's buildinfo cache, and the shard
// times table (C5).
import { globSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Predicate, Record as Rec, Result } from "effect";
import { parse } from "yaml";
import { PATH, PREFIX } from "../shard-cache.mjs";
import { compact, map, steps, uses } from "./shared.ts";

const lines = (value: unknown) =>
  Predicate.isString(value)
    ? value
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "")
    : [];

/** The files the cache lint reads, each as its text. */
export interface CacheFiles {
  /** Each workflow by its path, check.yaml among them. */
  readonly workflows: Readonly<Record<string, string>>;
  /** .github/actions/pnpm/action.yml, the one setup every pnpm job uses. */
  readonly action: string;
  readonly workspace: string;
  readonly typecheck: string;
}

// A cache is saved on main only: a pull request runs on refs/pull/<n>/merge and a merge queue group
// on gh-readonly-queue/main/..., so only a push to main has this ref here. Any ref can restore
// main's, and a copy per pull request or group filled the repository's 10 GB
// (.github/actions/pnpm/action.yml says when).
/** A path that names pnpm's store: its default folders, a `.pnpm-store`, or `pnpm store path`'s answer. */
const PNPM_STORE = /pnpm[\s\S]*store|store[\s\S]*pnpm/i;

const ON_MAIN = "github.ref=='refs/heads/main'";

// scripts/typecheck.ts's buildinfo path, relative to each package.
const BUILDINFO = /"--tsBuildInfoFile",\s*"([^"]+)"/;

const TSC_HASH = "git ls-files -s pnpm-lock.yaml '*tsconfig*.json' | git hash-object --stdin";

const TSC_PREFIX = `tsc-\${{ runner.os }}-\${{ steps.tsc-key.outputs.hash }}-`;

const TSC_SAVED = `\${{ steps.tsc.outputs.cache-primary-key }}`;

// C5. The shard times table CI keeps in the Actions cache (shard-cache.mjs). Every step names it by
// the same key, the prefix a restore matches and the path under RUNNER_TEMP, so the lint holds the
// three together: a change to one would split the save from its readers.
/** The inputs a shard times save and restore may take; any other changes what the step reads or writes. */
const SHARD_SAVE_INPUTS: readonly string[] = ["path", "key"];

const SHARD_RESTORE_INPUTS: readonly string[] = ["path", "key", "restore-keys", "fail-on-cache-miss"];

const SHARD_KEY = `${PREFIX}\${{ github.run_id }}-\${{ github.run_attempt }}`;

const SHARD_PATH = `\${{ runner.temp }}/${PATH}`;

const REPORT_COMMAND = "node .github/ci/scheduled.mjs";

const MERGE_COMMAND = "node .github/ci/shard-cache.mjs";

/** Whether a step saves a cache: `actions/cache` restores and saves both. */
const saves = (step: Record<string, unknown>) => uses(step, "actions/cache") || uses(step, "actions/cache/save");

const restores = (step: Record<string, unknown>) => uses(step, "actions/cache/restore");

/** A cache step of the shard times table: any cache step whose inputs name it. */
const shardStep = (step: Record<string, unknown>) =>
  (saves(step) || restores(step)) && JSON.stringify(map(step["with"])).includes("shard-times");

export const lintCaches = (files: CacheFiles): string[] => {
  const errors: string[] = [];

  const require = (holds: boolean, reason: string) => {
    if (!holds) {
      errors.push(reason);
    }
  };

  const parsed = Result.try(() => ({
    action: map(parse(files.action)),
    workspace: map(parse(files.workspace)),
    workflows: Rec.toEntries(files.workflows).map(([path, text]): [string, Record<string, unknown>] => [
      path,
      map(parse(text)),
    ]),
  }));

  if (Result.isFailure(parsed)) {
    return ["cache lint: a file is not valid YAML"];
  }

  const { action, workspace, workflows } = parsed.success;

  const actionSteps = steps(map(action["runs"]));

  // Only a workflow that runs for a pull request or a merge queue group saves on a ref of its own.
  const perRef = workflows.filter(([, workflow]) => {
    const on = workflow["on"];

    return ["pull_request", "merge_group"].some((event) =>
      Array.isArray(on) ? on.includes(event) : on === event || event in map(on),
    );
  });

  const everyStep: [string, Record<string, unknown>][] = [
    // SAFETY: the arrow builds a two-item array of a path and a step, and the cast names it as that tuple.
    ...actionSteps.map((step) => [".github/actions/pnpm/action.yml", step] as [string, Record<string, unknown>]),
    ...perRef.flatMap(([path, workflow]) =>
      Rec.values(map(workflow["jobs"])).flatMap((job) =>
        // SAFETY: `steps` returns each step as a map, so the pair here is a path and a step map, as the tuple says.
        steps(map(job)).map((step) => [path, step] as [string, Record<string, unknown>]),
      ),
    ),
  ];

  // C1. actions/cache cannot be told to restore only: it saves from whatever ref it runs on.
  for (const [path, step] of everyStep) {
    require(!uses(step, "actions/cache"), `${path}: use actions/cache/restore, and actions/cache/save on main only`);
  }

  // C1b. A pnpm store cache did not pay on any ref, main included (action.yml gives the seconds),
  // so no workflow keeps one: not setup-node's own cache, not pnpm/action-setup's, and no cache
  // step whose path is the store.
  const allSteps: [string, Record<string, unknown>][] = [
    // SAFETY: the setup action's own steps, paired with action.yml's path: a literal two-item path-and-step tuple.
    ...actionSteps.map((step) => [".github/actions/pnpm/action.yml", step] as [string, Record<string, unknown>]),
    ...workflows.flatMap(([path, workflow]) =>
      Rec.values(map(workflow["jobs"])).flatMap((job) =>
        // SAFETY: each workflow step comes from `steps`, which answers maps, so this pair is the tuple it is cast to.
        steps(map(job)).map((step) => [path, step] as [string, Record<string, unknown>]),
      ),
    ),
  ];

  for (const [path, step] of allSteps) {
    require(!(
      uses(step, "actions/setup-node") && "cache" in map(step["with"])
    ), `${path}: setup-node's cache is a pnpm store cache; use .github/actions/pnpm`);
    require(!(
      uses(step, "pnpm/action-setup") && "cache" in map(step["with"])
    ), `${path}: pnpm/action-setup's cache is a pnpm store cache; use .github/actions/pnpm`);
  }

  // The shared setup's own cache steps are C2's: it caches nothing at all.
  for (const [path, step] of allSteps.filter(([at]) => at !== ".github/actions/pnpm/action.yml")) {
    const cache = ["actions/cache", "actions/cache/save", "actions/cache/restore"].some((name) => uses(step, name));
    require(!(
      cache && PNPM_STORE.test(String(map(step["with"])["path"] ?? ""))
    ), `${path}: a cache of the pnpm store did not pay; use .github/actions/pnpm`);
  }

  // C2. The shared setup caches nothing: a restored pnpm store cost more than its download
  // (action.yml gives the seconds). Each save anywhere is on main.
  require(!actionSteps.some((step) =>
    String(step["uses"]).startsWith("actions/cache"),
  ), "the pnpm action caches nothing: a restored pnpm store cost more than its download");

  for (const [path, step] of everyStep.filter(([, s]) => uses(s, "actions/cache/save"))) {
    const condition = compact(step["if"]);
    require(condition === ON_MAIN ||
      condition.startsWith(`${ON_MAIN}&&`), `${path}: a cache save runs on main only, its if starting ${ON_MAIN}`);
  }

  const check = map(workflows.find(([path]) => path.endsWith("check.yaml"))?.[1]),
    jobs = map(check["jobs"]);

  // C3. A full-history checkout fetches every commit and tree, and only the head's files.
  for (const [name, job] of Rec.toEntries(jobs)) {
    for (const step of steps(map(job)).filter((s) => uses(s, "actions/checkout"))) {
      const options = map(step["with"]);
      require(options["fetch-depth"] !== 0 ||
        options["filter"] ===
          "blob:none", `check.yaml: ${name}'s full-history checkout is blobless (filter: blob:none)`);
    }
  }

  // C4. The typecheck job's buildinfo cache. Its key and restore prefix both hold the lockfile and
  // every tsconfig, so a change to the compiler or its settings never starts from old answers; its
  // paths are where scripts/typecheck.ts writes, one per workspace package glob.
  const typecheckSteps = steps(map(jobs["typecheck"]));
  const buildinfo = BUILDINFO.exec(files.typecheck)?.[1];
  const folder = buildinfo?.slice(0, buildinfo.lastIndexOf("/"));
  const globs = Array.isArray(workspace["packages"]) ? workspace["packages"] : [];
  const paths = globs.map((glob) => `${String(glob)}/${folder}`);
  const keyStep = typecheckSteps.find((s) => s["id"] === "tsc-key");
  const restore = typecheckSteps.find((s) => s["id"] === "tsc");
  const save = typecheckSteps.find((s) => uses(s, "actions/cache/save") && map(s["with"])["key"] === TSC_SAVED);
  const at = (step: Record<string, unknown> | undefined) => (step === undefined ? -1 : typecheckSteps.indexOf(step));
  const install = typecheckSteps.find((s) => s["run"] === "pnpm install --frozen-lockfile");
  const run = typecheckSteps.find((s) => s["run"] === "pnpm typecheck");
  require(folder !== undefined && folder !== "", "scripts/typecheck.ts passes --tsBuildInfoFile under a folder");
  require(keyStep?.["run"] ===
    `echo "hash=$(${TSC_HASH})" >> "$GITHUB_OUTPUT"`, `check.yaml: the typecheck job's tsc-key step hashes ${TSC_HASH}`);
  require(restore !== undefined &&
    uses(restore, "actions/cache/restore") &&
    map(restore["with"])["key"] === `${TSC_PREFIX}\${{ github.sha }}` &&
    map(restore["with"])["restore-keys"] ===
      TSC_PREFIX, `check.yaml: the tsc cache's key is ${TSC_PREFIX}<sha>, and it restores only that prefix`);
  require(JSON.stringify(lines(map(restore?.["with"])["path"])) === JSON.stringify(paths) &&
    JSON.stringify(lines(map(save?.["with"])["path"])) ===
      JSON.stringify(
        paths,
      ), `check.yaml: the tsc cache restores and saves ${folder} in each pnpm-workspace.yaml package glob, in its order`);
  require(at(install) >= 0 &&
    at(install) < at(keyStep) &&
    at(keyStep) < at(restore) &&
    at(restore) < at(run) &&
    at(run) < at(save), "check.yaml: the typecheck job installs, restores the tsc cache, typechecks, then saves");

  // C5. The shard times table. A save is one step, in scheduled.yaml's report job, after a green
  // verdict and on main, so a table only ever holds timings of main's own code run in full; every
  // reader restores it and never saves (a pull request's or a group's save would land in a ref no
  // one else reads, and a fork's has no business here at all). check.yaml's changes job restores the
  // newest table by its prefix and exposes the key it found; each next leg restores exactly that key
  // and fails on a miss, so the size step and every leg split by one table. Why a table is never
  // edited by hand or kept in git: shard-cache.mjs.
  const found = workflows.flatMap(([file, workflow]) =>
    Rec.toEntries(map(workflow["jobs"])).flatMap(([job, body]) =>
      steps(map(body))
        .filter(shardStep)
        .map((step) => ({ file, job, step })),
    ),
  );

  for (const { file, step } of found) {
    require(map(step["with"])["path"] === SHARD_PATH, `${file}: C5e: a shard times cache step's path is ${SHARD_PATH}`);
    // Any other input changes what a step reads or writes: `lookup-only` restores nothing, so a leg
    // splits by the seed while the size step split by the cache; `enableCrossOsArchive` changes the
    // cache version on a Windows runner, so one step on Windows would miss what the others wrote.
    const allowed = saves(step) ? SHARD_SAVE_INPUTS : SHARD_RESTORE_INPUTS;
    require(Rec.keys(map(step["with"])).every((input) =>
      allowed.includes(input),
    ), `${file}: C5e: a shard times cache step takes no input but ${allowed.join(", ")}`);
    require(!saves(step) ||
      file.endsWith("scheduled.yaml"), `${file}: C5a: only scheduled.yaml's report job saves the shard times table`);
  }

  const scheduled = workflows.find(([file]) => file.endsWith("scheduled.yaml"));
  const reportJob = map(map(map(scheduled?.[1])["jobs"])["report"]);
  const reportSteps = steps(reportJob);
  const verdict = reportSteps.find((s) => s["run"] === REPORT_COMMAND);
  const merge = reportSteps.find((s) => s["run"] === MERGE_COMMAND);
  const restoreTimes = reportSteps.find((s) => restores(s) && shardStep(s));
  const saveTimes = reportSteps.find((s) => saves(s) && shardStep(s));
  const savedInScheduled = found.filter(({ file, step }) => file.endsWith("scheduled.yaml") && saves(step));

  require(savedInScheduled.length === 1 &&
    savedInScheduled[0]?.job === "report" &&
    verdict !== undefined &&
    merge !== undefined &&
    restoreTimes !== undefined &&
    saveTimes !==
      undefined, "C5b: scheduled.yaml saves the shard times once, in its report job, beside a restore and a merge of shard-cache.mjs");

  if (verdict !== undefined && merge !== undefined && restoreTimes !== undefined && saveTimes !== undefined) {
    const at = (step: Record<string, unknown>) => reportSteps.indexOf(step);
    require(at(verdict) < at(restoreTimes) &&
      at(restoreTimes) < at(merge) &&
      at(merge) <
        at(
          saveTimes,
        ), "C5b: the report job restores, merges and saves the shard times after its report step, in that order");

    // Exactly this guard: a looser `if` that only holds `success()`, as `success() || failure()` or
    // `!success()`, would merge and save the timings of a red run.
    for (const [name, step] of [
      ["restore", restoreTimes],
      ["merge", merge],
    ] as const) {
      require(compact(step["if"]) ===
        `${ON_MAIN}&&success()`, `C5b: the ${name} of the shard times runs on main alone, after a green run (if: ${ON_MAIN} && success())`);
    }

    require(compact(saveTimes["if"]) ===
      `${ON_MAIN}&&steps.merge.outcome=='success'`, "C5b: the save of the shard times runs on main alone, when the merge step succeeded");
    require([restoreTimes, merge, saveTimes].every((s) => s["continue-on-error"] === true) &&
      merge["id"] ===
        "merge", "C5b: the restore, the merge and the save of the shard times continue on error, and the merge is steps.merge");
    require(map(saveTimes["with"])["key"] === SHARD_KEY &&
      map(restoreTimes["with"])["key"] === SHARD_KEY &&
      map(restoreTimes["with"])["restore-keys"] ===
        PREFIX, `C5b: the report job saves under ${SHARD_KEY} and restores by the prefix ${PREFIX}`);
  }

  const changesJob = map(jobs["changes"]);
  const changeSteps = steps(changesJob);
  const times = changeSteps.find((s) => s["id"] === "times");
  const sizing = changeSteps.find((s) => s["id"] === "size");

  require(times !== undefined &&
    sizing !== undefined &&
    restores(
      times,
    ), "C5c: check.yaml's changes job restores the shard times table in a step with id times, beside its size step");

  if (times !== undefined && sizing !== undefined) {
    require(changeSteps.indexOf(times) <
      changeSteps.indexOf(sizing), "C5c: changes restores the shard times before its size step reads them");
    require(map(times["with"])["key"] === SHARD_KEY &&
      map(times["with"])["restore-keys"] === PREFIX &&
      compact(times["if"]) === compact(sizing["if"]) &&
      times["continue-on-error"] ===
        true, "C5c: changes restores the shard times by the prefix alone, on the size step's guard, and a miss fails nothing");
    require(compact(map(changesJob["outputs"])["shard-times"]) ===
      "steps.times.outputs.cache-matched-key", "C5c: changes exposes shard-times as the restore step's cache-matched-key");
  }

  const nextSteps = steps(map(jobs["next"]));
  const nextRestores = nextSteps.filter((s) => restores(s) && shardStep(s));

  require(nextRestores.length === 1, "C5d: check.yaml's next job restores the shard times table once");

  const nextRestore = nextRestores[0];

  if (nextRestore !== undefined) {
    const input = map(nextRestore["with"]);
    const tests = nextSteps.filter((s) => Predicate.isString(s["run"]) && s["run"].startsWith("pnpm exec vitest run"));
    require(compact(input["key"]) === "needs.changes.outputs.shard-times" &&
      !(
        "restore-keys" in input
      ), "C5d: each next leg restores exactly changes' shard-times key, with no restore-keys, so every leg reads the table the size step read");
    require(input["fail-on-cache-miss"] ===
      true, "C5d: a next leg that cannot restore changes' shard-times key fails, since a leg that split by another table drops or doubles a file");
    require(compact(nextRestore["if"]) ===
      "needs.changes.outputs.shard-times!=''", "C5d: next restores the shard times only when changes found a table");
    require(tests.length > 0 &&
      tests.every(
        (test) => nextSteps.indexOf(nextRestore) < nextSteps.indexOf(test),
      ), "C5d: next restores the shard times before both test steps");
  }

  return errors;
};

/** The checked-in files lintCaches reads, through a reader of repo-relative paths. */
export const cacheFiles = (read: (path: string) => string): CacheFiles => ({
  workflows: Rec.fromEntries(
    globSync([".github/workflows/*.yaml", ".github/workflows/*.yml"], {
      cwd: fileURLToPath(new URL("../../../", import.meta.url)),
    })
      .toSorted()
      .map((path) => [path, read(path)]),
  ),
  action: read(".github/actions/pnpm/action.yml"),
  workspace: read("pnpm-workspace.yaml"),
  typecheck: read("scripts/typecheck.ts"),
});
