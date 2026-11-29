// Today's CI, serving both versions. scheduled.yaml's shape (SC1 to SC22).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Predicate, Record as Rec, Result, Schema } from "effect";
import { parse } from "yaml";
import { type ConfigSchema, holdsUnder, isCheck, keyOf, rangeOf, readsKey, readsKeyOrNone, SCHEMA } from "./config.ts";
import {
  allSteps,
  cancels,
  chromium,
  compact,
  ends,
  legs,
  map,
  nextJob,
  numbered,
  ON_E2E,
  type Require,
  steps,
  TOKEN,
  uses,
  VISUAL_FILES,
} from "./shared.ts";
import { TIME_TABLE, timed } from "./time-tables.ts";

// The full run (the merge line runs only the tests a change reaches, and a schedule runs every test; main's full run starts on a push to main and an hourly catch-up): scheduled.yaml runs all of next/ and every tooling test on main, and a
// red run opens one `ci-scheduled` issue. Half of the organization's 20 runners at most, so pull
// requests keep theirs (scheduled runs share ten job slots). The ten jobs are MAIN_SLOTS groups for main's full run, PROOF_SLOTS for
// branch proofs and one control group (the merge line leaves the scheduled job groups); the merge line, check.yaml, holds none.
const BUDGET = 10;

const CONTROL_GROUP = "scheduled-control";

const MAIN_GROUP = "scheduled-main-";

const PROOF_GROUP = "scheduled-proof-";

// The shared-slots rule's names, which no group of this workflow holds any more.
const OLD_GROUP = "scheduled-test-";

// The two counts of groups, main's full run's and a branch proof's, are the pins' own: the groups their maps reach
// (`slotsOf`). How many legs run at once is a setting (a choice that makes sense as a setting is a setting, declared
// once), a key of CI_CONFIG each, which the schema caps at its count of groups, so it may only go down.
const MAIN_SLOTS = "scheduled_main_slots";

const PROOF_SLOTS = "scheduled_proof_slots";

const key = (name: string) => `fromJSON(vars.CI_CONFIG).${name}`;

/** How many groups a map of pins reaches, when they are exactly groups 1 to that count; else undefined. */
const slotsOf = (pins: Pins | undefined): number | undefined => {
  const groups = pins === undefined ? [] : [...new Set(Object.values(pins))];

  return groups.length > 0 &&
    JSON.stringify(upTo(groups.length)) === JSON.stringify(groups.toSorted((a, b) => Number(a) - Number(b)))
    ? groups.length
    : undefined;
};

/** `schema` caps `setting` at exactly `groups`, so a value the check passes never asks for a group that is not there. */
const cappedAt = (setting: string, groups: number | undefined, schema: ConfigSchema | undefined) =>
  groups !== undefined && rangeOf(setting, schema)?.most === groups;

const ON_MAIN = "github.ref == 'refs/heads/main'";

const decodePins = Schema.decodeResult(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite]))),
);

type Pins = Readonly<Record<string, string>>;

/** The expression with every space outside a quoted string gone: spacing never changes its meaning. */
const squash = (value: string) => value.replace(/'(?:[^']|'')*'|\s+/g, (match) => (match.startsWith("'") ? match : ""));

const pinsFrom = (text: string | undefined): Pins | undefined => {
  const decoded = Result.getOrUndefined(decodePins(text ?? ""));

  return decoded === undefined
    ? undefined
    : Object.fromEntries(Object.entries(decoded).map(([leg, group]) => [leg, String(group)]));
};

/**
 * The two closed maps of `tests`'s group, each leg's number in its group, one for main and one for a
 * branch proof; or none. Only the exact ref-conditional form reads: the prefix chosen by the ref, and
 * the same condition choosing the map.
 */
const pinsOf = (group: unknown): { readonly main: Pins; readonly proof: Pins } | undefined => {
  const match =
    typeof group === "string"
      ? /^\$\{\{github\.ref=='refs\/heads\/main'&&'scheduled-main-'\|\|'scheduled-proof-'\}\}\$\{\{fromJSON\(github\.ref=='refs\/heads\/main'&&'([^']*)'\|\|'([^']*)'\)\[matrix\.shard\]\}\}$/i.exec(
          squash(group),
        )
      : null;

  const main = pinsFrom(match?.[1]);
  const proof = pinsFrom(match?.[2]);

  return main === undefined || proof === undefined ? undefined : { main, proof };
};

/** Only a closed identity lookup over the proof groups may turn a selected leg's group into a name. */
const rotationOf = (value: unknown): Pins | undefined => {
  const match =
    typeof value === "string"
      ? /^scheduled-proof-\$\{\{\s*fromJSON\('([^']*)'\)\[fromJSON\(needs\.select\.outputs\.slots\)\[matrix\.shard\]\]\s*\|\|\s*'1'\s*\}\}$/i.exec(
          value,
        )
      : null;

  return pinsFrom(match?.[1]);
};

/** The numbers 1 to `most`, as text. */
const upTo = (most: number | undefined) =>
  most === undefined ? [] : Array.from({ length: most }, (_, index) => String(index + 1));

/** Every pin of `legs`, and the groups they reach exactly 1 to `most`. */
const covers = (pins: Pins | undefined, shards: readonly unknown[], most: number | undefined) =>
  pins !== undefined &&
  most !== undefined &&
  Object.keys(pins).length === shards.length &&
  shards.every((shard) => typeof shard === "string" && Object.hasOwn(pins, shard)) &&
  JSON.stringify(upTo(most)) ===
    JSON.stringify([...new Set(Object.values(pins))].toSorted((a, b) => Number(a) - Number(b)));

// What the workflow's token may do: read runs (the time tables) and the checkout. Canceling a run takes
// `actions: write`, and a run anything canceled ends `cancelled`, never `failure`.
const READS = { actions: "read", contents: "read" };

export const VERDICT = "report";

// The one job that holds every test leg, next's and tooling's, so one `fail-fast` stops them all
// (SC6). A tooling leg's shard starts TOOLING_LEG, which is how scheduled.mjs's `suiteOf` reads it.
const TESTS_JOB = "tests";

const TOOLING_LEG = "tooling-";

const ON_TOOLING = `startsWith(matrix.shard, '${TOOLING_LEG}')`;

// Main's full run keeps the tested @kalfa/config archive (the integration-laws rule's amendment, SC22). Every numbered
// vitest leg checks its own report with the receipt; the one whose report holds the package law
// (the receipt says `kept`) uploads exactly the two files that law's run wrote.
const RECEIPT = "node .github/ci/related.ts --receipt";

const ON_NUMBERED = `!${ON_E2E} && !${ON_TOOLING}`;

const RECEIPT_IF = `success() && ${ON_MAIN} && ${ON_NUMBERED}`;

const ARCHIVE_IF = `success() && ${ON_MAIN} && steps.receipt.outputs.kept == 'true'`;

const DELIVERY = `\${{ runner.temp }}/kalfa-config-package`;

// Both names, the delivery folder's and the archive's, start with this.
const KEPT = "kalfa-config-";

const ARCHIVE_NAME = `${KEPT}\${{ github.sha }}-attempt-\${{ github.run_attempt }}`;

const ARCHIVE_PATHS = [`${DELIVERY}/kalfa-config-0.0.0.tgz`, `${DELIVERY}/receipt.json`];

// On every branch: the report job fails unless the run is green, so a red run with no failed job
// still ends `failure`. scheduled.mjs writes the issue on main alone.
// A run whose gate said `false` skips the report too, so it leaves the issue as it was; a gate that
// failed leaves `start` empty, and the report judges that run red (main's full run starts on a push to main and an hourly catch-up).
const REPORT_IF = "always() && needs.gate.outputs.start != 'false'";

const REPORT = "node .github/ci/scheduled.mjs";

// The gate (main's full run starts on a push to main and an hourly catch-up): the first job, which says whether this run starts the tests. A push to main or
// the hourly catch-up starts them only when no full run on main started within the gap, and the
// catch-up only on a head that is not tested; a hand start always does.
const GATE_JOB = "gate";

const GATE = "node .github/ci/gate.mjs";

const GATE_STEP = "decide";

const GATE_OUTPUTS = { start: `\${{ steps.${GATE_STEP}.outputs.start }}` };

const STARTED = `needs.${GATE_JOB}.outputs.start == 'true'`;

// A branch's proof run (a branch's proof run runs only the tests its change reaches): `select` runs proof.ts on a hand start on a branch other than main
// alone, so main's push, catch-up and hand start run the full set on `tests` (SC15, SC17). It says
// `full` or `changed`, and a changed set runs on `changed`'s legs, each its own list (SC18).
const SELECT_JOB = "select";

const SELECT = "node .github/ci/proof.ts";

const SELECT_STEP = "set";

const SELECT_IF = `${STARTED} && github.event_name == 'workflow_dispatch' && github.ref != 'refs/heads/main'`;

const SELECT_OUTPUTS = Object.fromEntries(
  ["scope", "legs", "files"].map((key) => [key, `\${{ steps.${SELECT_STEP}.outputs.${key} }}`]),
);

const SLOT_OUTPUT = `\${{ steps.${SELECT_STEP}.outputs.slots }}`;

const RUN_NUMBER = `\${{ github.run_number }}`;

const RECORD = `\${{ runner.temp }}/proof-set.json`;

// The hand start's two inputs (a branch's proof run runs only the tests its change reaches, ticket 1161): `scope`, `changed` by default, and `law`, empty by
// default, which only select's set step reads, as `SCOPE` and `LAW` (SC17, SC21). The default is
// The proof-run rule's ruling, not a free setting (a choice that makes sense as a setting is a setting, declared once): a default of `full` would make every hand start the full
// set, so the lint holds it the way SC16 holds the gap's floor.
const SELECT_READS = { SCOPE: "inputs.scope", LAW: "inputs.law", INTEGRATION: "inputs.integration" };

// Whether `value` is exactly the `${{ }}` expression `read`, its spacing free. A bare `inputs.scope` is
// text the step would get as words, not a read of the input.
const readsOnly = (value: unknown, read: string): boolean =>
  Predicate.isString(value) && /^\s*\$\{\{[\s\S]*\}\}\s*$/.test(value) && compact(value) === read;

// A read of the inputs, each pattern one way to reach them: the `inputs` context (and
// `github.event.inputs`); the whole `github` context, as a bare name or the `.*` filter; and the whole
// `github.event`, bare or the `.*` filter. A property of either (`github.ref`, `github.event_name`) is
// no read. GitHub's context and function names are case-insensitive, and an index with a quoted name
// reads the same as a dot (`github['event']`, `github['*']`), so `readsInputs` writes it as a dot first.
const READS_INPUTS = [
  /\binputs\b/i,
  /(?<![\w./-])github\b(?![\w-])(?!\s*\.)/i,
  /\bgithub\s*\.\s*\*/i,
  /\bgithub\s*\.\s*event\b(?!\s*\.\s*\w)/i,
];

const readsInputs = (text: string): boolean => {
  const dotted = text.replace(/\[\s*'([^']*)'\s*\]/g, ".$1");

  return READS_INPUTS.some((reads) => reads.test(dotted));
};

// `tests` runs after a skipped `select`, on main, or after one that said `full`.
const TESTS_IF = `\${{ !cancelled() && ${STARTED} && (needs.${SELECT_JOB}.result == 'skipped' || needs.${SELECT_JOB}.outputs.scope == 'full') }}`;

const CHANGED_JOB = "changed";

const CHANGED_IF = `${STARTED} && needs.${SELECT_JOB}.outputs.scope == 'changed' && needs.${SELECT_JOB}.outputs.legs != '[]'`;

const CHANGED_LEGS = `\${{ fromJSON(needs.${SELECT_JOB}.outputs.legs) }}`;

const LEG_FILES = `fromJSON(needs.${SELECT_JOB}.outputs.files)[matrix.shard]`;

// The gap (main's full run starts on a push to main and an hourly catch-up; a choice that makes sense as a setting is a setting, declared once): a setting in the workflow's own env, beside the cron line. The full-run timing rule's binding
// constraint is an hour at least.
const GAP = "GAP_MINUTES";

const GAP_KEY = "scheduled_gap_minutes";

// How gate.mjs reads GitHub, each a CI_CONFIG key on the gate step: its tries, the wait between them, a call's limit
// and the whole read's.
const GATE_ENV = {
  GITHUB_TOKEN: TOKEN,
  [GAP]: `\${{ ${key(GAP_KEY)} }}`,
  GATE_TRIES: `\${{ ${key("scheduled_gate_tries")} }}`,
  GATE_BACKOFF_MS: `\${{ ${key("scheduled_gate_backoff_ms")} }}`,
  GATE_CALL_MS: `\${{ ${key("scheduled_gate_call_ms")} }}`,
  GATE_DEADLINE_MS: `\${{ ${key("scheduled_gate_deadline_ms")} }}`,
};

const LEAST_GAP = 60;

// The hourly catch-up: a fixed minute of every hour, never minute 0, which GitHub's docs name as
// the busiest ("Events that trigger workflows", schedule).
const HOURLY = /^([1-9]|[1-5][0-9]) \* \* \* \*$/;

const REPORT_ENV = {
  NEEDS: `\${{ toJSON(needs) }}`,
  RESULTS: `\${{ runner.temp }}/results`,
  GITHUB_TOKEN: TOKEN,
};

const RESULTS = '--outputFile.json="$RUNNER_TEMP/results.json"';

const REPORTERS = `--reporter=default --reporter=json --reporter=github-actions --reporter=./.github/ci/progress-reporter.ts ${RESULTS}`;

// Every layer of next/ (a test that needs a real resource runs only in main's full run): the vitest legs run the in-memory and the real-resource projects, and
// the e2e legs the visual one. A project, not a path, picks the files: `next/` as a path would start
// `next-visual` on legs with no Chromium, and a project ignores `--exclude`. The vitest legs read
// their projects from the ref (NEXT_PROJECTS): main's full run never drops a real-resource law, and
// a branch's full set, a proof run, starts none (integration laws run only in main's full run).
const WHOLE_NEXT = `pnpm exec vitest run $PROJECTS --shard "$SHARD" ${REPORTERS}`;

const NEXT_PROJECTS = `\${{ ${ON_MAIN} && '--project next --project next-integration' || '--project next' }}`;

const WHOLE_E2E = `pnpm exec vitest run --project next-visual --shard "\${SHARD#e2e-}" ${REPORTERS}`;

// Today's version is frozen (today's version is frozen and takes no new work; CI runs none of today's version's tests), so the schedule's vitest call of the tooling tests runs the
// tooling projects alone: next/ and the three trees of today's tests are projects of their own, and
// a project ignores `--exclude` (vitest.config.ts; merge-line.test.ts holds the tooling projects'
// globs). The tooling legs read their projects from the ref (TOOLING_PROJECTS), as the vitest legs
// do: main's full run runs `tooling` and `tooling-integration`, the tooling laws that start a
// process (a test's kind follows what it uses, never its name), and a branch's full set, a proof run, runs `tooling` alone (integration laws run only in main's full run).
const WHOLE_TOOLING = `pnpm exec vitest run $PROJECTS --shard "\${SHARD#${TOOLING_LEG}}" --passWithNoTests ${REPORTERS}`;

const TOOLING_PROJECTS = `\${{ ${ON_MAIN} && '--project tooling --project tooling-integration' || '--project tooling' }}`;

// A changed leg's one command: its own list, `$FILES` from `select`, over every project proof.ts
// lists, the two integration projects included (the owner decided on 2026-11-22: a proof run the
// lead starts runs the integration laws its changed set reaches, or the ones it names), and today's
// left out (CI runs none of today's version's tests). No `--changed` and no `--shard`: the list is the leg.
const CHANGED_RUN = `pnpm exec vitest run --project next --project next-integration --project next-visual --project tooling --project tooling-integration $FILES ${REPORTERS}`;

// The schedule's test depth (pull request 1274): its laws run their full case count.
const DEPTH = "full";

// Each suite's test commands, which carry its time limit on their own steps (SC13). The report reads
// each limit as `LIMIT_<SUITE>` (SC5).
const SUITES = { next: [WHOLE_NEXT, WHOLE_E2E], tooling: [WHOLE_TOOLING] } as const;

// The test job's own limit is a backstop past a leg's test step limit, each a CI_CONFIG key: 3 minutes more today. In
// green runs 43765797242, 43734956911 and 43734841211 the steps before a test step took at most 56 s in all (chromium's
// included). A numbered vitest leg runs five steps after `vitest`, with 4 minutes of step limits against these 3 (the
// plan's call): on four green main full runs (44268160795, 44250937513, 44242548956, 44232082653) they took 35 to 85
// s, so a leg reaches this limit only if vitest passes late and a later step hangs. The schema holds each suite's step
// limit, its time table's and its timings' under its job limit (SC13).
const NEXT_JOB_KEY = "scheduled_next_timeout_minutes";

const TOOLING_JOB_KEY = "scheduled_tooling_timeout_minutes";

/**
 * A suite's time limit: the one `timeout-minutes` its test steps in the test job all set, or
 * undefined when one sets none or they differ. A step that runs into it ends `failure`, and so does
 * the run; a job that runs into its own limit ends `cancelled`, and so does the run, whatever fails
 * after it.
 */
const limitOf = (jobs: Record<string, unknown>, suite: keyof typeof SUITES): unknown => {
  const commands: readonly string[] = SUITES[suite];
  const found = steps(map(jobs[TESTS_JOB])).filter((s) => Predicate.isString(s["run"]) && commands.includes(s["run"]));
  const limits = new Set(found.map((s) => s["timeout-minutes"]));

  return found.length > 0 && limits.size === 1 ? [...limits][0] : undefined;
};

/** The test job's own limit, a backstop past each suite's: a tooling leg's key, else a next leg's. */
const BACKSTOPS = `\${{ ${ON_TOOLING} && ${key(TOOLING_JOB_KEY)} || ${key(NEXT_JOB_KEY)} }}`;

/** A matrix job's legs, as the workflow lists them: a plain list, never an expression. */
const listed = (job: Record<string, unknown>): unknown[] => {
  const shard = map(map(job["strategy"])["matrix"])["shard"];

  return Array.isArray(shard) ? shard : [];
};

/** The shared scheduled job budget, independent of the workflow admission queue. */
const jobSlots = (workflow: Record<string, unknown>, require: Require): void => {
  const jobs = map(workflow["jobs"]);
  const concurrency = map(workflow["concurrency"]);

  const selectRuns = steps(map(jobs[SELECT_JOB])).filter(
    (s) => "run" in s && s["run"] !== "pnpm install --frozen-lockfile",
  );

  const selectEnv = map(selectRuns[0]?.["env"]);

  const names = [GATE_JOB, SELECT_JOB, VERDICT, TESTS_JOB, CHANGED_JOB];
  require(Object.keys(jobs).length === names.length &&
    names.every((name) =>
      Object.hasOwn(jobs, name),
    ), "SC19: every admitted job is one of the five jobs with shared slots");

  const pins = pinsOf(map(map(jobs[TESTS_JOB])["concurrency"])["group"]);

  // SC16, the counts. The pins' groups, 1 to a count each, that with the control group make the budget (the merge
  // line leaves the scheduled job groups). The full lint holds the schema's caps on the two settings to them.
  const main = slotsOf(pins?.main);
  const proof = slotsOf(pins?.proof);
  require(main !== undefined &&
    proof !== undefined, "SC16: main's and a proof's pins reach groups 1 to a count each, so no group sits unused");

  // SC19. The two counts and the control group are the whole budget (scheduled runs share ten job slots; the merge line leaves the scheduled job groups).
  require(main !== undefined &&
    proof !== undefined &&
    main + proof + 1 ===
      BUDGET, `SC19: main's groups and a proof's with the one control group add up to the budget of ${BUDGET} jobs`);

  // Fixed job groups reserve main's groups, the branch proofs' groups and one control group
  // across participating scheduled workflows, even when their refs have separate workflow queues.
  const fullShards = listed(map(jobs[TESTS_JOB]));
  const fullMatrix = map(map(map(jobs[TESTS_JOB])["strategy"])["matrix"]);
  const changedStrategy = map(map(jobs[CHANGED_JOB])["strategy"]);
  const changedMatrix = map(changedStrategy["matrix"]);
  const rotation = rotationOf(map(map(jobs[CHANGED_JOB])["concurrency"])["group"]);

  const rotated =
    proof !== undefined &&
    rotation !== undefined &&
    Object.keys(rotation).length === proof &&
    upTo(proof).every((slot) => Object.hasOwn(rotation, slot) && rotation[slot] === slot) &&
    selectRuns.length === 1 &&
    selectRuns[0]?.["id"] === SELECT_STEP &&
    selectRuns[0]?.["run"] === SELECT &&
    selectEnv["RUN_NUMBER"] === RUN_NUMBER &&
    map(map(jobs[SELECT_JOB])["outputs"])["slots"] === SLOT_OUTPUT;

  const fullGroup =
    Object.keys(fullMatrix).length === 1 &&
    new Set(fullShards).size === fullShards.length &&
    covers(pins?.main, fullShards, main) &&
    covers(pins?.proof, fullShards, proof);

  for (const name of names) {
    const held = map(map(jobs[name])["concurrency"]);
    const group = held["group"];

    const shared =
      name === TESTS_JOB
        ? fullGroup
        : name === CHANGED_JOB
          ? rotated &&
            readsKey(selectEnv["MOST"], PROOF_SLOTS) &&
            readsKey(changedStrategy["max-parallel"], PROOF_SLOTS) &&
            Object.keys(changedMatrix).length === 1 &&
            changedMatrix["shard"] === CHANGED_LEGS
          : typeof group === "string" && group.toLowerCase() === CONTROL_GROUP;

    require(Object.keys(held).length === 3 &&
      held["queue"] === "max" &&
      held["cancel-in-progress"] === false &&
      shared, `SC19: ${name} shares its fixed job slots across runs, keeps every waiting job and cancels none`);
  }

  const reserved = [
    CONTROL_GROUP,
    ...upTo(main).map((slot) => `${MAIN_GROUP}${slot}`),
    ...upTo(proof).map((slot) => `${PROOF_GROUP}${slot}`),
  ];

  require(typeof concurrency["group"] === "string" &&
    !reserved.includes(concurrency["group"].toLowerCase()), "SC19: the workflow group never holds a shared job group");

  // The shared-slots rule's groups are gone: no job group of this workflow, nor its own, starts with their prefix.
  require(![concurrency, ...names.map((name) => map(map(jobs[name])["concurrency"]))].some(
    (held) => typeof held["group"] === "string" && held["group"].toLowerCase().includes(OLD_GROUP),
  ), `SC19: no group holds the shared-slots rule's ${OLD_GROUP} names`);

  // SC20. The matrix lists the legs in the order they should start. A group is a first in, first out
  // queue and the matrix makes its jobs in list order, so the first MAIN_SLOTS legs take main's groups
  // 1 to MAIN_SLOTS in order, and the first PROOF_SLOTS legs the proof groups 1 to PROOF_SLOTS, so no
  // group sits empty while another has a leg waiting.
  const firstOnes = (map_: Pins | undefined, most: number | undefined) =>
    map_ !== undefined &&
    most !== undefined &&
    upTo(most).every((slot, index) => {
      const leg = fullShards[index];

      return typeof leg === "string" && map_[leg] === slot;
    });

  require(fullShards.every((shard) => typeof shard === "string") &&
    new Set(fullShards).size === fullShards.length &&
    firstOnes(pins?.main, main) &&
    firstOnes(
      pins?.proof,
      proof,
    ), "SC20: the test job's first legs take main's groups 1 to its count in order, and its first legs the proof groups 1 to theirs, each leg once, so no group waits empty");
};

/**
 * SC21. The hand start's three inputs (`integration` since the owner decided on 2026-11-22), and who reads them (a branch's proof run runs only the tests its change reaches, ticket 1161). On main `select` never
 * runs (SC17), so `scope` does nothing there: no other step, `if`, group or env may read the inputs.
 */
const dispatchInputs = (workflow: Record<string, unknown>, require: Require): void => {
  const inputs = map(map(map(workflow["on"])["workflow_dispatch"])["inputs"]);
  const scope = map(inputs["scope"]);
  const law = map(inputs["law"]);
  const integration = map(inputs["integration"]);

  const described = (input: Record<string, unknown>) =>
    Predicate.isString(input["description"]) && input["description"] !== "";

  require(JSON.stringify(Rec.keys(inputs).toSorted()) === JSON.stringify(["integration", "law", "scope"]) &&
    scope["type"] === "choice" &&
    scope["required"] === true &&
    scope["default"] === "changed" &&
    JSON.stringify(scope["options"]) === JSON.stringify(["changed", "full"]) &&
    described(scope) &&
    law["type"] === "string" &&
    law["required"] === false &&
    law["default"] === "" &&
    described(law) &&
    integration["type"] === "string" &&
    integration["required"] === false &&
    integration["default"] === "" &&
    described(
      integration,
    ), "SC21: a hand start takes scope, changed or full and changed by default, law and integration, text that is empty by default, and no other input, each with a description");

  // Everything but `on`, with select's set step's SCOPE and LAW taken out, reads no input.
  const rest = structuredClone(workflow);
  Reflect.deleteProperty(rest, "on");
  const set = steps(map(map(rest["jobs"])[SELECT_JOB])).find((s) => s["id"] === SELECT_STEP);
  Reflect.deleteProperty(map(set?.["env"]), "SCOPE");
  Reflect.deleteProperty(map(set?.["env"]), "LAW");
  Reflect.deleteProperty(map(set?.["env"]), "INTEGRATION");
  require(!readsInputs(
    JSON.stringify(rest),
  ), "SC21: only select's set step reads the hand start's inputs, as SCOPE, LAW and INTEGRATION, so main's runs never read scope");
};

/**
 * SC22. Main's full run keeps the tested @kalfa/config archive, once, on the leg that ran the package
 * law (the integration-laws rule's amendment). In `tests` one `package receipt` step runs right after the vitest step, on
 * main's ref and the numbered legs, and one `package archive` upload runs right after it, on main's
 * ref and the receipt's `kept`: each with `success()`, a one-minute limit and no key beyond the ones
 * named, so no env, token or `continue-on-error` can reach them. No other step of any job runs the
 * receipt, names the delivery folder or uploads a `kalfa-config-` name.
 */
const keptArchive = (jobs: Record<string, unknown>, require: Require): void => {
  const tests = steps(map(jobs[TESTS_JOB]));
  const vitest = tests.findIndex((s) => s["run"] === WHOLE_NEXT);
  const receipts = tests.filter((s) => s["run"] === RECEIPT);

  const uploadsKept = (s: Record<string, unknown>) => {
    const name = map(s["with"])["name"];

    return uses(s, "actions/upload-artifact") && Predicate.isString(name) && name.startsWith(KEPT);
  };

  const archives = tests.filter((s) => s["name"] === "package archive" || uploadsKept(s));

  const [receipt] = receipts,
    [archive] = archives;

  const sameKeys = (step: Record<string, unknown>, keys: readonly string[]) =>
    JSON.stringify(Rec.keys(step).toSorted()) === JSON.stringify(keys.toSorted());

  require(receipts.length === 1 &&
    receipt !== undefined &&
    receipt["name"] === "package receipt" &&
    receipt["id"] === "receipt" &&
    compact(receipt["if"]) === compact(RECEIPT_IF) &&
    readsKey(receipt["timeout-minutes"], "scheduled_package_timeout_minutes") &&
    sameKeys(receipt, ["name", "id", "if", "timeout-minutes", "run"]) &&
    vitest >= 0 &&
    tests.indexOf(receipt) ===
      vitest +
        1, `SC22: ${TESTS_JOB} runs ${RECEIPT} once, as the step named package receipt right after the vitest step, on main's ref and the numbered legs only, within a minute, with no env, token or continue-on-error`);

  const given = map(archive?.["with"]);

  const paths = Predicate.isString(given["path"])
    ? given["path"]
        .trim()
        .split(/\r?\n/)
        .map((path) => path.trim())
    : [];

  const days = given["retention-days"];

  require(archives.length === 1 &&
    archive !== undefined &&
    receipt !== undefined &&
    archive["name"] === "package archive" &&
    uses(archive, "actions/upload-artifact") &&
    compact(archive["if"]) === compact(ARCHIVE_IF) &&
    readsKey(archive["timeout-minutes"], "scheduled_package_timeout_minutes") &&
    sameKeys(archive, ["name", "if", "timeout-minutes", "uses", "with"]) &&
    sameKeys(given, ["name", "path", "if-no-files-found", "retention-days"]) &&
    given["name"] === ARCHIVE_NAME &&
    JSON.stringify(paths) === JSON.stringify(ARCHIVE_PATHS) &&
    given["if-no-files-found"] === "error" &&
    readsKey(days, "package_retention_days") &&
    tests.indexOf(archive) ===
      tests.indexOf(receipt) +
        1, `SC22: ${TESTS_JOB} uploads the archive once, as the step named package archive right after the receipt, on main's ref and the receipt's kept, with the two exact paths and the archive's name, if-no-files-found: error, a retention of whole days and a minute's limit`);

  require(Rec.values(jobs).every((job) =>
    allSteps(map(job)).every(
      (s) =>
        s === receipt ||
        s === archive ||
        (!(Predicate.isString(s["run"]) && s["run"].includes("--receipt")) && !JSON.stringify(s).includes(KEPT)),
    ),
  ), `SC22: no other step of any job runs the receipt, names the delivery folder or uploads a name starting ${KEPT}`);
};

/**
 * A job's step of the `needs` chain: 0 for a job that needs nothing, else one past the deepest job
 * it needs. A job that needs one that is not there, or a loop, counts as 0: GitHub refuses such a
 * workflow, and the other rules name what is wrong.
 */
const depth = (jobs: Record<string, unknown>, name: string, seen: readonly string[] = []): number => {
  const needs = map(jobs[name])["needs"];
  const list = Predicate.isString(needs) ? [needs] : Array.isArray(needs) ? needs : [];

  const known = list.filter(
    (need): need is string => Predicate.isString(need) && need in jobs && !seen.includes(need) && need !== name,
  );

  return known.length === 0 ? 0 : 1 + Math.max(...known.map((need) => depth(jobs, need, [...seen, name])));
};

/**
 * scheduled.yaml's shape. `check` is check.yaml's text: the schedule runs next on its full matrix
 * of legs, so the measured split (vitest.shards.ts) and each leg's `/N` hold for both. `schema` is
 * CI_CONFIG's, the kept one by default, whose ranges and relations hold the settings this file reads.
 */
export const lintScheduled = (text: string, check: string, schema: ConfigSchema | undefined = SCHEMA): string[] => {
  const parsed = Result.try((): unknown => parse(text));

  if (Result.isFailure(parsed)) {
    return ["scheduled.yaml: invalid YAML"];
  }

  const workflow = map(parsed.success),
    on = map(workflow["on"]),
    jobs = map(workflow["jobs"]);

  const errors: string[] = [];

  const require = (holds: boolean, reason: string) => {
    if (!holds) {
      errors.push(`scheduled.yaml: ${reason}`);
    }
  };

  // SC1. A push to main, the hourly catch-up and a hand start, nothing else (main's full run starts on a push to main and an hourly catch-up): no pull request
  // or queue runs the whole suite, and a push to any other branch does not either. The push takes
  // every path, since the gate, not a path filter, decides. The catch-up is hourly at a fixed minute.
  const crons = Array.isArray(on["schedule"]) ? on["schedule"] : [];
  require(JSON.stringify(Rec.keys(on).toSorted()) === JSON.stringify(["push", "schedule", "workflow_dispatch"]) &&
    JSON.stringify(on["push"]) === JSON.stringify({ branches: ["main"] }) &&
    crons.length === 1 &&
    Rec.keys(map(crons[0])).length === 1 &&
    Predicate.isString(map(crons[0])["cron"]) &&
    HOURLY.test(
      String(map(crons[0])["cron"]),
    ), "SC1: it runs on a push to main, on one hourly schedule at a minute from 1 to 59, and by hand, on no other event");
  // SC16. The workflow has no env of its own: its settings are CI_CONFIG keys, which no workflow-level value may read
  // before the gate checks them (config.ts's R5). The gap is the gate step's GAP_MINUTES, read from a key the schema
  // holds at an hour at least (the full-run timing rule's binding constraint); the two counts of legs at once are
  // checked in jobSlots. A person changes each in CI_CONFIG, with no commit.
  const gap = map(steps(map(jobs[GATE_JOB])).find((s) => s["id"] === GATE_STEP)?.["env"])[GAP];
  require(!("env" in workflow) &&
    readsKey(gap, GAP_KEY) &&
    (rangeOf(GAP_KEY, schema)?.least ?? 0) >=
      LEAST_GAP, `SC16: the workflow sets no env, and the gate's ${GAP} reads ${GAP_KEY}, which the schema holds at ${LEAST_GAP} minutes or more`);
  // SC2. One run per ref at a time. Main's triggers share a queue; branch proofs have their own.
  const concurrency = map(workflow["concurrency"]);
  require(Predicate.isString(concurrency["group"]) &&
    /^scheduled-\$\{\{\s*github\.ref\s*\}\}$/i.test(concurrency["group"]) &&
    concurrency["cancel-in-progress"] ===
      false, "SC2: one run per ref at a time, in the shared per-ref group, and none cut short");

  // SC3. The token reads runs (the time tables) and the checkout, and no more: `actions: write`
  // is what canceling a run takes. Only the report may write issues, and it may read runs to find
  // the last green one.
  require(JSON.stringify(workflow["permissions"]) ===
    JSON.stringify(READS), "SC3: the workflow's token grants actions: read and contents: read, nothing more");
  require(JSON.stringify(map(jobs[VERDICT])["permissions"]) ===
    JSON.stringify({
      actions: "read",
      contents: "read",
      issues: "write",
    }), "SC3: the report job's token reads actions and contents and writes issues, nothing more");

  for (const [name, job] of Rec.toEntries(jobs).filter(([name]) => name !== VERDICT)) {
    require(!("permissions" in map(job)), `SC3: ${name} keeps the workflow's token, which cannot cancel a run`);
  }

  // SC4. The same rules as check.yaml's F1, F2 and F4, with the report job as the verdict: no step
  // cancels the run (a canceled run ends `cancelled`, never `failure`), no other job runs on
  // `always()`, every job has a time limit, and no checkout keeps the token in .git/config. The test
  // job's limit is an expression by its leg's suite, and SC13 pins it exactly.
  for (const [name, job] of Rec.toEntries(jobs)) {
    const limit = map(job)["timeout-minutes"];
    require(keyOf(limit) !== undefined ||
      (name === TESTS_JOB && Predicate.isString(limit)), `SC4: ${name} sets timeout-minutes, a CI_CONFIG key`);

    for (const step of steps(map(job)).filter((s) => uses(s, "actions/checkout"))) {
      require(map(step["with"])["persist-credentials"] ===
        false, `SC4: ${name}'s checkout sets persist-credentials: false, so the token stays out of .git/config`);
    }

    require(!allSteps(map(job)).some(
      cancels,
    ), `SC4: no step of ${name} cancels the run: a canceled run ends cancelled, never failure`);

    if (name === VERDICT) {
      continue;
    }

    require(!compact(map(job)["if"]).includes(
      "always()",
    ), `SC4: ${name} stops with its run: only the report runs on always()`);
  }

  // SC5. The report judges every other job, after any result, on every branch, with scheduled.mjs,
  // and its failure shows: it is the job that fails for a red run. It skips only a run whose gate
  // said `false`, so a skipped run neither judges nor closes the issue, and a gate that failed is
  // judged red. It, the gate's step and the time tables are the steps that get the token.
  const report = map(jobs[VERDICT]),
    others = Rec.keys(jobs).filter((name) => name !== VERDICT);

  const needed = Array.isArray(report["needs"]) ? report["needs"] : [];
  require(needed.length === others.length &&
    others.every((name) => needed.includes(name)) &&
    compact(report["if"]) ===
      compact(
        REPORT_IF,
      ), "SC5: the report needs every other job, and runs after any result, on every branch, unless the gate said false");
  const judged = steps(report).filter((s) => "run" in s);

  // Each suite's limit, as `LIMIT_<SUITE>`, equal to its test steps' `timeout-minutes` (SC13):
  // scheduled.mjs tells a timed-out leg from a red or a canceled one by it, and reads a leg's suite
  // from its name's shard, so no job sets a `name` of its own.
  const env = {
    ...REPORT_ENV,
    ...Rec.fromEntries(
      // SAFETY: `Rec.keys` of the `as const` SUITES object answers exactly its keys, as strings.
      (Rec.keys(SUITES) as (keyof typeof SUITES)[]).map((suite) => [
        `LIMIT_${suite.toUpperCase()}`,
        limitOf(jobs, suite),
      ]),
    ),
    SHOWN: `\${{ ${key("scheduled_report_shown")} }}`,
  };

  require(Rec.values(jobs).every(
    (job) => !("name" in map(job)),
  ), "SC5: no job sets a name, so a leg's name is its job's id and its shard");
  require(judged.length === 1 &&
    judged[0]?.["run"] === REPORT &&
    JSON.stringify(judged[0]?.["env"]) === JSON.stringify(env) &&
    !("if" in (judged[0] ?? {})) &&
    judged[0]?.["continue-on-error"] ===
      undefined, `SC5: the report runs ${REPORT} once, with the needs, the results, the token, each suite's time limit and how many failing tests it lists, and its failure shows`);
  // The legs' time tables read their own job's steps with it too (TT1 pins their env), and the
  // gate's step reads the run list (SC14 pins its env).
  const gateJob = map(jobs[GATE_JOB]);
  const gateRuns = steps(gateJob).filter((s) => "run" in s && !isCheck(s));
  require(Rec.values(jobs).every((job) =>
    steps(map(job)).every(
      (s) =>
        s === judged[0] ||
        s["run"] === TIME_TABLE ||
        (gateRuns.length === 1 && s === gateRuns[0]) ||
        !/github\.token|secrets\./.test(JSON.stringify(s)),
    ),
  ), "SC5: only the report step, the gate's step and the time tables get the token, and no step a secret");

  // SC14. The gate is the first job: it needs nothing and runs on every run, its one command is
  // gate.mjs, with the token and its settings, in a step whose `start` is the job's one output, after a
  // checkout of .github/ci alone, as the report's, and CI_CONFIG's check between the two.
  const gateCheckouts = steps(gateJob).filter((s) => uses(s, "actions/checkout"));
  require(GATE_JOB in jobs &&
    !("needs" in gateJob) &&
    !("if" in gateJob) &&
    gateRuns.length === 1 &&
    gateRuns[0]?.["id"] === GATE_STEP &&
    gateRuns[0]?.["run"] === GATE &&
    JSON.stringify(gateRuns[0]?.["env"]) === JSON.stringify(GATE_ENV) &&
    JSON.stringify(gateJob["outputs"]) === JSON.stringify(GATE_OUTPUTS) &&
    gateCheckouts.length === 1 &&
    map(gateCheckouts[0]?.["with"])["sparse-checkout"] === ".github/ci" &&
    JSON.stringify(
      steps(gateJob).map((s) => (uses(s, "actions/checkout") ? "checkout" : isCheck(s) ? "check" : s["id"])),
    ) ===
      JSON.stringify([
        "checkout",
        "check",
        GATE_STEP,
      ]), `SC14: the ${GATE_JOB} job needs nothing, checks CI_CONFIG after its checkout, runs ${GATE} once with the token and its settings, and gives its start as its one output`);
  // Every way the gate ends with no `start` ends its job `failure`, so the report judges the run
  // red: each of its steps has a whole time limit of its own, which ends that step `failure`, and
  // the job's own limit is a backstop past their sum, since a job that hits its own limit ends
  // `cancelled`, which the report reads as a run a person stopped (the review of pull request 1404).
  // No `continue-on-error` on the job or a step, which would turn a failed read into a success with
  // an empty `start`, and no `if` on a step, since a skipped step ends the job `success` with no
  // `start` too (the recheck of pull request 1404).
  // Each limit is a CI_CONFIG key: the job's and the two steps' up to the check read it with `|| '{}'`, and the schema
  // holds the steps' keys, added up, under the job's (config.ts's R6).
  const gateLimits = steps(gateJob).map((s) => keyOf(s["timeout-minutes"]));
  const gateLimit = gateJob["timeout-minutes"];
  const gateKey = keyOf(gateLimit);
  require(gateLimits.length > 0 &&
    gateLimits.every((limit) => limit !== undefined) &&
    gateKey !== undefined &&
    readsKeyOrNone(gateLimit, gateKey) &&
    holdsUnder(
      gateLimits.flatMap((limit) => (limit === undefined ? [] : [limit])),
      gateKey,
      schema,
    ) &&
    !("continue-on-error" in gateJob) &&
    steps(gateJob).every(
      (s) => !("if" in s) && !("continue-on-error" in s),
    ), `SC14: every step of the ${GATE_JOB} job runs on every run, with a whole timeout-minutes of its own inside the job's, and neither the job nor a step continues on error, so a gate that gives no start fails`);

  // SC15. The tests run only when the gate said `true`: a gate that said `false` or failed starts
  // none. They run the full set wherever `select` did not run, which is every run on main, and on a
  // branch whose `select` said `full` (a branch's proof run runs only the tests its change reaches). A select that failed starts no full set.
  const testsJob = map(jobs[TESTS_JOB]);
  require(JSON.stringify(testsJob["needs"]) === JSON.stringify([GATE_JOB, SELECT_JOB]) &&
    compact(testsJob["if"]) ===
      compact(
        TESTS_IF,
      ), `SC15: ${TESTS_JOB} needs the ${GATE_JOB} and ${SELECT_JOB}, and runs only when the gate said start=true and ${SELECT_JOB} was skipped or said full`);

  // SC17. `select` runs only on a hand start on a branch other than main, after the gate said
  // `true` (a branch's proof run runs only the tests its change reaches): a push to main, the catch-up and a hand start on main skip it, so SC15's `tests`
  // runs every test there. It runs proof.ts once, in a step whose outputs are the job's,
  // with the most legs at once (`MOST`, the `changed` matrix's `max-parallel` and PROOF_SLOTS, SC6, SC19), the legs' test
  // step limit (`LIMIT`, next's, SC18), where its record goes and the hand start's two inputs (`SCOPE`
  // and `LAW`, read as `inputs.scope` and `inputs.law`, SC21), and no token. It checks out the
  // whole history, to diff the branch with origin/main from their merge base, and keeps the record
  // as `proof-set` after a red step too.
  const commandsOf = (job: Record<string, unknown>) =>
    steps(job).flatMap((s) => (Predicate.isString(s["run"]) ? [s["run"]] : []));

  const select = map(jobs[SELECT_JOB]);
  const selectSteps = steps(select);
  const selectRuns = selectSteps.filter((s) => "run" in s && s["run"] !== "pnpm install --frozen-lockfile");
  const selectEnv = map(selectRuns[0]?.["env"]);
  const selectOutputs = { ...SELECT_OUTPUTS, slots: SLOT_OUTPUT };
  const selectKeys = ["MOST", "LIMIT", "RECORD", "RUN_NUMBER", "SCOPE", "LAW", "INTEGRATION"];
  const selectCheckouts = selectSteps.filter((s) => uses(s, "actions/checkout"));
  const records = selectSteps.filter((s) => uses(s, "actions/upload-artifact") && map(s["with"])["path"] === RECORD);
  require(SELECT_JOB in jobs &&
    JSON.stringify(select["needs"]) === JSON.stringify([GATE_JOB]) &&
    compact(select["if"]) === compact(SELECT_IF) &&
    JSON.stringify(select["outputs"]) === JSON.stringify(selectOutputs) &&
    selectRuns.length === 1 &&
    selectRuns[0]?.["id"] === SELECT_STEP &&
    selectRuns[0]?.["run"] === SELECT &&
    !("if" in (selectRuns[0] ?? {})) &&
    JSON.stringify(Object.keys(selectEnv)) === JSON.stringify(selectKeys) &&
    selectEnv["RUN_NUMBER"] === RUN_NUMBER &&
    selectEnv["RECORD"] === RECORD &&
    readsOnly(selectEnv["SCOPE"], SELECT_READS.SCOPE) &&
    readsOnly(selectEnv["LAW"], SELECT_READS.LAW) &&
    readsOnly(selectEnv["INTEGRATION"], SELECT_READS.INTEGRATION) &&
    selectCheckouts.length === 1 &&
    map(selectCheckouts[0]?.["with"])["fetch-depth"] === 0 &&
    records.length === 1 &&
    map(records[0]?.["with"])["name"] === "proof-set" &&
    compact(records[0]?.["if"]) === "!cancelled()" &&
    selectSteps.indexOf(records[0] ?? {}) >
      selectSteps.indexOf(
        selectRuns[0] ?? {},
      ), `SC17: ${SELECT_JOB} runs ${SELECT} once, only on a hand start on a branch other than main, after the gate said start=true, with the whole history, and keeps its record as proof-set`);

  // SC18. `changed` runs a changed set's legs (a branch's proof run runs only the tests its change reaches): only when `select` said `changed` with a leg,
  // so it and `tests` never run in one run, each leg exactly its own list over every project
  // proof.ts lists, both integration projects among them, at next's test step limit with the
  // same backstop, chromium first when its list holds a visual file, and nothing else.
  const changed = map(jobs[CHANGED_JOB]);
  const changedSteps = steps(changed);
  const changedRuns = changedSteps.filter((s) => s["run"] === CHANGED_RUN);
  const nextLimitHere = limitOf(jobs, "next");
  require(CHANGED_JOB in jobs &&
    JSON.stringify(changed["needs"]) === JSON.stringify([GATE_JOB, SELECT_JOB]) &&
    compact(changed["if"]) === compact(CHANGED_IF) &&
    map(map(changed["strategy"])["matrix"])["shard"] === CHANGED_LEGS &&
    Object.keys(map(map(changed["strategy"])["matrix"])).length === 1 &&
    changedRuns.length === 1 &&
    JSON.stringify(map(changedRuns[0]?.["env"])) ===
      JSON.stringify({ FILES: `\${{ ${LEG_FILES} }}`, LEG: `\${{ matrix.shard }}`, FABRIKA_TEST_DEPTH: DEPTH }) &&
    !("if" in (changedRuns[0] ?? {})) &&
    keyOf(nextLimitHere) !== undefined &&
    changedRuns[0]?.["timeout-minutes"] === nextLimitHere &&
    selectEnv["LIMIT"] === nextLimitHere &&
    readsKey(changed["timeout-minutes"], NEXT_JOB_KEY) &&
    changedSteps.some(
      (s) => s["run"] === chromium && compact(s["if"]) === compact(`contains(${LEG_FILES}, '.visual.test.')`),
    ) &&
    JSON.stringify(commandsOf(changed).toSorted()) ===
      JSON.stringify(
        ["pnpm install --frozen-lockfile", chromium, CHANGED_RUN, TIME_TABLE].toSorted(),
      ), `SC18: ${CHANGED_JOB} runs only when ${SELECT_JOB} said changed with a leg, each leg its own list over proof.ts's projects, both integration projects among them, at next's limit and backstop, select's LIMIT that limit, chromium first for a visual file, and nothing else`);

  const changedKept = changedSteps.filter(
    (s) => uses(s, "actions/upload-artifact") && map(s["with"])["path"] === `\${{ runner.temp }}/results.json`,
  );

  require(changedKept.length === 1 &&
    compact(changedKept[0]?.["if"]) === "!cancelled()" &&
    changedSteps.indexOf(changedKept[0] ?? {}) >
      changedSteps.indexOf(
        changedRuns[0] ?? {},
      ), `SC10: ${CHANGED_JOB} uploads its report after its tests, even after a red one`);
  errors.push(...timed(CHANGED_JOB, changed, "results.json").map((reason) => `scheduled.yaml: ${reason}`));

  // SC6. Every test leg a run starts is in one matrix: the test job's, or on a branch's changed set
  // the `changed` job's, which SC15 and SC18 keep from running in one run. The gate, `select` and
  // the report are the only other jobs: GitHub's fail-fast stops only the legs of the red leg's own
  // matrix (probe run 43778347612), so a second matrix in one run would run on to its end after a red
  // leg, as the stop step never let it. At most BUDGET machines at once: jobs run together only at
  // the same step of the `needs` chain, so each step counts its jobs, a matrix its `max-parallel` and
  // any other job one, and the two test matrices, which never run together, count as the larger.
  // A matrix sets it, runs no more at once than it has legs (the `changed` legs: no more than proof.ts
  // makes, its `MOST`, PROOF_SLOTS), and stops its other legs once one failed, which leaves the run's conclusion
  // `failure`.
  const MATRICES = [TESTS_JOB, CHANGED_JOB];
  require(JSON.stringify(others.toSorted()) === JSON.stringify([GATE_JOB, SELECT_JOB, ...MATRICES].toSorted()) &&
    Rec.toEntries(jobs).every(
      ([name, job]) => MATRICES.includes(name) || !("strategy" in map(job)),
    ), `SC6: every test leg a run starts is in one matrix, the ${TESTS_JOB} job or the ${CHANGED_JOB} job, so its first red leg stops all the others`);
  const atOnce = new Map<number, number>();
  const matrixAt = new Map<number, number>();
  const testPins = pinsOf(map(map(jobs[TESTS_JOB])["concurrency"])["group"]);
  const main = slotsOf(testPins?.main);
  const proof = slotsOf(testPins?.proof);

  // SC16. The two settings of legs at once may only go down: the schema caps each at its ref's count of groups.
  require(cappedAt(MAIN_SLOTS, main, schema) &&
    cappedAt(
      PROOF_SLOTS,
      proof,
      schema,
    ), `SC16: the schema caps ${MAIN_SLOTS} and ${PROOF_SLOTS} at the count of main's and a proof's groups`);

  // The test job runs scheduled_main_slots legs at once on main and scheduled_proof_slots on any other ref, each a
  // CI_CONFIG key the schema caps at its ref's groups (SC16): GitHub allows no `env` in `strategy`, so `max-parallel`
  // reads the two keys by the ref. At most its ref's groups run at once whatever it says, so the budget counts those.
  require(compact(map(map(jobs[TESTS_JOB])["strategy"])["max-parallel"]) ===
    `${ON_MAIN.replaceAll(" ", "")}&&${key(MAIN_SLOTS)}||${key(PROOF_SLOTS)}`, `SC6: ${TESTS_JOB}'s max-parallel is \${{ ${ON_MAIN} && ${key(MAIN_SLOTS)} || ${key(PROOF_SLOTS)} }}, the legs at once of its ref`);

  for (const [name, job] of Rec.toEntries(jobs).map(([name, job]) => [name, map(job)] as const)) {
    const strategy = map(job["strategy"]);
    const most = strategy["max-parallel"];
    const legsHere = listed(job).length;

    if (name === TESTS_JOB) {
      require(main !== undefined &&
        proof !== undefined &&
        Math.max(main, proof) <= legsHere &&
        strategy["fail-fast"] ===
          true, `SC6: ${name} sets max-parallel to at most its legs, and its first red leg stops the others`);
    } else if ("strategy" in job) {
      require(readsKey(most, PROOF_SLOTS) &&
        readsKey(selectEnv["MOST"], PROOF_SLOTS) &&
        strategy["fail-fast"] ===
          true, `SC6: ${name} sets max-parallel to at most its legs, and its first red leg stops the others`);
    }

    const at = depth(jobs, name);

    // A matrix's legs at once are its groups at most: the test job's larger ref's, and `changed`'s the proof groups.
    const machines =
      name === TESTS_JOB ? Math.max(main ?? legsHere, proof ?? legsHere) : "strategy" in job ? (proof ?? Infinity) : 1;

    if (MATRICES.includes(name)) {
      matrixAt.set(at, Math.max(matrixAt.get(at) ?? 0, machines));
    } else {
      atOnce.set(at, (atOnce.get(at) ?? 0) + machines);
    }
  }

  for (const [at, machines] of matrixAt) {
    atOnce.set(at, (atOnce.get(at) ?? 0) + machines);
  }

  require([...atOnce.values()].every(
    (machines) => machines <= BUDGET,
  ), `SC6: its jobs take at most ${BUDGET} machines at once, half of the 20 runners`);

  jobSlots(workflow, require);
  dispatchInputs(workflow, require);

  // SC7. All of next/ on check.yaml's full matrix, each leg's `/N` its kind's count, nothing
  // narrowed. A `--changed`, a `$FILTER` or a list would make it the merge line's selection again.
  // The test job lists check.yaml's legs, each once, among the tooling legs (SC8); their order is
  // SC20's, the start order, and no longer check.yaml's.
  const tests = map(jobs[TESTS_JOB]),
    testSteps = steps(tests),
    shards = listed(tests),
    toolingLegs = shards.filter((shard) => Predicate.isString(shard) && shard.startsWith(TOOLING_LEG)),
    nextLegs = shards.filter((shard) => !toolingLegs.includes(shard)),
    legsOfCheck = legs(nextJob(check)),
    e2eCount = ends(legsOfCheck).length,
    vitestCount = numbered(legsOfCheck).length;

  require(legsOfCheck.length > 0 &&
    JSON.stringify(nextLegs.toSorted()) ===
      JSON.stringify(
        legsOfCheck.toSorted(),
      ), "SC7: the test job's next legs are check.yaml's full matrix of next legs, each once");
  const vitest = testSteps.filter((s) => s["run"] === WHOLE_NEXT);
  const e2e = testSteps.filter((s) => s["run"] === WHOLE_E2E);
  require(vitest.length === 1 &&
    compact(vitest[0]?.["if"]) === compact(`!${ON_E2E} && !${ON_TOOLING}`) &&
    map(vitest[0]?.["env"])["SHARD"] ===
      `\${{ matrix.shard }}/${vitestCount}`, "SC7: next runs vitest once, on the numbered legs, each its share of them");
  require(compact(map(vitest[0]?.["env"])["PROJECTS"]) ===
    compact(
      NEXT_PROJECTS,
    ), "SC7: next's vitest legs run the next and next-integration projects on main, and next alone on a branch's full set, which runs no real-resource law");
  require(e2e.length === 1 &&
    compact(e2e[0]?.["if"]) === ON_E2E &&
    map(e2e[0]?.["env"])["SHARD"] ===
      `\${{ matrix.shard }}/${e2eCount}`, "SC7: next runs every visual file once, on the e2e legs, each its share of them");
  require(testSteps.some(
    (s) => s["run"] === chromium && compact(s["if"]) === compact(`${ON_E2E} && ${VISUAL_FILES}`),
  ), "SC7: next fetches chromium on the e2e legs, once a visual file exists");

  // SC8. Every tooling test on the tooling legs, `tooling-1` to `tooling-N`, nothing narrowed.
  const toolingRuns = testSteps.filter((s) => s["run"] === WHOLE_TOOLING);
  require(toolingRuns.length === 1 &&
    compact(toolingRuns[0]?.["if"]) === ON_TOOLING &&
    map(toolingRuns[0]?.["env"])["SHARD"] === `\${{ matrix.shard }}/${toolingLegs.length}` &&
    toolingLegs.length > 0 &&
    JSON.stringify(toolingLegs.toSorted()) ===
      JSON.stringify(
        Array.from({ length: toolingLegs.length }, (_, i) => `${TOOLING_LEG}${i + 1}`),
      ), "SC8: the tooling legs run every tooling test once, legs tooling-1 to tooling-N, each its share of them");
  require(compact(map(toolingRuns[0]?.["env"])["PROJECTS"]) ===
    compact(
      TOOLING_PROJECTS,
    ), "SC8: the tooling legs run the tooling and tooling-integration projects on main, and tooling alone on a branch's full set, which runs no tooling law that starts a process");

  // SC9. The commands are only these: no step runs another test command or narrows one.
  require(JSON.stringify(commandsOf(tests).toSorted()) ===
    JSON.stringify(
      [
        "pnpm install --frozen-lockfile",
        WHOLE_NEXT,
        RECEIPT,
        chromium,
        WHOLE_E2E,
        WHOLE_TOOLING,
        TIME_TABLE,
      ].toSorted(),
    ), "SC9: the test job runs only its install, its whole-suite commands, the package receipt and its time table");
  keptArchive(jobs, require);

  // SC10. The test job keeps each leg's Vitest report after a red step, so the report job can name
  // the failing tests.
  const kept = testSteps.filter(
    (s) => uses(s, "actions/upload-artifact") && map(s["with"])["path"] === `\${{ runner.temp }}/results.json`,
  );

  const last = testSteps.findLastIndex((s) => Predicate.isString(s["run"]) && s["run"].includes(RESULTS));
  require(kept.length === 1 &&
    compact(kept[0]?.["if"]) === "!cancelled()" &&
    testSteps.indexOf(kept[0] ?? {}) >
      last, `SC10: ${TESTS_JOB} uploads its report after its tests, even after a red one`);
  // TT1 and TT2, as in check.yaml.
  errors.push(...timed(TESTS_JOB, tests, "results.json").map((reason) => `scheduled.yaml: ${reason}`));

  // SC11. Every test leg runs at full depth: a law that reads FABRIKA_TEST_DEPTH runs its full case
  // count here, and unset means `fast`, as on the merge line (pull request 1274).
  for (const [legs, command] of [
    ["next's vitest legs", WHOLE_NEXT],
    ["the e2e legs", WHOLE_E2E],
    ["the tooling legs", WHOLE_TOOLING],
  ] as const) {
    const found = Rec.values(jobs).flatMap((job) => steps(map(job)).filter((s) => s["run"] === command));
    require(found.length > 0 &&
      found.every(
        (s) => map(s["env"])["FABRIKA_TEST_DEPTH"] === DEPTH,
      ), `SC11: every step of ${legs} sets FABRIKA_TEST_DEPTH: ${DEPTH}`);
  }

  // SC12. SC2's group holds every run on the same ref, so a waiting run is
  // never replaced: GitHub's default queue keeps one waiting and cancels it when a newer run queues.
  require(map(workflow["concurrency"])["queue"] === "max", "SC12: a newer run never cancels a waiting one: queue: max");

  // SC13. The time limit sits on each test step, and the job's own is a backstop past its leg's
  // suite's, each a CI_CONFIG key. A step that runs into its limit ends `failure`, and so does the run; a
  // job that runs into its own ends `cancelled`, and so does the run, even when the report fails
  // after it (probe runs 43778586135 and 43778355238 on a throwaway copy of this workflow). The
  // job's limit may read `matrix` (GitHub's docs, "Contexts reference"). The schema holds each suite's
  // step limit, with its leg's time table and timings, under its job limit, so the step ends first.
  const nextLimit = keyOf(limitOf(jobs, "next")),
    toolingLimit = keyOf(limitOf(jobs, "tooling"));

  for (const [suite, limit] of [
    ["next", nextLimit],
    ["tooling", toolingLimit],
  ] as const) {
    require(limit !== undefined, `SC13: ${suite}'s test steps share one timeout-minutes, a CI_CONFIG key`);
  }

  const after = ["time_table_timeout_minutes", "timings_timeout_minutes"];

  require(nextLimit !== undefined &&
    toolingLimit !== undefined &&
    compact(tests["timeout-minutes"]) === compact(BACKSTOPS) &&
    holdsUnder([nextLimit, ...after], NEXT_JOB_KEY, schema) &&
    holdsUnder(
      [toolingLimit, ...after],
      TOOLING_JOB_KEY,
      schema,
    ), `SC13: ${TESTS_JOB}'s own timeout-minutes reads each suite's job limit, which the schema holds past its step limit, time table and timings`);

  return errors;
};

// Proof preflight reads the workflow at its exact source head, without executing that source.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3 || process.argv[2] !== "--job-slots") {
    console.error("usage: scheduled.ts --job-slots < scheduled.yaml");
    process.exitCode = 2;
  } else {
    const input = Result.try((): unknown => parse(readFileSync(0, "utf8")));
    const errors: string[] = [];

    if (Result.isFailure(input)) {
      errors.push("scheduled.yaml: invalid YAML");
    } else {
      jobSlots(map(input.success), (holds, reason) => {
        if (!holds) {
          errors.push(`scheduled.yaml: ${reason}`);
        }
      });
    }

    if (errors.length === 0) {
      console.log("scheduled job slots conform");
    } else {
      for (const error of errors) {
        console.error(error);
      }

      process.exitCode = 1;
    }
  }
}
