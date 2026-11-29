// Today's CI, serving both versions. check.yaml's turbo job (monorepo M1, ticket 2497): Turborepo runs each affected
// non-frozen package's test, lint and typecheck, beside the old jobs, at fast depth, on turbo's local cache alone, and
// tables their times. It also runs the root's uncached `check` task, the whole-repo tests (monorepo M4). It is required (ci-required needs it, and required.mjs never lets it skip), since the next job no
// longer runs the package tests it runs. It never cancels the run, and it holds no secret, variable or token, since no
// remote cache is set up. The three laws it is the exception to name it: fail-fast.ts (no stop step, a read-only
// token), caches.ts (its save is the one off main) and record.ts (its upload).
import { Predicate } from "effect";
import { allSteps, cancels, compact, env, map, type Rule, uses } from "./shared.ts";

export const TURBO = "turbo";

/** The frozen folders of today's version, which no turbo run in CI picks. A negative filter only takes away. */
const FROZEN = "--filter='!./packages/*' --filter='!./programs/*' --filter='!./apps/*'";

/**
 * Each package's test run writes its JSON report where the fast-times step reads it and turbo caches it with the task
 * (turbo.json's test outputs). The flags go to vitest from here, once, not from each package's config or script.
 */
export const REPORT = "-- --maxWorkers=2 --reporter=default --reporter=json --outputFile.json=.turbo/test-report.json";

/**
 * Two packages' tests at once, each on two vitest workers: the runner's four cores, never more. Turbo's default of ten
 * tasks, each with vitest's own worker count, starved a law of @kalfa/diagnostics that takes 10 s alone past its 60 s
 * limit (monorepo M3).
 */
export const TEST_CONCURRENCY = "--concurrency=2";

/**
 * The job's one affected run: every task of each package its change reaches, and a run summary for the tables. The tests
 * run on their own, since turbo hands the flags after `--` to every task it runs.
 */
export const TURBO_RUN = [
  `pnpm exec turbo run test --affected --summarize ${TEST_CONCURRENCY} ${FROZEN} ${REPORT}`,
  `pnpm exec turbo run lint typecheck --affected --summarize ${FROZEN}`,
].join("\n");

/** The root's uncached `check` task (monorepo M4): the whole-repo tests, on every run, whatever the affected run picked. */
export const CHECK_RUN = "pnpm exec turbo run check --summarize";

/** The whole repo once, on the `fast-times` label: each package's typecheck and tests, forced, and the root's next project. */
const WHOLE_REPO = [
  `pnpm exec turbo run typecheck --force --summarize ${FROZEN}`,
  `pnpm exec turbo run test --force --summarize ${TEST_CONCURRENCY} ${FROZEN} ${REPORT}`,
  'pnpm exec vitest run --project next --reporter=default --reporter=json --outputFile.json="$RUNNER_TEMP/next.json"',
].join("\n");

const LABEL = "contains(github.event.pull_request.labels.*.name, 'fast-times')";

const TABLES =
  'node .github/ci/fast-times.ts --out "$RUNNER_TEMP/fast-times" --files "$RUNNER_TEMP/next.json" --files \'**/.turbo/test-report.json\'';

const QUERY = "pnpm exec turbo query affected --packages";

const SELECTION_ENV = {
  CHANGES: `\${{ toJSON(needs.changes.outputs) }}`,
  SELECT: `\${{ toJSON(needs.select.outputs) }}`,
};

/** Turbo's local cache: its folder, keyed on the run's commit, so a second run of the same head replays every task. */
const CACHE = ".turbo/cache";

const KEY = `turbo-\${{ runner.os }}-\${{ github.sha }}`;

const PREFIX = `turbo-\${{ runner.os }}-`;

const SAVED = `\${{ steps.turbo-cache.outputs.cache-primary-key }}`;

const SAVE_IF = "!cancelled()&&steps.turbo-cache.outputs.cache-hit!='true'";

/** The turbo job's one cache save, the one save in check.yaml that runs off main (C2). */
export const isTurboSave = (step: Record<string, unknown>) =>
  uses(step, "actions/cache/save") &&
  compact(step["if"]) === SAVE_IF &&
  JSON.stringify(step["with"]) === JSON.stringify({ path: CACHE, key: SAVED });

/** The turbo job's one upload, the tables and run summaries, beside the record's and the reports (Q1). */
export const TURBO_UPLOAD = {
  name: `fast-times-\${{ github.run_attempt }}`,
  path: `\${{ runner.temp }}/fast-times`,
  "if-no-files-found": "warn",
  "retention-days": 90,
};

export const isTurboUpload = (step: Record<string, unknown>) =>
  uses(step, "actions/upload-artifact") &&
  compact(step["if"]) === "!cancelled()" &&
  JSON.stringify(step["with"]) === JSON.stringify(TURBO_UPLOAD);

const runs = (step: Record<string, unknown>) => (Predicate.isString(step["run"]) ? step["run"] : "");

export const turboJob: Rule = ({ jobs }, require) => {
  require(TURBO in jobs, "TB1: check.yaml has the turbo job, beside the old jobs");

  const job = map(jobs[TURBO]);
  const list = allSteps(job);
  const at = (find: (step: Record<string, unknown>) => boolean) => list.findIndex(find);
  const text = JSON.stringify(job);

  // TB1. It reads the old selection from changes and select, it runs after any result of theirs but a cancel, and its
  // token reads contents alone, so it can cancel nothing.
  require(JSON.stringify(job["needs"]) === JSON.stringify(["changes", "select"]) &&
    compact(job["if"]) ===
      "!cancelled()", "TB1: turbo needs changes and select, and runs after any result of theirs but a cancel");
  require(JSON.stringify(job["permissions"]) === JSON.stringify({ contents: "read" }) &&
    !list.some(cancels), "TB1: turbo's token reads contents alone, and no step of it cancels the run");

  // TB2. No remote cache: nothing in the job reads a secret, a repository variable or the token.
  require(!/secrets\.|vars\.|github\.token/i.test(
    text,
  ), "TB2: turbo reads no secret, no variable and no token: it uses turbo's local cache alone");

  // TB3. Fast depth (FABRIKA_TEST_DEPTH unset), no telemetry, and the event's own base for --affected over full history.
  require(!text.includes(
    "FABRIKA_TEST_DEPTH",
  ), "TB3: turbo runs at fast depth: no FABRIKA_TEST_DEPTH anywhere in the job");
  require(JSON.stringify(job["env"]) ===
    JSON.stringify({
      TURBO_TELEMETRY_DISABLED: "1",
      TURBO_SCM_BASE: env.BASE,
    }), "TB3: turbo's env is TURBO_TELEMETRY_DISABLED and TURBO_SCM_BASE, the event's base");
  const checkout = list.filter((step) => uses(step, "actions/checkout"));
  require(checkout.length === 1 &&
    map(checkout[0]?.["with"])["fetch-depth"] === 0 &&
    map(checkout[0]?.["with"])["filter"] ===
      "blob:none", "TB3: turbo checks out full history, blobless, which --affected diffs");

  // TB4. The one affected run, and no other step that runs a turbo task but the label's.
  const run = at((step) => runs(step) === TURBO_RUN);
  const whole = at((step) => runs(step) === WHOLE_REPO);
  const check = at((step) => runs(step) === CHECK_RUN);
  require(run >= 0 &&
    list.filter((step) => /\bturbo run\b/.test(runs(step))).length ===
      1 +
        (whole >= 0 ? 1 : 0) +
        (check >= 0
          ? 1
          : 0), `TB4: turbo runs ${TURBO_RUN} once, and no other turbo run but the label's and the check task's`);

  // TB8. The root's check task, the whole-repo tests, runs on any result but a cancel, and a red one fails the job.
  require(check >= 0 &&
    compact(list[check]?.["if"]) === "!cancelled()" &&
    list[check]?.["continue-on-error"] ===
      undefined, `TB8: turbo runs ${CHECK_RUN} on any result but a cancel, and a red check fails the job`);

  // TB5. The local cache: restored before the run under the commit's key, saved after it under the same key.
  const restore = at(
    (step) =>
      uses(step, "actions/cache/restore") &&
      step["id"] === "turbo-cache" &&
      JSON.stringify(step["with"]) === JSON.stringify({ path: CACHE, key: KEY, "restore-keys": PREFIX }),
  );

  const save = at(isTurboSave);
  require(restore >= 0 &&
    restore < run &&
    run <
      save, `TB5: turbo restores ${CACHE} under ${KEY} before its run and saves it under that key after, on any result but a cancel`);

  // TB6. The whole repo is measured only on the label, and never fails the job.
  require(whole >= 0 &&
    compact(list[whole]?.["if"]) === LABEL &&
    list[whole]?.["continue-on-error"] ===
      true, "TB6: the whole-repo measure runs only on the fast-times label, and never fails the job");

  // TB7. The tables, the selection beside the old one and the one upload, each on any result but a cancel.
  const tables = at(
    (step) => runs(step) === TABLES && compact(step["if"]) === "!cancelled()" && step["continue-on-error"] === true,
  );

  const selection = at(
    (step) =>
      runs(step).includes(QUERY) &&
      runs(step).includes('"$GITHUB_STEP_SUMMARY"') &&
      compact(step["if"]) === "!cancelled()" &&
      JSON.stringify(step["env"]) === JSON.stringify(SELECTION_ENV),
  );

  const upload = at(isTurboUpload);
  require(tables > Math.max(run, whole) &&
    upload > tables, "TB7: turbo tables its runs with fast-times.ts after them, and uploads the tables after that");
  require(selection >= 0, `TB7: turbo prints ${QUERY} beside the changes and select outputs in its job summary`);
};
