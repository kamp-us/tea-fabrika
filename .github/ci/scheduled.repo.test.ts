import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parse } from "yaml";
import * as scheduled from "./scheduled.mjs";

// The report step's env is the only way the test step's limit reaches `scheduled.mjs`. No other
// test reads the workflow, so a rename on one side alone turned no check red (`LIMIT_TOOLING` fell
// out of the workflow that way). The law reads the workflow as it is.

type Step = { readonly name?: string; readonly env?: Record<string, string>; readonly "timeout-minutes"?: unknown };

const workflow = parse(readFileSync(new URL("../workflows/scheduled.yaml", import.meta.url), "utf8")) as {
  readonly jobs: Record<string, { readonly steps?: readonly Step[] }>;
};

const step = (job: string, name: string): Step => {
  const found = workflow.jobs[job]?.steps?.find((candidate) => candidate.name === name);

  if (found === undefined) {
    throw new Error(`scheduled.yaml has no step "${name}" in job "${job}"`);
  }

  return found;
};

/** The config output a `timeout-minutes` line reads, from `${{ fromJSON(needs.config.outputs.<name>) }}`. */
const outputOf = (line: unknown): string | null =>
  /^\$\{\{\s*fromJSON\((needs\.config\.outputs\.[a-z_]+)\)\s*\}\}$/.exec(String(line))?.[1] ?? null;

it("the report step's env holds the test step's limit, under the name scheduled.mjs reads", () => {
  const report = step("report", "report").env ?? {};
  const limit = outputOf(step("tests", "turbo")["timeout-minutes"]);

  expect(limit).not.toBeNull();
  expect(report[scheduled.LIMIT]).toBe(`\${{ ${limit} }}`);
});

it("the report step's env holds no other limit", () => {
  const names = Object.keys(step("report", "report").env ?? {}).filter((name) => /LIMIT|TIMEOUT|MINUTES/.test(name));

  expect(names).toEqual([scheduled.LIMIT]);
});
