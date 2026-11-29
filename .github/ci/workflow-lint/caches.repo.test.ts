import { readFileSync } from "node:fs";
import { Record as Rec } from "effect";
import { expect, it } from "vitest";
import { parse } from "yaml";
import { cacheFiles, lintCaches } from "./caches.ts";
import { type Parsed, step } from "./wiring.test-support.ts";

// Today's CI, serving both versions. Covers caches.ts. The caches: saved on main only, the shared
// setup never saves, and full-history checkouts are blobless. Turbo caches each package's typecheck since monorepo M8,
// so the typecheck job's buildinfo cache went with the job.
type Files = { workflows: Record<string, Parsed>; action: Parsed };

const realFiles = (): Files => {
  const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
  const files = cacheFiles(read);

  return {
    workflows: Rec.fromEntries(Rec.toEntries(files.workflows).map(([path, text]) => [path, parse(text)])),
    action: parse(files.action),
  };
};

const text = (files: Files) => ({
  workflows: Rec.fromEntries(Rec.toEntries(files.workflows).map(([path, w]) => [path, JSON.stringify(w)])),
  action: JSON.stringify(files.action),
});

const checkYaml = (files: Files) => files.workflows[".github/workflows/check.yaml"]!;

/** A cache save of some other folder, pushed into check.yaml's turbo job. */
const otherSave = (files: Files, condition?: string) =>
  checkYaml(files).jobs["turbo"]!.steps.push({
    uses: "actions/cache/save@v6",
    ...(condition === undefined ? {} : { if: condition }),
    with: { path: "node_modules", key: "other" },
  });

// The shared setup's steps, read as the one job of a workflow.
const setup = (files: Files) => ({ jobs: { setup: files.action.runs } });

it("C0: the checked-in workflows and setup pass the cache lint", () => {
  expect(lintCaches(text(realFiles()))).toEqual([]);
});

it("C0 state: the workflow that runs on main only uses the shared setup, which caches nothing", () => {
  const files = realFiles();
  const scheduled = files.workflows[".github/workflows/scheduled.yaml"];
  expect(scheduled?.["on"]).not.toHaveProperty("pull_request");
  expect(JSON.stringify(scheduled)).not.toContain('"cache":"pnpm"');
  expect(JSON.stringify(scheduled)).toContain('"uses":"./.github/actions/pnpm"');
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
    "C1: actions/cache in a pull request workflow, of any path but Stryker's incremental file",
    (f: Files) => {
      step(f.workflows[".github/workflows/mutation.yaml"]!, "stryker", "incremental").with!["path"] = "node_modules";
    },
    ".github/workflows/mutation.yaml: use actions/cache/restore, and actions/cache/save on main only",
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
        // SAFETY: scheduled.yaml's `jobs` key is a map of jobs, each with a `steps` list; the YAML parse leaves it untyped.
        f.workflows[".github/workflows/scheduled.yaml"]!["jobs"] as Record<string, { steps: unknown[] }>,
      );

      jobs[0]!.steps.push({ uses: "actions/setup-node@v7", with: { "node-version": "26.13.0", cache: "pnpm" } });
    },
    ".github/workflows/scheduled.yaml: setup-node's cache is a pnpm store cache; use .github/actions/pnpm",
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
        // SAFETY: the same scheduled.yaml `jobs` map as in the plant above, each job holding its `steps` list.
        f.workflows[".github/workflows/scheduled.yaml"]!["jobs"] as Record<string, { steps: unknown[] }>,
      );

      jobs[0]!.steps.push({ uses: "pnpm/action-setup@v6", with: { run_install: false, cache: true } });
    },
    ".github/workflows/scheduled.yaml: pnpm/action-setup's cache is a pnpm store cache; use .github/actions/pnpm",
  ],
  [
    "C1b: a main-only save of the pnpm store",
    (f: Files) => {
      const jobs = Rec.values(
        // SAFETY: scheduled.yaml's parsed `jobs` is a map of jobs with steps, as the two plants above also read it.
        f.workflows[".github/workflows/scheduled.yaml"]!["jobs"] as Record<string, { steps: unknown[] }>,
      );

      jobs[0]!.steps.push({
        uses: "actions/cache/save@v6",
        if: `\${{ github.ref == 'refs/heads/main' }}`,
        with: { path: "~/.local/share/pnpm/store", key: "store" },
      });
    },
    ".github/workflows/scheduled.yaml: a cache of the pnpm store did not pay; use .github/actions/pnpm",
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
      otherSave(f);
    },
    ".github/workflows/check.yaml: a cache save runs on main only, its if starting github.ref=='refs/heads/main'",
  ],
  [
    "C2: a save on every ref after a failure",
    (f: Files) => {
      otherSave(f, `\${{ always() }}`);
    },
    ".github/workflows/check.yaml: a cache save runs on main only, its if starting github.ref=='refs/heads/main'",
  ],
  // The turbo job's save is the one off main (monorepo M1): turbo's own folder, under the key its restore made, so a
  // second run of the same head replays every task. Plant: exempt every save in the turbo job, or every save of
  // turbo's folder.
  [
    "C2: the turbo job saves another folder on every ref",
    (f: Files) => {
      step(checkYaml(f), "turbo", "save the turbo cache").with!["path"] = "node_modules";
    },
    ".github/workflows/check.yaml: a cache save runs on main only, its if starting github.ref=='refs/heads/main'",
  ],
  [
    "C2: another job saves turbo's folder on every ref",
    (f: Files) => {
      checkYaml(f).jobs["ci-required"]!.steps.push(
        structuredClone(step(checkYaml(f), "turbo", "save the turbo cache")),
      );
    },
    ".github/workflows/check.yaml: a cache save runs on main only, its if starting github.ref=='refs/heads/main'",
  ],
  [
    "C2: the turbo job saves on every ref under a key of its own",
    (f: Files) => {
      step(checkYaml(f), "turbo", "save the turbo cache").with!["key"] = "turbo-fixed";
    },
    ".github/workflows/check.yaml: a cache save runs on main only, its if starting github.ref=='refs/heads/main'",
  ],
  [
    "C3: a full-history checkout with every blob",
    (f: Files) => {
      const steps = checkYaml(f).jobs["turbo"]!.steps;
      delete steps.find((s) => String(s["uses"]).startsWith("actions/checkout@"))!.with!["filter"];
    },
    "check.yaml: turbo's full-history checkout is blobless (filter: blob:none)",
  ],
] as const) {
  it(`${name} is named by its one error`, () => {
    const files = realFiles();
    plant(files);
    expect(lintCaches(text(files))).toEqual([error]);
  });
}
