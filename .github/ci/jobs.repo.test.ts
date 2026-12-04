import { readFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "@effect/vitest";
import { expect } from "vitest";
import { parse } from "yaml";

// Today's CI, serving both versions. Covers the job graph of check.yaml, which actionlint and zizmor check for syntax,
// cycles and permissions but not for shape: the one required check needs every other job (CJ1), and the turbo job
// waits on one job only, which also holds the sev freeze (CJ2), and that freeze still fails a frozen run (CJ2b). The input is the one real file, so there is no class of
// inputs to draw; each plant is an edit to that file, named in the commit body.

const repo = join(import.meta.dirname, "..", "..");

type Step = {
  readonly name?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly "continue-on-error"?: unknown;
};

type Job = {
  readonly needs?: string | readonly string[];
  readonly if?: string;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly steps?: readonly Step[];
};

/** check.yaml's jobs, by name, as GitHub reads them. */
const jobs = (): Record<string, Job> =>
  parse(readFileSync(join(repo, ".github/workflows/check.yaml"), "utf8"))?.jobs ?? {};

/** A job's `needs`, as a list: GitHub takes one name or a list. */
const needsOf = (job: Job | undefined): string[] => [job?.needs ?? []].flat();

it("CJ1: ci-required needs every other job of check.yaml and runs even when one failed", () => {
  // Plant: drop `workflows` from ci-required's needs, add a job and leave it out, or remove `if: always()`.
  const all = jobs();
  const required = all["ci-required"];

  expect(required, "check.yaml has the ci-required job").toBeDefined();
  expect(new Set(needsOf(required))).toEqual(new Set(Object.keys(all).filter((name) => name !== "ci-required")));
  expect(required?.if).toBe("always()");
});

it("CJ2: turbo needs config alone, config needs nothing, and config's first step is the freeze check", () => {
  // Plant: put back a `freeze` job and `config: needs: [freeze]`, delete the `frozen?` step, or move it after the
  // checkout.
  const all = jobs();

  expect(needsOf(all["turbo"])).toEqual(["config"]);
  expect(needsOf(all["config"])).toEqual([]);
  expect(all["config"]?.steps?.[0]?.if ?? "").toContain("vars.FREEZE");
});

it("CJ2b: the freeze step still freezes: it fails while FREEZE is true, lets a sev fix through, and may read labels", () => {
  // Plant: drop config's pull-requests: read, delete `exit 1`, add `continue-on-error: true`, compare FREEZE with
  // anything but 'true', or drop the sev-fix exemption from the `if` or from the merge queue's label check.
  const config = jobs()["config"];
  const step = config?.steps?.[0];

  expect(config?.permissions?.["pull-requests"]).toBe("read");
  expect(step?.["continue-on-error"]).toBeUndefined();
  expect(step?.if ?? "").toContain("vars.FREEZE == 'true'");
  expect(step?.if ?? "").toContain("!contains(github.event.pull_request.labels.*.name, 'sev-fix')");
  expect(step?.run ?? "").toContain("grep -qx sev-fix");
  expect((step?.run ?? "").trim().endsWith("exit 1")).toBe(true);
});
