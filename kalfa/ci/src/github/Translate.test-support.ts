// What the translation laws read (R1, R2): the generators of the plan's classes (e), (e2) and (f), and the model their cases are read against. The model is the
// test's own copy of the plan's rules (the translation table and the rule that tells a cancel from an ending), written as plain data, so a case is valid
// whatever the code under test does. Each law makes, from each value it draws, one case for every class the plan names, so every class is reached in every
// run and no run can pass on less.
//
// The runs and jobs are written as GitHub sends them (snake_case JSON, times as text), and a law decodes them with the routes' own Schemas, so the laws
// read what the host reads. The three real-run vectors are read here too.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Arbitrary, Array as Arr, Match, Schema } from "effect";

import { between, HEX, pick, text } from "../BuildHost.test-support.ts";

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
  readonly created_at: string;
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
const OTHER_NOTES: ReadonlyArray<string> = [
  "The run was canceled by @a-person.",
  "The operation was canceled.",
];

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
    Arbitrary.all({
      name: pick(JOB_NAMES),
      conclusion: pick(JOB_CONCLUSIONS),
      asked: pick([true, false]),
    }),
    {
      minLength: 0,
      maxLength: 6,
    },
  ),
  started: between(0, 1_000_000),
  gaps: Arbitrary.array(between(1, 600), { minLength: 8, maxLength: 8 }),
  startedKnown: pick([true, false]),
  attempt: between(1, 3),
  // A re-run's attempt, and how many seconds before its start the run was made: GitHub resets `run_started_at` on a re-run, never `created_at`.
  rerun: between(2, 3),
  earlier: between(1, 7200),
  sha: text(HEX, 40, 40),
  id: between(1, 1_000_000_000),
});

type RunTexture = typeof runTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** What a case says the translation must answer: nothing, or a tag with its time and, for an ending, each asked job's verdict. */
export type Expected =
  | { readonly kind: "none" }
  | { readonly kind: "HostWaiting"; readonly at: string }
  | { readonly kind: "HostRunning"; readonly at: string }
  | { readonly kind: "HostCanceled"; readonly at: string }
  | {
      readonly kind: "HostEnded";
      readonly at: string;
      readonly jobs: Readonly<Record<string, "passed" | "failed">>;
    };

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
      completed_at:
        ended === null
          ? null
          : iso(texture.started + (Arr.getUnsafe(texture.gaps, index % 8) % 60)),
      steps: [{ name: "Set up job", status: "completed", conclusion: "success" }],
    };
  });
};

/** The names a texture asks for: the drawn jobs marked asked whose name a JobName takes, and one asked job GitHub never lists. */
const askedFrom = (texture: RunTexture, jobs: ReadonlyArray<WireJob>): ReadonlyArray<string> => [
  ...jobs
    .filter((job, index) => texture.jobs[index]?.asked === true && isJobName(job.name))
    .map((job) => job.name),
  "never-listed",
];

/** When a run was made, in seconds: on a first attempt GitHub's start is the run's creation, and a re-run starts the drawn seconds after it. */
const createdAt = (texture: RunTexture, attempt: number): number =>
  attempt === 1 ? texture.started : texture.started - texture.earlier;

const runFrom = (
  texture: RunTexture,
  status: string,
  conclusion: string | null,
  given: { readonly attempt?: number; readonly startedKnown?: boolean } = {},
): WireRun => {
  const attempt = given.attempt ?? texture.attempt;

  return {
    id: texture.id,
    head_branch: "kalfa-ci/build_cland-41",
    head_sha: texture.sha,
    status,
    conclusion,
    created_at: iso(createdAt(texture, attempt)),
    updated_at: iso(texture.started + 3600),
    ...((given.startedKnown ?? texture.startedKnown)
      ? { run_started_at: iso(texture.started) }
      : {}),
    run_attempt: attempt,
  };
};

/** The model's time of a running run: GitHub's start of its latest attempt when sent, else the run's creation; never its `updated_at`. */
const runningAt = (run: WireRun): string => run.run_started_at ?? run.created_at;

/**
 * The plan's class (e2): a running run on a first attempt and on a re-run, each with and without `run_started_at`, so its creation, its start and its
 * last change are three times.
 */
const startCases = (
  texture: RunTexture,
  asked: ReadonlyArray<string>,
  jobs: ReadonlyArray<WireJob>,
) =>
  [
    { label: "in_progress, attempt 1, run_started_at sent", attempt: 1, startedKnown: true },
    { label: "in_progress, attempt 1, no run_started_at", attempt: 1, startedKnown: false },
    {
      label: "in_progress, a re-run, run_started_at sent",
      attempt: texture.rerun,
      startedKnown: true,
    },
    {
      label: "in_progress, a re-run, no run_started_at",
      attempt: texture.rerun,
      startedKnown: false,
    },
  ].map((each): RunCase => {
    const run = runFrom(texture, "in_progress", null, each);

    return {
      label: each.label,
      run,
      jobs,
      annotations: {},
      asked,
      expected: { kind: "HostRunning", at: runningAt(run) },
    };
  });

/** Only waiting at a gate is visible before the run starts. */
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

/** The plan's classes (e) and (e2): one case per row of the translation table but `cancelled`, each made from the same drawn jobs, and (e2)'s running runs. */
export const tableCases = (texture: RunTexture): ReadonlyArray<RunCase> => {
  const completed = [
    ...drawnJobs(texture, (drawn) => (drawn === "cancelled" ? "failure" : drawn)),
    ...fixedJobs(texture),
  ];

  const asked = [...askedFrom(texture, completed), "skipped-asked"];
  const running = drawnJobs(texture, () => null, "in_progress");
  const updated = iso(texture.started + 3600);

  const inProgress = runFrom(texture, "in_progress", null);

  return [
    {
      label: "in_progress",
      run: inProgress,
      jobs: running,
      annotations: {},
      asked: askedFrom(texture, running),
      expected: { kind: "HostRunning", at: runningAt(inProgress) },
    },
    ...startCases(texture, askedFrom(texture, running), running),
    ...WAITING_STATUSES.map((status): RunCase => ({
      label: status,
      run: runFrom(texture, status, null),
      jobs: [],
      annotations: {},
      asked,
      expected: status === "waiting" ? { kind: "HostWaiting", at: updated } : { kind: "none" },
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
  steps: steps.map((each, index) => ({
    name: `step ${index}`,
    status: "completed",
    conclusion: each,
  })),
});

/** What a cancel law draws once: the run's own texture, the canceled jobs and their times, the gaps around the first cancel, and step lists. */
export const cancelTexture = Arbitrary.all({
  run: runTexture,
  // Each canceled job beside the case's own: seconds after the first cancel (the first is at 0), and its steps around its own `cancelled` step.
  cancels: Arbitrary.array(
    Arbitrary.all({
      after: between(0, 120),
      before: Arbitrary.array(pick(["success", "skipped"]), { minLength: 0, maxLength: 3 }),
      tail: Arbitrary.array(pick(["success", "skipped", "failure", "cancelled", null]), {
        minLength: 0,
        maxLength: 3,
      }),
    }),
    { minLength: 1, maxLength: 3 },
  ),
  early: between(1, 300),
  late: between(1, 300),
  later: between(1, 120),
  ahead: Arbitrary.array(pick(["success", "skipped"]), { minLength: 0, maxLength: 3 }),
  behind: Arbitrary.array(pick(["success", "skipped", "failure", "cancelled", null]), {
    minLength: 0,
    maxLength: 3,
  }),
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
  steps: steps.map((each, index) => ({
    name: `step ${index}`,
    status: "completed",
    conclusion: each,
  })),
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
      ended(
        base + 10 + index,
        `cancel-${index}`,
        "cancelled",
        times ? first + (index === 0 ? 0 : each.after) : null,
        [...each.before, "cancelled", ...each.tail],
      ),
    );

  const required = ended(base + 9, "ci-required", "failure", last + texture.late + 120, [
    "success",
    "failure",
  ]);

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
        .map(
          (job) =>
            [
              job.id,
              [{ message: Arr.getUnsafe(OTHER_NOTES, 0), annotation_level: "failure" }],
            ] as const,
        ),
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
      ended(base + 3, "later-cancel", "cancelled", first + texture.late + texture.later, [
        "success",
        "cancelled",
      ]),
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
    make(
      "a canceled job with another note",
      false,
      [...cancels(true), own(["success", "cancelled"]), required],
      {
        [base + 1]: OTHER_NOTES.map((message) => ({ message, annotation_level: "failure" })),
      },
    ),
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
  Schema.decodeUnknownSync(VectorFile)(
    readFileSync(join(import.meta.dirname, "vectors", `${name}.json`), "utf8"),
  );
