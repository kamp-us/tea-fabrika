// What the laws of `@kalfa/ci/github` share: the generators of the plan's classes and the model the laws are read against. The model is the test's own copy
// of the plan's rules (the branch name's escapes, the translation table and the rule that tells a cancel from an ending), written as plain data, so a case
// is valid whatever the code under test does. Each law makes, from each value it draws, one case for every class the plan names, so every class is
// reached in every run and no run can pass on less.
//
// The runs and jobs are written as GitHub sends them (snake_case JSON, times as text), and a law decodes them with the routes' own Schemas, so the laws
// read what the host reads.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SettingGroup } from "@kalfa/config";
import { Arbitrary, Array as Arr, ConfigProvider, Effect, FileSystem, Layer, Path, Schema } from "effect";
import * as Settings from "./Settings.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 216400;

// ---- the small tools the generators are built from

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

/** Between `minLength` and `maxLength` characters, each one of `alphabet`. */
const text = (alphabet: ReadonlyArray<string>, minLength: number, maxLength: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet), { minLength, maxLength }).pipe(Arbitrary.map((drawn) => drawn.join("")));

const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];

const UPPER = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

const DIGITS = [..."0123456789"];

const ALNUM = [...UPPER, ...LOWER, ...DIGITS];

/** The characters of an entry id, so of a build id: letters, digits, `-`, `_`, `.` and `:`. */
const ID_CHARS = [...ALNUM, "-", "_", ".", ":"];

/** The longest part of a ref CI writes: one part of a ref is one file name, at most 255 bytes on the common file systems, and 200 leaves room. */
export const PART_LIMIT = 200;

// ---- the branch name: the plan's classes (a) to (d)

/** What a branch law draws once: the fill of each id, and the pieces of the prefixes and of the names CI never made. */
export const branchTexture = Arbitrary.all({
  single: pick(ID_CHARS),
  middle: text(ID_CHARS, 60, 60),
  long: text(ID_CHARS, 255, 255),
  word: text(LOWER, 1, 12),
  part: text([...ALNUM, "-"], 1, 20),
  parts: between(1, 4),
  over: text(ALNUM, PART_LIMIT + 1, PART_LIMIT + 40),
  short: text(ALNUM, 1, PART_LIMIT - 1),
});

type BranchTexture = typeof branchTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The marks the plan's class (a) holds in every id longer than one character: `_`, `.`, `:`, `-`, `..`, a leading `.`, `__` and `_c`. */
const MARKED = "._.:-..__x_c";

/** An id of exactly `length` characters made of a fill, with `MARKED` at its start when it is long enough to hold it. */
const marked = (fill: string, length: number): string =>
  length >= MARKED.length ? `${MARKED}${fill}`.slice(0, length) : fill.slice(0, length);

/** The plan's class (a): build ids of 1, 60 and 255 characters, each longer one holding every mark. */
export const buildIds = (texture: BranchTexture): ReadonlyArray<string> => [
  texture.single,
  marked(texture.middle, 60),
  marked(texture.long, 255),
  // An id whose escapes fall on a part's edge: 199 plain characters, then `:`, which is written `_c` across the cut.
  `${"a".repeat(PART_LIMIT - 1)}:${texture.middle}`.slice(0, 255),
];

/** The plan's class (c): prefixes the setting takes, the two the plan names and one drawn. */
export const goodPrefixes = (texture: BranchTexture): ReadonlyArray<string> => [
  "kalfa-ci",
  "a/b-c",
  Array.from({ length: texture.parts }, (_, index) => `${Arr.getUnsafe(ALNUM, index * 7)}${texture.part}`).join("/"),
];

/** The plan's class (d): prefixes the setting refuses, each with what it breaks. */
export const badPrefixes: ReadonlyArray<{ readonly label: string; readonly value: string }> = [
  { label: "empty", value: "" },
  { label: "an empty part", value: "a//b" },
  { label: "a part that starts with a dot", value: ".a" },
  { label: "a part that ends .lock", value: "a.lock" },
  { label: "a colon", value: "a:b" },
  { label: "a trailing slash", value: "-a/" },
];

/** The plan's class (b): names CI never made under a prefix, each with why it is not CI's. */
export const strangeNames = (prefix: string, texture: BranchTexture): ReadonlyArray<{ readonly label: string; readonly name: string }> => [
  { label: "another prefix", name: `other${texture.word}/build_c${texture.word}` },
  { label: "the bare prefix", name: prefix },
  { label: "the prefix and a slash", name: `${prefix}/` },
  { label: "a name that only starts like the prefix", name: `${prefix}${texture.word}/build_c${texture.word}` },
  { label: "an unknown escape", name: `${prefix}/${texture.word}_x` },
  { label: "a lone escape mark at the end", name: `${prefix}/${texture.word}_` },
  { label: "a part over 200 characters", name: `${prefix}/${texture.over}` },
  { label: "a part before the last one shorter than 200 characters", name: `${prefix}/${texture.short}/${texture.word}` },
  { label: "an empty last part", name: `${prefix}/${"a".repeat(PART_LIMIT)}/` },
  { label: "a dot written as itself", name: `${prefix}/${texture.word}.${texture.word}` },
  { label: "a colon written as itself", name: `${prefix}/${texture.word}:${texture.word}` },
  { label: "a build id over 255 characters", name: `${prefix}/${"a".repeat(PART_LIMIT)}/${"b".repeat(56)}` },
  { label: "main", name: "main" },
];

/**
 * Whether a branch name is one git takes, by git's own rules for a ref (`git check-ref-format`): no part empty, starting with `.` or ending `.lock`; no
 * `..`, `@{`, control character, space, `~`, `^`, `:`, `?`, `*`, `[` or `\`; not ending with `.` or `/`; and, for CI, no part over 200 characters.
 */
export const isRefName = (name: string): boolean => {
  const parts = name.split("/");

  return (
    name.length > 0 &&
    !name.endsWith(".") &&
    !name.includes("..") &&
    !name.includes("@{") &&
    !/[\u0000- \u007f~^:?*[\\]/u.test(name) &&
    parts.every((part) => part.length > 0 && part.length <= PART_LIMIT && !part.startsWith(".") && !part.endsWith(".lock"))
  );
};

// ---- settings: the plan's class (c), (d) and the table's defaults

/** The `[ci.github]` settings as the plain data a file holds. A key left out is left out of the file. */
export interface FileSettings {
  readonly workflow?: string;
  readonly "branch-prefix"?: string;
  readonly "page-size"?: number;
  readonly lookback?: string;
}

const quote = (value: string): string => JSON.stringify(value);

/** The text of a repo configuration file that holds these settings under `[ci.github]`. */
export const toToml = (settings: FileSettings): string =>
  [
    "[ci.github]",
    ...Object.entries(settings).map(([key, value]) => `${key} = ${typeof value === "number" ? String(value) : quote(value)}`),
    "",
  ].join("\n");

const group = SettingGroup.make("demo", ...Settings.all);

/** A group started on a file held in memory and no environment: the exit of its start, with the values or the one error. */
export const started = (toml: string) =>
  group.pipe(
    Effect.provide(SettingGroup.layer(group, { version: "1.0.0", repo: "/work" })),
    Effect.provide(
      Layer.merge(
        Layer.succeed(FileSystem.FileSystem)(
          FileSystem.makeNoop({
            exists: (path) => Effect.succeed(path === "/work/.demo/demo.toml"),
            readFileString: (path) =>
              path === "/work/.demo/demo.toml" ? Effect.succeed(toml) : Effect.die(`no file at ${path}`),
          }),
        ),
        Path.layer,
      ),
    ),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
    Effect.exit,
  );

/** What a settings law draws once: a workflow file's name, a page size, a length of time and the prefix pieces. */
export const settingsTexture = Arbitrary.all({
  file: text([...ALNUM, "_", ".", "-"], 1, 30),
  yml: pick([".yml", ".yaml"]),
  pageSize: between(1, 100),
  amount: between(1, 48),
  unit: pick(["minutes", "hours"]),
  branch: branchTexture,
});

// ---- runs and jobs: the plan's classes (e) to (g)

/** A job as GitHub sends it, with the fields the host reads. */
export interface WireJob {
  readonly id: number;
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly completed_at: string | null;
  readonly steps?: ReadonlyArray<{ readonly name: string; readonly status: string; readonly conclusion: string | null }>;
}

/** A workflow run as GitHub sends it, with the fields the host reads. */
export interface WireRun {
  readonly id: number;
  readonly head_branch: string | null;
  readonly head_sha: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly updated_at: string;
  readonly run_started_at?: string;
  readonly run_attempt: number;
}

/** An annotation as GitHub sends it. */
export interface WireAnnotation {
  readonly message: string | null;
  readonly annotation_level: string | null;
}

/** GitHub's words for a job that ran past its `timeout-minutes`, as run 46212474889 holds them (`vectors/run-time-limit.json`). */
export const TIME_LIMIT_TEXT = "The job has exceeded the maximum execution time of 17m0s";

/** The two other notes a canceled job carries in real runs: who canceled the run, and the step that stopped. */
export const OTHER_NOTES: ReadonlyArray<string> = ["The run was canceled by @a-person.", "The operation was canceled."];

/** The conclusions a job ends with. */
const JOB_CONCLUSIONS = ["success", "failure", "cancelled", "skipped", "timed_out", "neutral", "action_required"] as const;

/** Names GitHub gives jobs: names a job of CI can have, and names none can (a matrix job, a draft's name, an expression's text). */
const JOB_NAMES = [
  "ci-required",
  "check",
  "lint",
  "typecheck",
  "select",
  "changes",
  "next",
  "e2e",
  "next (1)",
  "ci-required (draft)",
  "github.event.pull_request.draft && 'lint' || 'check'",
] as const;

/** What a translation law draws once: up to six jobs, which are asked, the times, a commit and a run attempt. */
export const runTexture = Arbitrary.all({
  jobs: Arbitrary.array(Arbitrary.all({ name: pick(JOB_NAMES), conclusion: pick(JOB_CONCLUSIONS), asked: pick([true, false]) }), {
    minLength: 0,
    maxLength: 6,
  }),
  started: between(0, 1_000_000),
  gaps: Arbitrary.array(between(1, 600), { minLength: 8, maxLength: 8 }),
  startedKnown: pick([true, false]),
  attempt: between(1, 3),
  sha: text([..."0123456789abcdef"], 40, 40),
  id: between(1, 1_000_000_000),
});

type RunTexture = typeof runTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** What a case says the translation must answer: nothing, or a tag with its time and, for an ending, each asked job's verdict. */
export type Expected =
  | { readonly _tag: "none" }
  | { readonly _tag: "HostRunning"; readonly at: string }
  | { readonly _tag: "HostCanceled"; readonly at: string }
  | { readonly _tag: "HostEnded"; readonly at: string; readonly jobs: Readonly<Record<string, "passed" | "failed">> };

/** One case of a translation law: the run and its jobs as GitHub sends them, the annotations of each canceled job, the jobs asked, and the answer. */
export interface RunCase {
  readonly label: string;
  readonly run: WireRun;
  readonly jobs: ReadonlyArray<WireJob>;
  readonly annotations: Readonly<Record<number, ReadonlyArray<WireAnnotation>>>;
  readonly asked: ReadonlyArray<string>;
  readonly expected: Expected;
}

const iso = (seconds: number): string => new Date(Date.UTC(2026, 10, 1) + seconds * 1000).toISOString().replace(".000Z", "Z");

/** The name a JobName takes: what the core's `JobName` schema allows. */
const isJobName = (name: string): boolean => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/u.test(name);

/** The model's verdict of one job: `success` passed, `skipped` left out, every other conclusion failed. */
const verdictOf = (conclusion: string | null): "passed" | "failed" | undefined =>
  conclusion === "success" ? "passed" : conclusion === "skipped" ? undefined : "failed";

/** The model's report: each asked job GitHub listed, by its exact name, with its verdict; a job in `failedJobs` is failed whatever it ended. */
const reportOf = (
  jobs: ReadonlyArray<WireJob>,
  asked: ReadonlyArray<string>,
  failedJobs: ReadonlySet<number> = new Set(),
): Readonly<Record<string, "passed" | "failed">> => {
  const report: Record<string, "passed" | "failed"> = {};

  for (const job of jobs) {
    const verdict = failedJobs.has(job.id) ? "failed" : verdictOf(job.conclusion);

    if (asked.includes(job.name) && verdict !== undefined) {
      report[job.name] = verdict;
    }
  }

  return report;
};

/** The jobs of a texture: distinct names (a number added to a repeat), ids from the run's, each completed at its own drawn time. */
const jobsOf = (texture: RunTexture, conclusion: (drawn: string) => string | null, status = "completed"): ReadonlyArray<WireJob> => {
  const seen = new Map<string, number>();

  return texture.jobs.map((each, index) => {
    const count = seen.get(each.name) ?? 0;
    seen.set(each.name, count + 1);

    const name = count === 0 ? each.name : `${each.name}${count}`;
    const ended = conclusion(each.conclusion);

    return {
      id: texture.id + index + 1,
      name,
      status,
      conclusion: ended,
      completed_at: ended === null ? null : iso(texture.started + (Arr.getUnsafe(texture.gaps, index % 8) % 60)),
      steps: [{ name: "Set up job", status: "completed", conclusion: "success" }],
    };
  });
};

/** The names a texture asks for: the drawn jobs marked asked whose name a JobName takes, and one asked job GitHub never lists. */
const askedOf = (texture: RunTexture, jobs: ReadonlyArray<WireJob>): ReadonlyArray<string> => [
  ...jobs.filter((job, index) => texture.jobs[index]?.asked === true && isJobName(job.name)).map((job) => job.name),
  "never-listed",
];

const runOf = (texture: RunTexture, status: string, conclusion: string | null): WireRun => ({
  id: texture.id,
  head_branch: "kalfa-ci/build_cland-41",
  head_sha: texture.sha,
  status,
  conclusion,
  updated_at: iso(texture.started + 3600),
  ...(texture.startedKnown ? { run_started_at: iso(texture.started) } : {}),
  run_attempt: texture.attempt,
});

/** The statuses of a run that has not started, so nothing is reported. */
export const WAITING_STATUSES: ReadonlyArray<string> = ["queued", "waiting", "requested", "pending"];

/** The conclusions of a completed run that are neither success, failure nor cancelled: each is an ending with every asked job failed. */
export const OTHER_CONCLUSIONS: ReadonlyArray<string> = [
  "timed_out",
  "startup_failure",
  "action_required",
  "neutral",
  "skipped",
  "stale",
];

/** The plan's class (e): one case per row of the translation table but `cancelled`, each made from the same drawn jobs. */
export const tableCases = (texture: RunTexture): ReadonlyArray<RunCase> => {
  const completed = jobsOf(texture, (drawn) => (drawn === "cancelled" ? "failure" : drawn));
  const asked = askedOf(texture, completed);
  const running = jobsOf(texture, () => null, "in_progress");
  const updated = iso(texture.started + 3600);

  return [
    {
      label: "in_progress",
      run: runOf(texture, "in_progress", null),
      jobs: running,
      annotations: {},
      asked: askedOf(texture, running),
      expected: { _tag: "HostRunning", at: texture.startedKnown ? iso(texture.started) : updated },
    },
    ...WAITING_STATUSES.map(
      (status): RunCase => ({
        label: status,
        run: runOf(texture, status, null),
        jobs: [],
        annotations: {},
        asked,
        expected: { _tag: "none" },
      }),
    ),
    ...["success", "failure"].map(
      (conclusion): RunCase => ({
        label: `completed ${conclusion}`,
        run: runOf(texture, "completed", conclusion),
        jobs: completed,
        annotations: {},
        asked,
        expected: { _tag: "HostEnded", at: updated, jobs: reportOf(completed, asked) },
      }),
    ),
    ...OTHER_CONCLUSIONS.map(
      (conclusion): RunCase => ({
        label: `completed ${conclusion}`,
        run: runOf(texture, "completed", conclusion),
        jobs: completed,
        annotations: {},
        asked,
        expected: {
          _tag: "HostEnded",
          at: updated,
          jobs: Object.fromEntries(asked.map((name) => [name, "failed" as const])),
        },
      }),
    ),
  ];
};

/** A job the cancel cases add, ended at a time and as told, with its steps. */
const added = (
  id: number,
  name: string,
  conclusion: string,
  at: number,
  steps: ReadonlyArray<string | null> = ["success"],
): WireJob => ({
  id,
  name,
  status: "completed",
  conclusion,
  completed_at: iso(at),
  steps: steps.map((each, index) => ({ name: `step ${index}`, status: "completed", conclusion: each })),
});

/**
 * The plan's class (f): `cancelled` runs, one case each, with the drawn jobs ended `success` or `skipped` beside them so they change nothing: a job
 * `failure` before the first cancel; a `failure` after it (the freeze, run 46215864934); a canceled job with the time-limit note; one with another note; a
 * canceled job whose own step failed (the red job that asked `stop the run`, run 46217106786); and no failed job.
 */
export const cancelCases = (texture: RunTexture): ReadonlyArray<RunCase> => {
  const quiet = jobsOf(texture, (drawn) => (drawn === "skipped" ? "skipped" : "success")).filter(
    (job) => !["check", "typecheck", "ci-required"].includes(job.name),
  );
  const start = texture.started + 120;
  const cancelAt = start + Arr.getUnsafe(texture.gaps, 0);
  const lateAt = cancelAt + Arr.getUnsafe(texture.gaps, 1);
  const earlyAt = cancelAt - Arr.getUnsafe(texture.gaps, 2) / 1000 - 1;
  const base = texture.id + 100;
  const updated = iso(texture.started + 3600);
  const canceled = (id: number, steps: ReadonlyArray<string | null> = ["success", "cancelled"]) =>
    added(id, "check", "cancelled", cancelAt, steps);
  const required = added(base + 9, "ci-required", "failure", lateAt);
  const make = (label: string, jobs: ReadonlyArray<WireJob>, annotations: RunCase["annotations"], ended: ReadonlySet<number> | undefined): RunCase => {
    const all = [...quiet, ...jobs];
    const asked = [...quiet.filter((job) => isJobName(job.name)).map((job) => job.name), "check", "ci-required", "typecheck"];

    return {
      label,
      run: runOf(texture, "completed", "cancelled"),
      jobs: all,
      annotations,
      asked,
      expected:
        ended === undefined ? { _tag: "HostCanceled", at: updated } : { _tag: "HostEnded", at: updated, jobs: reportOf(all, asked, ended) },
    };
  };

  return [
    make(
      "a job failed before the first cancel",
      [added(base + 1, "typecheck", "failure", Math.floor(earlyAt), ["success", "failure"]), canceled(base + 2), required],
      { [base + 2]: [{ message: Arr.getUnsafe(OTHER_NOTES, 0), annotation_level: "failure" }] },
      new Set(),
    ),
    make(
      "a job failed after the first cancel (a freeze)",
      [canceled(base + 2), added(base + 3, "typecheck", "cancelled", cancelAt, ["success", "cancelled", null]), required],
      {
        [base + 2]: [{ message: Arr.getUnsafe(OTHER_NOTES, 0), annotation_level: "failure" }],
        [base + 3]: [],
      },
      undefined,
    ),
    make(
      "a canceled job with the time-limit note",
      [canceled(base + 2), required],
      {
        [base + 2]: [
          { message: TIME_LIMIT_TEXT, annotation_level: "failure" },
          { message: Arr.getUnsafe(OTHER_NOTES, 1), annotation_level: "failure" },
        ],
      },
      new Set([base + 2]),
    ),
    make(
      "a canceled job with another note",
      [canceled(base + 2), required],
      { [base + 2]: OTHER_NOTES.map((message) => ({ message, annotation_level: "failure" })) },
      undefined,
    ),
    make(
      "a canceled job whose own step failed (stop the run)",
      [added(base + 1, "typecheck", "cancelled", cancelAt + 5, ["success", "failure", "cancelled"]), canceled(base + 2), required],
      {
        [base + 1]: [{ message: "The run was canceled by @github-actions[bot].", annotation_level: "failure" }],
        [base + 2]: [{ message: "The run was canceled by @github-actions[bot].", annotation_level: "failure" }],
      },
      new Set(),
    ),
    make("no failed job", [canceled(base + 2)], { [base + 2]: [] }, undefined),
  ];
};

/** The cases of the plan's class (f) that end as a build, by label: every other one is a cancel. */
export const ENDING_CANCELS: ReadonlyArray<string> = [
  "a job failed before the first cancel",
  "a canceled job with the time-limit note",
  "a canceled job whose own step failed (stop the run)",
];

// ---- the vectors

/** One `vector:` fixture: a real run of this repository, its jobs and the annotations of each canceled job, as GitHub answered. */
export interface Vector {
  readonly vector: string;
  readonly run: unknown;
  readonly jobs: ReadonlyArray<unknown>;
  readonly annotations: Readonly<Record<string, ReadonlyArray<unknown>>>;
}

/** A vector by its file name in `vectors/`. */
export const vector = (name: "run-freeze-cancel" | "run-stop-the-run" | "run-time-limit"): Vector =>
  JSON.parse(readFileSync(join(import.meta.dirname, "vectors", `${name}.json`), "utf8"));
