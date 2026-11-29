import { readFileSync } from "node:fs";
import { Record as Rec } from "effect";
import { expect, it } from "vitest";
import { parse } from "yaml";
import { cacheFiles, lintCaches } from "./caches.ts";
import { type Parsed, place, step } from "./wiring.test-support.ts";

// Today's CI, serving both versions. Covers caches.ts. The caches: saved on main only, the shared
// setup never saves, full-history checkouts are blobless, the typecheck's buildinfo cache keys
// on the lockfile and every tsconfig, and the shard times table (C5) is saved by scheduled.yaml's
// report job alone and restored by check.yaml's changes job and every next leg.
type Files = { workflows: Record<string, Parsed>; action: Parsed; workspace: Parsed; typecheck: string };

const realFiles = (): Files => {
  const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
  const files = cacheFiles(read);

  return {
    workflows: Rec.fromEntries(Rec.toEntries(files.workflows).map(([path, text]) => [path, parse(text)])),
    action: parse(files.action),
    workspace: parse(files.workspace),
    typecheck: files.typecheck,
  };
};

const text = (files: Files) => ({
  workflows: Rec.fromEntries(Rec.toEntries(files.workflows).map(([path, w]) => [path, JSON.stringify(w)])),
  action: JSON.stringify(files.action),
  workspace: JSON.stringify(files.workspace),
  typecheck: files.typecheck,
});

const checkYaml = (files: Files) => files.workflows[".github/workflows/check.yaml"]!;

const typecheckStep = (files: Files, name: string) => step(checkYaml(files), "typecheck", name);

// The shared setup's steps, read as the one job of a workflow.
const setup = (files: Files) => ({ jobs: { setup: files.action.runs } });

it("C0: the checked-in workflows, setup, workspace and typecheck pass the cache lint", () => {
  expect(lintCaches(text(realFiles()))).toEqual([]);
});

it("C0 state: the workflow that runs by hand on main uses the shared setup, which caches nothing", () => {
  const files = realFiles();
  const mutation = files.workflows[".github/workflows/mutation.yaml"];
  expect(mutation?.["on"]).not.toHaveProperty("pull_request");
  expect(JSON.stringify(mutation)).not.toContain('"cache":"pnpm"');
  expect(JSON.stringify(mutation)).toContain('"uses":"./.github/actions/pnpm"');
  expect(lintCaches(text(files))).toEqual([]);
});

const scheduledYaml = (files: Files) => files.workflows[".github/workflows/scheduled.yaml"]!;

const reportStep = (files: Files, name: string) => step(scheduledYaml(files), "report", name);

const nextRestore = (files: Files) => step(checkYaml(files), "next", "restore the shard times");

const changesRestore = (files: Files) => step(checkYaml(files), "changes", "restore the shard times");

/** The vitest step of check.yaml's next job: its steps are unnamed, so by its command. */
const nextVitest = (files: Files) =>
  checkYaml(files).jobs["next"]!.steps.find((s) =>
    String(s["run"] ?? "").startsWith("pnpm exec vitest run --project next "),
  )!;

const TABLE = `\${{ runner.temp }}/shard-times/table.json`;

const KEY = `shard-times-\${{ github.run_id }}-\${{ github.run_attempt }}`;

/** A save of the table with every other rule met: on main, under the run's key, at the table's path. */
const saved = () => ({
  name: "save the shard times",
  if: "github.ref == 'refs/heads/main'",
  uses: "actions/cache/save@v6",
  with: { path: TABLE, key: KEY },
});

/** Moves the step `moved` of a job's steps to just before or after `anchor`. */
const moveNear = (
  list: Record<string, unknown>[],
  moved: Record<string, unknown>,
  anchor: Record<string, unknown>,
  after: boolean,
) => {
  list.splice(list.indexOf(moved), 1);
  list.splice(list.indexOf(anchor) + (after ? 1 : 0), 0, moved);
};

// C5, the shard times table. Plants on the checked-in files, each run once on caches.ts with its rule
// dropped (a scratch copy) and undone: each turned its law red. The next block names the one error of
// each, so a plant another rule happens to catch cannot stand in for it.
it("C5 state: the checked-in workflows save the table once, in the report job, and restore it in changes and next", () => {
  const files = realFiles();
  expect(
    Object.values(files.workflows).flatMap((w) => JSON.stringify(w).match(/actions\/cache\/save@/g) ?? []),
  ).not.toEqual([]);
  expect(step(scheduledYaml(files), "report", "save the shard times").uses).toMatch(/^actions\/cache\/save@/);
  expect(lintCaches(text(files))).toEqual([]);
});

// Each plant on the checked-in files, one at a time, and the one error it must give.
for (const [name, plant, error] of [
  [
    "C1: actions/cache, which saves on every ref",
    (f: Files) => {
      step(f.workflows[".github/workflows/host.yaml"]!, "launchd", "restore electron")["uses"] = "actions/cache@v6";
    },
    ".github/workflows/host.yaml: use actions/cache/restore, and actions/cache/save on main only",
  ],
  [
    "C1: setup-node's own cache in the shared setup",
    (f: Files) => {
      step(setup(f), "setup", "node").with!["cache"] = "pnpm";
    },
    ".github/actions/pnpm/action.yml: setup-node's cache is a pnpm store cache; use .github/actions/pnpm",
  ],
  [
    "C1b: setup-node's own cache in a workflow that runs on main only",
    (f: Files) => {
      const jobs = Rec.values(
        // SAFETY: mutation.yaml's `jobs` key is a map of jobs, each with a `steps` list; the YAML parse leaves it untyped.
        f.workflows[".github/workflows/mutation.yaml"]!["jobs"] as Record<string, { steps: unknown[] }>,
      );

      jobs[0]!.steps.push({ uses: "actions/setup-node@v7", with: { "node-version": "26.13.0", cache: "pnpm" } });
    },
    ".github/workflows/mutation.yaml: setup-node's cache is a pnpm store cache; use .github/actions/pnpm",
  ],
  [
    "C1b: pnpm/action-setup's own cache in the shared setup",
    (f: Files) => {
      step(setup(f), "setup", "pnpm").with!["cache"] = true;
    },
    ".github/actions/pnpm/action.yml: pnpm/action-setup's cache is a pnpm store cache; use .github/actions/pnpm",
  ],
  [
    "C1b: pnpm/action-setup's own cache in a workflow that runs on main only",
    (f: Files) => {
      const jobs = Rec.values(
        // SAFETY: the same mutation.yaml `jobs` map as in the plant above, each job holding its `steps` list.
        f.workflows[".github/workflows/mutation.yaml"]!["jobs"] as Record<string, { steps: unknown[] }>,
      );

      jobs[0]!.steps.push({ uses: "pnpm/action-setup@v6", with: { run_install: false, cache: true } });
    },
    ".github/workflows/mutation.yaml: pnpm/action-setup's cache is a pnpm store cache; use .github/actions/pnpm",
  ],
  [
    "C1b: a main-only save of the pnpm store",
    (f: Files) => {
      const jobs = Rec.values(
        // SAFETY: mutation.yaml's parsed `jobs` is a map of jobs with steps, as the two plants above also read it.
        f.workflows[".github/workflows/mutation.yaml"]!["jobs"] as Record<string, { steps: unknown[] }>,
      );

      jobs[0]!.steps.push({
        uses: "actions/cache/save@v6",
        if: `\${{ github.ref == 'refs/heads/main' }}`,
        with: { path: "~/.local/share/pnpm/store", key: "store" },
      });
    },
    ".github/workflows/mutation.yaml: a cache of the pnpm store did not pay; use .github/actions/pnpm",
  ],
  [
    "C2: the shared setup saving on main",
    (f: Files) => {
      f.action.runs.steps.push({ uses: "actions/cache/save@v6", if: `\${{ github.ref == 'refs/heads/main' }}` });
    },
    "the pnpm action caches nothing: a restored pnpm store cost more than its download",
  ],
  [
    "C2: the shared setup restoring the store",
    (f: Files) => {
      f.action.runs.steps.push({ uses: "actions/cache/restore@v6", with: { path: "~/.local/share/pnpm/store" } });
    },
    "the pnpm action caches nothing: a restored pnpm store cost more than its download",
  ],
  [
    "C2: a save with no if",
    (f: Files) => {
      delete typecheckStep(f, "save the tsc cache")["if"];
    },
    ".github/workflows/check.yaml: a cache save runs on main only, its if starting github.ref=='refs/heads/main'",
  ],
  [
    "C2: a save on every ref after a failure",
    (f: Files) => {
      typecheckStep(f, "save the tsc cache")["if"] = `\${{ always() }}`;
    },
    ".github/workflows/check.yaml: a cache save runs on main only, its if starting github.ref=='refs/heads/main'",
  ],
  [
    "C3: a full-history checkout with every blob",
    (f: Files) => {
      const steps = checkYaml(f).jobs["next"]!.steps;
      delete steps.find((s) => String(s["uses"]).startsWith("actions/checkout@"))!.with!["filter"];
    },
    "check.yaml: next's full-history checkout is blobless (filter: blob:none)",
  ],
  [
    "C4: a restore prefix without the lockfile and tsconfig hash",
    (f: Files) => {
      typecheckStep(f, "restore the tsc cache").with!["restore-keys"] = `tsc-\${{ runner.os }}-`;
    },
    `check.yaml: the tsc cache's key is tsc-\${{ runner.os }}-\${{ steps.tsc-key.outputs.hash }}-<sha>, and it restores only that prefix`,
  ],
  [
    "C4: a hash that leaves the tsconfigs out",
    (f: Files) => {
      typecheckStep(f, "tsc key")["run"] =
        'echo "hash=$(git ls-files -s pnpm-lock.yaml | git hash-object --stdin)" >> "$GITHUB_OUTPUT"';
    },
    "check.yaml: the typecheck job's tsc-key step hashes git ls-files -s pnpm-lock.yaml '*tsconfig*.json' | git hash-object --stdin",
  ],
  [
    "C4: a workspace package glob the cache does not hold",
    (f: Files) => {
      // SAFETY: pnpm-workspace.yaml's `packages` key is a list of glob strings; the YAML parse types it unknown.
      (f.workspace["packages"] as string[]).push("tools/*");
    },
    "check.yaml: the tsc cache restores and saves node_modules/.cache/tsc in each pnpm-workspace.yaml package glob, in its order",
  ],
  [
    "C4: a buildinfo folder the cache does not hold",
    (f: Files) => {
      f.typecheck = f.typecheck.replace("node_modules/.cache/tsc/", "node_modules/.cache/tsc-old/");
    },
    "check.yaml: the tsc cache restores and saves node_modules/.cache/tsc-old in each pnpm-workspace.yaml package glob, in its order",
  ],
  [
    "C4: a restore after the typecheck",
    (f: Files) => {
      const workflow = checkYaml(f);
      const list = workflow.jobs["typecheck"]!.steps;
      const [restore] = list.splice(place(workflow, "typecheck", "restore the tsc cache"), 1);
      list.splice(place(workflow, "typecheck", "typecheck") + 1, 0, restore!);
    },
    "check.yaml: the typecheck job installs, restores the tsc cache, typechecks, then saves",
  ],
  // C5a. Only scheduled.yaml saves the table: a pull request's or a group's save lands in a ref of its own.
  [
    "C5a: a save in check.yaml's next job",
    (f: Files) => {
      checkYaml(f).jobs["next"]!.steps.push(saved());
    },
    ".github/workflows/check.yaml: C5a: only scheduled.yaml's report job saves the shard times table",
  ],
  [
    "C5a: a save in another workflow",
    (f: Files) => {
      Rec.values(f.workflows[".github/workflows/mutation.yaml"]!.jobs)[0]!.steps.push(saved());
    },
    ".github/workflows/mutation.yaml: C5a: only scheduled.yaml's report job saves the shard times table",
  ],
  // C5b. The report job saves once, after the report step and a merge, on main, after a green run.
  [
    "C5b: the save's main guard dropped",
    (f: Files) => {
      reportStep(f, "save the shard times")["if"] = "steps.merge.outcome == 'success'";
    },
    "C5b: the save of the shard times runs on main alone, when the merge step succeeded",
  ],
  [
    "C5b: the save in the tests job, not the report job",
    (f: Files) => {
      const list = scheduledYaml(f).jobs["report"]!.steps;
      const [moved] = list.splice(list.indexOf(reportStep(f, "save the shard times")), 1);
      scheduledYaml(f).jobs["tests"]!.steps.push(moved!);
    },
    "C5b: scheduled.yaml saves the shard times once, in its report job, beside a restore and a merge of shard-cache.mjs",
  ],
  [
    "C5b: a second save in the report job",
    (f: Files) => {
      scheduledYaml(f).jobs["report"]!.steps.push({ ...reportStep(f, "save the shard times"), name: "save again" });
    },
    "C5b: scheduled.yaml saves the shard times once, in its report job, beside a restore and a merge of shard-cache.mjs",
  ],
  [
    "C5b: the merge before the report step",
    (f: Files) => {
      moveNear(
        scheduledYaml(f).jobs["report"]!.steps,
        reportStep(f, "merge the shard times"),
        reportStep(f, "report"),
        false,
      );
    },
    "C5b: the report job restores, merges and saves the shard times after its report step, in that order",
  ],
  [
    "C5b: the merge without success() in its if",
    (f: Files) => {
      reportStep(f, "merge the shard times")["if"] = "github.ref == 'refs/heads/main'";
    },
    "C5b: the merge of the shard times runs on main alone, after a green run (if: github.ref=='refs/heads/main' && success())",
  ],
  // Plants of review round 1: an `if` that holds `success()` and still runs on a red run.
  ...(
    [
      "github.ref == 'refs/heads/main' && (success() || failure())",
      "github.ref == 'refs/heads/main' && !success()",
      "github.ref == 'refs/heads/main' && success() || true",
    ] as const
  ).map(
    (guard) =>
      [
        `C5b: the merge runs on a red run too, with if: ${guard}`,
        (f: Files) => {
          reportStep(f, "merge the shard times")["if"] = guard;
        },
        "C5b: the merge of the shard times runs on main alone, after a green run (if: github.ref=='refs/heads/main' && success())",
      ] as const,
  ),
  [
    "C5b: the restore without the main guard",
    (f: Files) => {
      reportStep(f, "restore the shard times")["if"] = "success()";
    },
    "C5b: the restore of the shard times runs on main alone, after a green run (if: github.ref=='refs/heads/main' && success())",
  ],
  [
    "C5b: the save fails the verdict when it fails",
    (f: Files) => {
      Reflect.deleteProperty(reportStep(f, "save the shard times"), "continue-on-error");
    },
    "C5b: the restore, the merge and the save of the shard times continue on error, and the merge is steps.merge",
  ],
  [
    "C5b: the save under another key",
    (f: Files) => {
      reportStep(f, "save the shard times").with!["key"] = `shard-times-\${{ github.sha }}`;
    },
    `C5b: the report job saves under ${KEY} and restores by the prefix shard-times-`,
  ],
  // C5c. changes restores the newest table by its prefix before its size step, and exposes the key it found.
  [
    "C5c: changes restores after its size step",
    (f: Files) => {
      moveNear(checkYaml(f).jobs["changes"]!.steps, changesRestore(f), step(checkYaml(f), "changes", "size"), true);
    },
    "C5c: changes restores the shard times before its size step reads them",
  ],
  [
    "C5c: changes exposes the key it would save under, not the one it restored",
    (f: Files) => {
      checkYaml(f).jobs["changes"]!.outputs!["shard-times"] = `\${{ steps.times.outputs.cache-primary-key }}`;
    },
    "C5c: changes exposes shard-times as the restore step's cache-matched-key",
  ],
  [
    "C5c: changes restores by a longer prefix",
    (f: Files) => {
      changesRestore(f).with!["restore-keys"] = "shard-times-Linux-";
    },
    "C5c: changes restores the shard times by the prefix alone, on the size step's guard, and a miss fails nothing",
  ],
  [
    "C5c: changes' restore can fail the job",
    (f: Files) => {
      Reflect.deleteProperty(changesRestore(f), "continue-on-error");
    },
    "C5c: changes restores the shard times by the prefix alone, on the size step's guard, and a miss fails nothing",
  ],
  // C5d. Every next leg restores exactly changes' key, and fails on a miss, before both test steps.
  [
    "C5d: next restores by the prefix too",
    (f: Files) => {
      nextRestore(f).with!["restore-keys"] = "shard-times-";
    },
    "C5d: each next leg restores exactly changes' shard-times key, with no restore-keys, so every leg reads the table the size step read",
  ],
  [
    "C5d: next restores another key than changes' output",
    (f: Files) => {
      nextRestore(f).with!["key"] = `shard-times-\${{ github.run_id }}`;
    },
    "C5d: each next leg restores exactly changes' shard-times key, with no restore-keys, so every leg reads the table the size step read",
  ],
  [
    "C5d: next's restore does not fail on a miss",
    (f: Files) => {
      Reflect.deleteProperty(nextRestore(f).with!, "fail-on-cache-miss");
    },
    "C5d: a next leg that cannot restore changes' shard-times key fails, since a leg that split by another table drops or doubles a file",
  ],
  [
    "C5d: next restores whether changes found a table or not",
    (f: Files) => {
      Reflect.deleteProperty(nextRestore(f), "if");
    },
    "C5d: next restores the shard times only when changes found a table",
  ],
  [
    "C5d: next restores after its vitest step",
    (f: Files) => {
      moveNear(checkYaml(f).jobs["next"]!.steps, nextRestore(f), nextVitest(f), true);
    },
    "C5d: next restores the shard times before both test steps",
  ],
  // C5e. One path under RUNNER_TEMP for every step that touches the table, and no other input.
  [
    "C5e: next restores with lookup-only, so a leg reads the seed while the size step read the cache",
    (f: Files) => {
      nextRestore(f).with!["lookup-only"] = true;
    },
    ".github/workflows/check.yaml: C5e: a shard times cache step takes no input but path, key, restore-keys, fail-on-cache-miss",
  ],
  [
    "C5e: the report job saves with another input",
    (f: Files) => {
      reportStep(f, "save the shard times").with!["enableCrossOsArchive"] = true;
    },
    ".github/workflows/scheduled.yaml: C5e: a shard times cache step takes no input but path, key",
  ],
  [
    "C5e: next restores to another file",
    (f: Files) => {
      nextRestore(f).with!["path"] = `\${{ runner.temp }}/times.json`;
    },
    `.github/workflows/check.yaml: C5e: a shard times cache step's path is ${TABLE}`,
  ],
  [
    "C5e: the report job saves from another file",
    (f: Files) => {
      reportStep(f, "save the shard times").with!["path"] = "shard-times/table.json";
    },
    `.github/workflows/scheduled.yaml: C5e: a shard times cache step's path is ${TABLE}`,
  ],
] as const) {
  it(`${name} is named by its one error`, () => {
    const files = realFiles();
    plant(files);
    expect(lintCaches(text(files))).toEqual([error]);
  });
}
