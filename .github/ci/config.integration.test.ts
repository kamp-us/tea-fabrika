import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it, onTestFinished } from "vitest";

const SCRIPT = fileURLToPath(new URL("./config.mjs", import.meta.url));
const MARKER = "synthetic-opaque";
const VALID_LEGACY = '{"turbo_test_concurrency":2,"turbo_team":"legacy-marker"}';
const INVALID_LEGACY = '{"retired_switch":54321}';

const runScript = (
  input: string | null | undefined,
  args: "none" | "one" | "extra",
  legacy: string,
  githubFiles: boolean,
) => {
  const files = mkdtempSync(join(tmpdir(), "config-"));
  onTestFinished(() => rmSync(files, { recursive: true, force: true }));
  const file = join(files, `${MARKER}.json`);
  const output = join(files, "output");
  const summary = join(files, "summary");
  if (input !== undefined && input !== null) {
    writeFileSync(file, input);
  }

  const env: Record<string, string> = { CI_CONFIG: legacy };
  if (githubFiles) {
    env["GITHUB_OUTPUT"] = output;
    env["GITHUB_STEP_SUMMARY"] = summary;
  }

  const path = input === null ? files : file;
  const paths = args === "none" ? [] : args === "extra" ? [path, MARKER] : [path];
  const done = spawnSync(process.execPath, [SCRIPT, ...paths], { env, encoding: "utf8" });
  return {
    status: done.status,
    stdout: done.stdout,
    stderr: done.stderr,
    output: existsSync(output) ? readFileSync(output, "utf8") : undefined,
    summary: existsSync(summary) ? readFileSync(summary, "utf8") : undefined,
  };
};

const successFiles = (concurrency: 1 | 2) => {
  const numbers = [
    ["turbo_timeout_minutes", 90],
    ["turbo_run_timeout_minutes", 30],
    ["scheduled_timeout_minutes", 120],
    ["scheduled_run_timeout_minutes", 90],
    ["turbo_times_timeout_minutes", 60],
    ["turbo_tables_timeout_minutes", 2],
    ["turbo_test_concurrency", concurrency],
    ["turbo_test_max_workers", 2],
    ["turbo_test_jobs", 8],
    ["turbo_test_job_seconds", 240],
    ["turbo_test_job_concurrency", 1],
    ["turbo_test_job_max_workers", 4],
    ["fast_times_retention_days", 90],
  ] as const;
  return {
    output: numbers.map(([key, value]) => `${key}=${value}\n`).join(""),
    summary: [
      "### CI config, resolved",
      "",
      "| key | value | from |",
      "| --- | --- | --- |",
      ...numbers.map(
        ([key, value]) =>
          `| ${key} | ${value} | ${key === "turbo_test_concurrency" && concurrency === 1 ? "file" : "default"} |`,
      ),
      "| turbo_api | unset | default |",
      concurrency === 1
        ? "| turbo_team | synthetic-team | file |"
        : "| turbo_team | unset | default |",
      "",
    ].join("\n"),
  };
};

it.each([
  ["explicit defaults", "{}", 2, INVALID_LEGACY, true],
  [
    "file overrides",
    '{"turbo_test_concurrency":1,"turbo_team":"synthetic-team"}',
    1,
    VALID_LEGACY,
    true,
  ],
  ["no GitHub file paths", "{}", 2, INVALID_LEGACY, false],
] as const)(
  "C7 scenario: config.mjs routes %s from the explicit file only",
  (_name, input, concurrency, legacy, githubFiles) => {
    expect(runScript(input, "one", legacy, githubFiles)).toEqual({
      status: 0,
      stdout: "config: resolved\n",
      stderr: "",
      ...(githubFiles ? successFiles(concurrency) : { output: undefined, summary: undefined }),
    });
  },
);

const ARGUMENT = "Pass exactly one CI config file path.";
const READ = "Could not read the CI config file.";
const BLANK = "CI config file is blank; use {} for defaults.";
const JSON_OBJECT = "CI config is not a JSON object; use {} for defaults";

it.each([
  ["no argument", "{}", "none", ARGUMENT, true],
  ["an extra argument", "{}", "extra", ARGUMENT, true],
  ["a missing path", undefined, "one", READ, true],
  ["a directory", null, "one", READ, true],
  ["whitespace", " \t\n", "one", BLANK, true],
  ["an empty file", "", "one", BLANK, true],
  ["malformed JSON", `{"turbo_team":"${MARKER}"`, "one", JSON_OBJECT, true],
  ["non-object JSON", `["${MARKER}"]`, "one", JSON_OBJECT, true],
  [
    "a wrong number",
    `{"turbo_test_concurrency":"${MARKER}"}`,
    "one",
    'CI config holds "turbo_test_concurrency" that is no whole number from 1; leave it out for its default',
    true,
  ],
  [
    "a wrong URL",
    `{"turbo_api":"https://user:${MARKER}@example.invalid"}`,
    "one",
    'CI config holds "turbo_api" that is not an https URL of a lowercase host and a plain path alone',
    true,
  ],
  [
    "a broken relation",
    '{"turbo_test_concurrency":54321}',
    "one",
    "CI config breaks turbo_test_concurrency * turbo_test_max_workers <= 4",
    true,
  ],
  [
    "an unknown key",
    '{"turbo_test_concurrency":1,"retired_switch":54321}',
    "one",
    'CI config holds 1 unknown key: "retired_switch". Remove unknown keys, or declare a supported key in defaults or optional in .github/ci/config-value.mjs.',
    true,
  ],
  ["no GitHub file paths", undefined, "one", READ, false],
] as const)(
  "C7 scenario: config.mjs refuses %s without writing outputs or using the legacy environment",
  (_name, input, args, error, githubFiles) => {
    expect(runScript(input, args, VALID_LEGACY, githubFiles)).toEqual({
      status: 1,
      stdout: "",
      stderr: `::error title=CI config::${error}\n`,
      output: undefined,
      summary: githubFiles ? `### CI config, refused\n\n${error}\n` : undefined,
    });
  },
);
