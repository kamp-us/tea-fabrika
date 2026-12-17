import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";

// A real Vitest run through the base, on one planted failing test, with GITHUB_ACTIONS in each class. Exactly the
// value "true" turns on Vitest's GitHub reporter: one `::error` line titled with the test's full name, and Vitest's
// table in the job summary. Every run fails and writes the JSON report. The laws compare parsed records and never
// print the child's output: a printed `::error` line would become a real annotation on the job running these laws.
// Plants are in the commit body.

const PACKAGE = join(import.meta.dirname, "..", "..");

const VITEST = join(PACKAGE, "node_modules", ".bin", "vitest");

const CONFIG = join(import.meta.dirname, "fixtures", "vitest.reporters.config.ts");

const FIXTURE = "planted-failure.fixture.ts";

/** The fixture's suite and test names. */
const SUITE = "planted 100%: a failure, on purpose";

const TEST = "fails: names itself, always";

/** The fixture test's full name, as Vitest's GitHub reporter writes it: the file from the package's folder, its suite, its name. */
const FULL_NAME = `src/vitest/fixtures/${FIXTURE} > ${SUITE} > ${TEST}`;

/** One workflow command the child printed, its properties decoded as GitHub decodes them. */
interface Command {
  readonly command: string;
  readonly properties: Readonly<Record<string, string>>;
}

/** GitHub's decoding of a workflow command's property value, the reverse of the escaping Vitest does. */
const decodeProperty = (value: string): string =>
  value
    .replaceAll("%0D", "\r")
    .replaceAll("%0A", "\n")
    .replaceAll("%3A", ":")
    .replaceAll("%2C", ",")
    .replaceAll("%25", "%");

/** Every line of `stdout` that GitHub reads as a workflow command: it starts with `::`. */
const commands = (stdout: string): ReadonlyArray<Command> =>
  stdout
    .split("\n")
    .filter((line) => line.startsWith("::"))
    .map((line) => {
      const [, command = "", properties = ""] = /^::(\w*)(?: ([^:]*))?::/.exec(line) ?? [];

      return {
        command,
        properties: Object.fromEntries(
          properties
            .split(",")
            .filter((pair) => pair.length > 0)
            .map((pair) => {
              const at = pair.indexOf("=");

              return [pair.slice(0, at), decodeProperty(pair.slice(at + 1))];
            }),
        ),
      };
    });

/** The part of Vitest's JSON report the laws read. */
const Report = Schema.Struct({
  testResults: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      assertionResults: Schema.Array(
        Schema.Struct({
          ancestorTitles: Schema.Array(Schema.String),
          title: Schema.String,
          status: Schema.String,
        }),
      ),
    }),
  ),
});

/** What one child run left: its exit code, its workflow commands, its JSON report and its job summary, if any. */
interface Ran {
  readonly code: number;
  readonly commands: ReadonlyArray<Command>;
  readonly report: typeof Report.Type | undefined;
  readonly summary: string | undefined;
}

/** Runs the fixture through the base with GITHUB_ACTIONS set to `value`, or unset, in a temp folder of its own. */
const runWith = async (value: string | undefined): Promise<Ran> => {
  const temp = mkdtempSync(join(tmpdir(), "rp-"));
  const reportPath = join(temp, "report.json");
  const summaryPath = join(temp, "summary.md");
  const env: NodeJS.ProcessEnv = { ...process.env, GITHUB_STEP_SUMMARY: summaryPath };

  if (value === undefined) {
    delete env.GITHUB_ACTIONS;
  } else {
    env.GITHUB_ACTIONS = value;
  }

  try {
    const { code, stdout } = await new Promise<{ code: number; stdout: string }>((resolve) => {
      execFile(
        VITEST,
        ["run", "--config", CONFIG, `--outputFile.json=${reportPath}`],
        { cwd: PACKAGE, env },
        (error, stdout) => {
          resolve({ code: typeof error?.code === "number" ? error.code : 0, stdout });
        },
      );
    });

    return {
      code,
      commands: commands(stdout),
      report: existsSync(reportPath)
        ? Schema.decodeUnknownSync(Report)(JSON.parse(readFileSync(reportPath, "utf8")))
        : undefined,
      summary: existsSync(summaryPath) ? readFileSync(summaryPath, "utf8") : undefined,
    };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
};

/** The report's verdict on each test: whether it is the fixture's file, the test's names and its status. */
const verdicts = (report: typeof Report.Type | undefined) =>
  report?.testResults.flatMap((file) =>
    file.assertionResults.map((test) => ({
      file: file.name.endsWith(FIXTURE),
      names: [...test.ancestorTitles, test.title],
      status: test.status,
    })),
  );

it("R1: with GITHUB_ACTIONS=true, a failing test through the base gives one ::error line titled with its full name, Vitest's job summary and the JSON report", async () => {
  const ran = await runWith("true");

  expect(ran.code).not.toBe(0);
  expect(
    ran.commands.map(({ command, properties }) => ({
      command,
      title: properties.title,
      file: properties.file?.endsWith(FIXTURE),
    })),
  ).toEqual([{ command: "error", title: FULL_NAME, file: true }]);
  // Vitest's table holds counts and no test names, so the law checks only that the job summary was written.
  expect(ran.summary?.length ?? 0).toBeGreaterThan(0);
  expect(verdicts(ran.report)).toEqual([{ file: true, names: [SUITE, TEST], status: "failed" }]);
});

/**
 * Every other class of GITHUB_ACTIONS: unset, empty, "false", "1" (truthy to a shell) and "TRUE" (passes a check that
 * ignores case). Five values, each a real Vitest run of 2 to 4 s, so all of them run, not a draw.
 */
const OTHERS = [
  { name: "unset", value: undefined },
  { name: "empty", value: "" },
  { name: "false", value: "false" },
  { name: "1", value: "1" },
  { name: "TRUE", value: "TRUE" },
] as const;

it.for(OTHERS)(
  "R2: with GITHUB_ACTIONS $name, a failing test through the base prints no workflow command and no job summary, and still fails with the JSON report",
  async ({ value }) => {
    const ran = await runWith(value);

    expect(ran.code).not.toBe(0);
    expect(ran.commands).toEqual([]);
    expect(ran.summary).toBeUndefined();
    expect(verdicts(ran.report)).toEqual([{ file: true, names: [SUITE, TEST], status: "failed" }]);
  },
);
