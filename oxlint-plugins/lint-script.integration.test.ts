// Today's tooling, serving both versions. The root `lint` script: `pnpm run --no-bail "/^lint:/"`,
// which runs every `lint:*` part of the root package.json and nothing else, all at once. With
// `FABRIKA_LINT_JOBS` set, as on a box with little memory, it runs at most that many parts at once and
// `lint:dead`, the heaviest part, alone after the rest. Each law copies the real `lint` script into a
// package of its own beside generated parts and runs it with the real pnpm, so it starts processes
// and is an integration file. The parts are generated: how each ends, how many there are, whether
// one is `lint:dead`, and the cap. Each law names the plants that turned it red; each plant was run
// once in a scratch copy of the tree and undone.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runsFor } from "@kampus/vitest";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

const LINT: string = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts.lint;

const home = mkdtempSync(join(tmpdir(), "lint-script-"));

afterAll(() => rmSync(home, { recursive: true, force: true }));

/** The environment with no cap in it, of ours or of pnpm's, and no settings of an outer pnpm run. */
const clean = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/^(?:npm|pnpm)_config_/i.test(key) && key !== "npm_lifecycle_event" && key !== "FABRIKA_LINT_JOBS",
    ),
  );

/** Runs the real `lint` script in a fresh package whose other scripts are `scripts`, under `cap`. */
const run = (scripts: Readonly<Record<string, string>>, cap?: string) => {
  const cwd = mkdtempSync(join(home, "run-"));

  for (const folder of ["started", "ended", "counts"]) {
    mkdirSync(join(cwd, folder));
  }

  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ name: "lint-script-law", private: true, scripts: { ...scripts, lint: LINT } }),
  );
  const env = cap === undefined ? clean() : { ...clean(), FABRIKA_LINT_JOBS: cap };
  const ran = spawnSync("pnpm", ["-s", "lint"], { cwd, env, encoding: "utf8" });

  return { cwd, status: ran.status, output: `${ran.stdout}${ran.stderr}` };
};

/**
 * A part that marks its start, writes how many parts run beside it (itself included) as it starts
 * and again as it ends, waits `tenths`, marks its end and exits `code`.
 */
const part = (id: string, tenths: number, code: number) =>
  [
    `touch started/${id}`,
    `echo $(( $(ls started | wc -l) - $(ls ended | wc -l) )) > counts/${id}.start`,
    `sleep 0.${tenths}`,
    `echo $(( $(ls started | wc -l) - $(ls ended | wc -l) )) > counts/${id}.end`,
    `touch ended/${id}`,
    `exit ${code}`,
  ].join("; ");

/** The most parts any part saw at once, and what `id` saw as it started and as it ended. */
const counts = (cwd: string) => {
  const read = (file: string) => Number(readFileSync(join(cwd, "counts", file), "utf8"));
  const files = readdirSync(join(cwd, "counts"));

  return {
    most: Math.max(0, ...files.map(read)),
    of: (id: string) => [read(`${id}.start`), read(`${id}.end`)],
  };
};

// More than the first law's six examples, which fast-check counts among `numRuns`.
const RUNS = runsFor({ fast: 8, full: 12 });

const cap = fc.option(fc.integer({ min: 1, max: 3 }), { nil: undefined });

describe("the root lint script", () => {
  // Plant: `... --no-bail "/^lint:/" || true` in the unset branch: a failed part exits 0, red.
  // Plant: `pnpm run "/^lint:/"` without `--no-bail`: a part after a failed one never ran, red.
  // Plant: `"/^lint:[a-m]/"` in the unset branch: `lint:n1` never ran, red.
  // Plant: `pnpm run lint:dead;` without `|| s=1` in the capped branch: a failed lint:dead exits 0, red.
  // Plant: drop the first `--if-present` from the capped branch: the pinned case of lint:dead alone exits 1, red.
  // Plant: drop the second `--if-present`: the pinned case with no lint:dead exits 1, red.
  it("runs every lint: part and nothing else, each to its end after another failed, and fails when any part failed, with a cap or without", () => {
    let drawn = 0;
    const seen = new Set<string>();

    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            code: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 9 })),
            tenths: fc.integer({ min: 0, max: 3 }),
          }),
          { minLength: 1, maxLength: 5 },
        ),
        fc.boolean(),
        cap,
        (parts, dead, jobs) => {
          drawn += 1;

          // Names from both ends of the alphabet, `lint:a0`, `lint:n1`, `lint:a2` and on, so two
          // parts already reach past a pattern narrower than `lint:`; the first part is `lint:dead`
          // when `dead` holds. `other` and `lintx` are no parts.
          const names = parts.map((_, i) =>
            dead && i === 0 ? "lint:dead" : `lint:${String.fromCharCode(97 + ((i * 13) % 26))}${i}`,
          );

          const failed = parts.some((p) => p.code !== 0);
          seen.add(`${jobs === undefined ? "no cap" : "a cap"}, ${failed ? "a part failed" : "every part passed"}`);

          if (dead && parts[0]!.code !== 0 && jobs !== undefined) {
            seen.add("a failed lint:dead under a cap");
          }

          const scripts = Object.fromEntries(parts.map((p, i) => [names[i]!, part(`${i}`, p.tenths, p.code)]));

          const result = run(
            { ...scripts, other: "touch started/other", lintx: "touch started/lintx" },
            jobs === undefined ? undefined : String(jobs),
          );

          expect(result.status === 0, result.output).toBe(!failed);

          for (const i of parts.keys()) {
            expect(existsSync(join(result.cwd, "ended", `${i}`)), `${names[i]} ran to its end`).toBe(true);
          }

          expect(existsSync(join(result.cwd, "started", "other"))).toBe(false);
          expect(existsSync(join(result.cwd, "started", "lintx"))).toBe(false);
        },
      ),
      // fast-check counts its examples among `numRuns`.
      {
        seed: 119120,
        numRuns: RUNS,
        examples: [
          [
            [
              { code: 2, tenths: 0 },
              { code: 0, tenths: 3 },
            ],
            false,
            undefined,
          ],
          [[{ code: 0, tenths: 1 }], false, undefined],
          [
            [
              { code: 3, tenths: 0 },
              { code: 0, tenths: 1 },
            ],
            true,
            2,
          ],
          [
            [
              { code: 0, tenths: 0 },
              { code: 0, tenths: 1 },
            ],
            true,
            1,
          ],
          // pinned: lint:dead alone under a cap. The capped run of the other parts matched no
          // script, and pnpm failed it as "Missing script" though every part passed (seen while
          // planting this law, before `--if-present`).
          [[{ code: 0, tenths: 0 }], true, 2],
          // pinned: no lint:dead under a cap. `pnpm run lint:dead` failed as "Missing script" though
          // every part passed (seen while planting this law, before its `--if-present`).
          [[{ code: 0, tenths: 0 }], false, 2],
        ],
      },
    );

    expect(drawn).toBe(RUNS);

    if (drawn === RUNS) {
      expect([...seen].sort()).toEqual(
        [
          "a cap, a part failed",
          "a cap, every part passed",
          "a failed lint:dead under a cap",
          "no cap, a part failed",
          "no cap, every part passed",
        ].sort(),
      );
    }
  });

  /** A part that marks its start, then waits up to `wait` seconds for all `count` parts to start. */
  const barrier = (i: number, count: number, wait: number) =>
    [
      `touch started/${i}`,
      `n=0`,
      `while [ "$(ls started | wc -l)" -lt ${count} ]; do n=$((n + 1)); [ $n -gt ${wait * 10} ] && exit 7; sleep 0.1; done`,
    ].join("; ");

  // Plant: drop `--workspace-concurrency=64` from the unset branch, so pnpm's own default (about one
  // part per core) holds: eight parts cannot all have started at once, red.
  // Plant: `--workspace-concurrency=64` in the capped branch too, so FABRIKA_LINT_JOBS is never
  // applied: a capped run had more parts at once than its cap, red.
  // Plant: `"/^lint:/"` in the capped branch, so lint:dead runs beside the other parts: lint:dead
  // saw another part running, red.
  it("runs every part at once with no FABRIKA_LINT_JOBS; with it, no more parts at once than it says, and lint:dead alone", () => {
    let drawn = 0;
    const seen = new Set<string>();

    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10 }), cap, (count, jobs) => {
        drawn += 1;

        if (jobs === undefined) {
          seen.add("no cap");

          const scripts = Object.fromEntries(
            Array.from({ length: count }, (_, i) => [`lint:p${i}`, barrier(i, count, 10)]),
          );

          const result = run(scripts);
          expect(result.status, `${count} parts did not all start at once: ${result.output}`).toBe(0);

          return;
        }

        seen.add(count > jobs ? "a cap below the count" : "a cap at or above the count");

        // lint:dead first, so pnpm, which starts parts in the order the package names them, would
        // start it at once beside the others.
        const scripts = {
          "lint:dead": part("dead", 3, 0),
          ...Object.fromEntries(Array.from({ length: count }, (_, i) => [`lint:p${i}`, part(`${i}`, 3, 0)])),
        };

        const result = run(scripts, String(jobs));
        expect(result.status, result.output).toBe(0);
        const seenAt = counts(result.cwd);
        expect(seenAt.most, `${count} parts and lint:dead under a cap of ${jobs}`).toBeLessThanOrEqual(jobs);
        expect(seenAt.of("dead"), "lint:dead ran beside another part").toEqual([1, 1]);
      }),
      // pnpm's own default runs about one part per core, four on a CI runner: eight parts with no cap
      // is past it, and so is eight under a cap of two.
      {
        seed: 119120,
        numRuns: RUNS,
        examples: [
          [8, undefined],
          [8, 2],
        ],
      },
    );

    expect(drawn).toBe(RUNS);

    if (drawn === RUNS) {
      expect(seen.has("no cap") && seen.has("a cap below the count")).toBe(true);
    }
  });

  // Plant: drop the `case` check: a cap of 0 runs every part with pnpm's default and exits 0, red.
  it("refuses a FABRIKA_LINT_JOBS that is not a whole number above 0, and runs no part", () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.constantFrom("0", "00", "-1", "abc", "2x", " 3", "1.5"), fc.stringMatching(/^[a-z-]{1,4}$/)),
        (jobs) => {
          const result = run({ "lint:a": "touch started/a" }, jobs);
          expect(result.status, result.output).not.toBe(0);
          expect(existsSync(join(result.cwd, "started", "a"))).toBe(false);
        },
      ),
      { seed: 119120, numRuns: RUNS, examples: [["0"], ["-1"]] },
    );
  });
});
