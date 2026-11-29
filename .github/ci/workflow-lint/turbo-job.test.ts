import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parse } from "yaml";
import { lintWorkflow as lint } from "../workflow-lint.ts";
import { env, fastTimesLabel, type Plant, rejects, step, stop, token, type Workflow } from "./wiring.test-support.ts";

// Today's CI, serving both versions. Covers turbo-job.ts, check.yaml's turbo job (monorepo M1, ticket 2497), and the
// three laws it is the one exception to: it ends with no stop step and
// holds a read-only token (it cancels nothing), its cache save is the one off main (C2, held in caches.test.ts, which reads the real files), and its upload is the one
// beside the record's and the reports (Q1). Each plant is given to every generated valid workflow alone
// (wiring.test-support.ts), so an unrelated error cannot mask it. Plants on turbo-job.ts are in the commit body.

const turbo = (w: Workflow) => w.jobs.turbo;

/** Turbo's steps as one plain list. */
const turboSteps = (w: Workflow) => w.jobs.turbo.steps;

const plants: Plant[] = [
  // TB1: where the job sits.
  [
    "no turbo job",
    (w) => {
      delete (w.jobs as Partial<Workflow["jobs"]>).turbo;
    },
  ],
  [
    "turbo waits on changes alone, so it cannot print select's choice",
    (w) => {
      turbo(w).needs = ["changes"];
    },
  ],
  [
    "turbo skips when select failed",
    (w) => {
      turbo(w).if = `\${{ success() }}`;
    },
  ],
  [
    "turbo cancels the run when it is red",
    (w) => {
      turboSteps(w).push(structuredClone(stop));
    },
  ],
  [
    "turbo keeps the workflow's actions: write token",
    (w) => {
      delete turbo(w).permissions;
    },
  ],
  [
    "turbo's token may write",
    (w) => {
      turbo(w).permissions = { contents: "read", actions: "write" };
    },
  ],
  // TB2: no remote cache, so no secret, no variable and no token.
  ...(
    [
      ["TURBO_TOKEN", `\${{ secrets.TURBO_TOKEN }}`],
      ["TURBO_API", `\${{ vars.TURBO_API }}`],
      ["TURBO_TEAM", `\${{ fromJSON(vars.CI_CONFIG || '{}').turbo_team }}`],
      ["GH_TOKEN", token],
    ] as const
  ).map(([name, value]): Plant => [
    `turbo reads ${name}`,
    (w) => {
      turbo(w).env[name] = value;
    },
  ]),
  [
    "the turbo step reads a secret",
    (w) => {
      step(w, "turbo", "turbo")["env"] = { TURBO_TOKEN: `\${{ secrets.TURBO_TOKEN }}` };
    },
  ],
  // TB3: fast depth, no telemetry, and the event's own base.
  [
    "turbo runs at full depth",
    (w) => {
      turbo(w).env["FABRIKA_TEST_DEPTH"] = "full";
    },
  ],
  [
    "the whole-repo measure runs at full depth",
    (w) => {
      step(w, "turbo", "whole-repo times")["env"] = { FABRIKA_TEST_DEPTH: "full" };
    },
  ],
  [
    "turbo sends telemetry",
    (w) => {
      delete turbo(w).env["TURBO_TELEMETRY_DISABLED"];
    },
  ],
  [
    "turbo's base is the head, so --affected picks nothing",
    (w) => {
      turbo(w).env["TURBO_SCM_BASE"] = `\${{ github.sha }}`;
    },
  ],
  [
    "turbo's base is left to its default, main",
    (w) => {
      delete turbo(w).env["TURBO_SCM_BASE"];
    },
  ],
  [
    "turbo checks out one commit, so --affected cannot diff",
    (w) => {
      step(w, "turbo", "checkout")["with"] = { "persist-credentials": false };
    },
  ],
  // TB4: the one affected run, with the frozen folders left out.
  ...(
    [
      ["drops --affected", (run: string) => run.replace(" --affected", "")],
      ["drops --summarize", (run: string) => run.replace(" --summarize", "")],
      ["drops a frozen folder's filter", (run: string) => run.replace(" --filter='!./apps/*'", "")],
      ["drops the lint task", (run: string) => run.replace(" lint", "")],
      ["adds --force", (run: string) => `${run} --force`],
      ["runs a positive filter, which joins the affected set", (run: string) => `${run} --filter=./next/*`],
    ] as const
  ).map(([what, edit]): Plant => [
    `the turbo step ${what}`,
    (w) => {
      const found = step(w, "turbo", "turbo");
      found["run"] = edit(String(found["run"]));
    },
  ]),
  [
    "a second step runs turbo's tasks without the label",
    (w) => {
      turboSteps(w).splice(5, 0, { name: "again", run: "pnpm exec turbo run test --force" });
    },
  ],
  // TB5: turbo's local cache, keyed on the commit, restored before the run and saved after it.
  [
    "the cache is keyed on the run, so a rerun of the same head misses it",
    (w) => {
      step(w, "turbo", "restore the turbo cache")["with"] = {
        path: ".turbo/cache",
        key: `turbo-\${{ runner.os }}-\${{ github.run_id }}`,
        "restore-keys": `turbo-\${{ runner.os }}-`,
      };
    },
  ],
  [
    "the cache keeps another folder",
    (w) => {
      step(w, "turbo", "restore the turbo cache")["with"] = {
        path: "node_modules",
        key: `turbo-\${{ runner.os }}-\${{ github.sha }}`,
        "restore-keys": `turbo-\${{ runner.os }}-`,
      };
    },
  ],
  [
    "the cache save keeps another folder off main",
    (w) => {
      step(w, "turbo", "save the turbo cache")["with"] = {
        path: "node_modules",
        key: `\${{ steps.turbo-cache.outputs.cache-primary-key }}`,
      };
    },
  ],
  [
    "the cache is saved under another key than the one restored",
    (w) => {
      step(w, "turbo", "save the turbo cache")["with"] = { path: ".turbo/cache", key: "turbo-fixed" };
    },
  ],
  [
    "the cache is saved before the run",
    (w) => {
      const list = turboSteps(w);
      const save = list.findIndex((s) => s["name"] === "save the turbo cache");
      const [moved] = list.splice(save, 1);
      list.splice(3, 0, moved!);
    },
  ],
  [
    "the cache is restored after the run",
    (w) => {
      const list = turboSteps(w);
      const restore = list.findIndex((s) => s["name"] === "restore the turbo cache");
      const [moved] = list.splice(restore, 1);
      list.splice(list.findIndex((s) => s["name"] === "turbo") + 1, 0, moved!);
    },
  ],
  [
    "the cache is saved only when the run passed",
    (w) => {
      step(w, "turbo", "save the turbo cache")["if"] = `\${{ success() }}`;
    },
  ],
  // TB6: the whole-repo measure runs only with the label.
  [
    "the whole-repo measure runs on every pull request",
    (w) => {
      delete step(w, "turbo", "whole-repo times")["if"];
    },
  ],
  [
    "the whole-repo measure runs on another label",
    (w) => {
      step(w, "turbo", "whole-repo times")["if"] = fastTimesLabel.replace("fast-times", "visual");
    },
  ],
  [
    "the whole-repo measure leaves out the root next project",
    (w) => {
      const found = step(w, "turbo", "whole-repo times");
      found["run"] = String(found["run"]).split("\n").slice(0, 2).join("\n");
    },
  ],
  // TB7: the tables, the selection beside the old one, and the one upload.
  [
    "no fast-times table",
    (w) => {
      turboSteps(w).splice(
        turboSteps(w).findIndex((s) => s["name"] === "fast times"),
        1,
      );
    },
  ],
  [
    "the fast-times table skips when a task failed",
    (w) => {
      step(w, "turbo", "fast times")["if"] = `\${{ success() }}`;
    },
  ],
  [
    "the selection step prints no turbo query",
    (w) => {
      const found = step(w, "turbo", "selection beside the old one");
      found["run"] = String(found["run"]).replace("  pnpm exec turbo query affected --packages\n", "");
    },
  ],
  [
    "the selection step leaves out select's choice",
    (w) => {
      step(w, "turbo", "selection beside the old one")["env"] = { CHANGES: `\${{ toJSON(needs.changes.outputs) }}` };
    },
  ],
  [
    "the upload takes a record's name, which matched would trust",
    (w) => {
      const found = step(w, "turbo", "upload the fast times");
      found["with"] = { ...(found["with"] as object), name: `tested-\${{ github.sha }}` };
    },
  ],
  [
    "a second upload in turbo",
    (w) => {
      turboSteps(w).push({
        name: "more",
        uses: "actions/upload-artifact@v7",
        with: { name: "more", path: `\${{ runner.temp }}/more` },
      });
    },
  ],
  // TB8 (monorepo M4): the root's uncached check task, the whole-repo tests, runs on every run and fails the job.
  [
    "no check step",
    (w) => {
      turboSteps(w).splice(
        turboSteps(w).findIndex((s) => s["name"] === "check"),
        1,
      );
    },
  ],
  [
    "the check step runs only what the change affects, so a kalfa change skips the whole-repo tests",
    (w) => {
      const found = step(w, "turbo", "check");
      found["run"] = `${String(found["run"])} --affected`;
    },
  ],
  [
    "the check step skips when the affected run failed",
    (w) => {
      delete step(w, "turbo", "check")["if"];
    },
  ],
  [
    "a red check step leaves the job green",
    (w) => {
      step(w, "turbo", "check")["continue-on-error"] = true;
    },
  ],
  [
    "the check step runs the package tests in its place",
    (w) => {
      step(w, "turbo", "check")["run"] = "pnpm exec turbo run test --summarize";
    },
  ],
];

rejects(plants);

const rootJson = (file: string) => JSON.parse(readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8"));

it("TB8 scenario: the root turbo.json's check task is the root's own, uncached, and the root check script runs the tooling project and the next project, which holds only the whole-repo exam readers", () => {
  const task = rootJson("turbo.json").tasks["//#check"];
  expect(task?.cache).toBe(false);
  expect(rootJson("package.json").scripts?.check).toBe("vitest run --project tooling --project next");
});

it("TB scenario: the checked-in check.yaml has the turbo job, which ci-required needs and lint accepts, and refuses it once not required, at full depth or deleted", () => {
  const real = (): Workflow => parse(readFileSync(new URL("../../workflows/check.yaml", import.meta.url), "utf8"));
  const clean = real();
  expect(Object.keys(clean.jobs)).toContain("turbo");
  expect(clean.jobs["ci-required"].needs).toContain("turbo");
  expect(lint(JSON.stringify(clean))).toEqual([]);
  // The step's base is the same expression every other job reads the event's base by.
  expect(clean.jobs.turbo.env["TURBO_SCM_BASE"]).toBe(env.BASE);

  for (const mutate of [
    (w: Workflow) => {
      w.jobs["ci-required"].needs = w.jobs["ci-required"].needs.filter((name) => name !== "turbo");
    },
    (w: Workflow) => {
      w.jobs.turbo.env["FABRIKA_TEST_DEPTH"] = "full";
    },
    (w: Workflow) => {
      delete (w.jobs as Partial<Workflow["jobs"]>).turbo;
    },
  ]) {
    const broken = real();
    mutate(broken);
    expect(lint(JSON.stringify(broken))).not.toEqual([]);
  }
});
