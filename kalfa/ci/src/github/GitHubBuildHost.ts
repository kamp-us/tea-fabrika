/**
 * The GitHub host: a build host over `@kalfa/github`, which starts a build by making CI's branch at its commit and reads how it ended from the workflow
 * run that push starts.
 *
 * **Details**
 *
 * The host takes any `GitHub` service and names no login: a push made with a workflow's own `GITHUB_TOKEN` starts no run, so the app gives it a person's
 * or an installation's login. A build is the first push run on CI's branch: a later one on that name, such as the run GitHub makes when the branch is
 * deleted, says nothing. `start` finds that run, else makes the branch, so a repeat starts nothing. `lookup` finds one build by its branch, then its run,
 * and compares no time. `changes` asks for one page
 * of the workflow's runs every `GitHub.poll` or when a verified delivery wakes the reader. It reports each run on CI's branches
 * whose state changed after the reader joined. It reads the join on
 * GitHub's clock, the first answer's `date` less the time since the join, so a host whose clock is off misses nothing. GitHub writes its times to the
 * whole second, so a run that changed in the join's own second is reported too. It deletes a build's branch at the poll after it reported the ending. Every GitHub failure is `HostError`, and the span of the step names why. `cancel` fails `HostError` and sends nothing until ticket 2165.
 */
import { CommitId } from "@kalfa/git/CommitId";
import * as GitHub from "@kalfa/github";
import type { Array as Arr } from "effect";
import {
  Clock,
  Context,
  Data,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  PubSub,
  Ref,
  Result,
  Schema,
  Stream,
  type Tracer,
} from "effect";

import { type BuildId, buildFor, JobName, RequestId } from "../Build.ts";
import { BuildHost, HostBuild, HostWaiting } from "../BuildHost.ts";
import { Builds, type Evidence, RunId } from "../Builds.ts";
import { HostError, NoBranch } from "../Errors.ts";
import type { Start } from "../Slots.ts";
import * as Branch from "./Branch.ts";
import * as Deliveries from "./Deliveries.ts";
import * as Notes from "./Notes.ts";
import * as Routes from "./Routes.ts";
import type * as Settings from "./Settings.ts";
import * as Translate from "./Translate.ts";

/**
 * The repository the host runs builds in: its owner and its name.
 *
 * @category models
 */
export class Repository extends Schema.Class<Repository, { readonly brand: unique symbol }>(
  "@kalfa/ci/github/Repository",
)({
  owner: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
}) {}

/** GitHub's most per page for a run's jobs and a job's notes. */
const MOST = 100;

/** The only runs CI's branch starts: a push. */
const PUSH = "push";

/** The branches GitHub's merge queue makes and removes. What it merges is on main. */
const QUEUE = "gh-readonly-queue/";

/** The events that run a repository's checks on exactly the commit they name. A pull request's run checks its merge with the base instead. */
const ON_THE_COMMIT = [PUSH, "merge_group"];

/** GitHub answered, and what it said is no proof yet: the host asks again. `reason` is the span's `error.type`. */
class Unproven extends Data.TaggedError("Unproven")<{
  readonly reason: "OtherCommit" | "ShortList" | "StillGoing";
}> {}

type Failure = GitHub.GitHubError | GitHub.RateLimited | Unproven;

/** What a build is asked with, and what this host knows of it since it opened. */
interface Asked {
  readonly commit: CommitId;
  readonly jobs: ReadonlyArray<JobName>;
  /** When this host first started it. */
  readonly at?: DateTime.Utc;
  /** On the monotonic clock, when the host first said that the build has a branch and no run. */
  readonly noRunSince?: bigint;
  /** Whether a lookup answered so, which makes the run it has later a change nobody was told of. */
  readonly waits?: boolean;
  /** Whether the log says so already. */
  readonly told?: boolean;
}

const isJobName = Schema.is(JobName);

/** A run as the poll compares it: a change of any of these is a change of the run, a start time that moves alone too. */
const runKey = (run: Routes.Run): string =>
  `${run.status} ${run.conclusion} ${DateTime.formatIso(run.updated_at)} ${run.run_attempt ?? 1} ${run.run_started_at === undefined ? "-" : DateTime.formatIso(run.run_started_at)}`;

/** A time as GitHub's `created` query takes it, to the second. */
const queryTime = (at: DateTime.Utc): string => DateTime.formatIso(at).replace(/\.\d{3}Z$/u, "Z");

/** One reply GitHub answered with: its `date`, GitHub's clock to the whole second when it reads, and when the host got it on its monotonic clock. */
interface Answered {
  readonly date: Option.Option<DateTime.Utc>;
  readonly tick: bigint;
}

/** GitHub's `date` header as a time: none when there is none or it does not read. */
const dateOf = (reply: GitHub.Reply): Option.Option<DateTime.Utc> =>
  Option.flatMap(Option.fromUndefinedOr(reply.headers["date"]), (text) => DateTime.make(text));

/** The status GitHub refused a request with, if it did. */
const statusOf = (error: GitHub.GitHubError | GitHub.RateLimited): number | undefined =>
  Predicate.isTagged(error, "GitHubError") && Predicate.isTagged(error.reason, "ClientError")
    ? error.reason.status
    : undefined;

/** Whether GitHub said the thing asked about is not there: a 404, or a 422 (GitHub's "No commit found", "Reference does not exist"). */
const isMissing = (error: GitHub.GitHubError | GitHub.RateLimited): boolean =>
  statusOf(error) === 404 || statusOf(error) === 422;

/** Whether a failure is one GitHub may get over: a 5xx, or no answer. */
const isOutage = (failure: unknown): boolean =>
  Predicate.isTagged(failure, "ServerError") || Predicate.isTagged(failure, "Unavailable");

/**
 * Whether a later ask may get another answer: GitHub failed, could not be reached, asked the host to wait past the client's longest wait, or the login
 * failed over one of those (as `@kalfa/codehost/github` reads a login over an outage).
 */
const isPassing = (error: Failure): boolean =>
  Predicate.isTagged(error, "Unproven") ||
  Predicate.isTagged(error, "RateLimited") ||
  isOutage(error.reason) ||
  (Predicate.isTagged(error.reason, "LoginFailed") && isOutage(error.reason.cause));

/** Writes why GitHub failed on the step's span: the reason's tag and GitHub's status. Nothing GitHub said goes further. */
const noted = (error: Failure): Effect.Effect<void> =>
  Effect.annotateCurrentSpan(
    Predicate.isTagged(error, "Unproven")
      ? { "error.type": error.reason }
      : Predicate.isTagged(error, "RateLimited")
        ? { "error.type": error._tag }
        : {
            "error.type": error.reason._tag,
            ...("status" in error.reason
              ? { "http.response.status_code": error.reason.status }
              : {}),
          },
  );

/** The host's error for a GitHub failure, with why on the step's span. */
const failed = (error: Failure): Effect.Effect<never, HostError> =>
  Effect.andThen(noted(error), Effect.fail(new HostError()));

/**
 * A host build as plain words, to tell whether a run says something new: its tag, its time, and for an ending each job's verdict by name. A running
 * build's time is compared too, so a time that moves is reported again, and `changes` gives the time `list` gives.
 */
const inWords = (build: HostBuild): string =>
  [
    build._tag,
    DateTime.formatIso(build.at),
    ...(Predicate.isTagged(build, "HostEnded")
      ? Object.entries(build.jobs)
          .toSorted(([a], [b]) => (a < b ? -1 : 1))
          .flat()
      : []),
  ].join(" ");

type Options = {
  readonly repository: Repository;
  readonly settings: Settings.Values;
};

/** The polling host for a repository. */
export const layer = (options: Options): Layer.Layer<BuildHost, never, GitHub.GitHub> =>
  Layer.effect(
    BuildHost,
    Effect.map(make(options), ({ host }) => host),
  );

/** The same host with a channel for the repository listener to wake every active reader. */
export const layerWithDeliveries = (
  options: Options,
): Layer.Layer<BuildHost | Deliveries.Deliveries, never, GitHub.GitHub> =>
  Layer.unwrap(
    Effect.map(PubSub.unbounded<Tracer.SpanLink>(), (wakes) =>
      Layer.merge(
        Layer.effect(
          BuildHost,
          Effect.map(make(options, wakes), ({ host }) => host),
        ),
        Layer.succeed(Deliveries.Deliveries, Deliveries.make(options.repository, wakes)),
      ),
    ),
  );

/** The same host with its delivery service and the proof of its builds. `logBytes` is the most bytes a failed job's log keeps. */
export const layerWithBuilds = (
  options: Options & { readonly logBytes: number },
): Layer.Layer<BuildHost | Deliveries.Deliveries | Builds, never, GitHub.GitHub> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const wakes = yield* PubSub.unbounded<Tracer.SpanLink>();
      const { host, builds } = yield* make(options, wakes);

      return Context.make(BuildHost, host).pipe(
        Context.add(Deliveries.Deliveries, Deliveries.make(options.repository, wakes)),
        Context.add(Builds, builds(options.logBytes)),
      );
    }),
  );

const make = Effect.fnUntraced(function* (
  options: Options,
  wakes?: PubSub.PubSub<Tracer.SpanLink>,
) {
  const github = yield* GitHub.GitHub;
  const { repository, settings } = options;
  const repo = { owner: repository.owner, repo: repository.name };
  const runs = { ...repo, workflow_id: settings.workflow };
  // A checked setting, so it decodes; read here, where it is used, as `github.poll-interval` is.
  const lookback = yield* Schema.decodeEffect(Schema.DurationFromString)(settings.lookback).pipe(
    Effect.orDie,
  );

  // What each build asked for, and when this host first started it, by build: the run does not say which jobs were asked, and GitHub's times are
  // whole seconds, too coarse to tell a start just after a reader joined from one just before. Every `start` and every lookup writes it, before it
  // reads GitHub, and every reader reads it.
  const asked = yield* Ref.make<ReadonlyMap<BuildId, Asked>>(new Map());
  const remember = (build: BuildId, given: Partial<Asked> & Pick<Asked, "commit" | "jobs">) =>
    Ref.update(asked, (all) => new Map(all).set(build, { ...all.get(build), ...given }));

  // The first run on each branch, once it was seen: a later run never takes its place.
  const firsts = yield* Ref.make<
    ReadonlyMap<BuildId, { readonly id: number; readonly commit: string }>
  >(new Map());

  const branchFor = (build: BuildId): string => Branch.branch(settings.branchPrefix, build);

  const ciBuild = (run: Routes.Run): Option.Option<BuildId> =>
    Option.flatMap(Option.fromNullishOr(run.head_branch), (name) =>
      Branch.build(settings.branchPrefix, name),
    );

  // The first push run on a build's branch: every page is read, since GitHub lists the newest first. `seen` is a run the caller holds, for a list
  // that does not show it yet.
  const firstOf = Effect.fnUntraced(function* (build: BuildId, seen?: Routes.Run) {
    const name = branchFor(build);
    const pages = yield* GitHub.pages(Routes.ListRuns, {
      params: runs,
      query: { event: PUSH, branch: name, per_page: settings.pageSize },
    }).pipe(Stream.runCollect);
    const [first] = [
      ...pages.flatMap((page) => page.workflow_runs.filter((run) => run.head_branch === name)),
      ...(seen === undefined ? [] : [seen]),
    ].toSorted((a, b) => a.id - b.id);

    if (first !== undefined) {
      yield* Ref.update(firsts, (all) =>
        new Map(all).set(build, { id: first.id, commit: first.head_sha }),
      );
    }

    return first;
  });

  // The link from a build to its run: what this host saw before, or the first run GitHub lists.
  const linkOf = Effect.fnUntraced(function* (build: BuildId, seen: Routes.Run) {
    const known = (yield* Ref.get(firsts)).get(build);

    if (known !== undefined) {
      return known;
    }

    const first = (yield* firstOf(build, seen)) ?? seen;

    return { id: first.id, commit: first.head_sha };
  });

  /** Whether a run is its build's: the first on its branch, and of the commit asked when this host knows it. */
  const isTheBuild = Effect.fnUntraced(function* (build: BuildId, run: Routes.Run) {
    const link = yield* linkOf(build, run);
    const commit = (yield* Ref.get(asked)).get(build)?.commit;

    return link.id === run.id && (commit === undefined || commit === run.head_sha);
  });

  // Every job of a run's latest attempt. A list with fewer jobs than GitHub counts proves nothing of the ones it lacks.
  const jobsOf = Effect.fnUntraced(function* (run: Routes.Run) {
    const pages = yield* GitHub.pages(Routes.ListJobs, {
      params: { ...repo, run_id: run.id },
      query: { filter: "latest", per_page: MOST },
    }).pipe(Stream.runCollect);
    const jobs = pages.flatMap((page) => page.jobs);

    return jobs.length < (pages.at(-1)?.total_count ?? 0)
      ? yield* new Unproven({ reason: "ShortList" })
      : jobs;
  });

  // What the host says of one run of a build now: its jobs, the time-limit note of each canceled one, and the translation.
  const read = Effect.fnUntraced(function* (
    build: BuildId,
    run: Routes.Run,
    wanted?: ReadonlyArray<JobName>,
  ) {
    if (run.status !== "completed") {
      const state = Translate.hostBuild({
        build,
        run,
        jobs: [],
        timedOut: new Set(),
        asked: [],
      });

      return { state, jobs: [], timedOut: new Set<number>() };
    }

    const jobs = yield* jobsOf(run);
    const timedOut = new Set<number>();

    for (const job of jobs) {
      if (job.conclusion === "cancelled") {
        const notes = yield* GitHub.call(Routes.ListAnnotations, {
          params: { ...repo, check_run_id: job.id },
          query: { per_page: MOST },
        });

        if (Translate.timedOut(notes)) {
          timedOut.add(job.id);
        }
      }
    }

    // A build whose start this host never saw (before a restart's start) reads every job GitHub listed whose name a job can have.
    const known = wanted ?? (yield* Ref.get(asked)).get(build)?.jobs;
    const names = known ?? jobs.flatMap((job) => (isJobName(job.name) ? [job.name] : []));

    const state = Translate.hostBuild({ build, run, jobs, timedOut, asked: names });

    return { state, jobs, timedOut };
  });

  const branchAt = (name: string) =>
    GitHub.call(Routes.GetRef, { params: { ...repo, ref: `heads/${name}` } }).pipe(
      Effect.map((ref) => ref.object.sha),
      Effect.catch((error) => (isMissing(error) ? Effect.undefined : Effect.fail(error))),
    );

  // One build by its branch and its first run, comparing no time. The branch is read first, since it is deleted only after its run was seen to be over,
  // so a branch that is gone with no run after it was never made. Undefined is that absence, and a build with no run yet has a branch alone.
  const find = Effect.fnUntraced(function* ({ build, commit, jobs }: Start) {
    yield* remember(build, { commit, jobs });
    const tip = yield* branchAt(branchFor(build));
    const known = (yield* Ref.get(firsts)).get(build);
    const run =
      known === undefined
        ? yield* firstOf(build)
        : yield* GitHub.call(Routes.GetRun, { params: { ...repo, run_id: known.id } });

    if (run !== undefined) {
      return run.head_sha === commit ? { run } : yield* new Unproven({ reason: "OtherCommit" });
    }

    if (tip === undefined) {
      return undefined;
    }

    if (tip !== commit) {
      return yield* new Unproven({ reason: "OtherCommit" });
    }

    yield* noRunYet(build);
    yield* remember(build, { commit, jobs, waits: true });

    return { run: undefined };
  });

  const noRunYet = Effect.fnUntraced(function* (build: BuildId) {
    const now = yield* Clock.monotonicTimeNanos;

    yield* Ref.update(asked, (all) => {
      const each = all.get(build);

      return each === undefined || each.noRunSince !== undefined
        ? all
        : new Map(all).set(build, { ...each, noRunSince: now });
    });
  });

  // A build with a branch and no run yet, or with a run GitHub has not begun, is the host's and waits there.
  const waiting = Effect.fnUntraced(function* (build: BuildId, run?: Routes.Run) {
    return new HostWaiting({ build, at: run?.updated_at ?? (yield* DateTime.now) });
  });

  const lookup = Effect.fn("ci.github.lookup")(
    function* (work: Start) {
      const { build, jobs } = work;
      yield* Effect.annotateCurrentSpan({
        "cicd.pipeline.run.id": build,
        "vcs.ref.head.revision": work.commit,
      });

      return yield* Effect.gen(function* () {
        const found = yield* find(work);

        if (found === undefined) {
          return Option.none<HostBuild>();
        }

        const { state } =
          found.run === undefined
            ? { state: Option.none<HostBuild>() }
            : yield* read(build, found.run, jobs);

        return Option.some(
          Option.getOrElse(state, () => undefined) ?? (yield* waiting(build, found.run)),
        );
      }).pipe(Effect.catch(failed));
    },
    Effect.provideService(GitHub.GitHub, github),
  );

  /** A branch a person's commit is on: neither CI's own nor the merge queue's. */
  const isNormal = (name: string) =>
    !name.startsWith(`${settings.branchPrefix}/`) && !name.startsWith(QUEUE);

  // Whether a branch, or `HEAD` for the main one, holds a commit in its history. The first page of the answer lists the changed files, so it is left out.
  const inHistoryOf = (base: string, commit: CommitId) =>
    GitHub.call(Routes.Compare, {
      params: { ...repo, basehead: `${base}...${commit}` },
      query: { per_page: 1, page: 2 },
    }).pipe(Effect.map(({ merge_base_commit: meet }) => meet.sha === commit));

  // The reads from the one that nearly always answers to the one that seldom does. An older commit of a branch with no pull request is not found: a sure
  // answer would compare every branch.
  const onBranch = Effect.fnUntraced(function* (commit: CommitId) {
    const heads = yield* GitHub.call(Routes.BranchesWhereHead, {
      params: { ...repo, commit_sha: commit },
    }).pipe(Effect.catch((error) => (isMissing(error) ? Effect.undefined : Effect.fail(error))));

    if (heads === undefined) {
      return false;
    }

    if (heads.some(({ name }) => isNormal(name)) || (yield* inHistoryOf("HEAD", commit))) {
      return true;
    }

    const pages = yield* GitHub.pages(Routes.PullsOf, {
      params: { ...repo, commit_sha: commit },
      query: { per_page: MOST },
    }).pipe(Stream.runCollect);
    const own = `${repo.owner}/${repo.repo}`.toLowerCase();
    const branches = new Set(
      pages
        .flat()
        .flatMap(({ head }) =>
          head.repo?.full_name.toLowerCase() === own && isNormal(head.ref) ? [head.ref] : [],
        ),
    );

    for (const name of branches) {
      const on = yield* inHistoryOf(`refs/heads/${name}`, commit).pipe(
        // The branch is gone, so it holds nothing.
        Effect.catch((error) =>
          statusOf(error) === 404 ? Effect.succeed(false) : Effect.fail(error),
        ),
      );

      if (on) {
        return true;
      }
    }

    return undefined;
  });

  const holds = Effect.fn("ci.github.holds")(
    function* (commit: CommitId) {
      yield* Effect.annotateCurrentSpan("vcs.ref.head.revision", commit);
      const held = yield* onBranch(commit).pipe(Effect.catch(failed));

      return held ?? (yield* new NoBranch({ commit }));
    },
    Effect.provideService(GitHub.GitHub, github),
  );

  const start = Effect.fn("ci.github.start")(
    function* (build: BuildId, commit: CommitId, jobs: Arr.NonEmptyReadonlyArray<JobName>) {
      const name = branchFor(build);

      yield* Effect.annotateCurrentSpan({
        "cicd.pipeline.run.id": build,
        "vcs.ref.head.revision": commit,
        "vcs.ref.head.name": name,
      });
      const at = yield* DateTime.now;
      yield* remember(build, {
        commit,
        jobs,
        at: (yield* Ref.get(asked)).get(build)?.at ?? at,
      });

      const found = yield* Effect.gen(function* () {
        // A run on CI's branch is the build, found: its branch may be gone already, and the run keeps the branch's name.
        const run = yield* firstOf(build);

        if (run !== undefined) {
          yield* Effect.annotateCurrentSpan("kalfa.ci.github.run", run.id);

          return run.head_sha === commit ? true : yield* new Unproven({ reason: "OtherCommit" });
        }

        const made = yield* GitHub.call(Routes.CreateRef, {
          params: repo,
          payload: { ref: `refs/heads/${name}`, sha: commit },
        }).pipe(
          Effect.as(false),
          Effect.catch((error) =>
            // GitHub answers 422 when the ref is there already: it is CI's branch at this commit, found, or someone else's, and the build cannot start.
            Predicate.isTagged(error, "GitHubError") &&
            error.reason._tag === "ClientError" &&
            error.reason.status === 422
              ? Effect.flatMap(branchAt(name), (tip) =>
                  tip === commit ? Effect.succeed(true) : Effect.fail(error),
                )
              : Effect.fail(error),
          ),
        );
        yield* noRunYet(build);

        return made;
      }).pipe(Effect.catch(failed));

      yield* Effect.annotateCurrentSpan("kalfa.ci.github.found", found);
    },
    Effect.provideService(GitHub.GitHub, github),
  );

  // Each run on CI's branches with the build its branch names: no other run, event or branch.
  const ours = (all: ReadonlyArray<Routes.Run>) =>
    all.flatMap((run) =>
      Option.match(ciBuild(run), { onNone: () => [], onSome: (build) => [{ build, run }] }),
    );

  /** Every run of a commit that an event made. */
  const runsOf = (commit: CommitId, event: string) =>
    GitHub.pages(Routes.ListRuns, {
      params: runs,
      query: { event, head_sha: commit, per_page: settings.pageSize },
    }).pipe(
      Stream.runCollect,
      Effect.map((pages) =>
        pages.flatMap((page) => page.workflow_runs).filter((run) => run.head_sha === commit),
      ),
    );

  const list = Effect.fn("ci.github.list")(
    function* (since: DateTime.Utc) {
      const pages = yield* GitHub.pages(Routes.ListRuns, {
        params: runs,
        query: {
          event: PUSH,
          created: `>=${queryTime(DateTime.subtractDuration(since, lookback))}`,
          per_page: settings.pageSize,
        },
      }).pipe(Stream.runCollect, Effect.catch(failed));

      const found = ours(pages.flatMap((page) => page.workflow_runs)).filter(({ run }) =>
        DateTime.isGreaterThanOrEqualTo(run.updated_at, since),
      );

      const seen = new Set<BuildId>();
      const given: Array<HostBuild> = [];

      for (const { build, run } of found) {
        if (!seen.has(build) && (yield* isTheBuild(build, run).pipe(Effect.catch(failed)))) {
          seen.add(build);
          const { state } = yield* read(build, run).pipe(Effect.catch(failed));
          Option.map(state, (each) => given.push(each));
        }
      }

      yield* Effect.annotateCurrentSpan({
        "kalfa.ci.github.runs": found.length,
        "kalfa.ci.github.reported": given.length,
      });

      return given;
    },
    Effect.provideService(GitHub.GitHub, github),
  );

  const deleted = Effect.fn("ci.github.delete")(function* (build: BuildId) {
    const name = branchFor(build);

    yield* Effect.annotateCurrentSpan({
      "cicd.pipeline.run.id": build,
      "vcs.ref.head.name": name,
    });

    // Done when GitHub deleted it or it is gone already. A limit with timing stops this poll; other failures keep the branch for the next poll.
    return yield* GitHub.call(Routes.DeleteRef, {
      params: { ...repo, ref: `heads/${name}` },
    }).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        isMissing(error)
          ? Effect.succeed(true)
          : Predicate.isTagged(error, "RateLimited") && error.wait !== undefined
            ? Effect.andThen(noted(error), Effect.fail(error))
            : Effect.as(
                Effect.andThen(
                  noted(error),
                  Effect.logWarning(
                    "ci.github: CI's branch could not be deleted, and is tried again at the next poll",
                  ),
                ),
                false,
              ),
      ),
    );
  });

  // The first runs of the builds that had none a poll interval ago and that the page does not show, each read from its own branch. A build still
  // without one is told in the log, once. A read that fails is tried at the next poll.
  const unlisted = Effect.fnUntraced(function* (
    listed: ReadonlyArray<{ readonly build: BuildId }>,
  ) {
    const now = yield* Clock.monotonicTimeNanos;
    const seen = yield* Ref.get(firsts);
    const found: Array<{ readonly build: BuildId; readonly run: Routes.Run }> = [];

    for (const [build, { commit, noRunSince, told }] of yield* Ref.get(asked)) {
      if (
        told ||
        noRunSince === undefined ||
        now - noRunSince < Duration.toNanosUnsafe(github.poll) ||
        seen.has(build) ||
        listed.some((each) => each.build === build)
      ) {
        continue;
      }

      const first = yield* Effect.result(firstOf(build));

      if (Result.isFailure(first)) {
        break;
      }

      if (first.success !== undefined) {
        found.push({ build, run: first.success });
        continue;
      }

      yield* Ref.update(asked, (all) => {
        const each = all.get(build);

        return each === undefined ? all : new Map(all).set(build, { ...each, told: true });
      });
      yield* Effect.logWarning("CI build has no run yet, and it holds a slot", {
        build,
        branch: branchFor(build),
        commit,
      });
    }

    return found;
  });

  const changes: Stream.Stream<HostBuild, HostError> = Stream.unwrap(
    Effect.map(
      Effect.all([
        DateTime.now,
        Clock.monotonicTimeNanos,
        wakes ? PubSub.subscribe(wakes) : Effect.succeed(undefined),
      ]),
      ([joinedAt, joinedTick, subscription]) => {
        // One reader's own poll: this state lives in the one fiber that pulls its stream, so it is plain locals. The reader joined at `joinedAt`, when
        // its stream started, whatever its first poll answers: a run that changed in its second or after is a change the reader must see.
        // `updated_at` is GitHub's clock, so the join is read on it too: the first answer's `date` less how long the host waited since it joined, on
        // the monotonic clock. GitHub writes `date` and a run's times to the whole second, so a run updated in the join's own second (or, as the date
        // is cut to its second, the one before) may have changed just before the join. The reader is told it: a repeat of a change it never saw is an
        // equal resend, a lost one a build CI holds as running for ever (2541, 2939). With no `date` that reads, the join stays on the host's clock.
        // `startedSince` compares this host's own start times with `joinedAt`, both on the host's clock.
        let joined = false;
        let runKeys: ReadonlyMap<number, string> = new Map();
        let reported: ReadonlyMap<BuildId, HostBuild> = new Map();
        let deletes: ReadonlyArray<BuildId> = [];

        let recovering = false;
        const isEnding = HostBuild.isAnyOf(["HostEnded", "HostCanceled"]);
        const poll = Effect.fnUntraced(
          function* () {
            const pending = deletes;
            const kept: Array<BuildId> = [];

            for (const [index, build] of pending.entries()) {
              const result = yield* Effect.result(deleted(build));

              if (Result.isFailure(result)) {
                deletes = [...kept, ...pending.slice(index)];

                return yield* Effect.fail(result.failure);
              }

              if (!result.success) {
                recovering = true;
                kept.push(build);
              }
            }

            deletes = kept;

            // The poll's one list goes through the host's own `send`, keeping the `date` of the reply that answered and when it came.
            let answered: Answered | undefined;
            const dating = GitHub.GitHub.of({
              send: (request) =>
                Effect.tap(github.send(request), (reply) =>
                  Effect.map(Clock.monotonicTimeNanos, (tick) => {
                    answered = { date: dateOf(reply), tick };
                  }),
                ),
              poll: github.poll,
            });

            const { workflow_runs } = yield* GitHub.call(Routes.ListRuns, {
              params: runs,
              query: { event: PUSH, per_page: settings.pageSize },
            }).pipe(Effect.provideService(GitHub.GitHub, dating));

            const date = Option.flatMap(Option.fromUndefinedOr(answered), (each) => each.date);
            const waited = Duration.nanos((answered?.tick ?? joinedTick) - joinedTick);

            if (Option.isSome(date)) {
              // GitHub's date less the host's wall clock now: the skew, less up to a second (the date's cut) and the reply's time on the network.
              yield* Effect.annotateCurrentSpan(
                "kalfa.ci.github.skew",
                DateTime.toEpochMillis(date.value) - DateTime.toEpochMillis(yield* DateTime.now),
              );
            }

            // The join's second, on GitHub's clock, read until a poll reads everything. Nothing keeps it: after that poll every change is told by its
            // run's key, whatever its time.
            const joinSecond = DateTime.startOf(
              Option.match(date, {
                onNone: () => joinedAt,
                onSome: (at) => DateTime.subtractDuration(at, waited),
              }),
              "second",
            );

            const changed: Array<{ readonly id: number; readonly build: HostBuild }> = [];
            // How many runs the first poll that answers reports from the join's own second: how often the replay fires.
            let inJoinSecond = 0;
            const keys = new Map(runKeys);
            const now = new Map(reported);

            const started = yield* Ref.get(asked);
            const linked = yield* Ref.get(firsts);
            const listed = ours(workflow_runs);

            // A page GitHub did not fill holds every push run there is, so the first of each branch is on it and is not asked for again.
            if (workflow_runs.length < settings.pageSize) {
              for (const { build, run } of listed.toSorted((a, b) => a.run.id - b.run.id)) {
                yield* Ref.update(firsts, (all) =>
                  all.has(build)
                    ? all
                    : new Map(all).set(build, { id: run.id, commit: run.head_sha }),
                );
              }
            }

            for (const { build, run } of [...listed, ...(yield* unlisted(listed))]) {
              const key = runKey(run);

              // A build this host started at or after the join is a change the reader must see, by the host's own clock. Any other run is told by GitHub's
              // `updated_at`, which a change from before the join, written to the second, never reaches.
              // So is the run of a build a lookup said waits for one, until a reader linked the two.
              const known = started.get(build);
              const startedSince =
                (known?.waits === true && !linked.has(build)) ||
                (known?.at !== undefined && !DateTime.isLessThan(known.at, joinedAt));

              if (keys.get(run.id) !== key) {
                keys.set(run.id, key);

                if (!joined && !startedSince && DateTime.isLessThan(run.updated_at, joinSecond)) {
                  // The first poll sets the baseline: what a run said before the second the reader joined in is not a change it saw happen.
                  if (run.status !== "completed") {
                    Option.map(
                      Translate.hostBuild({
                        build,
                        run,
                        jobs: [],
                        timedOut: new Set(),
                        asked: [],
                      }),
                      (each) => now.set(build, each),
                    );
                  }
                } else if (yield* isTheBuild(build, run)) {
                  const { state: each } = yield* read(build, run);

                  const before = now.get(build);

                  if (
                    Option.isSome(each) &&
                    (before === undefined || inWords(before) !== inWords(each.value))
                  ) {
                    now.set(build, each.value);
                    changed.push({ id: run.id, build: each.value });

                    if (
                      !joined &&
                      DateTime.Equivalence(DateTime.startOf(run.updated_at, "second"), joinSecond)
                    ) {
                      inJoinSecond += 1;
                    }
                  }
                }
              }
            }

            if (!joined) {
              yield* Effect.annotateCurrentSpan("kalfa.ci.github.join_second", inJoinSecond);
            }

            // Only a poll that read everything moves the reader's state, so a failed one is asked again whole, from the same join time.
            joined = true;
            runKeys = keys;
            reported = now;

            const given = changed
              .toSorted(
                (a, b) =>
                  DateTime.toEpochMillis(a.build.at) - DateTime.toEpochMillis(b.build.at) ||
                  a.id - b.id,
              )
              .map((each) => each.build);

            deletes = [
              ...deletes,
              ...given.flatMap((each) => (isEnding(each) ? [each.build] : [])),
            ];
            yield* Effect.annotateCurrentSpan({
              "kalfa.ci.github.runs": workflow_runs.length,
              "kalfa.ci.github.reported": given.length,
            });

            return given;
          },
          // An outage keeps the poll spacing. For a limit the client gave up on, wait once before that spacing.
          // Legacy errors without timing use the diagnostic timestamp as a best-effort fallback.
          Effect.tapError(() =>
            Effect.sync(() => {
              recovering = true;
            }),
          ),
          Effect.catch((error) =>
            isPassing(error)
              ? Effect.andThen(
                  noted(error),
                  Predicate.isTagged(error, "RateLimited")
                    ? error.wait !== undefined
                      ? Effect.sleep(error.wait)
                      : Effect.flatMap(DateTime.now, (at) =>
                          Effect.sleep(
                            Duration.max(Duration.zero, DateTime.distance(at, error.until)),
                          ),
                        )
                    : Effect.void,
                ).pipe(Effect.as<ReadonlyArray<HostBuild>>([]))
              : failed(error),
          ),
          Effect.provideService(GitHub.GitHub, github),
        );

        // Only the wait between successful reads can end early. During a recovery
        // keep every link for the next allowed read, including those from the limit wait.
        const wait = Effect.gen(function* () {
          if (!subscription || recovering) {
            yield* Effect.sleep(github.poll);
            return subscription ? yield* PubSub.takeUpTo(subscription, Infinity) : [];
          }
          const pending = yield* PubSub.takeAll(subscription).pipe(
            Effect.timeoutOption(github.poll),
          );
          return Option.getOrElse(pending, () => []);
        });

        let first = true;
        return Stream.fromEffectRepeat(
          Effect.gen(function* () {
            const links = first ? [] : yield* wait;
            first = false;
            recovering = false;
            return yield* poll().pipe(Effect.withSpan("ci.github.list", { links }));
          }),
        ).pipe(Stream.flattenIterable);
      },
    ),
  );

  /** What a run proves of a build: its commit, GitHub's word on each asked job, and why each failed one failed. */
  const evidence = Effect.fnUntraced(function* (
    request: Evidence["request"],
    run: Routes.Run | undefined,
    logBytes: number,
  ) {
    const { build, jobs: wanted } = request;

    if (run === undefined) {
      return { request, outcomes: {}, state: yield* waiting(build) } satisfies Evidence;
    }

    const { state: said, jobs, timedOut } = yield* read(build, run, wanted);
    const state = Option.getOrElse(said, () => undefined) ?? (yield* waiting(build, run));
    const verdicts = HostBuild.guards.HostEnded(state) ? state.jobs : {};
    const outcomes: Record<JobName, { _tag: "Concluded"; conclusion: string }> = {};

    for (const name of wanted) {
      const own = jobs.find((job) => job.name === name)?.conclusion;
      // A run that ended before its jobs could, as at a startup failure, fails every job by the run's own word.
      const conclusion =
        verdicts[name] === "failed" && (own === undefined || own === "success")
          ? run.conclusion
          : own;

      if (conclusion && conclusion !== "skipped") {
        outcomes[name] = { _tag: "Concluded", conclusion };
      }
    }

    const failing = wanted.filter((name) => verdicts[name] === "failed");
    const broken =
      failing.length === 0
        ? []
        : jobs.filter(
            (job) =>
              job.conclusion === "failure" ||
              job.conclusion === "timed_out" ||
              timedOut.has(job.id),
          );
    const blocks = yield* Effect.forEach(broken, (job) => Notes.read(repo, job));
    const logs: Record<JobName, string> = {};

    for (const name of failing) {
      // A required job often only says that another failed. That one's words come first, and another required job has a log of its own.
      const text = Notes.text(
        [
          ...blocks.filter(({ job }) => !wanted.some((each) => each === job)),
          ...blocks.filter(({ job }) => job === name),
        ],
        logBytes,
      );

      if (text !== "") {
        logs[name] = text;
      }
    }

    return {
      request,
      actual: CommitId.make(run.head_sha),
      outcomes,
      ...(Object.keys(logs).length === 0 ? {} : { logs }),
      state,
    } satisfies Evidence;
  });

  const proven = <A>(name: string, self: Effect.Effect<A, Failure, GitHub.GitHub>) =>
    self.pipe(
      Effect.catch(failed),
      Effect.withSpan(name),
      Effect.provideService(GitHub.GitHub, github),
    );

  const builds = (logBytes: number): Builds["Service"] => ({
    read: (work) =>
      proven(
        "ci.github.read",
        Effect.gen(function* () {
          const { build, commit, jobs } = work;
          const found = yield* find(work);

          return found === undefined
            ? Option.none()
            : Option.some(yield* evidence({ build, commit, jobs }, found.run, logBytes));
        }),
      ),
    ofCommit: (commit) =>
      proven(
        "ci.github.of_commit",
        Effect.gen(function* () {
          const found = new Set<BuildId>();
          // The branches first: one is deleted only after its run was listed.
          const refs = yield* GitHub.pages(Routes.MatchingRefs, {
            params: { ...repo, ref: `heads/${settings.branchPrefix}` },
          }).pipe(Stream.runCollect);

          for (const { ref, object } of refs.flat()) {
            const build = Branch.build(settings.branchPrefix, ref.slice("refs/heads/".length));

            if (Option.isSome(build) && object.sha === commit) {
              found.add(build.value);
            }
          }

          for (const { build, run } of ours(yield* runsOf(commit, PUSH))) {
            if (!found.has(build) && (yield* linkOf(build, run)).commit === commit) {
              found.add(build);
            }
          }

          return [...found];
        }),
      ),
    ordinary: {
      suitable: (commit, jobs) =>
        proven(
          "ci.github.suitable",
          Effect.gen(function* () {
            const made = yield* Effect.forEach(ON_THE_COMMIT, (event) => runsOf(commit, event));
            const newest = made
              .flat()
              .filter((run) => !run.head_branch?.startsWith(`${settings.branchPrefix}/`))
              .toSorted((a, b) => b.id - a.id);

            for (const run of newest) {
              if (run.status !== "completed") {
                return yield* new Unproven({ reason: "StillGoing" });
              }

              const has = yield* jobsOf(run);

              if (
                jobs.every((name) =>
                  has.some((job) => job.name === name && job.conclusion !== "skipped"),
                )
              ) {
                return Option.some(RunId.make(String(run.id)));
              }
            }

            return Option.none();
          }),
        ),
      read: (id, commit, jobs) =>
        proven(
          "ci.github.read",
          Effect.gen(function* () {
            const run = yield* GitHub.call(Routes.GetRun, {
              params: { ...repo, run_id: Number(id) },
            }).pipe(
              Effect.catch((error) => (isMissing(error) ? Effect.undefined : Effect.fail(error))),
            );

            if (run === undefined) {
              return Option.none();
            }

            if (run.head_sha !== commit) {
              return yield* new Unproven({ reason: "OtherCommit" });
            }

            const build = buildFor(RequestId.make(`github-run:${id}`));

            return Option.some(yield* evidence({ build, commit, jobs }, run, logBytes));
          }),
        ),
    },
  });

  const host = BuildHost.of({
    holds,
    start,
    lookup,
    // Canceling a build is ticket 2165: until then it fails and sends GitHub nothing.
    cancel: () => Effect.fail(new HostError()),
    list,
    changes,
  });

  return { host, builds };
});
