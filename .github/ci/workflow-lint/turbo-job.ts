// Today's CI, serving both versions. check.yaml's one turbo job (monorepo M1, ticket 2497; the only job since M8):
// Turborepo runs each affected non-frozen package's test, lint and typecheck at fast depth, on turbo's local cache
// alone, from the event's own base commit, then the root's own checks and the ratchet, and tables the test times. It
// holds no secret, variable or token, since no remote cache is set up.
import { Predicate, Record as Rec } from "effect";
import { allSteps, compact, env, map, type Rule, uses } from "./shared.ts";

export const TURBO = "turbo";

/** The frozen folders of today's version, which no turbo run in CI picks. A negative filter only takes away. */
const FROZEN = "--filter='!./packages/*' --filter='!./programs/*' --filter='!./apps/*'";

/**
 * What each package's test run writes beside it: its JSON report, which fast-times.ts tables and turbo caches with the
 * task. Passed at run time, since turbo hands the arguments after `--` to every task of its run.
 */
export const REPORT = "--reporter=default --reporter=json --outputFile.json=.turbo/test-report.json";

/** How many package test tasks run at once, and how many workers each one's vitest takes: the step's env, from CI_CONFIG. */
const COUNTS = '--concurrency="$CONCURRENCY"';

const WORKERS = '--maxWorkers="$MAX_WORKERS"';

/** The job's affected run: the tests of each package its change reaches, then their lint and typecheck. */
export const TURBO_RUN = [
  `pnpm exec turbo run test --affected --summarize ${COUNTS} ${FROZEN} -- ${WORKERS} ${REPORT}`,
  `pnpm exec turbo run lint typecheck --affected --summarize ${FROZEN}`,
].join("\n");

/** The root's uncached `check` task (monorepo M4): the whole-repo tests, on every run, whatever the affected run picked. */
export const CHECK_RUN = "pnpm exec turbo run check --summarize";

/** The whole repo once, on the `fast-times` label: each package's typecheck and tests, forced, and the root's next project. */
const WHOLE_REPO = [
  `pnpm exec turbo run typecheck --force --summarize ${FROZEN}`,
  `pnpm exec turbo run test --force --summarize ${COUNTS} ${FROZEN} -- ${WORKERS} ${REPORT}`,
  'pnpm exec vitest run --project repo --reporter=default --reporter=json --outputFile.json="$RUNNER_TEMP/next.json"',
].join("\n");

const LABEL = "contains(github.event.pull_request.labels.*.name, 'fast-times')";

const TABLES =
  'node .github/ci/fast-times.ts --out "$RUNNER_TEMP/fast-times" --files "$RUNNER_TEMP/next.json" --files \'**/.turbo/test-report.json\'';

/** Turbo's local cache: its folder, keyed on the run's commit, so a second run of the same head replays every task. */
const CACHE = ".turbo/cache";

const KEY = `turbo-\${{ runner.os }}-\${{ github.sha }}`;

const PREFIX = `turbo-\${{ runner.os }}-`;

const SAVED = `\${{ steps.turbo-cache.outputs.cache-primary-key }}`;

const SAVE_IF = "!cancelled()&&steps.turbo-cache.outputs.cache-hit!='true'";

// The commit the ratchet starts from: the event's base, with a first push's zeros mapped to no base.
const TEST_BASE = `\${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha || (github.event.before != '0000000000000000000000000000000000000000' && github.event.before) || '' }}`;

const RATCHET = 'node next/apps/fabrika/src/exam/ratchet.ts --base "$BASE"';

/** The turbo job's one cache save, the one save in check.yaml that runs off main (C2). */
export const isTurboSave = (step: Record<string, unknown>) =>
  uses(step, "actions/cache/save") &&
  compact(step["if"]) === SAVE_IF &&
  JSON.stringify(step["with"]) === JSON.stringify({ path: CACHE, key: SAVED });

/** The turbo job's one upload, the tables and run summaries. */
export const TURBO_UPLOAD = {
  name: `fast-times-\${{ github.run_attempt }}`,
  path: `\${{ runner.temp }}/fast-times`,
  "if-no-files-found": "warn",
  "retention-days": `\${{ fromJSON(needs.config.outputs.fast_times_retention_days) }}`,
};

export const isTurboUpload = (step: Record<string, unknown>) =>
  uses(step, "actions/upload-artifact") &&
  compact(step["if"]) === "!cancelled()" &&
  JSON.stringify(step["with"]) === JSON.stringify(TURBO_UPLOAD);

const runs = (step: Record<string, unknown>) => (Predicate.isString(step["run"]) ? step["run"] : "");

export const turboJob: Rule = ({ jobs }, require) => {
  require(JSON.stringify(Rec.keys(jobs).toSorted()) ===
    JSON.stringify(["ci-required", "config", TURBO]), "TB1: check.yaml has three jobs: config, turbo and ci-required");

  const job = map(jobs[TURBO]);
  const list = allSteps(job);
  const at = (find: (step: Record<string, unknown>) => boolean) => list.findIndex(find);
  const text = JSON.stringify(job);

  // TB1. It runs on every event, waits on nothing, and cancels nothing: a job or step that skips on some event leaves
  // that event unchecked.
  require(JSON.stringify(job["needs"]) === JSON.stringify(["config"]) &&
    !("if" in job), "TB1: turbo needs the config job alone, for its numbers, and runs on every event");

  // TB2. No remote cache: nothing in the job reads a secret, a repository variable but CI_CONFIG (config.ts holds its
  // reads), or the token.
  require(!/secrets\.|vars\.|github\.token/i.test(
    text,
  ), "TB2: turbo reads no secret, no variable and no token: its numbers come from the config job, and its cache is local");

  // TB3. Fast depth (FABRIKA_TEST_DEPTH unset), no telemetry, and the event's own base for --affected over full history.
  require(!text.includes(
    "FABRIKA_TEST_DEPTH",
  ), "TB3: turbo runs at fast depth: no FABRIKA_TEST_DEPTH anywhere in the job");
  require(Rec.keys(map(job["env"])).toSorted().join(",") === "TURBO_SCM_BASE,TURBO_TELEMETRY_DISABLED" &&
    map(job["env"])["TURBO_TELEMETRY_DISABLED"] === "1" &&
    compact(map(job["env"])["TURBO_SCM_BASE"]) ===
      compact(env.BASE), "TB3: turbo's env is TURBO_TELEMETRY_DISABLED and TURBO_SCM_BASE, the event's base");
  const checkout = list.filter((step) => uses(step, "actions/checkout"));
  require(checkout.length === 1 &&
    map(checkout[0]?.["with"])["fetch-depth"] === 0 &&
    map(checkout[0]?.["with"])["filter"] ===
      "blob:none", "TB3: turbo checks out full history, blobless, which --affected diffs");

  // TB4. The one affected run, after the install, and no other step that runs a turbo task but the label's.
  const install = at((step) => runs(step) === "pnpm install --frozen-lockfile");
  const run = at((step) => runs(step) === TURBO_RUN);
  const whole = at((step) => runs(step) === WHOLE_REPO);
  const check = at((step) => runs(step) === CHECK_RUN);
  require(install >= 0 &&
    install < run &&
    !("if" in (list[run] ?? {})) &&
    !("continue-on-error" in (list[run] ?? {})) &&
    list.filter((step) => /\bturbo run\b/.test(runs(step))).length ===
      1 +
        (whole >= 0 ? 1 : 0) +
        (check >= 0
          ? 1
          : 0), `TB4: turbo runs its affected run once, after the install, on every event, and no other turbo run but the label's and the check task's`);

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

  // TB7. The tables and the one upload, each on any result but a cancel.
  const tables = at(
    (step) => runs(step) === TABLES && compact(step["if"]) === "!cancelled()" && step["continue-on-error"] === true,
  );

  const upload = at(isTurboUpload);
  require(tables > Math.max(run, whole) &&
    upload > tables, "TB7: turbo tables its runs with fast-times.ts after them, and uploads the tables after that");

  // TB9. The root's own checks, which belong to no package, and the ratchet (L7): no check reads a list that lets broken
  // code pass, since a list file only shrinks. Each on every event, and its failure blocks.
  const blocking = (step: Record<string, unknown> | undefined) =>
    step !== undefined && !("if" in step) && !("continue-on-error" in step);

  const lint = list.find((step) => runs(step) === "pnpm lint");
  require(blocking(lint), "TB9: turbo runs the root's own checks, pnpm lint, on every event");
  const ratchets = list.filter((step) => runs(step).includes("next/apps/fabrika/src/exam/ratchet"));
  require(ratchets.length === 1 &&
    runs(ratchets[0] ?? {}) === RATCHET &&
    compact(map(ratchets[0]?.["env"])["BASE"]) === compact(TEST_BASE) &&
    blocking(ratchets[0]), `L7: turbo runs ${RATCHET} once, on the test base, and its failure blocks`);
};
