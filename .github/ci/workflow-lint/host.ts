// Today's CI: fixed host-law suites on disposable runners (macOS for next/'s launchd laws and kalfa/config's file watch, Linux for P8).
import { parse } from "yaml";
import { isCheck, readsKey, readsKeyOrNone } from "./config.ts";
import { allSteps, compact, map, sameEntries } from "./shared.ts";

const key = (name: string) => `\${{ fromJSON(vars.CI_CONFIG).${name} }}`;

/** A fixed suite's one law step's env: its depth, and its worker count from CI_CONFIG. */
const SUITE_ENV = { FABRIKA_TEST_DEPTH: "full", MAX_WORKERS: key("host_max_workers") };

/** Every job runs CI_CONFIG's check after its checkout, and its own limit reads host_timeout_minutes before it. */
const checked = (job: Record<string, unknown>) =>
  readsKeyOrNone(job["timeout-minutes"], "host_timeout_minutes") && allSteps(job).filter(isCheck).length === 1;

const PATHS = [
  "next/packages/libfabrika/src/node/launchd/**",
  "next/apps/fabrika/e2e/electron-launchd.visual.test.ts",
  "next/apps/fabrika/e2e/node/P19Launchd.test-support.ts",
  "next/apps/fabrika/e2e/node/P19Guard.test-support.ts",
  "next/apps/fabrika/e2e/node/P19Brain.test-support.ts",
  "fixtures/next/p19-launchd/brain.ts",
  ".github/workflows/host.yaml",
];

const R6 = [
  'git rev-parse HEAD > "$RUNNER_TEMP/e88-r6-head.txt"',
  'pnpm exec vitest run --project next-integration --maxWorkers="$MAX_WORKERS" --fileParallelism=false --reporter=default --reporter=json --outputFile.json="$RUNNER_TEMP/e88-r6.json"',
  "next/apps/fabrika/src/brain-life.integration.test.ts",
  "next/apps/fabrika/src/instance-wire.integration.test.ts",
  "next/apps/fabrika/src/worker-supervision.integration.test.ts",
].join(" ");

const P8 = [
  'git rev-parse HEAD > "$RUNNER_TEMP/p8-head.txt"',
  'pnpm exec vitest run --project tooling-integration --maxWorkers="$MAX_WORKERS" --fileParallelism=false --reporter=default --reporter=json --outputFile.json="$RUNNER_TEMP/p8.json"',
  ".github/ci/progress-reporter.integration.test.ts",
].join(" ");

const CONFIG_WATCH = [
  'git rev-parse HEAD > "$RUNNER_TEMP/config-watch-head.txt"',
  'pnpm exec vitest run --project next-integration --maxWorkers="$MAX_WORKERS" --fileParallelism=false --reporter=default --reporter=json --outputFile.json="$RUNNER_TEMP/config-watch.json"',
  "kalfa/config/src/SettingGroup.live.integration.test.ts",
].join(" ");

/** The host workflow keeps L13 as its default and exposes only fixed remote law suites. */
export const lintHost = (text: string): string[] => {
  const errors: string[] = [];

  const require = (holds: boolean, reason: string) => {
    if (!holds) {
      errors.push(`host.yaml: ${reason}`);
    }
  };

  let workflow: Record<string, unknown>;

  try {
    workflow = map(parse(text));
  } catch {
    return ["host.yaml: invalid YAML"];
  }

  const on = map(workflow["on"]);
  const inputs = map(map(on["workflow_dispatch"])["inputs"]);
  const suite = map(inputs["suite"]);
  require(Object.keys(inputs).join() === "suite" &&
    suite["type"] === "choice" &&
    suite["required"] === true &&
    suite["default"] === "l13" &&
    JSON.stringify(suite["options"]) ===
      JSON.stringify([
        "l13",
        "e88-r6",
        "p8",
        "config-watch",
      ]), "H1: dispatch selects only l13, e88-r6, p8 or config-watch and defaults to l13");

  const jobs = map(workflow["jobs"]);
  const launchd = map(jobs["launchd"]);
  const e88 = map(jobs["e88-r6"]);
  const p8 = map(jobs["p8"]);
  const watch = map(jobs["config-watch"]);
  const l13 = allSteps(launchd).find((step) => step["name"] === "L13");
  const paths = map(on["pull_request"])["paths"];
  require(JSON.stringify(Object.keys(on).toSorted()) === JSON.stringify(["pull_request", "workflow_dispatch"]) &&
    Array.isArray(paths) &&
    paths.length === PATHS.length &&
    PATHS.every((path) => paths.includes(path)) &&
    compact(launchd["if"]) === "github.event_name!='workflow_dispatch'||inputs.suite=='l13'" &&
    l13?.["working-directory"] === "next/apps/fabrika" &&
    String(l13?.["run"]).includes(
      'pnpm exec vitest run --maxWorkers="$MAX_WORKERS" --root e2e --fileParallelism=false --testTimeout="$TEST_TIMEOUT" --hookTimeout="$HOOK_TIMEOUT" electron-launchd.visual.test.ts',
    ) &&
    readsKey(map(l13?.["env"])["FABRIKA_P19_PORT"], "host_l13_port") &&
    readsKey(map(l13?.["env"])["MAX_WORKERS"], "host_max_workers") &&
    readsKey(map(l13?.["env"])["TEST_TIMEOUT"], "host_test_timeout_ms") &&
    readsKey(
      map(l13?.["env"])["HOOK_TIMEOUT"],
      "host_hook_timeout_ms",
    ), "H2: L13 retains its automatic paths and default command, its port, workers and test limits from CI_CONFIG");
  require(JSON.stringify(Object.keys(jobs).toSorted()) ===
    JSON.stringify(["config-watch", "e88-r6", "launchd", "p8"]) &&
    [launchd, e88].every((job) => job["runs-on"] === "macos-15" && checked(job)) &&
    compact(e88["if"]) ===
      "github.event_name=='workflow_dispatch'&&inputs.suite=='e88-r6'", "H3: E88 R6 is dispatch-only on the existing macOS runner and time limit");

  const list = allSteps(e88);
  const run = list.find((step) => step["name"] === "E88 R6");
  require(String(run?.["run"])
    .replace(/\\\n\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim() === R6 &&
    JSON.stringify(run?.["env"]) === JSON.stringify(SUITE_ENV) &&
    Object.keys(map(workflow["env"])).length === 0 &&
    Object.keys(map(e88["env"])).length === 0 &&
    e88["continue-on-error"] === undefined &&
    list.every(
      (step) =>
        step["continue-on-error"] === undefined &&
        (step === run || isCheck(step) || Object.keys(map(step["env"])).length === 0),
    ) &&
    run?.["if"] ===
      undefined, "H4: E88 R6 runs all three fixed files at full depth, with genuine CI and blocking failures");
  const proof = list.find((step) => step["name"] === "E88 R6 proof");
  require(compact(proof?.["if"]) === "always()" &&
    proof?.["uses"] === "actions/upload-artifact@v7" &&
    sameEntries(
      Object.entries(map(proof?.["with"])),
      Object.entries({
        name: "e88-r6",
        path: `\${{ runner.temp }}/e88-r6*`,
        "if-no-files-found": "error",
      }),
    ), "H5: E88 R6 saves its exact head and JSON results after a failed law too");

  const p8Steps = allSteps(p8);
  const p8Run = p8Steps.find((step) => step["name"] === "P8 law");
  const p8Proof = p8Steps.find((step) => step["name"] === "P8 proof");
  require(p8["runs-on"] === "ubuntu-latest" &&
    checked(p8) &&
    compact(p8["if"]) === "github.event_name=='workflow_dispatch'&&inputs.suite=='p8'" &&
    String(p8Run?.["run"])
      .replace(/\\\n\s*/g, " ")
      .replace(/\s+/g, " ")
      .trim() === P8 &&
    JSON.stringify(p8Run?.["env"]) === JSON.stringify(SUITE_ENV) &&
    Object.keys(map(workflow["env"])).length === 0 &&
    Object.keys(map(p8["env"])).length === 0 &&
    p8["continue-on-error"] === undefined &&
    p8Steps.every(
      (step) =>
        step["continue-on-error"] === undefined &&
        (step === p8Run || isCheck(step) || Object.keys(map(step["env"])).length === 0),
    ) &&
    p8Run?.["if"] === undefined &&
    compact(p8Proof?.["if"]) === "always()" &&
    p8Proof?.["uses"] === "actions/upload-artifact@v7" &&
    sameEntries(
      Object.entries(map(p8Proof?.["with"])),
      Object.entries({
        name: "p8",
        path: `\${{ runner.temp }}/p8*`,
        "if-no-files-found": "error",
      }),
    ), "H9: p8 dispatch runs only the fixed P8 file at full depth on ubuntu-latest, with blocking failures and a proof saved after a failed law too");

  const watchSteps = allSteps(watch);
  const watchRun = watchSteps.find((step) => step["name"] === "R3 law");
  const watchProof = watchSteps.find((step) => step["name"] === "R3 proof");
  require(watch["runs-on"] === "macos-15" &&
    checked(watch) &&
    compact(watch["if"]) === "github.event_name=='workflow_dispatch'&&inputs.suite=='config-watch'" &&
    String(watchRun?.["run"])
      .replace(/\\\n\s*/g, " ")
      .replace(/\s+/g, " ")
      .trim() === CONFIG_WATCH &&
    JSON.stringify(watchRun?.["env"]) === JSON.stringify(SUITE_ENV) &&
    Object.keys(map(workflow["env"])).length === 0 &&
    Object.keys(map(watch["env"])).length === 0 &&
    watch["continue-on-error"] === undefined &&
    watchSteps.every(
      (step) =>
        step["continue-on-error"] === undefined &&
        (step === watchRun || isCheck(step) || Object.keys(map(step["env"])).length === 0),
    ) &&
    watchRun?.["if"] === undefined &&
    compact(watchProof?.["if"]) === "always()" &&
    watchProof?.["uses"] === "actions/upload-artifact@v7" &&
    sameEntries(
      Object.entries(map(watchProof?.["with"])),
      Object.entries({
        name: "config-watch",
        path: `\${{ runner.temp }}/config-watch*`,
        "if-no-files-found": "error",
      }),
    ), "H10: config-watch dispatch runs only the fixed R3 file at full depth on macos-15, with blocking failures and a proof saved after a failed law too");

  const concurrency = map(workflow["concurrency"]);
  const group = /^host-\$\{\{(.+)\}\}-\$\{\{(.+)\}\}$/.exec(String(concurrency["group"]));
  require(group !== null &&
    compact(group[1]) === "github.event.pull_request.number||github.sha" &&
    compact(group[2]) === "inputs.suite||'l13'" &&
    concurrency["cancel-in-progress"] ===
      true, "H8: separate suites keep independent runners while a newer push replaces its own suite");

  return errors;
};
