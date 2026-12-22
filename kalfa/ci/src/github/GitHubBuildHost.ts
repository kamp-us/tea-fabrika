/**
 * The GitHub host: a build host over `@kalfa/github`, which starts a build by making CI's branch at its commit and reads how it ended from the workflow
 * run that push starts.
 *
 * **Details**
 *
 * The host takes any `GitHub` service and names no login: a push made with a workflow's own `GITHUB_TOKEN` starts no run, so the app gives it a person's
 * or an installation's login. A build is the first push run on CI's branch: a later one on that name, such as the run GitHub makes when the branch is
 * deleted, says nothing. `start` finds that run, else makes the branch, so a repeat starts nothing. `lookup` finds one build by its branch, then its run,
 * and compares no time.
 *
 * `changes` asks for one page of the workflow's runs every `GitHub.poll` or when a verified delivery wakes the reader. It reports each run on CI's
 * branches whose state changed after the reader joined. It reads the join on GitHub's clock, the first answer's `date` less the time since the join, so a
 * host whose clock is off misses nothing. GitHub writes its times to the whole second, so a run that changed in the join's own second is reported too. It
 * deletes a build's branch at the poll after it reported the ending. Every GitHub failure is `HostError`, and the span of the step names why. `cancel`
 * fails `HostError` and sends nothing until ticket 2165.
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

import { type BuildId, buildFor, JobName, type Report, RequestId } from "../Build.ts";
import { BuildHost, HostBuild, HostWaiting } from "../BuildHost.ts";
import { Builds, type Evidence, RunId } from "../Builds.ts";
import { HostError, NoBranch } from "../Errors.ts";
import { Start } from "../Slots.ts";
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

/** The merge queue's: its branches, which it makes and removes, and the event of the runs it starts. */
const QUEUE = { branches: "gh-readonly-queue/", event: "merge_group" };

/** Where Delivery puts a candidate's commit before it asks CI (1896). The `delivery.candidate.ref` setting must hold the same value. */
const CANDIDATES = "kalfa/candidates/";

/** GitHub answered, and what it said proves nothing yet: the host asks again. `reason` is the span's `error.type`. */
class Unproven extends Data.TaggedError("Unproven")<{
  readonly reason: "OtherCommit" | "ShortList" | "StillGoing";
}> {}

type Failure = GitHub.GitHubError | GitHub.RateLimited | Unproven;

/** What this host knows of a build since it opened. */
interface Known {
  readonly commit?: CommitId;
  readonly jobs?: ReadonlyArray<JobName>;
  /** When it last began to look the build up, or else first began to start it. */
  readonly at?: DateTime.Utc;
  /** The first run on the build's branch. */
  readonly first?: Routes.Run;
  /** On the monotonic clock, when the log says that the build has no run, or that it did. */
  readonly due?: bigint | "told";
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

/** Whether GitHub said the thing asked about is not there: a 404, or a 422 (GitHub's "No commit found", "Reference does not exist"). */
const isMissing = (error: Failure, statuses = [404, 422]): boolean =>
  Predicate.isTagged(error, "GitHubError") &&
  Predicate.isTagged(error.reason, "ClientError") &&
  statuses.includes(error.reason.status);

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
    Predicate.isTagged(error, "RateLimited")
      ? { "error.type": error._tag }
      : Predicate.isTagged(error, "Unproven")
        ? { "error.type": error.reason }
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
  host(options);

/** The same host with a channel for the repository listener to wake every active reader. */
export const layerWithDeliveries = (
  options: Options,
): Layer.Layer<BuildHost | Deliveries.Deliveries, never, GitHub.GitHub> =>
  layerWithBuilds({ ...options, logBytes: 0 });

/** The same host with its deliveries and the proof of its builds. `logBytes` is the most bytes the log of a failed job keeps. */
export const layerWithBuilds = (
  options: Options & { readonly logBytes: number },
): Layer.Layer<BuildHost | Builds | Deliveries.Deliveries, never, GitHub.GitHub> =>
  Layer.unwrap(
    Effect.map(PubSub.unbounded<Tracer.SpanLink>(), (wakes) =>
      Layer.merge(
        host(options, wakes),
        Layer.succeed(Deliveries.Deliveries, Deliveries.make(options.repository, wakes)),
      ),
    ),
  );

const host = (
  options: Options & { readonly logBytes?: number },
  wakes?: PubSub.PubSub<Tracer.SpanLink>,
) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      const { repository, settings, logBytes = 0 } = options;
      const repo = { owner: repository.owner, repo: repository.name };
      const runs = { ...repo, workflow_id: settings.workflow };
      // A checked setting, so it decodes; read here, where it is used, as `github.poll-interval` is.
      const lookback = yield* Schema.decodeEffect(Schema.DurationFromString)(
        settings.lookback,
      ).pipe(Effect.orDie);

      // The jobs each build asked for, and when this host began to ask for it, by build: the run does not say which jobs were asked, and GitHub's times are
      // whole seconds, too coarse to tell a start just after a reader joined from one just before. Every call of `start` and `lookup` writes it before it
      // reads GitHub, and every reader reads it.
      const asked = yield* Ref.make<ReadonlyMap<BuildId, Known>>(new Map());
      const remember = (build: BuildId, given: Known) =>
        Ref.update(asked, (all) => new Map(all).set(build, { ...all.get(build), ...given }));

      const branchFor = (build: BuildId): string => Branch.branch(settings.branchPrefix, build);

      const ciBuild = (run: Routes.Run): Option.Option<BuildId> =>
        Option.flatMap(Option.fromNullishOr(run.head_branch), (name) =>
          Branch.build(settings.branchPrefix, name),
        );

      /** Every run a query finds, from every page. */
      const runsBy = (query: { event: string; branch?: string; head_sha?: string }) =>
        GitHub.pages(Routes.ListRuns, {
          params: runs,
          query: { ...query, per_page: settings.pageSize },
        }).pipe(
          Stream.runCollect,
          Effect.map((pages) => pages.flatMap((page) => page.workflow_runs)),
        );

      // The first push run on a build's branch, once it was seen: a later run never takes its place. `seen` is a run the caller holds, for a list that
      // does not show it yet.
      const firstOf = Effect.fnUntraced(function* (build: BuildId, seen?: Routes.Run) {
        const known = (yield* Ref.get(asked)).get(build)?.first;

        if (known !== undefined) {
          return known;
        }

        const branch = branchFor(build);
        const listed = yield* runsBy({ event: PUSH, branch });
        const [first] = [...listed, ...(seen === undefined ? [] : [seen])]
          .filter((run) => run.head_branch === branch)
          .toSorted((a, b) => a.id - b.id);

        if (first !== undefined) {
          yield* remember(build, { first });
        }

        return first;
      });

      /** Whether a run is its build's: the first on its branch, and of the commit asked when this host knows it. */
      const isTheBuild = Effect.fnUntraced(function* (build: BuildId, run: Routes.Run) {
        const first = yield* firstOf(build, run);
        const commit = (yield* Ref.get(asked)).get(build)?.commit ?? run.head_sha;

        return first?.id === run.id && commit === run.head_sha;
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
      const read = Effect.fnUntraced(function* (build: BuildId, run: Routes.Run) {
        const timedOut = new Set<number>();

        if (run.status !== "completed") {
          const said = Translate.hostBuild({ build, run, jobs: [], timedOut, asked: [] });

          return { said, jobs: [], timedOut };
        }

        const jobs = yield* jobsOf(run);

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
        const known = (yield* Ref.get(asked)).get(build)?.jobs;
        const names = known ?? jobs.flatMap((job) => (isJobName(job.name) ? [job.name] : []));

        return {
          said: Translate.hostBuild({ build, run, jobs, timedOut, asked: names }),
          jobs,
          timedOut,
        };
      });

      const branchAt = (name: string) =>
        GitHub.call(Routes.GetRef, { params: { ...repo, ref: `heads/${name}` } }).pipe(
          Effect.map((ref) => ref.object.sha),
          Effect.catch((error) => (isMissing(error) ? Effect.undefined : Effect.fail(error))),
        );

      /** A build with a branch and no run yet: the log says so once, one poll interval after this first call. */
      const waitsForRun = Effect.fnUntraced(function* (build: BuildId) {
        const now = yield* Clock.monotonicTimeNanos;
        const due = (yield* Ref.get(asked)).get(build)?.due;

        yield* remember(build, { due: due ?? now + Duration.toNanosUnsafe(github.poll) });
      });

      // One build as its run says, or as waiting when it has none yet or one GitHub has not begun.
      const stand = Effect.fnUntraced(function* (build: BuildId, run?: Routes.Run) {
        const { said, jobs, timedOut } =
          run === undefined
            ? { said: Option.none<HostBuild>(), jobs: [], timedOut: new Set<number>() }
            : yield* read(build, run);
        const at = run?.updated_at ?? (yield* DateTime.now);
        const state: HostBuild = Option.getOrElse(said, () => new HostWaiting({ build, at }));

        return { run, jobs, timedOut, state };
      });

      type Standing = Effect.Success<ReturnType<typeof stand>>;

      // One build by its branch and its first run. The branch is read first: it is deleted only after its run was seen to be over, so a branch that is
      // gone with no run after it was never made.
      const find = Effect.fnUntraced(function* ({ build, commit, jobs }: Start) {
        yield* remember(build, { commit, jobs, at: yield* DateTime.now });
        const tip = yield* branchAt(branchFor(build));
        const known = (yield* Ref.get(asked)).get(build)?.first;
        const run =
          known === undefined
            ? yield* firstOf(build)
            : yield* GitHub.call(Routes.GetRun, { params: { ...repo, run_id: known.id } });
        const at = run?.head_sha ?? tip;

        if (at === undefined) {
          return Option.none<Standing>();
        }

        if (at !== commit) {
          return yield* new Unproven({ reason: "OtherCommit" });
        }

        if (run === undefined) {
          yield* waitsForRun(build);
        }

        return Option.some(yield* stand(build, run));
      });

      const lookup = Effect.fn("ci.github.lookup")(
        function* (work: Start) {
          yield* Effect.annotateCurrentSpan({
            "cicd.pipeline.run.id": work.build,
            "vcs.ref.head.revision": work.commit,
          });

          return Option.map(yield* find(work).pipe(Effect.catch(failed)), ({ state }) => state);
        },
        Effect.provideService(GitHub.GitHub, github),
      );

      /** Whether a commit on this branch may be built: CI's own branches and the merge queue's do not count. */
      const counts = (name: string) =>
        !name.startsWith(`${settings.branchPrefix}/`) && !name.startsWith(QUEUE.branches);

      // Whether a branch, or `HEAD` for the main one, has a commit in its history. The answer's first page lists the changed files, so it is left out.
      const inHistoryOf = (base: string, commit: CommitId) =>
        GitHub.call(Routes.Compare, {
          params: { ...repo, basehead: `${base}...${commit}` },
          query: { per_page: 1, page: 2 },
        }).pipe(Effect.map((compared) => compared.merge_base_commit.sha === commit));

      /** Every ref under a prefix that ends in `/`. GitHub matches the text alone, so a ref just outside the prefix is left out here. */
      const refsUnder = (prefix: string) =>
        GitHub.pages(Routes.MatchingRefs, {
          params: { ...repo, ref: prefix.slice(0, -1) },
        }).pipe(
          Stream.runCollect,
          Effect.map((pages) => pages.flat().filter(({ ref }) => ref.startsWith(`refs/${prefix}`))),
        );

      // Whether a branch or a candidate ref holds a commit: false when GitHub does not know it, undefined when none was found. The read that nearly always
      // answers comes first. An older commit of a branch with no pull request is not found: a sure answer would compare every branch.
      const found = Effect.fnUntraced(function* (commit: CommitId) {
        const params = { ...repo, commit_sha: commit };
        const heads = yield* GitHub.call(Routes.BranchesWhereHead, { params }).pipe(
          Effect.catch((error) => (isMissing(error) ? Effect.undefined : Effect.fail(error))),
        );

        if (heads === undefined) {
          return false;
        }

        if (heads.some(({ name }) => counts(name)) || (yield* inHistoryOf("HEAD", commit))) {
          return true;
        }

        const pulls = yield* GitHub.pages(Routes.PullsOf, {
          params,
          query: { per_page: MOST },
        }).pipe(Stream.runCollect);
        const own = `${repo.owner}/${repo.repo}`.toLowerCase();
        const branches = pulls
          .flat()
          .filter(({ head }) => head.repo?.full_name.toLowerCase() === own && counts(head.ref))
          .map(({ head }) => head.ref);

        for (const name of new Set(branches)) {
          const holds = yield* inHistoryOf(`refs/heads/${name}`, commit).pipe(
            // The branch is gone, so it holds nothing.
            Effect.catch((error) =>
              isMissing(error, [404]) ? Effect.succeed(false) : Effect.fail(error),
            ),
          );

          if (holds) {
            return true;
          }
        }

        return (
          (yield* refsUnder(CANDIDATES)).some(({ object }) => object.sha === commit) || undefined
        );
      });

      const holds = Effect.fn("ci.github.holds")(
        function* (commit: CommitId) {
          yield* Effect.annotateCurrentSpan("vcs.ref.head.revision", commit);

          const held = yield* found(commit).pipe(Effect.catch(failed));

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
          // A repeated start keeps the first one's time, so a reader is not told an old ending again.
          const at = (yield* Ref.get(asked)).get(build)?.at ?? (yield* DateTime.now);
          yield* remember(build, { commit, jobs, at });

          const found = yield* Effect.gen(function* () {
            // A run on CI's branch is the build, found: its branch may be gone already, and the run keeps the branch's name.
            const run = yield* firstOf(build);

            if (run !== undefined) {
              yield* Effect.annotateCurrentSpan("kalfa.ci.github.run", run.id);

              return run.head_sha === commit
                ? true
                : yield* new Unproven({ reason: "OtherCommit" });
            }

            yield* waitsForRun(build);

            return yield* GitHub.call(Routes.CreateRef, {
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
              const { said } = yield* read(build, run).pipe(Effect.catch(failed));
              Option.map(said, (each) => given.push(each));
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

      // The first run of each build that has waited a poll interval for one and is not on the page, read from its own branch. A build still without one
      // is told in the log, once. A read that fails is tried at the next poll.
      const unlisted = Effect.fnUntraced(function* (listed: ReadonlyArray<{ build: BuildId }>) {
        const now = yield* Clock.monotonicTimeNanos;
        const late = [];

        for (const [build, { commit, due, first }] of yield* Ref.get(asked)) {
          if (
            typeof due !== "bigint" ||
            now < due ||
            first ||
            listed.some((run) => run.build === build)
          ) {
            continue;
          }

          const run = yield* Effect.option(firstOf(build));

          if (Option.isNone(run)) {
            break;
          }

          if (run.value !== undefined) {
            late.push({ build, run: run.value });
            continue;
          }

          yield* remember(build, { due: "told" });
          yield* Effect.logWarning("CI build has no run yet, and it holds a slot", {
            build,
            branch: branchFor(build),
            commit,
          });
        }

        return late;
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
                    DateTime.toEpochMillis(date.value) -
                      DateTime.toEpochMillis(yield* DateTime.now),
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
                const listed = ours(workflow_runs);

                // A page GitHub did not fill holds every push run there is, so the first of each branch is on it: it is not asked for again.
                if (workflow_runs.length < settings.pageSize) {
                  for (const { build, run } of listed.toSorted((a, b) => b.run.id - a.run.id)) {
                    if (!started.get(build)?.first) {
                      yield* remember(build, { first: run });
                    }
                  }
                }

                for (const { build, run } of [...listed, ...(yield* unlisted(listed))]) {
                  const key = runKey(run);

                  // A build this host started or looked up at or after the join is a change the reader must see, by the host's own clock. Any other run is told by GitHub's
                  // `updated_at`, which a change from before the join, written to the second, never reaches.
                  const startedSince = Option.exists(
                    Option.fromUndefinedOr(started.get(build)?.at),
                    (at) => !DateTime.isLessThan(at, joinedAt),
                  );

                  if (keys.get(run.id) !== key) {
                    keys.set(run.id, key);

                    if (
                      !joined &&
                      !startedSince &&
                      DateTime.isLessThan(run.updated_at, joinSecond)
                    ) {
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
                      const each = yield* read(build, run).pipe(
                        Effect.map(({ said }) => said),
                        // A short list of jobs says nothing of this run alone: the next poll asks for it again.
                        Effect.catchTag("Unproven", (error) => {
                          keys.delete(run.id);

                          return Effect.as(noted(error), Option.none<HostBuild>());
                        }),
                      );

                      const before = now.get(build);

                      if (
                        Option.isSome(each) &&
                        (before === undefined || inWords(before) !== inWords(each.value))
                      ) {
                        now.set(build, each.value);
                        changed.push({ id: run.id, build: each.value });

                        if (
                          !joined &&
                          DateTime.Equivalence(
                            DateTime.startOf(run.updated_at, "second"),
                            joinSecond,
                          )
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

      // What a run proves of a build: its commit, GitHub's word on each asked job, and why each failed one failed.
      const evidence = Effect.fnUntraced(function* (
        { build, commit, jobs: wanted }: Start,
        { run, jobs, timedOut, state }: Standing,
      ) {
        const verdicts: Report = HostBuild.guards.HostEnded(state) ? state.jobs : {};
        const outcomes: Record<JobName, { _tag: "Concluded"; conclusion: string }> = {};

        for (const name of wanted) {
          const own = jobs.find((job) => job.name === name)?.conclusion;
          // A run that ended before its jobs could, as at a startup failure, fails every job by the run's own word.
          const conclusion =
            verdicts[name] === "failed" && (own ?? "success") === "success" ? run?.conclusion : own;

          if (conclusion && conclusion !== "skipped") {
            outcomes[name] = { _tag: "Concluded", conclusion };
          }
        }

        const failing = wanted.filter((name) => verdicts[name] === "failed");
        const broken = jobs.filter((job) => failing.length > 0 && Translate.failed(job, timedOut));
        const blocks = yield* Effect.forEach(broken, (job) => Notes.read(repo, job));
        const others = blocks.filter(({ job }) => !wanted.some((name) => name === job));
        // A required job often only says that another failed. That one's words come first, and another required job has a log of its own.
        const logs = failing.flatMap((name) => {
          const text = Notes.text(
            [...others, ...blocks.filter(({ job }) => job === name)],
            logBytes,
          );

          return text === "" ? [] : [[name, text]];
        });

        return {
          request: { build, commit, jobs: wanted },
          ...(run === undefined ? {} : { actual: CommitId.make(run.head_sha) }),
          outcomes,
          ...(logs.length === 0 ? {} : { logs: Object.fromEntries(logs) }),
          state,
        } satisfies Evidence;
      });

      const proven = <A>(self: Effect.Effect<A, Failure, GitHub.GitHub>) =>
        self.pipe(
          Effect.catch(failed),
          Effect.withSpan("ci.github.proof"),
          Effect.provideService(GitHub.GitHub, github),
        );

      const builds = Builds.of({
        read: Effect.fnUntraced(function* (work) {
          const found = yield* find(work);

          return Option.isNone(found)
            ? Option.none()
            : Option.some(yield* evidence(work, found.value));
        }, proven),
        ofCommit: Effect.fnUntraced(function* (commit) {
          // The branches first: one is deleted only after its run was listed.
          const refs = yield* refsUnder(`heads/${settings.branchPrefix}/`);
          const at = refs.filter(({ object }) => object.sha === commit);
          const names = at.map(({ ref }) => ref.slice("refs/heads/".length));
          const found = new Set(
            names.flatMap((name) => Option.toArray(Branch.build(settings.branchPrefix, name))),
          );

          for (const { build, run } of ours(yield* runsBy({ event: PUSH, head_sha: commit }))) {
            if ((yield* firstOf(build, run))?.head_sha === commit) {
              found.add(build);
            }
          }

          return [...found];
        }, proven),
        ordinary: {
          suitable: Effect.fnUntraced(function* (commit, jobs) {
            // A pull request's run checks its merge with the base, so only these two events check exactly the commit.
            const made = yield* Effect.forEach([PUSH, QUEUE.event], (event) =>
              runsBy({ event, head_sha: commit }),
            );
            const newest = made
              .flat()
              .filter((run) => !run.head_branch?.startsWith(`${settings.branchPrefix}/`))
              .toSorted((a, b) => b.id - a.id);

            for (const run of newest) {
              if (run.status !== "completed") {
                return yield* new Unproven({ reason: "StillGoing" });
              }

              const ran = (yield* jobsOf(run)).filter((job) => job.conclusion !== "skipped");

              if (jobs.every((name) => ran.some((job) => job.name === name))) {
                return Option.some(RunId.make(String(run.id)));
              }
            }

            return Option.none();
          }, proven),
          read: Effect.fnUntraced(function* (id, commit, jobs) {
            const run = yield* GitHub.call(Routes.GetRun, {
              params: { ...repo, run_id: Number(id) },
            });

            if (run.head_sha !== commit) {
              return yield* new Unproven({ reason: "OtherCommit" });
            }

            const build = buildFor(RequestId.make(`github-run:${id}`));
            yield* remember(build, { jobs });

            return Option.some(
              yield* evidence(new Start({ build, commit, jobs }), yield* stand(build, run)),
            );
          }, proven),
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

      return Context.make(BuildHost, host).pipe(Context.add(Builds, builds));
    }),
  );
