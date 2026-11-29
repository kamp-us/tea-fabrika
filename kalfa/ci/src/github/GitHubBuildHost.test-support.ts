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
import * as GitHub from "@kalfa/github";
import {
  Arbitrary,
  Array as Arr,
  ConfigProvider,
  Context,
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Match,
  Path,
  Predicate,
  Schema,
} from "effect";
import type { BuildId, Report } from "../Build.ts";
import type { BuildHost } from "../BuildHost.ts";
import * as Branch from "./Branch.ts";
import * as GitHubBuildHost from "./GitHubBuildHost.ts";
import * as Settings from "./Settings.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 216400;

// ---- the small tools the generators are built from

/** A whole number from `minimum` to `maximum`. */
const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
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
const PART_LIMIT = 200;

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
export const strangeNames = (
  prefix: string,
  texture: BranchTexture,
): ReadonlyArray<{ readonly label: string; readonly name: string }> => [
  { label: "another prefix", name: `other${texture.word}/build_c${texture.word}` },
  { label: "the bare prefix", name: prefix },
  { label: "the prefix and a slash", name: `${prefix}/` },
  { label: "a name that only starts like the prefix", name: `${prefix}${texture.word}/build_c${texture.word}` },
  { label: "an unknown escape", name: `${prefix}/${texture.word}_x` },
  { label: "a lone escape mark at the end", name: `${prefix}/${texture.word}_` },
  { label: "a part over 200 characters", name: `${prefix}/${texture.over}` },
  {
    label: "a part before the last one shorter than 200 characters",
    name: `${prefix}/${texture.short}/${texture.word}`,
  },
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
    ![...name].some((each) => (each.codePointAt(0) ?? 0) <= 0x20 || each === "\u007f" || "~^:?*[\\".includes(each)) &&
    parts.every(
      (part) => part.length > 0 && part.length <= PART_LIMIT && !part.startsWith(".") && !part.endsWith(".lock"),
    )
  );
};

// ---- settings: the plan's class (c), (d) and the table's defaults

/** The `[ci.github]` settings as the plain data a file holds. A key left out is left out of the file. */
interface FileSettings {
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
    ...Object.entries(settings).map(
      ([key, value]) => `${key} = ${Predicate.isNumber(value) ? String(value) : quote(value)}`,
    ),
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
interface WireJob {
  readonly id: number;
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly completed_at: string | null;
  readonly steps?: ReadonlyArray<{
    readonly name: string;
    readonly status: string;
    readonly conclusion: string | null;
  }>;
}

/** A workflow run as GitHub sends it, with the fields the host reads. */
interface WireRun {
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
interface WireAnnotation {
  readonly message: string | null;
  readonly annotation_level: string | null;
}

/** GitHub's words for a job that ran past its `timeout-minutes`, as run 46212474889 holds them (`vectors/run-time-limit.json`). */
const TIME_LIMIT_TEXT = "The job has exceeded the maximum execution time of 17m0s";

/** The two other notes a canceled job carries in real runs: who canceled the run, and the step that stopped. */
const OTHER_NOTES: ReadonlyArray<string> = ["The run was canceled by @a-person.", "The operation was canceled."];

/** The conclusions a job ends with. */
const JOB_CONCLUSIONS = [
  "success",
  "failure",
  "cancelled",
  "skipped",
  "timed_out",
  "neutral",
  "action_required",
] as const;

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
  jobs: Arbitrary.array(
    Arbitrary.all({ name: pick(JOB_NAMES), conclusion: pick(JOB_CONCLUSIONS), asked: pick([true, false]) }),
    {
      minLength: 0,
      maxLength: 6,
    },
  ),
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
  | { readonly kind: "none" }
  | { readonly kind: "HostRunning"; readonly at: string }
  | { readonly kind: "HostCanceled"; readonly at: string }
  | { readonly kind: "HostEnded"; readonly at: string; readonly jobs: Readonly<Record<string, "passed" | "failed">> };

/** One case of a translation law: the run and its jobs as GitHub sends them, the annotations of each canceled job, the jobs asked, and the answer. */
export interface RunCase {
  readonly label: string;
  readonly run: WireRun;
  readonly jobs: ReadonlyArray<WireJob>;
  readonly annotations: Readonly<Record<number, ReadonlyArray<WireAnnotation>>>;
  readonly asked: ReadonlyArray<string>;
  readonly expected: Expected;
}

const iso = (seconds: number): string =>
  new Date(Date.UTC(2026, 10, 1) + seconds * 1000).toISOString().replace(".000Z", "Z");

/** The name a JobName takes: what the core's `JobName` schema allows. */
const isJobName = (name: string): boolean => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/u.test(name);

/** The model's verdict of one job: `success` passed, `skipped` left out, every other conclusion failed. */
const modelVerdict = (conclusion: string | null): "passed" | "failed" | undefined =>
  Match.value(conclusion).pipe(
    Match.when("success", () => "passed" as const),
    Match.when("skipped", () => undefined),
    Match.orElse(() => "failed" as const),
  );

/** The model's report: each asked job GitHub listed, by its exact name, with its verdict; a job in `failedJobs` is failed whatever it ended. */
const modelReport = (
  jobs: ReadonlyArray<WireJob>,
  asked: ReadonlyArray<string>,
  failedJobs: ReadonlySet<number> = new Set(),
): Readonly<Record<string, "passed" | "failed">> => {
  const report: Record<string, "passed" | "failed"> = {};

  for (const job of jobs) {
    const verdict = failedJobs.has(job.id) ? "failed" : modelVerdict(job.conclusion);

    if (asked.includes(job.name) && verdict !== undefined) {
      report[job.name] = verdict;
    }
  }

  return report;
};

/** The jobs of a texture: distinct names (a number added to a repeat), ids from the run's, each completed at its own drawn time. */
const drawnJobs = (
  texture: RunTexture,
  conclusion: (drawn: string) => string | null,
  status = "completed",
): ReadonlyArray<WireJob> => {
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
const askedFrom = (texture: RunTexture, jobs: ReadonlyArray<WireJob>): ReadonlyArray<string> => [
  ...jobs.filter((job, index) => texture.jobs[index]?.asked === true && isJobName(job.name)).map((job) => job.name),
  "never-listed",
];

const runFrom = (texture: RunTexture, status: string, conclusion: string | null): WireRun => ({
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
const WAITING_STATUSES: ReadonlyArray<string> = ["queued", "waiting", "requested", "pending"];

/** The conclusions of a completed run that are neither success, failure nor cancelled: each is an ending with every asked job failed. */
const OTHER_CONCLUSIONS: ReadonlyArray<string> = [
  "timed_out",
  "startup_failure",
  "action_required",
  "neutral",
  "skipped",
  "stale",
];

/** Jobs every ended case holds beside the drawn ones, so each run reaches each of them: an asked job skipped, a job not asked, and a matrix job. */
const fixedJobs = (texture: RunTexture): ReadonlyArray<WireJob> => [
  added(texture.id + 50, "skipped-asked", "skipped", texture.started + 30),
  added(texture.id + 51, "not-asked", "failure", texture.started + 31),
  added(texture.id + 52, "next (1)", "success", texture.started + 32),
];

/** The plan's class (e): one case per row of the translation table but `cancelled`, each made from the same drawn jobs. */
export const tableCases = (texture: RunTexture): ReadonlyArray<RunCase> => {
  const completed = [
    ...drawnJobs(texture, (drawn) => (drawn === "cancelled" ? "failure" : drawn)),
    ...fixedJobs(texture),
  ];

  const asked = [...askedFrom(texture, completed), "skipped-asked"];
  const running = drawnJobs(texture, () => null, "in_progress");
  const updated = iso(texture.started + 3600);

  return [
    {
      label: "in_progress",
      run: runFrom(texture, "in_progress", null),
      jobs: running,
      annotations: {},
      asked: askedFrom(texture, running),
      expected: { kind: "HostRunning", at: texture.startedKnown ? iso(texture.started) : updated },
    },
    ...WAITING_STATUSES.map((status): RunCase => ({
      label: status,
      run: runFrom(texture, status, null),
      jobs: [],
      annotations: {},
      asked,
      expected: { kind: "none" },
    })),
    ...["success", "failure"].map((conclusion): RunCase => ({
      label: `completed ${conclusion}`,
      run: runFrom(texture, "completed", conclusion),
      jobs: completed,
      annotations: {},
      asked,
      expected: { kind: "HostEnded", at: updated, jobs: modelReport(completed, asked) },
    })),
    ...OTHER_CONCLUSIONS.map((conclusion): RunCase => ({
      label: `completed ${conclusion}`,
      run: runFrom(texture, "completed", conclusion),
      jobs: completed,
      annotations: {},
      asked,
      expected: {
        kind: "HostEnded",
        at: updated,
        jobs: Object.fromEntries(asked.map((name) => [name, "failed" as const])),
      },
    })),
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

/** What a cancel law draws once: the run's own texture, the canceled jobs and their times, the gaps around the first cancel, and step lists. */
export const cancelTexture = Arbitrary.all({
  run: runTexture,
  // Each canceled job beside the case's own: seconds after the first cancel (the first is at 0), and its steps around its own `cancelled` step.
  cancels: Arbitrary.array(
    Arbitrary.all({
      after: between(0, 120),
      before: Arbitrary.array(pick(["success", "skipped"]), { minLength: 0, maxLength: 3 }),
      tail: Arbitrary.array(pick(["success", "skipped", "failure", "cancelled", null]), { minLength: 0, maxLength: 3 }),
    }),
    { minLength: 1, maxLength: 3 },
  ),
  early: between(1, 300),
  late: between(1, 300),
  later: between(1, 120),
  ahead: Arbitrary.array(pick(["success", "skipped"]), { minLength: 0, maxLength: 3 }),
  behind: Arbitrary.array(pick(["success", "skipped", "failure", "cancelled", null]), { minLength: 0, maxLength: 3 }),
});

type CancelTexture = typeof cancelTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** A job of a cancel case, ended at a time in seconds or at none, with its steps' conclusions in the order they ran. */
const ended = (
  id: number,
  name: string,
  conclusion: string,
  at: number | null,
  steps: ReadonlyArray<string | null>,
): WireJob => ({
  id,
  name,
  status: "completed",
  conclusion,
  completed_at: at === null ? null : iso(at),
  steps: steps.map((each, index) => ({ name: `step ${index}`, status: "completed", conclusion: each })),
});

/** One cancel case: its run, and whether the build ended (true) or was canceled (false), as the plan's D3 says. */
interface CancelCase extends RunCase {
  readonly ends: boolean;
}

/**
 * The plan's class (f): `cancelled` runs, one case per ordering, each built from the drawn jobs, times and step lists. Every case holds the drawn canceled
 * jobs, each ended at its drawn time from the first cancel and with a failed step only after its own `cancelled` step, so they never make an ending; the
 * drawn jobs that ended `success` or `skipped`; and `ci-required` failed after the last cancel, as in a freeze (run 46215864934).
 */
export const cancelCases = (texture: CancelTexture): ReadonlyArray<CancelCase> => {
  const run = texture.run;

  const quiet = drawnJobs(run, (drawn) => (drawn === "skipped" ? "skipped" : "success")).filter(
    (job) => !["check", "typecheck", "ci-required"].includes(job.name),
  );

  const first = run.started + 600;
  const base = run.id + 100;
  const updated = iso(run.started + 3600);
  const last = first + Math.max(...texture.cancels.map((each) => each.after), 0);

  const cancels = (times: boolean): ReadonlyArray<WireJob> =>
    texture.cancels.map((each, index) =>
      ended(base + 10 + index, `cancel-${index}`, "cancelled", times ? first + (index === 0 ? 0 : each.after) : null, [
        ...each.before,
        "cancelled",
        ...each.tail,
      ]),
    );

  const required = ended(base + 9, "ci-required", "failure", last + texture.late + 120, ["success", "failure"]);

  const make = (
    label: string,
    ends: boolean,
    jobs: ReadonlyArray<WireJob>,
    notes: RunCase["annotations"] = {},
    timed: ReadonlySet<number> = new Set(),
  ): CancelCase => {
    const all = [...quiet, ...jobs];

    const asked = [
      ...quiet.filter((job) => isJobName(job.name)).map((job) => job.name),
      ...jobs.filter((job) => isJobName(job.name)).map((job) => job.name),
    ];

    const canceledNotes = Object.fromEntries(
      all
        .filter((job) => job.conclusion === "cancelled")
        .map((job) => [job.id, [{ message: Arr.getUnsafe(OTHER_NOTES, 0), annotation_level: "failure" }]] as const),
    );

    return {
      label,
      ends,
      run: runFrom(run, "completed", "cancelled"),
      jobs: all,
      annotations: { ...canceledNotes, ...notes },
      asked,
      expected: ends
        ? { kind: "HostEnded", at: updated, jobs: modelReport(all, asked, timed) }
        : { kind: "HostCanceled", at: updated },
    };
  };

  const own = (steps: ReadonlyArray<string | null>) =>
    ended(base + 1, "check", "cancelled", first + texture.later, steps);

  return [
    make("a job failed before the first cancel", true, [
      ...cancels(true),
      ended(base + 2, "typecheck", "failure", first - texture.early, ["success", "failure"]),
      required,
    ]),
    make("a job failed in the same second as the first cancel", false, [
      ...cancels(true),
      ended(base + 2, "typecheck", "failure", first, ["success", "failure"]),
      required,
    ]),
    make("a job failed after the first cancel, before a later one", false, [
      ...cancels(true),
      ended(base + 2, "typecheck", "failure", first + texture.late, ["success", "failure"]),
      ended(base + 3, "later-cancel", "cancelled", first + texture.late + texture.later, ["success", "cancelled"]),
      required,
    ]),
    make("no canceled job has a time, and a job failed", true, [...cancels(false), required]),
    make("a canceled job's own step failed before its cancel", true, [
      ...cancels(true),
      own([...texture.ahead, "failure", ...texture.ahead, "cancelled", ...texture.behind]),
      required,
    ]),
    make("a canceled job's own step failed after its cancel (an if: always() step)", false, [
      ...cancels(true),
      own([...texture.ahead, "cancelled", ...texture.behind, "failure"]),
      required,
    ]),
    make("a canceled job's own step failed and it has no cancelled step (stop the run)", true, [
      ...cancels(true),
      own([...texture.ahead, "failure", ...texture.ahead]),
      required,
    ]),
    make(
      "a canceled job with the time-limit note",
      true,
      [...cancels(true), own(["success", "cancelled"]), required],
      {
        [base + 1]: [
          { message: TIME_LIMIT_TEXT, annotation_level: "failure" },
          { message: Arr.getUnsafe(OTHER_NOTES, 1), annotation_level: "failure" },
        ],
      },
      new Set([base + 1]),
    ),
    make("a canceled job with another note", false, [...cancels(true), own(["success", "cancelled"]), required], {
      [base + 1]: OTHER_NOTES.map((message) => ({ message, annotation_level: "failure" })),
    }),
    make("no job failed", false, cancels(true)),
  ];
};

// ---- the vectors

/** One `vector:` fixture: a real run of this repository, its jobs and the annotations of each canceled job, as GitHub answered. */
interface Vector {
  readonly vector: string;
  readonly run: unknown;
  readonly jobs: ReadonlyArray<unknown>;
  readonly annotations: Readonly<Record<string, ReadonlyArray<unknown>>>;
}

const VectorFile = Schema.fromJsonString(
  Schema.Struct({
    vector: Schema.String,
    run: Schema.Unknown,
    jobs: Schema.Array(Schema.Unknown),
    annotations: Schema.Record(Schema.String, Schema.Array(Schema.Unknown)),
  }),
);

/** A vector by its file name in `vectors/`. */
export const vector = (name: "run-freeze-cancel" | "run-stop-the-run" | "run-time-limit"): Vector =>
  Schema.decodeUnknownSync(VectorFile)(readFileSync(join(import.meta.dirname, "vectors", `${name}.json`), "utf8"));

// ---- the stand-in GitHub: refs, commits, runs, jobs and notes held in memory, answering in GitHub's own JSON so the host's real decoding runs

/** The repository every stand-in holds. */
export const REPOSITORY = GitHubBuildHost.Repository.make({ owner: "kamp-us", name: "tea-fabrika" });

/** The workflow every stand-in runs on a branch push. */
export const WORKFLOW = "check.yaml";

/** The host's settings for a law: the workflow above, and the prefix, page size and look-back given or the table's defaults. */
export const hostSettings = (
  given: { readonly prefix?: string; readonly pageSize?: number; readonly lookback?: string } = {},
): Settings.Values => ({
  workflow: Settings.Workflow.make(WORKFLOW),
  branchPrefix: Branch.BranchPrefix.make(given.prefix ?? "kalfa-ci"),
  pageSize: Settings.PageSize.make(given.pageSize ?? 100),
  lookback: Settings.Lookback.make(given.lookback ?? "6 hours"),
});

/** One job of a stand-in run. */
interface StandJob {
  readonly name: string;
  readonly conclusion: string;
  readonly notes?: ReadonlyArray<string>;
  readonly failedStep?: boolean;
}

/** A run of the stand-in, as it holds it: GitHub's fields, times in milliseconds, and its jobs. */
interface StandRun {
  readonly id: number;
  readonly event: string;
  readonly workflow: string;
  readonly head_branch: string;
  readonly head_sha: string;
  status: string;
  conclusion: string | null;
  readonly created: number;
  updated: number;
  started: number | undefined;
  attempt: number;
  jobs: ReadonlyArray<{
    readonly id: number;
    readonly name: string;
    readonly status: string;
    readonly conclusion: string | null;
    readonly completed: number | null;
    readonly steps: ReadonlyArray<{ readonly conclusion: string | null }>;
  }>;
  notes: ReadonlyMap<number, ReadonlyArray<string>>;
}

/** How one request to the stand-in fails: an answer with this status, a dropped connection, a rate limit until a time, or an answer that does not decode. */
export type Trouble =
  | { readonly kind: "status"; readonly status: number; readonly message?: string }
  | { readonly kind: "drop" }
  | { readonly kind: "limit"; readonly until: number }
  | { readonly kind: "garbled" };

/** One request the stand-in was sent: its route, the values of its path, its query and body, and the time on the test's clock. */
export interface Sent {
  readonly route: string;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, unknown>>;
  readonly body: unknown;
  readonly at: number;
}

/** How a stand-in starts: the commits it holds, each on a candidate ref only, how a branch push's run starts, the jobs it lists, and its poll. */
export interface StandInOptions {
  readonly held?: ReadonlyArray<string>;
  readonly startAs?: "queued" | "in_progress";
  readonly jobs?: ReadonlyArray<string>;
  readonly poll?: Duration.Input;
  /** `ignored`: a list of runs answers every branch's runs whatever branch it asks for, so only the host's own check keeps another branch's out. */
  readonly branchFilter?: "exact" | "ignored";
  /** `false`: every run is sent with no `run_started_at`, as GitHub sends some. */
  readonly sendsStart?: boolean;
}

/**
 * The stand-in's controls, beside the `GitHub` service it answers through.
 */
export class StandIn extends Context.Service<
  StandIn,
  {
    readonly github: GitHub.GitHub["Service"];
    /** Holds a commit from now on, on this ref (a candidate ref when none is named). */
    readonly hold: (commit: string, ref?: string) => Effect.Effect<void>;
    /** Points a ref at a commit, starting no run, or deletes it with `undefined`. */
    readonly ref: (name: string, sha: string | undefined) => Effect.Effect<void>;
    /** Adds a run as GitHub would hold it. */
    readonly add: (
      run: Omit<StandRun, "id" | "notes" | "jobs"> & { readonly jobs?: ReadonlyArray<StandJob> },
    ) => Effect.Effect<number>;
    /** Moves the newest push run on a branch: a new status, and when it completed, its conclusion and jobs. Stamped with the test's clock. */
    readonly move: (
      branch: string,
      status: "queued" | "in_progress" | "completed",
      ending?: { readonly conclusion: string; readonly jobs: ReadonlyArray<StandJob> },
    ) => Effect.Effect<void>;
    /** Changes only the newest push run's `updated_at` on a branch. */
    readonly touch: (branch: string) => Effect.Effect<void>;
    /** A person's re-run of the newest push run on a branch: the next attempt, ended as told. */
    readonly rerun: (
      branch: string,
      ending: { readonly conclusion: string; readonly jobs: ReadonlyArray<StandJob> },
    ) => Effect.Effect<void>;
    /** The next `times` requests of a route fail as told. */
    readonly fail: (route: string, trouble: Trouble, times?: number) => Effect.Effect<void>;
    /** A branch push is refused from now on with a 422 of its own (a commit that changes a workflow file, with no permission for it), or allowed again. */
    readonly refuseRefs: (refuse: boolean) => Effect.Effect<void>;
    /** Every request sent, in order. */
    readonly sent: Effect.Effect<ReadonlyArray<Sent>>;
    /** The refs, by full name, with their commits. */
    readonly refs: Effect.Effect<ReadonlyMap<string, string>>;
    /** Every run, the oldest first. */
    readonly runs: Effect.Effect<ReadonlyArray<StandRun>>;
  }
>()("@kalfa/ci/github/test/StandIn") {}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

/** What a branch push sends: the ref and its commit. */
const decodeRefBody = Schema.decodeUnknownSync(Schema.Struct({ ref: Schema.String, sha: Schema.String }));

/** A time as GitHub writes it: to the whole second, as every vector holds it (`2026-11-29T02:27:50Z`). The clock the app reads keeps its milliseconds. */
const isoText = (millis: number): string =>
  new Date(Math.floor(millis / 1000) * 1000).toISOString().replace(".000Z", "Z");

const reply = (
  status: number,
  body: Schema.Json | undefined,
  headers: Readonly<Record<string, string>> = {},
): GitHub.Reply => ({
  status,
  headers: { ...JSON_HEADERS, ...headers },
  body: body === undefined ? "" : JSON.stringify(body),
});

const toWire = (run: StandRun, sendsStart: boolean) => ({
  id: run.id,
  event: run.event,
  head_branch: run.head_branch,
  head_sha: run.head_sha,
  status: run.status,
  conclusion: run.conclusion,
  created_at: isoText(run.created),
  updated_at: isoText(run.updated),
  ...(run.started === undefined || !sendsStart ? {} : { run_started_at: isoText(run.started) }),
  run_attempt: run.attempt,
});

/** A stand-in GitHub: its controls, and its `GitHub` service as `github`. A route it does not hold dies, naming it, as `@kalfa/github/test` does. */
const standIn = (options: StandInOptions = {}): Effect.Effect<StandIn["Service"]> =>
  Effect.sync(() => {
    const commits = new Set<string>();
    const refs = new Map<string, string>();
    const runs: Array<StandRun> = [];
    const troubles = new Map<string, Array<Trouble>>();
    const sent: Array<Sent> = [];
    let refused = false;
    let candidates = 0;
    let nextRun = 900;

    const holdNow = (commit: string, ref?: string) => {
      commits.add(commit);
      refs.set(ref ?? `refs/kalfa/candidates/${candidates++}`, commit);
    };

    for (const commit of options.held ?? []) {
      holdNow(commit);
    }

    const standJobs = (id: number, jobs: ReadonlyArray<StandJob>, status: string, at: number | null) =>
      jobs.map((job, index) => ({
        id: id * 100 + index,
        name: job.name,
        status,
        conclusion: status === "completed" ? job.conclusion : null,
        completed: status === "completed" ? at : null,
        steps: [{ conclusion: "success" }, ...(job.failedStep === true ? [{ conclusion: "failure" }] : [])],
      }));

    const notesFrom = (id: number, jobs: ReadonlyArray<StandJob>) =>
      new Map(jobs.flatMap((job, index) => (job.notes === undefined ? [] : [[id * 100 + index, job.notes] as const])));

    const newest = (branch: string): StandRun => {
      const found = runs.findLast((run) => run.head_branch === branch && run.event === "push");

      if (found === undefined) {
        throw new Error(`the stand-in has no push run on ${branch}`);
      }

      return found;
    };

    const end = (
      run: StandRun,
      at: number,
      ending: { readonly conclusion: string; readonly jobs: ReadonlyArray<StandJob> },
    ) => {
      run.status = "completed";
      run.conclusion = ending.conclusion;
      run.updated = at;
      run.jobs = standJobs(run.id, ending.jobs, "completed", at);
      run.notes = notesFrom(run.id, ending.jobs);
    };

    const answer = (request: GitHub.Request, now: number): GitHub.Reply => {
      const { params, query } = request;
      const number = (value: GitHub.QueryValue | undefined): number => Number(value);

      switch (request.route) {
        case "GET /repos/{owner}/{repo}/commits/{ref}":
          return commits.has(params["ref"] ?? "")
            ? reply(200, { sha: params["ref"] ?? "" })
            : reply(422, { message: `No commit found for SHA: ${params["ref"]}` });
        case "POST /repos/{owner}/{repo}/git/refs": {
          const body = decodeRefBody(request.body);

          if (refused) {
            return reply(422, { message: "Refused: the token may not change a workflow file" });
          }

          if (refs.has(body.ref)) {
            return reply(422, { message: "Reference already exists" });
          }

          if (!commits.has(body.sha)) {
            return reply(422, { message: "Object does not exist" });
          }

          refs.set(body.ref, body.sha);

          if (body.ref.startsWith("refs/heads/")) {
            const id = nextRun++;
            const status = options.startAs ?? "queued";
            const listed = (options.jobs ?? ["ci-required"]).map((name) => ({ name, conclusion: "success" }));

            runs.push({
              id,
              event: "push",
              workflow: WORKFLOW,
              head_branch: body.ref.slice("refs/heads/".length),
              head_sha: body.sha,
              status,
              conclusion: null,
              created: now,
              updated: now,
              started: status === "in_progress" ? now : undefined,
              attempt: 1,
              jobs: standJobs(id, listed, status, null),
              notes: new Map(),
            });
          }

          return reply(201, { ref: body.ref, object: { sha: body.sha } });
        }

        case "GET /repos/{owner}/{repo}/git/ref/{ref}": {
          const sha = refs.get(`refs/${params["ref"]}`);

          return sha === undefined ? reply(404, { message: "Not Found" }) : reply(200, { object: { sha } });
        }

        case "DELETE /repos/{owner}/{repo}/git/refs/{ref}":
          return refs.delete(`refs/${params["ref"]}`)
            ? reply(204, undefined)
            : reply(422, { message: "Reference does not exist" });
        case "GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs": {
          if (params["workflow_id"] !== WORKFLOW) {
            return reply(404, { message: "Not Found" });
          }

          const created = String(query["created"] ?? "");
          const from = created.startsWith(">=") ? Date.parse(created.slice(2)) : -Infinity;
          const size = number(query["per_page"] ?? 30);
          const page = number(query["page"] ?? 1);

          const all = runs
            .filter(
              (run) =>
                run.workflow === WORKFLOW &&
                (query["event"] === undefined || run.event === query["event"]) &&
                (options.branchFilter === "ignored" ||
                  query["branch"] === undefined ||
                  run.head_branch === query["branch"]) &&
                run.created >= from,
            )
            .toReversed();

          const last = Math.max(1, Math.ceil(all.length / size));

          const link = (to: number, rel: string) => {
            const each = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)]));
            each.set("page", String(to));

            return `<https://api.github.com${request.path}?${each.toString()}>; rel="${rel}"`;
          };

          return reply(
            200,
            {
              total_count: all.length,
              workflow_runs: all
                .slice((page - 1) * size, page * size)
                .map((each) => toWire(each, options.sendsStart ?? true)),
            },
            page < last ? { link: [link(page + 1, "next"), link(last, "last")].join(", ") } : {},
          );
        }

        case "GET /repos/{owner}/{repo}/actions/runs/{run_id}": {
          const run = runs.find((each) => each.id === number(params["run_id"]));

          return run === undefined
            ? reply(404, { message: "Not Found" })
            : reply(200, toWire(run, options.sendsStart ?? true));
        }

        case "GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs": {
          const run = runs.find((each) => each.id === number(params["run_id"]));

          return run === undefined
            ? reply(404, { message: "Not Found" })
            : reply(200, {
                total_count: run.jobs.length,
                jobs: run.jobs.map((job) => ({
                  id: job.id,
                  run_id: run.id,
                  name: job.name,
                  status: job.status,
                  conclusion: job.conclusion,
                  completed_at: job.completed === null ? null : isoText(job.completed),
                  steps: job.steps.map((step, index) => ({
                    name: `step ${index}`,
                    number: index + 1,
                    status: "completed",
                    conclusion: step.conclusion,
                  })),
                })),
              });
        }

        case "GET /repos/{owner}/{repo}/check-runs/{check_run_id}/annotations": {
          const id = number(params["check_run_id"]);
          const notes = runs.flatMap((run) => run.notes.get(id) ?? []);

          return reply(
            200,
            notes.map((message) => ({ message, annotation_level: "failure" })),
          );
        }

        default:
          throw new Error(`the stand-in GitHub holds no route ${request.route}`);
      }
    };

    const github = GitHub.GitHub.of({
      send: (request) =>
        Effect.gen(function* () {
          // One turn of the scheduler per request, as a network gives, so calls made at once meet each other at GitHub.
          yield* Effect.yieldNow;
          const now = DateTime.toEpochMillis(yield* DateTime.now);
          sent.push({
            route: request.route,
            params: request.params,
            query: request.query,
            body: request.body,
            at: now,
          });

          const queued = troubles.get(request.route) ?? [];
          const trouble = queued.shift();

          if (trouble !== undefined) {
            switch (trouble.kind) {
              case "status":
                return reply(trouble.status, { message: trouble.message ?? "trouble" });
              case "garbled":
                return { status: 200, headers: JSON_HEADERS, body: "{ not json" };
              case "drop":
                return yield* new GitHub.GitHubError({
                  operation: request.route,
                  reason: new GitHub.Unavailable({ mayHaveApplied: false, cause: new Error("connection reset") }),
                });
              case "limit":
                return yield* new GitHub.RateLimited({
                  operation: request.route,
                  until: DateTime.makeUnsafe(trouble.until),
                  limit: "primary",
                });
            }
          }

          // A throw is a defect: a route the stand-in does not hold, or a run a control named that it never had.
          return yield* Effect.sync(() => answer(request, now));
        }),
      poll: Duration.fromInputUnsafe(options.poll ?? "30 seconds"),
    });

    const stamp = Effect.map(DateTime.now, DateTime.toEpochMillis);

    return StandIn.of({
      github,
      hold: (commit, ref) => Effect.sync(() => holdNow(commit, ref)),
      ref: (name, sha) =>
        Effect.sync(() => {
          if (sha === undefined) {
            refs.delete(name);
          } else {
            commits.add(sha);
            refs.set(name, sha);
          }
        }),
      add: (run) =>
        Effect.sync(() => {
          const id = nextRun++;
          const { jobs = [], ...rest } = run;
          runs.push({
            ...rest,
            id,
            jobs: standJobs(id, jobs, run.status, run.status === "completed" ? run.updated : null),
            notes: notesFrom(id, jobs),
          });

          return id;
        }),
      move: (branch, status, ending) =>
        Effect.map(stamp, (at) => {
          const run = newest(branch);

          if (status === "completed") {
            end(run, at, ending ?? { conclusion: "success", jobs: [] });
          } else {
            run.status = status;
            run.updated = at;
            run.started = status === "in_progress" ? (run.started ?? at) : run.started;
            run.jobs = run.jobs.map((job) => ({ ...job, status }));
          }
        }),
      touch: (branch) =>
        Effect.map(stamp, (at) => {
          newest(branch).updated = at;
        }),
      rerun: (branch, ending) =>
        Effect.map(stamp, (at) => {
          const run = newest(branch);
          run.attempt += 1;
          end(run, at, ending);
        }),
      fail: (route, trouble, times = 1) =>
        Effect.sync(() => {
          troubles.set(route, [...(troubles.get(route) ?? []), ...Array.from({ length: times }, () => trouble)]);
        }),
      refuseRefs: (refuse) =>
        Effect.sync(() => {
          refused = refuse;
        }),
      sent: Effect.sync(() => [...sent]),
      refs: Effect.sync(() => new Map(refs)),
      runs: Effect.sync(() => runs.map((run) => ({ ...run }))),
    });
  });

/** A stand-in and its `GitHub` service, as Layers. */
export const standInLayer = (options: StandInOptions = {}): Layer.Layer<StandIn | GitHub.GitHub> =>
  Layer.effectContext(
    Effect.map(standIn(options), (made) => Context.make(StandIn, made).pipe(Context.add(GitHub.GitHub, made.github))),
  );

/** The GitHub host over a stand-in, with the stand-in's controls beside it. */
export const hostOver = (
  settings: Settings.Values,
  options: StandInOptions = {},
): Layer.Layer<BuildHost | StandIn | GitHub.GitHub> =>
  GitHubBuildHost.layer({ repository: REPOSITORY, settings }).pipe(Layer.provideMerge(standInLayer(options)));

/** The jobs of a report, as the stand-in ends a run with them: a job that passed is `success`, one that failed is `failure`. */
export const jobsFrom = (report: Report): ReadonlyArray<StandJob> =>
  Object.entries(report).map(([name, verdict]) => ({ name, conclusion: verdict === "passed" ? "success" : "failure" }));

/** CI's branch of a build under the default prefix. */
export const ciBranch = (build: BuildId, prefix = "kalfa-ci"): string =>
  Branch.branch(Branch.BranchPrefix.make(prefix), build);

// ---- the host laws' generators: the plan's classes (h) to (q). Each draws the pieces of one scene, and the scene holds every class in every run.

const HEX = [..."0123456789abcdef"];

/** A commit id of 40 hex characters made from a pool and a mark, so every commit of a scene is its own. */
export const commitAt = (pool: string, mark: number): string =>
  `${pool.slice(0, 34)}${mark.toString(16).padStart(6, "0")}`;

/** The plan's classes (h) and (i): a pool for the commits, a branch word, and the order the answers of (i) are asked in. */
export const holdsTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  order: Arbitrary.array(between(0, 1000), { minLength: 6, maxLength: 6 }),
});

/** The answers of class (i) GetCommit may give, each with what the host makes of it: false, or HostError with the reason's tag on its span. */
export const holdsTroubles: ReadonlyArray<{
  readonly label: string;
  readonly trouble: Trouble;
  readonly answer: false | string;
}> = [
  { label: "404", trouble: { kind: "status", status: 404 }, answer: false },
  { label: "422", trouble: { kind: "status", status: 422, message: "No commit found for SHA" }, answer: false },
  { label: "403", trouble: { kind: "status", status: 403 }, answer: "ClientError" },
  { label: "500", trouble: { kind: "status", status: 500 }, answer: "ServerError" },
  { label: "a dropped connection", trouble: { kind: "drop" }, answer: "Unavailable" },
  { label: "a rate limit", trouble: { kind: "limit", until: 10_000_000 }, answer: "RateLimited" },
];

/** The plan's classes (j) to (l): a pool for the commits, the build ids' word, and how many times each of two builds is started, in turn and at once. */
export const startTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text([...ALNUM, "-", "_", ".", ":"], 1, 30),
  inTurn: between(1, 5),
  atOnce: between(1, 5),
});

/** One step of a poll law: what moves on GitHub before the next poll, read against the scene's own state. */
type PollStep =
  | { readonly kind: "start" }
  | { readonly kind: "run" }
  | { readonly kind: "end"; readonly conclusion: "success" | "failure"; readonly verdicts: ReadonlyArray<boolean> }
  | { readonly kind: "touch" }
  | { readonly kind: "nothing" }
  | { readonly kind: "elsewhere"; readonly place: "branch" | "event" };

/** The plan's classes (m) and (n): the drawn steps, a word for the build ids, and how many of them pass before the subscriber joins. */
export const pollTexture = Arbitrary.all({
  word: text(LOWER, 1, 12),
  pool: text(HEX, 40, 40),
  steps: Arbitrary.array(
    Arbitrary.all({
      kind: between(0, 5),
      pick: between(0, 1000),
      success: pick([true, false]),
      verdicts: Arbitrary.array(pick([true, false]), { minLength: 3, maxLength: 3 }),
    }),
    { minLength: 1, maxLength: 8 },
  ),
  join: between(0, 8),
});

type PollTexture = typeof pollTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/**
 * The steps of a poll scene and when the subscriber joins. Before the drawn steps a build starts and runs, so the subscriber always finds a run already
 * there (n); after them come an unchanged poll, a change of `updated_at` alone, a run on another branch and one of another event, and the end of every
 * build still running (m). A drawn step that cannot happen in the scene's state is a start.
 */
export const pollScene = (texture: PollTexture): { readonly steps: ReadonlyArray<PollStep>; readonly join: number } => {
  const drawn = texture.steps.map((each): PollStep => {
    switch (each.kind) {
      case 0:
        return { kind: "start" };
      case 1:
        return { kind: "run" };
      case 2:
        return { kind: "end", conclusion: each.success ? "success" : "failure", verdicts: each.verdicts };
      case 3:
        return { kind: "touch" };
      case 4:
        return { kind: "nothing" };
      default:
        return { kind: "elsewhere", place: each.pick % 2 === 0 ? "branch" : "event" };
    }
  });

  return {
    steps: [
      { kind: "start" },
      { kind: "run" },
      ...drawn,
      { kind: "nothing" },
      { kind: "touch" },
      { kind: "elsewhere", place: "branch" },
      { kind: "elsewhere", place: "event" },
      { kind: "end", conclusion: "success", verdicts: [true, true, true] },
    ],
    join: 2 + (texture.join % (drawn.length + 1)),
  };
};

/** The plan's class (o): how many polls a rate limit lasts, and the order the failures come in. */
export const failTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  limitPolls: between(2, 5),
  // Where in a second the reader joins: GitHub's times are whole seconds, so a join inside one is the hard case.
  joinMillis: between(1, 999),
});

/** The plan's class (p): the page size, how many of each kind of run, and where `since` falls. */
export const sinceTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  pageSize: between(1, 3),
  counts: Arbitrary.array(between(1, 2), { minLength: 6, maxLength: 6 }),
  hours: between(1, 6),
  offsets: Arbitrary.array(between(1, 3600), { minLength: 6, maxLength: 6 }),
});

/** The plan's class (q) and the build ids' word. */
export const deleteTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  canceledFirst: pick([true, false]),
});

/** The plan's class (g): the verdict of the first attempt of a run, and a word for the request ids. */
export const rerunTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  firstPassed: pick([true, false]),
});
