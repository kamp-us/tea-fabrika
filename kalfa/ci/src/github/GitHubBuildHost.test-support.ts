// What the host laws of `@kalfa/ci/github` read (R3, G1 to G9, S1): a stand-in GitHub held in memory (refs, commits, runs, jobs and notes) that answers in
// GitHub's own JSON so the host's real calls and decoding run, and the generators of the plan's classes (g) to (q). It also holds the shared seed and the
// small tools the other test-support files of this folder build their generators from.
import * as GitHub from "@kalfa/github";
import { Arbitrary, Array as Arr, Context, DateTime, Duration, Effect, Layer, Schema } from "effect";
import type { BuildId, Report } from "../Build.ts";
import type { BuildHost } from "../BuildHost.ts";
import * as Branch from "./Branch.ts";
import * as GitHubBuildHost from "./GitHubBuildHost.ts";
import * as Settings from "./Settings.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 216400;

// ---- the small tools the generators are built from

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

/** Between `minLength` and `maxLength` characters, each one of `alphabet`. */
export const text = (
  alphabet: ReadonlyArray<string>,
  minLength: number,
  maxLength: number,
): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet), { minLength, maxLength }).pipe(Arbitrary.map((drawn) => drawn.join("")));

export const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];

const UPPER = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

const DIGITS = [..."0123456789"];

export const ALNUM = [...UPPER, ...LOWER, ...DIGITS];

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
