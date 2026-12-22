// What the host laws of `@kalfa/ci/github` read (R3, G1 to G15, S1): a stand-in GitHub held in memory (refs, commits, runs, jobs and notes, on a clock
// that may be off the test's), and the generators of the plans' classes (h) to (r), (x), (y) to (z3) and (aa) to (ac). The stand-in is a list of `@kalfa/github/test` answers over one model,
// served by `GitHubTest.layer`, so the host's real calls, decoding and the client's own rate-limit waiting run. A thin wrapper over that layer's `send`
// records each request, adds what no reply can say (a dropped connection, a failed login) and one turn of the scheduler per request, so calls made at once
// meet at GitHub.
//
// The route texts the stand-in answers are written here, as GitHub writes them, and not imported from the entry point: a host that sends another route
// text dies with the fake's "no fake answer covers".
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import {
  Arbitrary,
  type Array as Arr,
  Cause,
  Clock,
  Context,
  DateTime,
  type Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Ref,
  Result,
  Schema,
  Stream,
  Struct,
} from "effect";
import { TestClock } from "effect/testing";

import type { BuildId, Report } from "../Build.ts";
import {
  asBuildId,
  between,
  buildText,
  eventually,
  HEX,
  ID_CHARS,
  LOWER,
  pick,
  text,
  toJob,
} from "../BuildHost.test-support.ts";
import { BuildHost, type HostBuild } from "../BuildHost.ts";
import * as Branch from "./Branch.ts";
import {
  reply,
  scriptedReply,
  textReply,
  type Trouble,
} from "./GitHubBuildHost.reply.test-support.ts";
import * as GitHubBuildHost from "./GitHubBuildHost.ts";
import * as Settings from "./Settings.ts";

export type { Trouble } from "./GitHubBuildHost.reply.test-support.ts";

// ---- the stand-in GitHub: refs, commits, runs, jobs and notes held in memory, answering in GitHub's own JSON so the host's real decoding runs

/** The repository every stand-in holds. */
export const REPOSITORY = GitHubBuildHost.Repository.make({
  owner: "kamp-us",
  name: "tea-fabrika",
});

/** The workflow every stand-in runs on a branch push. */
export const WORKFLOW = "check.yaml";

/** The longest one request waits out a rate limit, in every stand-in: a limit that ends later fails the request at once, as `RateLimited`. */
export const LONGEST_WAIT_MILLIS = 30_000;

/** The host's settings for a law: the workflow above, and the prefix, page size and look-back given or the table's defaults. */
export const hostSettings = (
  given: { readonly prefix?: string; readonly pageSize?: number; readonly lookback?: string } = {},
): Settings.Values => ({
  workflow: Settings.Workflow.make(WORKFLOW),
  branchPrefix: Branch.BranchPrefix.make(given.prefix ?? "kalfa-ci"),
  pageSize: Settings.PageSize.make(given.pageSize ?? 100),
  lookback: Settings.Lookback.make(given.lookback ?? "6 hours"),
});

/** A note GitHub wrote on a job, with where it points. */
interface StandNote {
  readonly message: string;
  readonly annotation_level: "failure" | "warning" | "notice";
  readonly path: string;
  readonly start_line: number;
}

/** One job of a stand-in run, as a law ends it. */
export interface StandJob {
  readonly name: string;
  readonly conclusion: string;
  /** The notes GitHub wrote on the job: a text alone is a failure note of no file. */
  readonly notes?: ReadonlyArray<string | StandNote>;
  /** What the job printed. Left out, GitHub has no log of it. */
  readonly log?: string;
  /** A failed step after its first one; for a job not canceled. */
  readonly failedStep?: boolean;
  /** Its steps' conclusions in the order they ran, in place of the ones the stand-in writes. */
  readonly steps?: ReadonlyArray<string | null>;
  /** How many seconds before the run ended this job ended: 0 when left out. */
  readonly early?: number;
}

/** A job of a stand-in run, as GitHub holds it. */
interface HeldJob {
  readonly id: number;
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly completed: number | null;
  readonly steps: ReadonlyArray<{ readonly conclusion: string | null }>;
  readonly log: string | undefined;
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
  jobs: ReadonlyArray<HeldJob>;
  notes: ReadonlyMap<number, ReadonlyArray<string | StandNote>>;
}

/** One request the stand-in was sent: its route, the values of its path, its query and body, and the time on the test's clock. */
interface Sent {
  readonly route: string;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, unknown>>;
  readonly body: unknown;
  readonly at: number;
}

/** How a stand-in starts: the commits it holds, each in the default branch's history unless a ref is named, how a branch push's run starts, the jobs it lists, and its poll. */
export interface StandInOptions {
  readonly held?: ReadonlyArray<string>;
  readonly startAs?: "queued" | "in_progress";
  readonly jobs?: ReadonlyArray<string>;
  readonly poll?: Duration.Input;
  /** `ignored`: a list of runs answers every branch's runs whatever branch it asks for, so only the host's own check keeps another branch's out. */
  readonly branchFilter?: "exact" | "ignored";
  /** `false`: every run is sent with no `run_started_at`, as GitHub's schema allows, until `startTimes` says otherwise. */
  readonly sendsStart?: boolean;
  /** GitHub's clock minus the test's, in ms, for each time the stand-in stamps and each `date` it sends; a law's `add` gives GitHub's times. 0 by default. */
  readonly skew?: number;
  /** `sent` (the default): each reply's `date` is GitHub's clock as it answers, to the second. `none`: no `date`. `unreadable`: one that is no time. */
  readonly dates?: "sent" | "none" | "unreadable";
  /** How long, in ms, a request takes on its way to GitHub: GitHub stamps and dates it then, and its reply comes back at once. 0 by default. */
  readonly network?: number;
  /** The newest commit of the default branch, when deleting a CI branch makes a run: a push run of this commit on the deleted name, each job skipped. */
  readonly deleteRuns?: string;
  /** The parent of each commit, for the history a compare walks. A commit it leaves out comes right after one root all commits share. */
  readonly parents?: Readonly<Record<string, string>>;
  /** The most of a run's jobs or a commit's pull requests one page holds, whatever the request asks for: 100 by default, as GitHub's own cap. */
  readonly mostPerPage?: number;
}

/** A pull request of the stand-in: its branch, the repository the branch is in, and the commits on it. */
interface StandPull {
  readonly ref: string;
  readonly repo: string | null;
  readonly commits: ReadonlyArray<string>;
}

/** The stand-in's controls, beside the `GitHub` service it answers through. */
export class StandIn extends Context.Service<
  StandIn,
  {
    readonly github: GitHub.GitHub["Service"];
    /** Holds a commit from now on, on this ref (in the default branch's history when none is named). */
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
      status: "waiting" | "queued" | "in_progress" | "completed",
      ending?: { readonly conclusion: string; readonly jobs: ReadonlyArray<StandJob> },
    ) => Effect.Effect<void>;
    /** A person cancels the newest push run on a branch on GitHub: every job of it ends `cancelled` at once, and so does the run. */
    readonly cancel: (branch: string) => Effect.Effect<void>;
    /** Changes only the newest push run's `updated_at` on a branch. */
    readonly touch: (branch: string) => Effect.Effect<void>;
    /**
     * Changes only the newest push run's start on a branch, to now: no new attempt and no new `updated_at`. GitHub never does this alone (a re-run moves
     * all three); it lets a law tell a key that reads the start's value from one that reads only whether it is there.
     */
    readonly moveStart: (branch: string) => Effect.Effect<void>;
    /** A person's re-run of the newest push run on a branch: the next attempt, started now (GitHub's "resets on re-run") and ended as told. */
    readonly rerun: (
      branch: string,
      ending: { readonly conclusion: string; readonly jobs: ReadonlyArray<StandJob> },
    ) => Effect.Effect<void>;
    /** The next `times` matching requests of a route fail as told. */
    readonly fail: (route: string, trouble: Trouble, times?: number) => Effect.Effect<void>;
    /** Every trouble still to come is over. */
    readonly mend: Effect.Effect<void>;
    /** Every run is sent with its `run_started_at` from now on, or with none, whatever the world's `sendsStart` said. */
    readonly startTimes: (send: boolean) => Effect.Effect<void>;
    /** A branch push is refused from now on with a 422 of its own (a commit that changes a workflow file, with no permission for it), or allowed again. */
    readonly refuseRefs: (refuse: boolean) => Effect.Effect<void>;
    /** Leaves the runs of a branch out of every list of runs, or shows them again: GitHub lists a run some time after its push. */
    readonly hide: (branch: string, hidden: boolean) => Effect.Effect<void>;
    /** Leaves a job of this name out of every list of a run's jobs, while the count still says it, or shows it again. */
    readonly shorten: (job: string | undefined) => Effect.Effect<void>;
    /** Opens a pull request. */
    readonly pull: (pull: StandPull) => Effect.Effect<void>;
    /** Every request sent, in order. */
    readonly sent: Effect.Effect<ReadonlyArray<Sent>>;
    /** Requests at the fake reply handler, including any client resends. */
    readonly attempts: Effect.Effect<ReadonlyArray<Sent>>;
    /** The refs, by full name, with their commits. */
    readonly refs: Effect.Effect<ReadonlyMap<string, string>>;
    /** Every run, the oldest first. */
    readonly runs: Effect.Effect<ReadonlyArray<StandRun>>;
  }
>()("@kalfa/ci/github/test/StandIn") {}

/** What a branch push sends: the ref and its commit. */
const decodeRefBody = Schema.decodeUnknownSync(
  Schema.Struct({ ref: Schema.String, sha: Schema.String }),
);

/** A time as GitHub writes it: to the whole second, as every vector holds it (`2026-11-29T02:27:50Z`). The clock the app reads keeps its milliseconds. */
export const isoText = (millis: number): string =>
  new Date(Math.floor(millis / 1000) * 1000).toISOString().replace(".000Z", "Z");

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

/** The route texts the stand-in answers, as GitHub writes them. */
const ROUTES = {
  getCommit: "GET /repos/{owner}/{repo}/commits/{ref}",
  createRef: "POST /repos/{owner}/{repo}/git/refs",
  getRef: "GET /repos/{owner}/{repo}/git/ref/{ref}",
  deleteRef: "DELETE /repos/{owner}/{repo}/git/refs/{ref}",
  listRuns: "GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs",
  getRun: "GET /repos/{owner}/{repo}/actions/runs/{run_id}",
  listJobs: "GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs",
  listAnnotations: "GET /repos/{owner}/{repo}/check-runs/{check_run_id}/annotations",
  jobLog: "GET /repos/{owner}/{repo}/actions/jobs/{job_id}/logs",
  branchesOf: "GET /repos/{owner}/{repo}/commits/{commit_sha}/branches-where-head",
  compare: "GET /repos/{owner}/{repo}/compare/{basehead}",
  pullsOf: "GET /repos/{owner}/{repo}/commits/{commit_sha}/pulls",
  matchingRefs: "GET /repos/{owner}/{repo}/git/matching-refs/{ref}",
} as const satisfies Readonly<Record<string, GitHub.RouteName>>;

/** The commit every history of the stand-in starts from. */
const ROOT = "f".repeat(40);

/** The failure a login gives over a cause: the cause as the client names it. */
const loginCause = (over: "ServerError" | "Unavailable" | "KeyRefused") =>
  over === "ServerError"
    ? new GitHub.ServerError({ status: 502, mayHaveApplied: false })
    : over === "Unavailable"
      ? new GitHub.Unavailable({ mayHaveApplied: false, cause: new Error("connection reset") })
      : new GitHub.KeyRefused({ message: "the key could not sign" });

/** A stand-in GitHub: its controls, and its `GitHub` service as `github`. A route it does not answer dies, naming it, as `@kalfa/github/test` does. */
const standIn = (options: StandInOptions = {}): Effect.Effect<StandIn["Service"]> =>
  Effect.gen(function* () {
    const commits = new Set<string>();
    const refs = new Map<string, string>();
    const runs: Array<StandRun> = [];
    const troubles = new Map<string, Array<Trouble>>();
    const sent: Array<Sent> = [];
    const attempts: Array<Sent> = [];
    const hidden = new Set<string>();
    const pulls: Array<StandPull> = [];
    let shortened: string | undefined;
    const clock = yield* Clock.Clock;
    let refused = false;
    let sendsStart = options.sendsStart ?? true;
    const onDefault = new Set<string>();
    let nextRun = 900;
    const { skew = 0, network = 0 } = options;
    // The time of the request being answered on GitHub's clock, written by the wrapper before the fake asks the model.
    let now = 0;

    const holdNow = (commit: string, ref?: string) => {
      commits.add(commit);
      if (ref === undefined) {
        onDefault.add(commit);
      } else {
        refs.set(ref, commit);
      }
    };

    for (const commit of options.held ?? []) {
      holdNow(commit);
    }

    const stepsOf = (job: StandJob): ReadonlyArray<{ readonly conclusion: string | null }> =>
      (
        job.steps ??
        (job.conclusion === "cancelled"
          ? ["success", "cancelled"]
          : ["success", ...(job.failedStep === true ? ["failure"] : [])])
      ).map((conclusion) => ({ conclusion }));

    const standJobs = (
      id: number,
      jobs: ReadonlyArray<StandJob>,
      status: string,
      at: number | null,
    ): ReadonlyArray<HeldJob> =>
      jobs.map((job, index) => ({
        id: id * 100 + index,
        name: job.name,
        status,
        conclusion: status === "completed" ? job.conclusion : null,
        completed: status === "completed" && at !== null ? at - (job.early ?? 0) * 1000 : null,
        steps: stepsOf(job),
        log: job.log,
      }));

    const notesFrom = (id: number, jobs: ReadonlyArray<StandJob>) =>
      new Map(
        jobs.flatMap((job, index) =>
          job.notes === undefined ? [] : [[id * 100 + index, job.notes] as const],
        ),
      );

    const newest = (branch: string): StandRun => {
      // The run a deleted branch makes ran nothing, so no law moves it.
      const found = runs.findLast(
        (run) => run.head_branch === branch && run.event === "push" && run.conclusion !== "skipped",
      );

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

    /** Take the next scripted reply off its route's queue only if it matches the request. */
    const replied = (request: GitHub.Request): GitHub.Reply | undefined => {
      const queued = troubles.get(request.route);
      const answer = scriptedReply(queued?.[0], request.params["ref"]);

      if (answer !== undefined) {
        queued?.shift();
      }

      return answer;
    };

    const number = (value: GitHub.QueryValue | undefined): number => Number(value);

    /** One page of a list, with GitHub's `link` header while more pages follow. */
    const paged = <A>(request: GitHub.Request, all: ReadonlyArray<A>, most: number) => {
      const size = Math.min(most, number(request.query["per_page"] ?? 30));
      const page = number(request.query["page"] ?? 1);
      const last = Math.max(1, Math.ceil(all.length / size));

      const link = (to: number, rel: string) => {
        const each = new URLSearchParams(
          Object.entries(request.query).map(([key, value]) => [key, String(value)]),
        );
        each.set("page", String(to));

        return `<https://api.github.com${request.path}?${each.toString()}>; rel="${rel}"`;
      };

      return {
        items: all.slice((page - 1) * size, page * size),
        headers:
          page < last ? { link: [link(page + 1, "next"), link(last, "last")].join(", ") } : {},
      };
    };

    const most = options.mostPerPage ?? 100;

    /** A commit and every commit before it, the newest first. */
    const history = (commit: string): ReadonlyArray<string> => {
      const found = [commit];

      while (found.at(-1) !== ROOT) {
        found.push(options.parents?.[found.at(-1) ?? ""] ?? ROOT);
      }

      return found;
    };

    /** The commit a compare's side names: the default branch, a branch, or a commit by its id. */
    const revision = (name: string): string | undefined =>
      name === "HEAD"
        ? (refs.get("refs/heads/main") ?? ROOT)
        : (refs.get(name) ??
          refs.get(`refs/heads/${name}`) ??
          (commits.has(name) ? name : undefined));

    const answers: Readonly<
      Record<keyof typeof ROUTES, (request: GitHub.Request) => GitHub.Reply>
    > = {
      getCommit: ({ params }) =>
        commits.has(params["ref"] ?? "")
          ? reply(200, { sha: params["ref"] ?? "" })
          : reply(422, { message: `No commit found for SHA: ${params["ref"]}` }),
      createRef: (request) => {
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
          const listed = (options.jobs ?? ["ci-required"]).map((name) => ({
            name,
            conclusion: "success",
          }));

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
            // GitHub's start of a run's first attempt is its creation, sent while it is queued too.
            started: now,
            attempt: 1,
            jobs: standJobs(id, listed, status, null),
            notes: new Map(),
          });
        }

        return reply(201, { ref: body.ref, object: { sha: body.sha } });
      },
      getRef: ({ params }) => {
        const sha = refs.get(`refs/${params["ref"]}`);

        return sha === undefined
          ? reply(404, { message: "Not Found" })
          : reply(200, { object: { sha } });
      },
      deleteRef: ({ params }) => {
        const name = params["ref"] ?? "";

        if (!refs.delete(`refs/${name}`)) {
          return reply(422, { message: "Reference does not exist" });
        }

        if (options.deleteRuns !== undefined) {
          const id = nextRun++;
          runs.push({
            id,
            event: "push",
            workflow: WORKFLOW,
            head_branch: name.slice("heads/".length),
            head_sha: options.deleteRuns,
            status: "completed",
            conclusion: "skipped",
            created: now,
            updated: now,
            started: now,
            attempt: 1,
            jobs: standJobs(
              id,
              (options.jobs ?? ["ci-required"]).map((job) => ({
                name: job,
                conclusion: "skipped",
              })),
              "completed",
              now,
            ),
            notes: new Map(),
          });
        }

        return reply(204, undefined);
      },
      listRuns: (request) => {
        const { params, query } = request;

        if (params["workflow_id"] !== WORKFLOW) {
          return reply(404, { message: "Not Found" });
        }

        const created = String(query["created"] ?? "");
        const from = created.startsWith(">=") ? Date.parse(created.slice(2)) : -Infinity;
        const all = runs
          .filter(
            (run) =>
              run.workflow === WORKFLOW &&
              (query["event"] === undefined || run.event === query["event"]) &&
              (options.branchFilter === "ignored" ||
                query["branch"] === undefined ||
                run.head_branch === query["branch"]) &&
              (query["head_sha"] === undefined || run.head_sha === query["head_sha"]) &&
              !hidden.has(run.head_branch) &&
              run.created >= from,
          )
          .toReversed();

        const { items, headers } = paged(request, all, 100);

        return reply(
          200,
          { total_count: all.length, workflow_runs: items.map((each) => toWire(each, sendsStart)) },
          headers,
        );
      },
      getRun: ({ params }) => {
        const run = runs.find((each) => each.id === number(params["run_id"]));

        return run === undefined
          ? reply(404, { message: "Not Found" })
          : reply(200, toWire(run, sendsStart));
      },
      listJobs: (request) => {
        const run = runs.find((each) => each.id === number(request.params["run_id"]));

        if (run === undefined) {
          return reply(404, { message: "Not Found" });
        }

        const { items, headers } = paged(
          request,
          run.jobs.filter((job) => job.name !== shortened),
          most,
        );

        return reply(
          200,
          {
            total_count: run.jobs.length,
            jobs: items.map((job) => ({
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
          },
          headers,
        );
      },
      listAnnotations: ({ params }) => {
        const id = number(params["check_run_id"]);
        const notes = runs.flatMap((run) => run.notes.get(id) ?? []);

        return reply(
          200,
          notes.map((note) =>
            typeof note === "string"
              ? { message: note, annotation_level: "failure", path: ".github", start_line: 1 }
              : { ...note },
          ),
        );
      },
      jobLog: ({ params }) => {
        const log = runs
          .flatMap((run) => run.jobs)
          .find((job) => job.id === number(params["job_id"]))?.log;

        return log === undefined ? reply(404, { message: "Not Found" }) : textReply(log);
      },
      branchesOf: ({ params }) => {
        const commit = params["commit_sha"] ?? "";

        return commits.has(commit)
          ? reply(
              200,
              [...refs]
                .filter(([name, sha]) => name.startsWith("refs/heads/") && sha === commit)
                .map(([name, sha]) => ({
                  name: name.slice("refs/heads/".length),
                  commit: { sha },
                  protected: false,
                })),
            )
          : reply(422, { message: `No commit found for SHA: ${commit}` });
      },
      compare: ({ params }) => {
        const names = (params["basehead"] ?? "").split("...");
        const [base, head] = names.map(revision);

        if (base === undefined || head === undefined) {
          return reply(404, { message: "Not Found" });
        }

        const [from, to] = [history(base), history(head)];
        const common =
          names[0] === "HEAD" && onDefault.has(head)
            ? head
            : (to.find((each) => from.includes(each)) ?? ROOT);

        return reply(200, {
          status:
            base === head
              ? "identical"
              : common === head
                ? "behind"
                : common === base
                  ? "ahead"
                  : "diverged",
          merge_base_commit: { sha: common },
          commits: [],
        });
      },
      pullsOf: (request) => {
        const commit = request.params["commit_sha"] ?? "";
        const { items, headers } = paged(
          request,
          pulls.filter((pull) => pull.commits.includes(commit)),
          most,
        );

        return reply(
          200,
          items.map(({ ref, repo }) => ({
            head: { ref, repo: repo === null ? null : { full_name: repo } },
          })),
          headers,
        );
      },
      matchingRefs: ({ params }) =>
        reply(
          200,
          [...refs]
            .filter(([name]) => name.startsWith(`refs/${params["ref"]}`))
            .map(([ref, sha]) => ({ ref, object: { sha } })),
        ),
    };

    // Each route's answer: the next trouble a reply says, or the model's own reply. The fake asks again after a rate limit, so a limit answers once.
    const fake = yield* GitHub.GitHub.pipe(
      Effect.provide(
        GitHubTest.layer(
          Struct.keys(ROUTES).map((key) => ({
            route: ROUTES[key],
            reply: (request: GitHub.Request) => {
              attempts.push({
                route: request.route,
                params: request.params,
                query: request.query,
                body: request.body,
                at: clock.currentTimeMillisUnsafe(),
              });

              return replied(request) ?? answers[key](request);
            },
          })),
          { poll: options.poll ?? "30 seconds", longestWait: `${LONGEST_WAIT_MILLIS} millis` },
        ),
      ),
    );

    /** The test's clock read as GitHub's. */
    const stamp = Effect.map(DateTime.now, (at) => DateTime.toEpochMillis(at) + skew);

    /** GitHub's `date` for a reply it answered at this time, as the options say: IMF-fixdate, to the whole second. */
    const dateText = (at: number): string =>
      options.dates === "unreadable"
        ? "not a time"
        : new Date(Math.floor(at / 1000) * 1000).toUTCString();
    const dated = (answer: GitHub.Reply, at: number): GitHub.Reply =>
      options.dates === "none"
        ? answer
        : { ...answer, headers: { ...answer.headers, date: dateText(at) } };

    const github = GitHub.GitHub.of({
      send: (request) =>
        Effect.gen(function* () {
          // One turn of the scheduler per request, as a network gives, so calls made at once meet each other at GitHub.
          yield* Effect.yieldNow;
          const at = DateTime.toEpochMillis(yield* DateTime.now);
          sent.push({
            route: request.route,
            params: request.params,
            query: request.query,
            body: request.body,
            at,
          });

          // What no reply can say: a connection that dropped, or a login that failed. Any other trouble is the fake's reply.
          const head = troubles.get(request.route)?.[0];

          if (head?.kind === "legacy-limit") {
            troubles.get(request.route)?.shift();

            return yield* head.error;
          }

          if (head?.kind === "drop" || head?.kind === "login") {
            troubles.get(request.route)?.shift();

            return yield* new GitHub.GitHubError({
              operation: request.route,
              reason:
                head.kind === "drop"
                  ? new GitHub.Unavailable({
                      mayHaveApplied: false,
                      cause: new Error("connection reset"),
                    })
                  : new GitHub.LoginFailed({ login: "installation", cause: loginCause(head.over) }),
            });
          }

          if (network > 0) {
            yield* Effect.sleep(`${network} millis`);
          }
          now = yield* stamp;

          const lost = head?.kind === "lost";

          if (lost) {
            troubles.get(request.route)?.shift();
          }

          const answer = yield* fake.send(request);

          if (lost) {
            return yield* new GitHub.GitHubError({
              operation: request.route,
              reason: new GitHub.Unavailable({
                mayHaveApplied: true,
                cause: new Error("connection reset"),
              }),
            });
          }

          return yield* Effect.map(stamp, (answered) => dated(answer, answered));
        }),
      poll: fake.poll,
    });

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
            run.jobs = run.jobs.map((job) => ({ ...job, status }));
          }
        }),
      cancel: (branch) =>
        Effect.map(stamp, (at) => {
          const run = newest(branch);
          end(run, at, {
            conclusion: "cancelled",
            jobs: run.jobs.map((job) => ({ name: job.name, conclusion: "cancelled" })),
          });
        }),
      touch: (branch) =>
        Effect.map(stamp, (at) => {
          newest(branch).updated = at;
        }),
      moveStart: (branch) =>
        Effect.map(stamp, (at) => {
          newest(branch).started = at;
        }),
      rerun: (branch, ending) =>
        Effect.map(stamp, (at) => {
          const run = newest(branch);
          run.attempt += 1;
          run.started = at;
          end(run, at, ending);
        }),
      fail: (route, trouble, times = 1) =>
        Effect.sync(() => {
          troubles.set(route, [
            ...(troubles.get(route) ?? []),
            ...Array.from({ length: times }, () => trouble),
          ]);
        }),
      mend: Effect.sync(() => troubles.clear()),
      startTimes: (send) =>
        Effect.sync(() => {
          sendsStart = send;
        }),
      refuseRefs: (refuse) =>
        Effect.sync(() => {
          refused = refuse;
        }),
      hide: (branch, isHidden) =>
        Effect.sync(() => {
          if (isHidden) {
            hidden.add(branch);
          } else {
            hidden.delete(branch);
          }
        }),
      shorten: (job) =>
        Effect.sync(() => {
          shortened = job;
        }),
      pull: (pull) =>
        Effect.sync(() => {
          pulls.push(pull);
        }),
      sent: Effect.sync(() => [...sent]),
      attempts: Effect.sync(() => [...attempts]),
      refs: Effect.sync(() => new Map(refs)),
      runs: Effect.sync(() => runs.map((run) => ({ ...run }))),
    });
  });

/** A stand-in and its `GitHub` service, as Layers. */
export const standInLayer = (options: StandInOptions = {}): Layer.Layer<StandIn | GitHub.GitHub> =>
  Layer.effectContext(
    Effect.map(standIn(options), (made) =>
      Context.make(StandIn, made).pipe(Context.add(GitHub.GitHub, made.github)),
    ),
  );

/** The GitHub host over a stand-in, with the stand-in's controls beside it. */
const hostOver = (
  settings: Settings.Values,
  options: StandInOptions = {},
): Layer.Layer<BuildHost | StandIn | GitHub.GitHub> =>
  GitHubBuildHost.layer({ repository: REPOSITORY, settings }).pipe(
    Layer.provideMerge(standInLayer(options)),
  );

/** The poll every host law runs on, but the shared suite's: the clock moves by it, and each reader then polls once. */
const POLL = "10 seconds";

/** One poll of the test's clock. */
export const tick = TestClock.adjust(POLL);

/** How many runs each host law draws, and how long one may take. */
export const RUNS = { arbitrary: { runs: 100 }, timeout: 60_000 };

/** The GitHub host over a stand-in on the poll above. */
export const world = (
  given: {
    readonly prefix?: string;
    readonly pageSize?: number;
    readonly lookback?: string;
  } & StandInOptions = {},
) => hostOver(hostSettings(given), { ...given, poll: POLL });

// ---- what the host laws share: a reader of changes, the requests sent, and the builds and jobs a law asks for

/** Whether a request is a poll's list: a list of the workflow's runs with no branch and no `created`. */
export const isPoll = (sent: Sent): boolean =>
  sent.route === ROUTES.listRuns &&
  sent.query["branch"] === undefined &&
  sent.query["created"] === undefined;

export const sentTo = (route: string) =>
  StandIn.use((standIn) =>
    Effect.map(standIn.sent, (all) => all.filter((each) => each.route === route)),
  );

const polls = StandIn.use((standIn) =>
  Effect.map(standIn.sent, (all) => all.filter(isPoll).length),
);

/** A reader of the host's changes that keeps each one it sees, and has set its baseline when this returns. */
export const reader = Effect.gen(function* () {
  const host = yield* BuildHost;
  const before = yield* polls;
  const seen = yield* Ref.make<ReadonlyArray<HostBuild>>([]);

  const fiber = yield* Effect.forkChild(
    Stream.runForEach(host.changes, (change) => Ref.update(seen, (all) => [...all, change])),
  );

  yield* eventually(
    Effect.map(polls, (count) => count > before),
    "the reader set its baseline",
  );

  return { seen, fiber };
});

/** A host build as plain words: its tag, its build, its time and, for an ending, each job's verdict. */
export const words = (change: HostBuild): string =>
  [
    change._tag,
    change.build,
    DateTime.formatIso(change.at),
    ...(Predicate.isTagged(change, "HostEnded")
      ? [JSON.stringify(Object.entries(change.jobs).toSorted())]
      : []),
  ].join(" ");

/** The tag of the error a fiber ended with, `still running` while it runs, and `ended` when it ended well. */
export const ending = (exit: Option.Option<Exit.Exit<unknown, unknown>>): string =>
  Option.match(exit, {
    onNone: () => "still running",
    onSome: (each) =>
      Exit.isSuccess(each)
        ? "ended"
        : Result.match(Cause.findError(each.cause), {
            onFailure: () => "a defect",
            onSuccess: (error) =>
              Predicate.hasProperty(error, "_tag") ? String(error._tag) : "unknown",
          }),
  });

export const buildAt = (word: string, index: number): BuildId =>
  asBuildId(buildText(`${word}.${index}`));

/** The jobs a host law's builds ask for. */
export const JOBS: Arr.NonEmptyReadonlyArray<ReturnType<typeof toJob>> = [
  toJob("check"),
  toJob("lint"),
  toJob("e2e.0"),
];

/** The report a step's verdicts make of the jobs asked. */
export const reportFrom = (verdicts: ReadonlyArray<boolean>): Report =>
  Object.fromEntries(
    JOBS.map((job, index) => [job, verdicts[index] === false ? "failed" : "passed"] as const),
  );

/** The jobs of a report, as the stand-in ends a run with them: a job that passed is `success`, one that failed is `failure`. */
export const jobsFrom = (report: Report): ReadonlyArray<StandJob> =>
  Object.entries(report).map(([name, verdict]) => ({
    name,
    conclusion: verdict === "passed" ? "success" : "failure",
  }));

/** CI's branch of a build under the default prefix. */
export const ciBranch = (build: BuildId, prefix = "kalfa-ci"): string =>
  Branch.branch(Branch.BranchPrefix.make(prefix), build);

// ---- the host laws' generators: the plan's classes (h) to (r) and (x). Each draws the pieces of one scene, and the scene holds every class in every run.

/** A commit id of 40 hex characters made from a pool and a mark, so every commit of a scene is its own. */
export const commitAt = (pool: string, mark: number): string =>
  `${pool.slice(0, 34)}${mark.toString(16).padStart(6, "0")}`;

/** The plan's classes (h) and (i): a pool for the commits, a branch word, and the order the answers of (i) are asked in. */
export const holdsTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  order: Arbitrary.array(between(0, 1000), { minLength: 8, maxLength: 8 }),
});

/** The answers of class (i) GetCommit may give, each with what the host makes of it: false, or HostError with the reason's tag on its span. */
export const holdsTroubles: ReadonlyArray<{
  readonly label: string;
  readonly trouble: Trouble;
  readonly answer: false | string;
}> = [
  { label: "404", trouble: { kind: "status", status: 404 }, answer: false },
  {
    label: "422",
    trouble: { kind: "status", status: 422, message: "No commit found for SHA" },
    answer: false,
  },
  { label: "403", trouble: { kind: "status", status: 403 }, answer: "ClientError" },
  { label: "500", trouble: { kind: "status", status: 500 }, answer: "ServerError" },
  { label: "a dropped connection", trouble: { kind: "drop" }, answer: "Unavailable" },
  {
    label: "a rate limit past the longest wait",
    trouble: { kind: "limit", until: 10_000_000_000 },
    answer: "RateLimited",
  },
  {
    label: "a login that failed over an outage",
    trouble: { kind: "login", over: "Unavailable" },
    answer: "LoginFailed",
  },
  {
    label: "a login whose key was refused",
    trouble: { kind: "login", over: "KeyRefused" },
    answer: "LoginFailed",
  },
];

/** The plan's classes (j) to (l): a pool for the commits, the build ids' word, and how many times each of two builds is started, in turn and at once. */
export const startTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(ID_CHARS, 1, 30),
  inTurn: between(1, 5),
  atOnce: between(1, 5),
});

/** One step of a poll law: what moves on GitHub before the next poll, read against the scene's own state. */
type PollStep =
  | { readonly kind: "start" }
  | { readonly kind: "run" }
  | {
      readonly kind: "end";
      readonly conclusion: "success" | "failure";
      readonly verdicts: ReadonlyArray<boolean>;
    }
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
export const pollScene = (
  texture: PollTexture,
): { readonly steps: ReadonlyArray<PollStep>; readonly join: number } => {
  const drawn = texture.steps.map((each): PollStep => {
    switch (each.kind) {
      case 0:
        return { kind: "start" };
      case 1:
        return { kind: "run" };
      case 2:
        return {
          kind: "end",
          conclusion: each.success ? "success" : "failure",
          verdicts: each.verdicts,
        };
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

/** The plan's classes (o) and (o2): how many polls a rate limit lasts, and where in a second a reader joins. */
export const failTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  limitPolls: between(2, 5),
  // Where in a second the reader joins: GitHub's times are whole seconds, so a join inside one is the hard case.
  joinMillis: between(1, 999),
});

/** Builds started before a reader joined, each ended or still running then, and how often CI starts each again after the join. */
export const repeatTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  ended: Arbitrary.array(pick([true, false]), { minLength: 1, maxLength: 3 }),
  repeats: between(1, 3),
  // What the reader's first poll meets: a 500, a dropped connection, or a failed login over an outage.
  trouble: pick<Trouble>([
    { kind: "status", status: 500 },
    { kind: "drop" },
    { kind: "login", over: "Unavailable" },
  ]),
});

/**
 * Ticket 2541's classes (y) to (z3): where inside a second a reader joins (a join on a whole second is checked beside it in every run), a millisecond for
 * each time a build changes against the join (in the second before, in the join's own second before and after the join, in the next second), the
 * verdicts an ending gives, and what the reader's first poll meets.
 */
export const joinSecondTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  // (y) A join inside a second, at this millisecond.
  joinMillis: between(1, 998),
  // (z) Each a millisecond, read against the join's own: the second before, before the join, after the join, the next second.
  secondBefore: between(0, 999),
  beforeJoin: between(0, 998),
  afterJoin: between(0, 998),
  nextSecond: between(0, 999),
  // (z2) The verdicts of an ending; a red one ends the run `failure`.
  verdicts: Arbitrary.array(pick([true, false]), { minLength: 3, maxLength: 3 }),
  // (z3) What the reader's first poll meets: a 500, a dropped connection, or a failed login over an outage.
  trouble: pick<Trouble>([
    { kind: "status", status: 500 },
    { kind: "drop" },
    { kind: "login", over: "Unavailable" },
  ]),
});

/** The plan's class (p): the page size, how many of each kind of run, and where `since` falls. */
export const sinceTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  pageSize: between(1, 3),
  counts: Arbitrary.array(between(1, 2), { minLength: 7, maxLength: 7 }),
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

/** The plan's class (r): the build ids' word, a time, and each job's verdict of an ended build. */
export const cancelTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(ID_CHARS, 1, 30),
  at: between(0, 2_000_000_000),
  verdicts: Arbitrary.array(pick([true, false]), { minLength: 3, maxLength: 3 }),
});

/** How a build of class (x) ends on GitHub: the run's conclusion and its jobs, and what CI answers of it. */
interface Through {
  readonly label: string;
  readonly conclusion: string;
  readonly jobs: ReadonlyArray<StandJob>;
  readonly answer: "Passed" | "Failed" | "Canceled";
}

/** GitHub's words for a job that ran past its `timeout-minutes`, as run 46212474889 holds them. */
const TIME_LIMIT_TEXT = "The job has exceeded the maximum execution time of 17m0s";

/** The plan's class (x): seconds between a red job and the first cancel, and after the cancel to an `if: always()` step's failure. */
export const throughTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  early: between(1, 300),
  late: between(1, 60),
  order: Arbitrary.array(between(0, 1000), { minLength: 5, maxLength: 5 }),
});

type ThroughTexture = typeof throughTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/**
 * The plan's class (x), in a drawn order: a person's cancel (every job canceled at once, `ci-required` failed after it, as `if: always()` runs it), a cancel
 * after a red job, a time limit, and a plain success and failure. CI counts `ci-required` only.
 */
export const throughs = (texture: ThroughTexture): ReadonlyArray<Through> =>
  [
    {
      label: "a person's cancel, ci-required failed after it",
      conclusion: "cancelled",
      jobs: [
        { name: "check", conclusion: "cancelled", early: texture.late },
        { name: "ci-required", conclusion: "failure", steps: ["success", "failure"] },
      ],
      answer: "Canceled" as const,
    },
    {
      label: "a cancel after a red job",
      conclusion: "cancelled",
      jobs: [
        {
          name: "typecheck",
          conclusion: "failure",
          failedStep: true,
          early: texture.early + texture.late,
        },
        { name: "ci-required", conclusion: "cancelled", early: texture.late },
      ],
      answer: "Failed" as const,
    },
    {
      label: "a time limit",
      conclusion: "cancelled",
      jobs: [
        {
          name: "ci-required",
          conclusion: "cancelled",
          notes: [TIME_LIMIT_TEXT, "The operation was canceled."],
        },
      ],
      answer: "Failed" as const,
    },
    {
      label: "a plain success",
      conclusion: "success",
      jobs: [{ name: "ci-required", conclusion: "success" }],
      answer: "Passed" as const,
    },
    {
      label: "a plain failure",
      conclusion: "failure",
      jobs: [{ name: "ci-required", conclusion: "failure", failedStep: true }],
      answer: "Failed" as const,
    },
  ]
    .map((each, index) => ({ each, rank: texture.order[index] ?? 0 }))
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ each }) => each);

/** How many polls a running scene lasts: enough for the latest build of (aa) to start at poll 2 and run 3 polls later, then two more. */
export const RUNNING_POLLS = 8;

/**
 * The plan's classes (aa) to (ac). (aa): 1 to 3 builds started through the host at a drawn poll, each moved to `in_progress` 1 to 3 polls later, so its
 * creation, its move and its `updated_at` are three times. (ab): a re-run (attempt 2) on CI's branch that this host never started, made a drawn 60 to
 * 7,200 seconds before its start, whose `run_started_at` GitHub stops or starts sending at a drawn poll, and whose start alone moves to a new time at
 * another drawn poll, never the switch's and never the first. (ac): 0 to 3 touches of each running build before each poll, one second apart, but none of
 * (ab)'s in the poll its start moves, so nothing else of it changes then.
 */
export const runningTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  builds: Arbitrary.array(Arbitrary.all({ start: between(0, 2), wait: between(1, 3) }), {
    minLength: 1,
    maxLength: 3,
  }),
  earlier: between(60, 7200),
  switchAt: between(1, RUNNING_POLLS - 2),
  // The poll (ab)'s start moves alone at, counted with the switch's poll left out: G14 maps it to 1 .. RUNNING_POLLS - 1, never `switchAt`.
  startMovesAt: between(1, RUNNING_POLLS - 2),
  // How many rounds of touches come before each poll: in round k, each running build whose count is k or more is touched, one second after round k - 1.
  touches: Arbitrary.array(between(0, 3), {
    minLength: RUNNING_POLLS * 4,
    maxLength: RUNNING_POLLS * 4,
  }),
});
