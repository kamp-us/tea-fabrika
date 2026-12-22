import { execFileSync } from "node:child_process";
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

const comparisonHash = (env: NodeJS.ProcessEnv) => {
  const { tasks }: { tasks: { task: string; hash: string }[] } = JSON.parse(
    execFileSync(
      join(root, "node_modules/.bin/turbo"),
      ["run", "test:integration:reuse", "--filter=@kalfa/git", "--dry=json", "--cache=local:r"],
      { cwd: root, encoding: "utf8", env: { ...full, ...env } },
    ),
  );
  const task = tasks.find(({ task }) => task === "test:integration:reuse");
  expect(task).toBeDefined();
  return task?.hash;
};

it("scenario: a different runtime or temporary directory cannot replay the Git comparison", () => {
  const inputs = { INTEGRATION_RUNTIME: "first", TMPDIR: "/tmp" };
  const original = comparisonHash(inputs);
  expect(comparisonHash({ ...inputs, INTEGRATION_RUNTIME: "second" })).not.toBe(original);
  expect(comparisonHash({ ...inputs, TMPDIR: "/tmp/." })).not.toBe(original);
});
