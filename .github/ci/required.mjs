// Today's CI for both versions. The `ci-required` job's verdict: did every job in check.yaml pass? GitHub's ruleset
// for main requires this one check. No installed dependencies and no type stripping, so the job runs on the runner's
// own Node with no setup or install.
//
// The same shape as phoenix's ci-required (packages/fabrika-cli/src/ci/required.ts there): a pure judge and a thin
// main. check.yaml's jobs (config, plan, tests, checks, times, workflows and release) run on every event, so no job may skip.
//
// Edge cases, each a law in required.test.ts:
// 1. Every job `success`: passes.
// 2. A required job absent from `needs`: fails.
// 3. `skipped`, `failure`, `cancelled`, an empty or unknown result, of any job: fails.
// 4. `needs` that is not an object, or JSON that does not parse: fails.
// 5. A `cancelled` job's line says why it may read so: a newer push to the same pull request cancels the run.
import { fileURLToPath } from "node:url";

/**
 * The jobs that must be in `needs` and end `success`: config validates the CI config file and resolves the jobs'
 * numbers, plan splits the tests, tests run every package's tasks a change reaches, checks run the typecheck and the
 * root's checks, and times keep the split's times.
 */
export const required = /** @type {const} */ (["config", "plan", "tests", "checks", "times"]);

/** @typedef {{ pass: boolean, lines: string[] }} Verdict */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isMap = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** @param {unknown} job @param {string} key */
const field = (job, key) => (isMap(job) ? job[key] : undefined);

/**
 * One line per job and a verdict, from `toJSON(needs)` already parsed.
 * @param {unknown} needs
 * @returns {Verdict}
 */
export const judge = (needs) => {
  if (!isMap(needs) || Object.keys(needs).length === 0) {
    return { pass: false, lines: ["needs: unreadable, so nothing can pass"] };
  }

  const absent = required.filter((name) => !(name in needs));
  const lines = absent.map((name) => `${name}: not in needs, fail`);
  let pass = absent.length === 0;

  for (const [name, job] of Object.entries(needs)) {
    const result = field(job, "result");
    const ok = result === "success";
    const shown = typeof result === "string" && result !== "" ? result : "no result";
    const note = result === "cancelled" ? " (a newer push, or a person stopped the run)" : "";

    lines.push(`${name}: ${shown}${note}, ${ok ? "pass" : "fail"}`);
    pass &&= ok;
  }

  return { pass, lines };
};

/** @param {string | undefined} text */
const parse = (text) => {
  try {
    return JSON.parse(text ?? "");
  } catch {
    return null;
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const verdict = judge(parse(process.env["NEEDS"]));

  for (const line of verdict.lines) {
    console.log(line);
  }

  console.log(verdict.pass ? "ci-required: pass" : "ci-required: fail");
  process.exitCode = verdict.pass ? 0 : 1;
}
