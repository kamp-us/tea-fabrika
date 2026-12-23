import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";

import * as fc from "fast-check";
import { expect, it } from "vitest";

import { split } from "./split.ts";

// Covers split.ts on the real repo (ticket 3552, law W1; ticket 4115, law W2; ticket 4359, law W3; ticket 4539, law W4): the plan job's input is turbo's own dry
// run, which no made-up graph can stand in for. Each law runs turbo's dry run, which reads the workspace and starts no
// task. The files outside this package that decide their results are this package's turbo.json inputs.

const repo = join(import.meta.dirname, "..", "..");

/**
 * Turbo's dry run as JSON for these arguments, from the repo root, with `env` over this process's own. It asks only the
 * local cache: no law here reads a task's cache status, and asking the remote one took most of their time.
 */
const dry = (
  args: readonly string[],
  env: Readonly<Record<string, string>> = {},
): { tasks: { taskId: string; command: string; hash: string }[] } =>
  JSON.parse(
    execFileSync("pnpm", ["exec", "turbo", "run", ...args, "--cache=local:r", "--dry=json"], {
      cwd: repo,
      encoding: "utf8",
      maxBuffer: 1 << 28,
      env: { ...process.env, TURBO_TELEMETRY_DISABLED: "1", ...env },
    }),
  );

const NONE = "<NONEXISTENT>";

it("W1: on the real repo, split over `turbo run test --dry=json` covers every script task once, and no unit holds more than one task", () => {
  // Plant: make `test` depend on `typecheck` in kalfa/program/turbo.json, so its unit holds two tasks.
  const real = dry(["test"]);
  const scripts = real.tasks.filter((task) => task.command !== NONE).map((task) => task.taskId);
  // Every task weighs 1 and `most` is far above the units, so one job per unit shows each unit's size.
  const result = split(real, { most: 1000, perJob: 1, ignoreCache: true });

  expect(scripts.length).toBeGreaterThan(10);
  expect(result._tag, result._tag === "refused" ? result.error : "").toBe("split");

  if (result._tag === "split") {
    expect(result.jobs.flatMap((job) => [...job.tasks]).toSorted()).toEqual(scripts.toSorted());

    for (const job of result.jobs) {
      expect(job.tasks, `job ${job.job} holds one unit of one task`).toHaveLength(1);
    }
  }
});

// Why the merge queue plans none: .kalfa/decisions/4529-the-merge-queue-runs-only-the-plain-tests.md.
it("W2: check.yaml plans @kalfa/os's integration tests, in one test job, for a pull request alone, and only the fast-times label plans tasks the change does not reach", () => {
  // Plant: drop $INTEGRATION from either command; or give it to every event; or to `merge_group`; or drop `--affected`
  // from the unlabeled command; or give it to the labeled one; or add a third planning command that
  // gives `merge_group` the task by name, as an `elif` of its own or as a line that overwrites dry.json before split.ts.
  const workflow = readFileSync(join(repo, ".github", "workflows", "check.yaml"), "utf8");
  const [, labeled = "", other = ""] =
    /"\$FORCED" = true \]; then\s+pnpm exec turbo run (.+) --dry=json[^]*?\selse\s+pnpm exec turbo run (.+) --dry=json/.exec(
      workflow,
    ) ?? [];
  const [, only, task = ""] =
    /INTEGRATION: \$\{\{ github\.event_name == '(\w+)' && '(\S+)' \|\| '' \}\}/.exec(workflow) ??
    [];
  const plain = dry(["test"])
    .tasks.filter((each) => each.command !== NONE)
    .map((each) => each.taskId);

  // The two commands read below are all that plan: the step's script calls turbo twice, however it is spelled, and
  // split.ts reads two plans.
  const [, script = ""] = /id: split\n[^]*?run: \|-\n((?: {10}.*\n|\n)*)/.exec(workflow) ?? [];

  expect(script.match(/\bturbo\b/g), "the step's turbo calls").toHaveLength(2);
  expect(workflow.match(/split\.ts --dry/g), "the plans").toHaveLength(2);

  // The `fast-times` label lists every task; every other run, only those the change reaches.
  expect(labeled.split(" "), "the labeled command").not.toContain("--affected");
  expect(other.split(" "), "the unlabeled command").toContain("--affected");

  // The expression above gives every other event, the merge queue and a push included, the empty string.
  expect(only).toBe("pull_request");

  for (const [integration, wanted] of [
    [task, [...plain, "@kalfa/os#test:integration"]],
    ["", plain],
  ] as const) {
    for (const plan of [labeled, other]) {
      // The shell drops an empty word.
      const args = plan
        .replace("$INTEGRATION", integration)
        .split(" ")
        .filter((word) => word !== "");
      // Turbo cannot read a change from this base, so `--affected` counts every package as changed, in any checkout.
      const planned = split(dry(args, { TURBO_SCM_BASE: "0".repeat(40) }), {
        most: 8,
        perJob: 4,
        ignoreCache: true,
      });
      const ids = planned._tag === "split" ? planned.jobs.flatMap((job) => [...job.tasks]) : [];

      expect(ids.toSorted(), args.join(" ")).toEqual(wanted.toSorted());
    }
  }
});

it("W3: a pull request that reaches @kalfa/os runs its integration tests and the two halves of its plain tests in three test jobs, with the settings check.yaml passes", () => {
  // Plant: weigh a task turbo keeps no result of as 1; or set `cache` to true on `test:integration` in turbo.json. The
  // plan is pull request 4519's, whose one job held all four and ran out of time.
  const workflow = readFileSync(join(repo, ".github", "workflows", "check.yaml"), "utf8");
  const [, most, perJob] = /--most (\d+) --per-job (\d+)\n/.exec(workflow) ?? [];
  const planned = split(
    dry([
      "@kalfa/os#test",
      "@kalfa/os#test:integration",
      "@kampus/etc#test",
      "@kampus/fabrikalfa#test",
    ]),
    { most: Number(most), perJob: Number(perJob), ignoreCache: true },
  );
  const jobs = planned._tag === "split" ? planned.jobs.map((job) => job.tasks) : [];

  expect(jobs).toEqual([
    ["@kalfa/os#test:integration"],
    ["@kalfa/os#test:one", "@kampus/etc#test"],
    ["@kalfa/os#test:two", "@kampus/fabrikalfa#test"],
  ]);
});

it("W4: @kalfa/os's two test tasks prepare the installed versions, then run the same command, and every plain test file name is in exactly one of them", () => {
  // A file's part must follow from its name alone. Turbo's hash leaves out the base a run compares with, so the two
  // parts can come from runs that selected different files. Vitest's `--shard` cuts the selected list: a file could
  // be in part two of one run and part one of the other, and never run. The letter is the one
  // that made the two halves even by the file times of 23 December (ticket 4722). Plant: change it in one of the two patterns;
  // or drop what comes before `vitest`, which works out the installed versions outside every law's own time (ticket
  // 4476); or drop `transit` from one half in kalfa/os/turbo.json, so its hash leaves out the packages it uses.
  const { scripts }: { scripts: Record<string, string> } = JSON.parse(
    readFileSync(join(repo, "kalfa", "os", "package.json"), "utf8"),
  );
  const { tasks }: { tasks: Record<string, { dependsOn: string[] }> } = JSON.parse(
    readFileSync(join(repo, "kalfa", "os", "turbo.json"), "utf8"),
  );
  const part = (name: string) => {
    const [before = "", command = ""] = scripts[`test:${name}`]?.split(" && ") ?? [];
    const own = /--exclude '(\*\*\/\[[^']+)' /.exec(command)?.[1] ?? "";

    return {
      before,
      own,
      rest: command.replace(`--exclude '${own}' `, "").replace(`-${name}.json`, ""),
    };
  };
  const one = part("one");
  const two = part("two");

  expect(one.before).toBe("node src/build-host.ts");
  expect(two.before).toBe(
    `node -e "import('./src/InstalledVersions.test-support.ts').then(({ setup }) => setup())"`,
  );
  expect([tasks["test:one"]?.dependsOn, tasks["test:two"]?.dependsOn]).toEqual([
    ["transit"],
    ["transit"],
  ]);
  expect(one.rest).toBe(
    "vitest run --exclude '**/*.visual.test.*' --outputFile.json=.turbo/test-report",
  );
  expect(two.rest).toBe(one.rest);

  const stem = fc
    .string({ unit: "grapheme", minLength: 1, maxLength: 12 })
    .filter((name) => !/[/\\\n\r]/.test(name) && !name.startsWith("."));
  const letter = fc.constantFrom(
    ..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_",
  );
  const name = fc.oneof(
    stem,
    fc.tuple(letter, stem).map((both) => both.join("")),
  );

  fc.assert(
    fc.property(name, fc.constantFrom("src/", "src/deep/", ""), (file, folder) => {
      const path = `${folder}${file}.test.ts`;

      expect(
        [one, two].filter((each) => !matchesGlob(path, each.own)),
        path,
      ).toHaveLength(1);
    }),
    { seed: 4539, numRuns: 500 },
  );
});
