import { execFileSync } from "node:child_process";
import { globSync } from "node:fs";
import { join, relative } from "node:path";

import { expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const git = join(root, "kalfa/git");
const full = {
  ...process.env,
  FABRIKA_TEST_DEPTH: "full",
  KALFA_QUALITY_VITEST_DEPTH: "full",
};

const files = (event: string, remainder = "", hash = "from-turbo") => {
  const result: { file: string }[] = JSON.parse(
    execFileSync(
      join(git, "node_modules/.bin/vitest"),
      ["list", "--config", "vitest.integration.config.ts", "--filesOnly", "--json"],
      {
        cwd: git,
        encoding: "utf8",
        env: {
          ...full,
          npm_lifecycle_event: event,
          INTEGRATION_REMAINDER: remainder,
          TURBO_HASH: hash,
        },
      },
    ),
  );
  return result.map(({ file }) => relative(git, file)).toSorted();
};

it("scenario: Git splits off only its repository comparison and a hand run keeps every file", () => {
  const all = files("test:integration");
  const comparison = files("test:integration:reuse");
  const fresh = files("test:integration", "1");
  expect(comparison).toEqual(["src/ProcessRepository.integration.test.ts"]);
  expect([...fresh, ...comparison].toSorted()).toEqual(all);
  expect(files("test:integration", "1", "")).toEqual(all);
});

const comparisonTask = (env: NodeJS.ProcessEnv = {}) => {
  const { tasks }: { tasks: { task: string; hash: string; inputs: Record<string, string> }[] } =
    JSON.parse(
      execFileSync(
        join(root, "node_modules/.bin/turbo"),
        ["run", "test:integration:reuse", "--filter=@kalfa/git", "--dry=json", "--cache=local:r"],
        { cwd: root, encoding: "utf8", env: { ...full, ...env } },
      ),
    );
  const task = tasks.find(({ task }) => task === "test:integration:reuse");
  if (!task) throw new Error("Turbo did not select the Git comparison");
  return task;
};

it("scenario: a different runtime or temporary directory cannot replay the Git comparison", () => {
  const inputs = { INTEGRATION_RUNTIME: "first", TMPDIR: "/tmp" };
  const original = comparisonTask(inputs).hash;
  expect(comparisonTask({ ...inputs, INTEGRATION_RUNTIME: "second" }).hash).not.toBe(original);
  expect(comparisonTask({ ...inputs, TMPDIR: "/tmp/." }).hash).not.toBe(original);
});

it("scenario: Turbo hashes the root inputs of the Git comparison", () => {
  const { inputs } = comparisonTask();
  for (const path of [
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "turbo.json",
    ".github/actions/pnpm/action.yml",
    ".github/workflows/scheduled.yaml",
    ...globSync(["patches/**/*.patch", "tsconfig*.json"], { cwd: root }),
  ]) {
    expect(inputs[relative(git, join(root, path))], path).toBeDefined();
  }
});
