/**
 * The CI service: ask for a build of a commit, read where a build stands, watch a read, read every ending once in order, and wait for a verdict, over a
 * build host and the Ledger.
 *
 * **Details**
 *
 * On a host that takes an `ask`, a request is told to it before it is kept, and the place the host answers is kept with it: that place is the order of the
 * builds, for CI and for whoever reads the host.
 *
 * CI keeps every fact on the Ledger stream `ci/<repository>` and folds `Slots` from it on every call, so a new layer over the same Ledger answers as the
 * old one did. A request is kept under its own id with no expected revision: it chooses nothing. A seat is a choice, so it is appended with the
 * expected revision of the head CI read, and a conflict reads again, at most `ci.conflicts` times in a row. The host starts a build only after its seat is
 * kept. The layer owns one fiber that reads the host's changes and keeps each ending and each cancel of a running build. Beside the reader it catches
 * up: it reads each seat by id when possible. Otherwise it lists what changed since the oldest running build was seated, starts each running build the host does not have, and keeps each ending it
 * missed. If the changes stream or catch-up fails, it runs the whole pass again on a capped, jittered wait.
 *
 * **The record is the list of the work left**, and each open copy of CI follows it: a build that waits while a slot is free, or a running build that nobody
 * in this copy looks after. Each time the record grows with such work on it, whoever wrote, CI owes a round, and a second fiber runs it a second later. That
 * round seats what waits and takes over what nobody looks after: it asks the host, and starts the build only when the host does not have it. So work that
 * a caller or another copy left behind needs no other call and no reopen. The Ledger keeps one seat for a build and the host starts a build id once, so
 * two copies may both ask for a start, and one worker runs.
 *
 * A round that fails, whoever ran it, is owed too, and tried again on that wait until it works. However many are owed, one runs. A caller that stops in
 * the middle of its round lets go of its build and owes one. So does a save of an ending that got no answer: the ending may be on record, with its slot
 * free. A refusal owes none and stands until the record grows.
 *
 * A watch and the endings ride one stream of folds made fresh for each reader: the fold now, then the Ledger's `wait` until the stream grows, a read of
 * only what is new, and the fold moved on by it. Neither retries: a failure ends the stream, and a caller retries with a `Schedule`.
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
  DateTime,
  Deferred,
  Effect,
  Equal,
  Layer,
  Match,
  Option,
  Predicate,
  Queue,
  Redacted,
  Result,
  Schedule,
  Schema,
  Stream,
} from "effect";

import {
  type Build,
  type BuildId,
  buildFor,
  Canceled,
  type EndingNumber,
  Failed,
  type BuildRequest,
  type Numbered,
  Passed,
  type Repository,
  type RequestId,
  Running,
  type Verdict,
  Waiting,
} from "./Build.ts";
import { BuildHost, HostBuild, type HostCanceled, type HostEnded } from "./BuildHost.ts";
import {
  BuildCanceled,
  CiRefused,
  CiUnavailable,
  HostError,
  NoBranch,
  NoSuchCommit,
  NoSuchBuild,
  NothingCounts,
  type UnknownClass,
  UnknownJob,
} from "./Errors.ts";
import type { Seated } from "./Fact.ts";
import {
  Canceled as CanceledFact,
  Ended,
  type Fact,
  fromEntry,
  type Job,
  Requested,
  toEntry,
} from "./Fact.ts";
import { Read } from "./Read.ts";
import type * as Settings from "./Settings.ts";
import { isEnding, Slots, Start } from "./Slots.ts";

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
    ) => Effect.Effect<
      BuildId,
      | UnknownClass
      | UnknownJob
      | NothingCounts
      | NoSuchCommit
      | NoBranch
      | CiRefused
      | CiUnavailable
    >;
    /** Answers a read from the facts CI keeps now. */
    readonly get: <A, E>(read: Read<A, E>) => Effect.Effect<A, E | CiUnavailable>;
    /** A read's answer now, then each answer that differs from the last, each time CI's stream grows. It never ends by itself. */
    readonly watch: <A, E>(read: Read<A, E>) => Stream.Stream<A, E | CiUnavailable>;
    /** Every ending kept after the one numbered `after`, or every one for none, each once, numbered from 1 with no gaps. It never ends by itself. */
    readonly endings: (
      after: Option.Option<EndingNumber>,
    ) => Stream.Stream<Numbered, CiUnavailable>;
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

/** A seat on record: the work it asked of the host, and when the Ledger kept it. */
interface Seat {
  readonly work: Start;
  /** The Ledger's seat time, a cutoff only for hosts that share its clock. */
  readonly at: number;
}

/** What a fold gives: the slots, the requests on record by id, each seat by build, and the revision of the head read. */
interface Folded {
  readonly slots: Slots;
  readonly requests: ReadonlyMap<string, typeof Requested.Type>;
  readonly seats: ReadonlyMap<BuildId, Seat>;
  readonly head: Revision;
}

/** The seats of the builds a fold holds as running. */
const runningSeats = (folded: Folded): ReadonlyArray<Seat> =>
  [...folded.seats.values()].filter((seat) =>
    Option.exists(folded.slots.build(seat.work.build), (build) =>
      Predicate.isTagged(build, "Running"),
    ),
  );

/** Where a catch-up lists from: the whole second the oldest running build was seated in, or none when nothing runs. */
const since = (running: ReadonlyArray<Seat>): Option.Option<DateTime.Utc> =>
  Option.map(Arr.head(running.map((seat) => seat.at).toSorted((a, b) => a - b)), (millis) =>
    DateTime.startOf(DateTime.makeUnsafe(millis), "second"),
  );

/** The wait after a failed pass or recovery attempt: exponential from 1 second, capped and jittered. */
const retrySchedule = Schedule.min([
  Schedule.exponential("1 second", 2),
  Schedule.spaced("30 seconds"),
]).pipe(Schedule.jittered);

const endingResendDeadline = "1 second";

type EndingFact = typeof Ended.Type | typeof CanceledFact.Type;

type EndingWriter = (fact: EndingFact) => Effect.Effect<boolean, CiRefused | CiUnavailable>;

const badRow = (cause: unknown) =>
  new CiUnavailable({ reason: new BadRow({ cause: Redacted.make(cause) }) });

/** A Ledger error as CI's own: a failure is `CiUnavailable`, a refusal `CiRefused`, a conflict stays itself for the round, a bad entry is CI's own bug. */
const fromLedger: (
  error: Refusal | Failure,
) => Effect.Effect<never, CiRefused | CiUnavailable | RevisionConflict> = Match.type<
  Refusal | Failure
>().pipe(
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
  a.length === b.length &&
  a.every((job, index) => job.name === b[index]?.name && job.counts === b[index]?.counts);

const annotateError = (error: unknown): Effect.Effect<void> =>
  Predicate.hasProperty(error, "_tag")
    ? Effect.annotateCurrentSpan("error.type", String(error._tag))
    : Effect.void;

/** Annotates the current span with the failure's tag. */
const tagged = <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.tapError(self, annotateError);

/** Annotates the stream's span with the failure's tag. */
const taggedStream = <A, E, R>(self: Stream.Stream<A, E, R>): Stream.Stream<A, E, R> =>
  Stream.tapError(self, annotateError);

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
      const scope = yield* Effect.scope;
      const stream = `ci/${repository}`;
      const readsReady = yield* Deferred.make<void>();
      const requestsReady = yield* Deferred.make<void>();
      const openReads = Deferred.succeed(readsReady, undefined).pipe(Effect.asVoid);
      const openRequestsAndReads = Deferred.succeed(requestsReady, undefined).pipe(
        Effect.andThen(openReads),
      );

      // CI owes at most one round, however many failed.
      const owed = yield* Queue.sliding<void>(1);
      const owing = <A, R>(self: Effect.Effect<A, CiRefused | CiUnavailable, R>) =>
        Effect.tapErrorTag(self, "CiUnavailable", () => Queue.offer(owed, undefined));
      // The builds this copy looks after: a round of its own is saving the seat, or a fiber of its own asks the host for the build until the host
      // answers. An owed round takes over any other running build.
      const tended = new Map<BuildId, "seating" | "held">();
      const letGo = (build: BuildId) =>
        Effect.suspend(() => {
          tended.delete(build);

          return Queue.offer(owed, undefined);
        });
      // The last refusal of a seat, and the head it was refused at: it stands until the record grows.
      let refused = Option.none<{ readonly head: Revision; readonly error: CiRefused }>();

      const apply = (folded: Folded, fact: Fact, at: number): Result.Result<Folded, unknown> =>
        Result.map(folded.slots.apply(fact), (applied) => ({
          ...folded,
          slots: applied.slots,
          // A request is kept under its own id (`fromEntry` reads no other), so the stream holds at most one for each.
          requests: Predicate.isTagged(fact, "Requested")
            ? new Map(folded.requests).set(fact.request, fact)
            : folded.requests,
          // Only a seat asks for work, one start of its build.
          seats: applied.work.reduce(
            (seats, work) => new Map(seats).set(work.build, { work, at }),
            folded.seats,
          ),
        }));

      const step = (folded: Folded, entry: Entry): Result.Result<Folded, CiUnavailable> => {
        const moved = { ...folded, head: entry.revision };

        // An entry of a type CI does not know is skipped; one of CI's types that does not decode, or that the fold refuses, is a broken row.
        if (!KNOWN.includes(entry.type)) {
          return Result.succeed(moved);
        }

        return Result.mapError(
          Result.flatMap(fromEntry(entry), (fact) => apply(moved, fact, entry.arrivedAt)),
          badRow,
        );
      };

      // The fold moved on by every entry after its head.
      const grow = (from: Folded): Effect.Effect<Folded, CiUnavailable> =>
        ledger.read(stream, from.head).pipe(
          Stream.runCollect,
          Effect.catchTag("EmptyTypes", Effect.die),
          Effect.mapError((error) => new CiUnavailable({ reason: error })),
          Effect.flatMap((entries) =>
            Effect.fromResult(
              entries.reduce<Result.Result<Folded, CiUnavailable>>(
                (folded, entry) => Result.flatMap(folded, (each) => step(each, entry)),
                Result.succeed(from),
              ),
            ),
          ),
        );

      const empty: Folded = {
        slots: Slots.empty(values),
        requests: new Map(),
        seats: new Map(),
        head: Revision.make(0),
      };

      const fold = grow(empty);

      // The fold now, then the fold moved on each time the stream grows past the last one's head.
      const folds: Stream.Stream<Folded, CiUnavailable> = Stream.unfold(
        Option.none<Folded>(),
        (last) =>
          Option.match(last, {
            onNone: () => fold,
            onSome: (folded) =>
              ledger.wait(stream, folded.head).pipe(
                Effect.mapError((error) => new CiUnavailable({ reason: error })),
                Effect.andThen(grow(folded)),
              ),
          }).pipe(Effect.map((folded) => [folded, Option.some(folded)] as const)),
      );

      const append = ({ id, entry }: ReturnType<typeof toEntry>, expectedRevision?: Revision) =>
        ledger
          .append(
            stream,
            id,
            entry,
            expectedRevision === undefined ? undefined : { expectedRevision },
          )
          .pipe(Effect.catch(fromLedger));

      const holds = Effect.fn("ci.holds")(function* (commit: CommitId) {
        yield* Effect.annotateCurrentSpan("vcs.ref.head.revision", commit);

        return yield* tagged(host.holds(commit));
      });

      const start = Effect.fn("ci.start")(function* (work: Start) {
        yield* Effect.annotateCurrentSpan({
          "cicd.pipeline.run.id": work.build,
          "vcs.ref.head.revision": work.commit,
        });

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

        return yield* tagged(append(toEntry(seated), folded.head));
      });

      const unavailableHost = (error: HostError) => new CiUnavailable({ reason: error });

      const recoverStart = (
        work: Start,
        notification?: HostEnded | HostCanceled,
      ): Effect.Effect<void, CiRefused | CiUnavailable | HostError> =>
        Effect.gen(function* () {
          const folded = yield* fold;
          const build = folded.slots.build(work.build);

          if (Option.exists(build, (each) => Predicate.isTagged(each, "Running"))) {
            if (!host.lookup) return yield* start(work);
            yield* reconcile(work, notification);
            // A failed round is owed, or refused and not tried again, so it does not retry this seat.
            return yield* rounds().pipe(Effect.catch(warnRound));
          }

          // The build is over on record, perhaps by a save whose answer was lost: its slot still waits for a round.
          yield* Queue.offer(owed, undefined);
        }).pipe(Effect.retry(retrySchedule), Effect.delay("1 second"));

      const startSeated = (work: Start) =>
        start(work).pipe(
          // A build that was over before this start sends no change again, so its seat is read once.
          Effect.andThen(host.lookup ? host.lookup(work) : Effect.succeedNone),
          Effect.mapError(unavailableHost),
          Effect.flatMap(
            Option.match({ onNone: () => Effect.void, onSome: (now) => keepSeat(work, now) }),
          ),
          Effect.tapError(() => recoverStart(work).pipe(Effect.forkIn(scope))),
        );

      // A start beside its round, so one the host never answers holds up no round and ends with no caller. It owes a round in turn, failed or not:
      // the host may say the build is already over, which frees its slot, and that ending can be on record though its save failed. That round begins only
      // builds not begun before, so owed rounds come to an end while the host is down.
      const beginBeside = (work: Start) =>
        startSeated(work).pipe(
          Effect.ignore,
          Effect.andThen(Queue.offer(owed, undefined)),
          Effect.forkIn(scope),
        );

      // Looks after a seat on record: asks the host, starts the build only when the host does not have it, and tries again until the host answers.
      const takeOver = (work: Start): Effect.Effect<void> =>
        Effect.suspend(() => {
          tended.set(work.build, "held");

          return (
            host.lookup ? reconcile(work) : start(work).pipe(Effect.mapError(unavailableHost))
          ).pipe(
            Effect.andThen(rounds().pipe(Effect.catch(warnRound))),
            Effect.catch(() => Effect.ignore(recoverStart(work))),
            Effect.forkIn(scope),
            Effect.asVoid,
          );
        });

      const untended = (folded: Folded) =>
        runningSeats(folded).filter(({ work }) => !tended.has(work.build));

      // Saves a seat and begins its build. The build is marked before the save, so no owed round takes it over between the save and its start. Two
      // rounds of this copy can save the same seat: the first to hear that it landed begins the build.
      const seatOne = (
        seated: typeof Seated.Type,
        folded: Folded,
        begin: (work: Start) => Effect.Effect<unknown, CiRefused | CiUnavailable>,
      ) =>
        Effect.suspend(() => {
          const { build } = seated;
          const saving = () => tended.get(build) === "seating";
          let begins = false;

          if (!tended.has(build)) {
            tended.set(build, "seating");
          }

          return seat(seated, folded).pipe(
            Effect.tapError((error) =>
              Effect.sync(() => {
                if (saving()) tended.delete(build);

                if (Predicate.isTagged(error, "CiRefused")) {
                  refused = Option.some({ head: folded.head, error });
                }
              }),
            ),
            Effect.andThen(
              Effect.suspend(() => {
                if (tended.get(build) === "held") {
                  return Effect.void;
                }

                begins = true;
                tended.set(build, "held");

                return Effect.forEach(
                  Result.getOrThrow(folded.slots.apply(seated)).work,
                  (work) => begin(work),
                  { discard: true },
                );
              }),
            ),
            Effect.onInterrupt(() => (begins || saving() ? letGo(build) : Effect.void)),
          );
        });

      // Seating rounds: read, fold, seat one, begin it; until nothing is seated. A conflict reads again, at most `ci.conflicts` in a row. Only the owed
      // round takes over the running builds nobody here looks after, so another copy has a second to start its own.
      const seatAll = (
        begin: (work: Start) => Effect.Effect<unknown, CiRefused | CiUnavailable>,
        takesOver = false,
      ) =>
        Effect.gen(function* () {
          let conflicts = 0;

          while (true) {
            const folded = yield* fold;

            for (const { work } of takesOver ? untended(folded) : []) {
              yield* takeOver(work);
            }

            if (Option.isSome(refused) && refused.value.head === folded.head) {
              return yield* refused.value.error;
            }

            const next = folded.slots.seat();

            if (Option.isNone(next)) {
              return;
            }

            const landed = yield* Effect.result(seatOne(next.value, folded, begin));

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
          }
        });

      const rounds = (beforeStart: Effect.Effect<void> = Effect.void) =>
        seatAll((work) => Effect.andThen(beforeStart, startSeated(work))).pipe(owing);

      const resolve = (
        ask: BuildRequest,
      ): Result.Result<Arr.NonEmptyReadonlyArray<Job>, UnknownJob | NothingCounts> => {
        if (ask.jobs === undefined) {
          return Result.succeed(values.jobs);
        }

        const unknown = ask.jobs.find((name) => !values.jobs.some((job) => job.name === name));

        if (unknown !== undefined) {
          return Result.fail(new UnknownJob({ job: unknown }));
        }

        const named = values.jobs.filter((job) => ask.jobs?.includes(job.name));

        // A build of jobs none of which counts could never pass or fail, so it is refused before it exists.
        if (!named.some((job) => job.counts)) {
          return Result.fail(new NothingCounts({ jobs: ask.jobs }));
        }

        return Arr.isReadonlyArrayNonEmpty(named)
          ? Result.succeed(named)
          : Result.fail(new UnknownJob({ job: "" }));
      };

      const request = Effect.fn("ci.request")(function* (ask: BuildRequest, id: RequestId) {
        yield* Deferred.await(requestsReady);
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
            const requested = Requested.make({
              request: id,
              commit: ask.commit,
              class: ask.class,
              jobs,
            });
            const known = folded.requests.get(id);

            if (known !== undefined) {
              if (
                known.commit === requested.commit &&
                known.class === requested.class &&
                sameJobs(known.jobs, jobs)
              ) {
                yield* Effect.annotateCurrentSpan("cicd.pipeline.run.id", build);

                return build;
              }

              return yield* new CiRefused({ reason: new IdReused({}) });
            }

            yield* Effect.fromResult(folded.slots.apply(requested)).pipe(
              Effect.catchTag("NoSuchBuild", Effect.die),
            );

            // A host that has this build already accepted it before: only CI's own record of it was lost.
            const work = new Start({
              build,
              commit: ask.commit,
              jobs: Arr.map(jobs, ({ name }) => name),
            });
            const held = yield* holds(ask.commit).pipe(
              Effect.catchTag("NoBranch", (none) =>
                Effect.filterOrFail(
                  host.lookup?.(work) ?? Effect.succeedNone,
                  Option.isSome,
                  () => none,
                ),
              ),
              Effect.catchTag("HostError", (error) => Effect.fail(unavailableHost(error))),
            );

            if (!held) {
              return yield* new NoSuchCommit({ commit: ask.commit });
            }

            // The host hears of the build first, so there is no moment when this is on record and the host still shows an older build as the newest.
            const place = host.ask
              ? yield* host.ask(work).pipe(Effect.mapError(unavailableHost))
              : undefined;

            yield* append(
              toEntry(place === undefined ? requested : Requested.make({ ...requested, place })),
            ).pipe(Effect.catchTag("RevisionConflict", Effect.die));
            yield* rounds();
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

      const watch = <A, E>(read: Read<A, E>): Stream.Stream<A, E | CiUnavailable> =>
        folds.pipe(
          Stream.mapEffect((folded) => Effect.fromResult(read.answer(folded.slots))),
          Stream.changes,
          taggedStream,
          Stream.withSpan("ci.watch", { attributes: read.attributes }),
        );

      const endings = (
        after: Option.Option<EndingNumber>,
      ): Stream.Stream<Numbered, CiUnavailable> =>
        folds.pipe(
          Stream.mapAccum(
            () => after,
            (seen, folded) => {
              const items = folded.slots.endings(seen);

              return [
                Option.orElse(Option.fromUndefinedOr(items.at(-1)?.number), () => seen),
                items,
              ] as const;
            },
          ),
          taggedStream,
          Stream.withSpan("ci.endings", {
            attributes: Option.match(after, {
              onNone: () => ({}),
              onSome: (number) => ({ "kalfa.ci.after": number }),
            }),
          }),
        );

      const appendEnding = (fact: EndingFact) =>
        append(toEntry(fact)).pipe(Effect.catchTag("RevisionConflict", Effect.die));

      const keepEnding: EndingWriter = (fact) => appendEnding(fact).pipe(Effect.as(true));

      const warnEnding = (error: CiRefused | CiUnavailable) =>
        Effect.logWarning("ci: an ending could not be kept", error);

      const keepLiveEnding: EndingWriter = (fact) => {
        const send = appendEnding(fact);

        return send.pipe(
          Effect.as(true),
          Effect.catch((error) =>
            error._tag === "CiUnavailable" &&
            (error.reason._tag === "Unreachable" || error.reason._tag === "StorageFailed")
              ? warnEnding(error).pipe(
                  Effect.andThen(send.pipe(Effect.timeoutOption(endingResendDeadline))),
                  Effect.map(Option.isSome),
                  Effect.catch(() => Effect.succeed(false)),
                  Effect.tap((kept) => (kept ? Effect.void : Queue.offer(owed, undefined))),
                )
              : Effect.fail(error),
          ),
          owing,
        );
      };

      const isHostEnding = HostBuild.isAnyOf(["HostEnded", "HostCanceled"]);

      // Keeps an ending or a cancel of a build CI holds as running and answers whether the write was acknowledged.
      // A host's cancel is a person's: CI sends no cancel of its own yet.
      const keep = (change: HostEnded | HostCanceled, write: EndingWriter) =>
        Effect.gen(function* () {
          const folded = yield* fold;
          const now = folded.slots.build(change.build);

          if (Option.isNone(now) || !Predicate.isTagged(now.value, "Running")) {
            return false;
          }

          const fact = Predicate.isTagged(change, "HostEnded")
            ? Ended.make({ build: change.build, jobs: change.jobs })
            : CanceledFact.make({ build: change.build, canceler: "person" });

          return yield* write(fact);
        });

      // Keeps what the host says of one seat, once it names that seat's build and says it is over.
      const keepSeat = (
        work: Start,
        now: HostBuild,
      ): Effect.Effect<void, CiUnavailable | CiRefused> =>
        now.build !== work.build
          ? Effect.fail(unavailableHost(new HostError()))
          : isHostEnding(now)
            ? Effect.asVoid(keep(now, keepEnding))
            : Effect.void;

      // Live notifications are hints. A contradictory or unreadable seat cannot authorize
      // a new start. The retry reads the seat again independently of the stream.
      function reconcile(
        work: Start,
        notification?: HostEnded | HostCanceled,
      ): Effect.Effect<void, CiUnavailable | CiRefused> {
        return Effect.gen(function* () {
          const result = yield* host.lookup!(work).pipe(Effect.mapError(unavailableHost));
          if (Option.isNone(result)) {
            if (notification) return yield* unavailableHost(new HostError());
            return yield* start(work).pipe(Effect.mapError(unavailableHost));
          }
          const change = result.value;
          if (notification && !Equal.equals(change, notification))
            return yield* unavailableHost(new HostError());
          yield* keepSeat(work, change);
        });
      }
      const retrySeat = (work: Start, notification?: HostEnded | HostCanceled) =>
        recoverStart(work, notification).pipe(Effect.forkIn(scope), Effect.asVoid);
      const warnRound = (error: CiRefused | CiUnavailable) =>
        Effect.logWarning("ci: a seating round failed", error);

      // The catch-up: list what changed since the oldest running build was seated, start each running build the host does not have, keep each
      // ending missed, then seat. With nothing running it skips list, but its seating rounds can still ask the host to start.
      const catchUp = Effect.fn("ci.catchUp")(function* () {
        return yield* tagged(
          Effect.gen(function* () {
            const folded = yield* fold;
            const running = runningSeats(folded);
            const from = since(running);

            // This pass looks after each of them until the host answers.
            for (const { work } of running) tended.set(work.build, "held");

            if (Option.isSome(from)) {
              yield* Effect.annotateCurrentSpan("kalfa.ci.since", DateTime.formatIso(from.value));
              yield* openRequestsAndReads;
            }

            if (host.lookup) {
              // A host can keep the start and lose its reply. Give each occupied
              // slot its own read, so another ending can still free and refill a slot.
              for (const { work } of running) yield* takeOver(work);
              return yield* rounds(openReads).pipe(Effect.catch(warnRound));
            }

            const listed = Option.isSome(from)
              ? yield* host.list(from.value).pipe(Effect.mapError(unavailableHost))
              : [];

            // A running build the host does not list was never started (1889): start it, from the fold before any keep, so a build a keep's round
            // seats is started by that round alone.
            const onHost = new Set<string>(listed.map((each) => each.build));
            const missing = running.filter((seat) => !onHost.has(seat.work.build));

            for (const seat of missing) {
              yield* start(seat.work).pipe(Effect.mapError(unavailableHost));
            }

            let facts = 0;

            for (const change of listed) {
              if (isHostEnding(change) && (yield* keep(change, keepEnding))) {
                facts += 1;
              }
            }

            yield* rounds(openReads).pipe(Effect.catch(warnRound));
            yield* Effect.annotateCurrentSpan({
              "kalfa.ci.facts": facts,
              "kalfa.ci.started": missing.length,
              "kalfa.ci.listed": listed.length,
            });
          }),
        );
      });

      // Acknowledging an ending or cancel runs the seating rounds. A failed keep or round is a warning, and the reader goes on (C10).
      const onChange = (change: HostBuild) =>
        !isHostEnding(change)
          ? // A build the host has started needs no other start. One that waits may only have been asked for.
            Effect.sync(() => {
              if (Predicate.isTagged(change, "HostRunning")) tended.set(change.build, "held");
            })
          : host.lookup
            ? Effect.gen(function* () {
                const folded = yield* fold;
                const seat = runningSeats(folded).find(({ work }) => work.build === change.build);
                if (seat)
                  yield* reconcile(seat.work, change).pipe(
                    Effect.andThen(rounds().pipe(Effect.catch(warnRound))),
                    Effect.catch(() => retrySeat(seat.work, change)),
                  );
              })
            : keep(change, keepLiveEnding).pipe(
                Effect.flatMap((kept) => (kept ? rounds() : Effect.void)),
                Effect.catch(warnEnding),
              );

      // One pass: read the host's changes, and catch up beside the reader once it joined, so no change falls between the list and the reader. A
      // change the reader keeps while the catch-up runs is kept once: each keep checks the build is still running. Either failing fails the pass.
      const pass = Effect.all(
        [
          host.changes.pipe(Stream.runForEach(onChange)),
          Effect.yieldNow.pipe(
            Effect.andThen(catchUp()),
            Effect.andThen(openRequestsAndReads),
            Effect.andThen(Effect.never),
          ),
        ],
        { concurrency: 2, discard: true },
      );

      // The fiber runs a pass, and after any failure runs one again on the retry's wait, so a change the host gave while CI did not read is kept at
      // the next pass, not at a restart. Reads and requests open before list, after catch-up (including its rounds), or when a pass fails with a typed
      // error. If a startup round keeps a seat first, reads open just before start, but requests still wait so they cannot race those rounds.
      yield* pass.pipe(
        Effect.tapError((error) =>
          Effect.andThen(
            openRequestsAndReads,
            Effect.logWarning("ci: the catch-up or the host's changes failed; trying again", error),
          ),
        ),
        Effect.retry(retrySchedule),
        Effect.forkScoped,
      );

      // The owed round: a second after it was owed, and again on the retry's wait until it works or the Ledger refuses.
      yield* Queue.take(owed).pipe(
        Effect.andThen(
          seatAll(beginBeside, true).pipe(
            Effect.tapError(warnRound),
            Effect.retry({ schedule: retrySchedule, while: Predicate.isTagged("CiUnavailable") }),
            Effect.delay("1 second"),
            Effect.ignore,
          ),
        ),
        Effect.forever,
        Effect.forkScoped,
      );

      // Follows the record from its start, and looks for work left at the newest fold alone: a long record is looked at a few times, not once an
      // entry. A follow that fails starts over, on the retry's wait.
      yield* Deferred.await(requestsReady).pipe(
        Effect.andThen(
          ledger.follow(stream, empty.head).pipe(
            Stream.scanEffect(
              () => empty,
              (folded, entry) => Effect.fromResult(step(folded, entry)),
            ),
            Stream.buffer({ capacity: 1, strategy: "sliding" }),
            Stream.runForEach((now) =>
              Option.isSome(now.slots.seat()) || untended(now).length > 0
                ? Queue.offer(owed, undefined)
                : Effect.void,
            ),
          ),
        ),
        Effect.retry(retrySchedule),
        Effect.forkScoped,
      );
      yield* Deferred.await(readsReady);

      return CI.of({ request, get, watch, endings });
    }),
  );

/**
 * Asks for a build and waits for its verdict. A canceled build has none, so it fails `BuildCanceled`. Asked again under the same id, it answers the same.
 *
 * @category calls
 */
export const verdict = Effect.fn("ci.verdict")(function* (ask: BuildRequest, id: RequestId) {
  yield* Effect.annotateCurrentSpan({
    "vcs.ref.head.revision": ask.commit,
    "kalfa.ci.request": id,
    "kalfa.ci.class": ask.class,
  });

  return yield* tagged(
    Effect.gen(function* () {
      const ci = yield* CI;
      const build = yield* ci.request(ask, id);

      yield* Effect.annotateCurrentSpan("cicd.pipeline.run.id", build);

      // `request` has just kept the build, so it is on record; and a watch never ends by itself, so it gives an ending or fails.
      const ending = yield* ci
        .watch(Read.build(build))
        .pipe(
          Stream.filter(isEnding),
          Stream.runHead,
          Effect.catchTag("NoSuchBuild", Effect.die),
          Effect.flatMap(Effect.fromOption),
          Effect.catchTag("NoSuchElementError", Effect.die),
        );

      yield* Effect.annotateCurrentSpan(standing(ending));

      return yield* Predicate.isTagged(ending, "Canceled")
        ? Effect.fail(new BuildCanceled({ build: ending.build, canceler: ending.canceler }))
        : Effect.succeed<Verdict>(ending);
    }),
  );
});
