/**
 * The GitHub host: a build host over `@kalfa/github`, which starts a build by making CI's branch at its commit and reads how it ended from the workflow
 * run that push starts.
 *
 * **Details**
 *
 * The host takes any `GitHub` service and names no login: a push made with a workflow's own `GITHUB_TOKEN` starts no run, so the app gives it a person's
 * or an installation's login. `start` finds the run already on CI's branch, else makes the branch, so a repeat starts nothing. `changes` asks for one page
 * of the workflow's runs every `GitHub.poll` or when a verified delivery wakes the reader. It reports each run on CI's branches
 * whose state changed after the reader joined. It reads the join on
 * GitHub's clock, the first answer's `date` less the time since the join, so a host whose clock is off misses nothing. GitHub writes its times to the
 * whole second, so a run that changed in the join's own second is reported too. It deletes a build's branch at the poll after it reported the ending. Every GitHub failure is `HostError`, and the span of the step names why. `cancel` fails `HostError` and sends nothing until ticket 2165.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import * as GitHub from "@kalfa/github";
import type { Array as Arr } from "effect";
import {
  Clock,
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

import { type BuildId, JobName } from "../Build.ts";
import { BuildHost, HostBuild } from "../BuildHost.ts";
import { HostError } from "../Errors.ts";
import * as Branch from "./Branch.ts";
import * as Deliveries from "./Deliveries.ts";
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
const isMissing = (error: GitHub.GitHubError | GitHub.RateLimited): boolean =>
  Predicate.isTagged(error, "GitHubError") &&
  Predicate.isTagged(error.reason, "ClientError") &&
  (error.reason.status === 404 || error.reason.status === 422);

/** Whether a failure is one GitHub may get over: a 5xx, or no answer. */
const isOutage = (failure: unknown): boolean =>
  Predicate.isTagged(failure, "ServerError") || Predicate.isTagged(failure, "Unavailable");

/**
 * Whether a later ask may get another answer: GitHub failed, could not be reached, asked the host to wait past the client's longest wait, or the login
 * failed over one of those (as `@kalfa/codehost/github` reads a login over an outage).
 */
const isPassing = (error: GitHub.GitHubError | GitHub.RateLimited): boolean =>
  Predicate.isTagged(error, "RateLimited") ||
  isOutage(error.reason) ||
  (Predicate.isTagged(error.reason, "LoginFailed") && isOutage(error.reason.cause));

/** Writes why GitHub failed on the step's span: the reason's tag and GitHub's status. Nothing GitHub said goes further. */
const noted = (error: GitHub.GitHubError | GitHub.RateLimited): Effect.Effect<void> =>
  Effect.annotateCurrentSpan(
    Predicate.isTagged(error, "RateLimited")
      ? { "error.type": error._tag }
      : {
          "error.type": error.reason._tag,
          ...("status" in error.reason ? { "http.response.status_code": error.reason.status } : {}),
        },
  );

/** The host's error for a GitHub failure, with why on the step's span. */
const failed = (error: GitHub.GitHubError | GitHub.RateLimited): Effect.Effect<never, HostError> =>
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
  Layer.unwrap(
    Effect.map(PubSub.unbounded<Tracer.SpanLink>(), (wakes) =>
      Layer.merge(
        host(options, wakes),
        Layer.succeed(Deliveries.Deliveries, Deliveries.make(options.repository, wakes)),
      ),
    ),
  );

const host = (options: Options, wakes?: PubSub.PubSub<Tracer.SpanLink>) =>
  Layer.effect(
    BuildHost,
    Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      const { repository, settings } = options;
      const repo = { owner: repository.owner, repo: repository.name };
      const runs = { ...repo, workflow_id: settings.workflow };
      // A checked setting, so it decodes; read here, where it is used, as `github.poll-interval` is.
      const lookback = yield* Schema.decodeEffect(Schema.DurationFromString)(
        settings.lookback,
      ).pipe(Effect.orDie);

      // The jobs each build asked for, and when this host first started it, by build: the run does not say which jobs were asked, and GitHub's times are
      // whole seconds, too coarse to tell a start just after a reader joined from one just before. Every call of `start` writes it and every reader reads it.
      const asked = yield* Ref.make(
        new Map<BuildId, { readonly jobs: ReadonlyArray<JobName>; readonly at: DateTime.Utc }>(),
      );

      const branchFor = (build: BuildId): string => Branch.branch(settings.branchPrefix, build);

      const ciBuild = (run: Routes.Run): Option.Option<BuildId> =>
        Option.flatMap(Option.fromNullishOr(run.head_branch), (name) =>
          Branch.build(settings.branchPrefix, name),
        );

      // What the host says of one run of a build now: its jobs, the time-limit note of each canceled one, and the translation.
      const read = Effect.fnUntraced(function* (build: BuildId, run: Routes.Run) {
        if (run.status !== "completed") {
          return Translate.hostBuild({ build, run, jobs: [], timedOut: new Set(), asked: [] });
        }

        const { jobs } = yield* GitHub.call(Routes.ListJobs, {
          params: { ...repo, run_id: run.id },
          query: { filter: "latest", per_page: MOST },
        });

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
        const known = (yield* Ref.get(asked)).get(build)?.jobs;
        const names = known ?? jobs.flatMap((job) => (isJobName(job.name) ? [job.name] : []));

        return Translate.hostBuild({ build, run, jobs, timedOut, asked: names });
      });

      const holds = Effect.fn("ci.github.holds")(
        function* (commit: CommitId) {
          yield* Effect.annotateCurrentSpan("vcs.ref.head.revision", commit);

          return yield* GitHub.call(Routes.GetCommit, { params: { ...repo, ref: commit } }).pipe(
            Effect.as(true),
            Effect.catch((error) => (isMissing(error) ? Effect.succeed(false) : failed(error))),
          );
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
          yield* Ref.update(asked, (all) =>
            new Map(all).set(build, { jobs, at: all.get(build)?.at ?? at }),
          );

          const found = yield* Effect.gen(function* () {
            // A run on CI's branch is the build, found: its branch may be gone already, and the run keeps the branch's name.
            const { workflow_runs } = yield* GitHub.call(Routes.ListRuns, {
              params: runs,
              query: { event: PUSH, branch: name, per_page: settings.pageSize },
            });
            const run = workflow_runs.find((each) => each.head_branch === name);

            if (run !== undefined) {
              // The one place the link from a build to its run is kept before 2165, which finds the run the same way.
              yield* Effect.annotateCurrentSpan("kalfa.ci.github.run", run.id);

              return true;
            }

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
                  ? GitHub.call(Routes.GetRef, { params: { ...repo, ref: `heads/${name}` } }).pipe(
                      Effect.map((ref) => ref.object.sha === commit),
                      Effect.catch((again) =>
                        isMissing(again) ? Effect.succeed(false) : Effect.fail(again),
                      ),
                      Effect.flatMap((same) => (same ? Effect.succeed(true) : Effect.fail(error))),
                    )
                  : Effect.fail(error),
              ),
            );
          }).pipe(Effect.catch(failed));

          yield* Effect.annotateCurrentSpan("kalfa.ci.github.found", found);
        },
        Effect.provideService(GitHub.GitHub, github),
      );

      // Each run on CI's branches as the host says it is now, once each, the newest run of a build first: no other run, event or branch.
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
            if (!seen.has(build)) {
              seen.add(build);
              Option.map(yield* read(build, run).pipe(Effect.catch(failed)), (each) =>
                given.push(each),
              );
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

                for (const { build, run } of ours(workflow_runs)) {
                  const key = runKey(run);

                  // A build this host started at or after the join is a change the reader must see, by the host's own clock. Any other run is told by GitHub's
                  // `updated_at`, which a change from before the join, written to the second, never reaches.
                  const startedSince = Option.exists(
                    Option.fromUndefinedOr(started.get(build)),
                    (each) => !DateTime.isLessThan(each.at, joinedAt),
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
                    } else {
                      const each = yield* read(build, run);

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

      return BuildHost.of({
        holds,
        start,
        // Canceling a build is ticket 2165: until then it fails and sends GitHub nothing.
        cancel: () => Effect.fail(new HostError()),
        list,
        changes,
      });
    }),
  );
