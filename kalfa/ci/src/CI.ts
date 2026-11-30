/**
 * The CI service: ask for a build of a commit, and read where a build stands, over a build host and the Ledger.
 *
 * **Details**
 *
 * CI keeps every fact on the Ledger stream `ci/<repository>` and folds `Slots` from it on every call, so a new layer over the same Ledger answers as the
 * old one did. A request is kept under its own id with no expected revision: it chooses nothing. A seat is a choice, so it is appended with the
 * expected revision of the head CI read, and a conflict reads again, at most `ci.conflicts` times in a row. The host starts a build only after its seat is
 * kept. The layer owns one fiber that reads the host's changes and keeps each ending of a running build.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import {
  BadRow,
  type Entry,
  type Failure,
  IdReused,
  RemoteLedger,
  type Refusal,
  Revision,
  type RevisionConflict,
} from "@kalfa/ledger";
import {
  Array as Arr,
  Context,
  Effect,
  Layer,
  Match,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";
import {
  type Build,
  type BuildId,
  buildFor,
  Canceled,
  Failed,
  type BuildRequest,
  Passed,
  type Repository,
  type RequestId,
  Running,
  Waiting,
} from "./Build.ts";
import { BuildHost, type HostEnded } from "./BuildHost.ts";
import {
  CiRefused,
  CiUnavailable,
  type HostError,
  NoSuchCommit,
  NoSuchBuild,
  type UnknownClass,
  UnknownJob,
} from "./Errors.ts";
import type { Seated } from "./Fact.ts";
import { Ended, type Fact, fromEntry, type Job, Requested, toEntry } from "./Fact.ts";
import type { Read } from "./Read.ts";
import type * as Settings from "./Settings.ts";
import { Slots, type Start } from "./Slots.ts";

/**
 * CI for one repository.
 *
 * @category services
 */
export class CI extends Context.Service<
  CI,
  {
    /** Asks for a build of a commit under a request id, and answers its build id. A repeat of an equal ask answers the same build. */
    readonly request: (
      ask: BuildRequest,
      id: RequestId,
    ) => Effect.Effect<BuildId, UnknownClass | UnknownJob | NoSuchCommit | CiRefused | CiUnavailable>;
    /** Answers a read from the facts CI keeps now. */
    readonly get: <A, E>(read: Read<A, E>) => Effect.Effect<A, E | CiUnavailable>;
  }
>()("@kalfa/ci/CI") {}

const KNOWN: ReadonlyArray<string> = ["Requested", "Seated", "Ended", "Canceled"];

const isBuild = Schema.is(Schema.Union([Waiting, Running, Passed, Failed, Canceled]));

const isNoSuchBuild = Schema.is(NoSuchBuild);

/** What a span says of where a build stands, in OpenTelemetry's words. */
const standing: (build: Build) => Readonly<Record<string, string>> = Match.type<Build>().pipe(
  Match.tag("Waiting", () => ({ "cicd.pipeline.run.state": "pending" })),
  Match.tag("Running", () => ({ "cicd.pipeline.run.state": "executing" })),
  Match.tag("Passed", () => ({ "cicd.pipeline.result": "success" })),
  Match.tag("Failed", () => ({ "cicd.pipeline.result": "failure" })),
  Match.tag("Canceled", () => ({ "cicd.pipeline.result": "cancellation" })),
  Match.exhaustive,
);

/** What a fold gives: the slots, the requests on record by id, and the revision of the head read. */
interface Folded {
  readonly slots: Slots;
  readonly requests: ReadonlyMap<string, typeof Requested.Type>;
  readonly head: Revision;
}

const badRow = (cause: unknown) => new CiUnavailable({ reason: new BadRow({ cause: Redacted.make(cause) }) });

/** A Ledger error as CI's own: a failure is `CiUnavailable`, a refusal `CiRefused`, a conflict stays itself for the round, a bad entry is CI's own bug. */
const fromLedger: (error: Refusal | Failure) => Effect.Effect<never, CiRefused | CiUnavailable | RevisionConflict> =
  Match.type<Refusal | Failure>().pipe(
    Match.tag("BadEntry", (error) => Effect.die(error)),
    Match.tag("RevisionConflict", (error) => Effect.fail(error)),
    Match.tags({
      AdmissionRefused: (error) => Effect.fail(new CiRefused({ reason: error })),
      TooBig: (error) => Effect.fail(new CiRefused({ reason: error })),
      IdReused: (error) => Effect.fail(new CiRefused({ reason: error })),
    }),
    Match.orElse((error) => Effect.fail(new CiUnavailable({ reason: error }))),
  );

const sameJobs = (a: ReadonlyArray<Job>, b: ReadonlyArray<Job>): boolean =>
  a.length === b.length && a.every((job, index) => job.name === b[index]?.name && job.counts === b[index]?.counts);

/** Annotates the current span with the failure's tag. */
const tagged = <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.tapError(self, (error) =>
    Predicate.hasProperty(error, "_tag") ? Effect.annotateCurrentSpan("error.type", String(error._tag)) : Effect.void,
  );

/**
 * CI for one repository, under checked settings, over a build host and a Ledger. It owns the fiber that reads the host's changes.
 *
 * @category layers
 */
export const layer = (
  values: Settings.Values,
  repository: Repository,
): Layer.Layer<CI, never, BuildHost | RemoteLedger> =>
  Layer.effect(
    CI,
    Effect.gen(function* () {
      const ledger = yield* RemoteLedger;
      const host = yield* BuildHost;
      const stream = `ci/${repository}`;

      const apply = (folded: Folded, fact: Fact): Result.Result<Folded, unknown> =>
        Result.map(folded.slots.apply(fact), (applied) => ({
          ...folded,
          slots: applied.slots,
          // A request is kept under its own id (`fromEntry` reads no other), so the stream holds at most one for each.
          requests: Predicate.isTagged(fact, "Requested")
            ? new Map(folded.requests).set(fact.request, fact)
            : folded.requests,
        }));

      const step = (folded: Folded, entry: Entry): Result.Result<Folded, CiUnavailable> => {
        const moved = { ...folded, head: entry.revision };

        // An entry of a type CI does not know is skipped; one of CI's types that does not decode, or that the fold refuses, is a broken row.
        if (!KNOWN.includes(entry.type)) {
          return Result.succeed(moved);
        }

        return Result.mapError(
          Result.flatMap(fromEntry(entry), (fact) => apply(moved, fact)),
          badRow,
        );
      };

      const fold: Effect.Effect<Folded, CiUnavailable> = ledger.read(stream, Revision.make(0)).pipe(
        Stream.runCollect,
        Effect.catchTag("EmptyTypes", Effect.die),
        Effect.mapError((error) => new CiUnavailable({ reason: error })),
        Effect.flatMap((entries) =>
          Effect.fromResult(
            entries.reduce<Result.Result<Folded, CiUnavailable>>(
              (folded, entry) => Result.flatMap(folded, (each) => step(each, entry)),
              Result.succeed({ slots: Slots.empty(values), requests: new Map(), head: Revision.make(0) }),
            ),
          ),
        ),
      );

      const append = (id: Parameters<typeof ledger.append>[1], fact: Fact, expectedRevision?: Revision) => {
        const { entry } = toEntry(fact);

        return ledger
          .append(stream, id, entry, expectedRevision === undefined ? undefined : { expectedRevision })
          .pipe(Effect.catch(fromLedger));
      };

      const holds = Effect.fn("ci.holds")(function* (commit: CommitId) {
        yield* Effect.annotateCurrentSpan("vcs.ref.head.revision", commit);

        return yield* tagged(host.holds(commit));
      });

      const start = Effect.fn("ci.start")(function* (work: Start) {
        yield* Effect.annotateCurrentSpan({ "cicd.pipeline.run.id": work.build, "vcs.ref.head.revision": work.commit });

        return yield* tagged(host.start(work.build, work.commit, work.jobs));
      });

      const seat = Effect.fn("ci.seat")(function* (seated: typeof Seated.Type, folded: Folded) {
        const build = Option.getOrThrow(folded.slots.build(seated.build));

        yield* Effect.annotateCurrentSpan({
          "cicd.pipeline.run.id": seated.build,
          "vcs.ref.head.revision": build.commit,
          "kalfa.ci.class": build.class,
          "kalfa.ci.expected_revision": folded.head,
        });

        return yield* tagged(append(toEntry(seated).id, seated, folded.head));
      });

      const unavailableHost = (error: HostError) => new CiUnavailable({ reason: error });

      // Seating rounds: read, fold, seat one, start it; until nothing is seated. A conflict reads again, at most `ci.conflicts` in a row.
      const rounds: Effect.Effect<void, CiRefused | CiUnavailable> = Effect.gen(function* () {
        let conflicts = 0;

        while (true) {
          const folded = yield* fold;
          const next = folded.slots.seat();

          if (Option.isNone(next)) {
            return;
          }

          const landed = yield* Effect.result(seat(next.value, folded));

          if (Result.isFailure(landed)) {
            const error = landed.failure;

            if (Predicate.isTagged(error, "RevisionConflict")) {
              conflicts += 1;

              if (conflicts >= values.conflicts) {
                return yield* new CiUnavailable({ reason: error });
              }

              continue;
            }

            return yield* error;
          }

          conflicts = 0;
          const applied = Result.getOrThrow(folded.slots.apply(next.value));

          for (const work of applied.work) {
            yield* start(work).pipe(Effect.mapError(unavailableHost));
          }
        }
      });

      const resolve = (ask: BuildRequest): Result.Result<Arr.NonEmptyReadonlyArray<Job>, UnknownJob> => {
        if (ask.jobs === undefined) {
          return Result.succeed(values.jobs);
        }

        const unknown = ask.jobs.find((name) => !values.jobs.some((job) => job.name === name));

        if (unknown !== undefined) {
          return Result.fail(new UnknownJob({ job: unknown }));
        }

        const named = values.jobs.filter((job) => ask.jobs?.includes(job.name));

        return Arr.isReadonlyArrayNonEmpty(named) ? Result.succeed(named) : Result.fail(new UnknownJob({ job: "" }));
      };

      const request = Effect.fn("ci.request")(function* (ask: BuildRequest, id: RequestId) {
        const build = buildFor(id);

        yield* Effect.annotateCurrentSpan({
          "vcs.ref.head.revision": ask.commit,
          "kalfa.ci.request": id,
          "kalfa.ci.class": ask.class,
        });

        return yield* tagged(
          Effect.gen(function* () {
            const jobs = yield* Effect.fromResult(resolve(ask));
            const folded = yield* fold;
            const requested = Requested.make({ request: id, commit: ask.commit, class: ask.class, jobs });
            const known = folded.requests.get(id);

            if (known !== undefined) {
              if (known.commit === requested.commit && known.class === requested.class && sameJobs(known.jobs, jobs)) {
                yield* Effect.annotateCurrentSpan("cicd.pipeline.run.id", build);

                return build;
              }

              return yield* new CiRefused({ reason: new IdReused({}) });
            }

            yield* Effect.fromResult(folded.slots.apply(requested)).pipe(Effect.catchTag("NoSuchBuild", Effect.die));

            if (!(yield* holds(ask.commit).pipe(Effect.mapError(unavailableHost)))) {
              return yield* new NoSuchCommit({ commit: ask.commit });
            }

            yield* append(id, requested).pipe(Effect.catchTag("RevisionConflict", Effect.die));
            yield* rounds;
            yield* Effect.annotateCurrentSpan("cicd.pipeline.run.id", build);

            return build;
          }),
        );
      });

      const get = Effect.fn("ci.get")(function* <A, E>(read: Read<A, E>) {
        const folded = yield* tagged(fold);
        const answer = read.answer(folded.slots);

        if (Result.isSuccess(answer) && isBuild(answer.success)) {
          yield* Effect.annotateCurrentSpan({
            "cicd.pipeline.run.id": answer.success.build,
            ...standing(answer.success),
          });
        }

        if (Result.isFailure(answer) && isNoSuchBuild(answer.failure)) {
          yield* Effect.annotateCurrentSpan("cicd.pipeline.run.id", answer.failure.build);
        }

        return yield* tagged(Effect.fromResult(answer));
      });

      // The fiber: each ending of a build CI holds as running is kept, then the seating rounds run. A failed round is a warning; a failed stream stops (D4).
      const ended = (change: HostEnded): Effect.Effect<void, CiRefused | CiUnavailable> =>
        Effect.gen(function* () {
          const folded = yield* fold;
          const now = folded.slots.build(change.build);

          if (Option.isNone(now) || !Predicate.isTagged(now.value, "Running")) {
            return;
          }

          const fact = Ended.make({ build: change.build, jobs: change.jobs });

          yield* append(toEntry(fact).id, fact).pipe(Effect.catchTag("RevisionConflict", Effect.die));
          yield* rounds;
        });

      yield* host.changes.pipe(
        Stream.runForEach((change) =>
          Predicate.isTagged(change, "HostEnded")
            ? ended(change).pipe(Effect.catch((error) => Effect.logWarning("ci: an ending could not be kept", error)))
            : Effect.void,
        ),
        Effect.catch((error) =>
          Effect.logWarning("ci: the host's changes failed, and endings are not read until a restart", error),
        ),
        Effect.forkScoped,
      );
      yield* Effect.yieldNow;

      return CI.of({ request, get });
    }),
  );
