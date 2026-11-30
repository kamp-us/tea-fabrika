// The laws every Ledger passes, exported as `/test`. A runner gives a `Subject`: how to make an empty ledger of its own kind with some settings, given as the
// Ledger and the RemoteLedger. `suite` holds the behavior laws (A1 to A6, B1, B2, C1 to C3, G1, K1 to K4, X4), `transactions` the transaction laws (T2 to T7, T10,
// T12), `spans` the span and log laws (S1 to S5, T8, T9, X1, X2), which a provider that makes its spans on the Ledger's own side runs apart, and `stamps` the stamp
// laws (H3 to H9), each through the Ledger and the RemoteLedger of `wrap` and through `wrapRemote` where the plan says. `waits` (W1 to W5)
// and `streams` (N1 to N3) take a `RemoteSubject`, which gives the RemoteLedger alone, as a client over a connection has it. A ledger that passes these answers as
// every other one does, through any stub or connection.
// Each law applies, to each value it draws, one value made for every class the plan names, so every class is reached in every run.
import { describe, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  Layer,
  Option,
  Predicate,
  Redacted,
  References,
  Result,
  Scheduler,
  Schema,
  Stream,
  type Tracer,
} from "effect";
import { TestClock } from "effect/testing";
import {
  ADMIT_STREAMS,
  admissionLists,
  admittedMetadata,
  admittedMoves,
  admittedSecret,
  admittedSecretTexture,
  admittedSpanTexture,
  admittedStep,
  admittedStepTexture,
  admittedTexture,
  admitting,
  blockedStep,
  BREAK_TYPE,
  breakingStep,
  broken,
  BROKEN_WAYS,
  brokenTexture,
  type Call,
  CHARGE_TYPE,
  chargeOf,
  type Given,
  type Good,
  type Holder,
  LOOKS,
  metadataTexture,
  modelAdmit,
  ODD_KEYS,
  TURNING_KEY,
  turningTag,
  blockedByStop,
  oddTag,
  orders,
  ordersTexture,
  QUOTAS,
  quoting,
  type Recorder,
  recorder,
  type Rule,
  RULE_TAGS,
  RuleOne,
  RuleThree,
  RuleTwo,
  scribbler,
  scribbleTexture,
  STEP_STREAM,
  STEP_WAYS,
  type StepSeen,
  STOP_TYPE,
} from "./Admissions.test-support.ts";
import type { Entry, NewEntry, Placed } from "./Entry.ts";
import * as Errors from "./Errors.ts";
import { EmptyTypes } from "./Errors.ts";
import {
  abandonStep,
  abandons,
  abandonTexture,
  addTally,
  ALL_STREAMS,
  asId,
  asyncStep,
  attempt,
  effectStep,
  emptyTally,
  endStep,
  ENDS,
  type End,
  outcomeStep,
  throwingThenStep,
  getterThenStep,
  REENTRIES,
  REENTRY_WAYS,
  reentryStep,
  reentryTexture,
  unhandledDuring,
  type Outcome,
  endings,
  guardTexture,
  heldBefore,
  lateTexture,
  LATE_CALLS,
  type Log,
  modelAppend,
  type Op,
  outcomeTexture,
  REFUSED_TYPES,
  refusedCalls,
  sprung,
  stepTexture,
  twinHistory,
  twinShapes,
  twinSizes,
  twinTexture,
  txFlows,
  walk,
  asRevision,
  BAD_AFTERS,
  BAD_TYPES,
  BODY_CLASSES,
  between,
  bodies,
  bodyTexture,
  changes,
  changeTexture,
  conditionTexture,
  countBytes,
  defectText,
  ENTRY_KEYS,
  holdsRecord,
  equalVariants,
  failedWith,
  flows,
  historyTexture,
  inStream,
  interleaving,
  kept,
  ledgerAttributes,
  settingsWithLimit,
  drawnMoves,
  NAME_CHARS,
  needles,
  noiseMoves,
  answered,
  play,
  reachable,
  readTexture,
  refusedStreams,
  recording,
  reusable,
  SEED,
  said,
  scribble,
  secretTexture,
  type Setting,
  type Service,
  type Sample,
  send,
  sendRaw,
  takeRaw,
  type SentEntry,
  shapeTexture,
  shapes,
  showsAny,
  sizeTexture,
  sized,
  slots,
  spanText,
  STREAMS,
  streamsWritten,
  TYPES,
  answerKind,
  take,
  textBetween,
  unclocked,
  viaRecord,
  viaText,
  watching,
  type Json,
  type Held,
  Caller,
  callerLayer,
  contextTexture,
  Left,
  LeftAgain,
  misbuiltTexture,
  played,
  Right,
  type Script,
  scriptPairs,
  scripted,
  stampedMetadata,
  stampedMoves,
  stampedTexture,
  stampFlows,
  stampSecret,
  Trace,
  type Traced,
  traced,
  traceLayer,
  traceTexture,
  Who,
  whoLayer,
  writerMetadata,
  leftStamped,
  metadataShapes,
} from "./Ledger.test-support.ts";
import { Ledger, RemoteLedger, type Step, type Transaction } from "./Ledger.ts";
import type { AnyAdmission } from "./LedgerAdmission.ts";
import * as LedgerMiddleware from "./LedgerMiddleware.ts";
import {
  BAD_PREFIXES,
  handlesTexture,
  listRaw,
  LONE_PREFIXES,
  NAME_POOL,
  NAMES_LIMIT,
  namesOf,
  namesTexture,
  prefixesOf,
  prefixesOfOne,
  refusedOnly,
  sorted,
  startingWith,
  writeNames,
} from "./Streams.test-support.ts";
import {
  appendRaw,
  ELSEWHERE,
  ended,
  entryFor,
  Heads,
  historyMoves,
  inPlay,
  letOthersRun,
  NEAR,
  playMoves,
  put,
  type Remote,
  revisionsAfter,
  streamOf,
  unkept,
  UNWRITTEN,
  WAIT_LIMIT,
  waitAndRead,
  WAITED,
  waitRaw,
  waitTexture,
  WRITTEN,
} from "./Wait.test-support.ts";

/** A kind of Ledger, as the laws reach it: a provider that gives the Ledger gives the RemoteLedger too, as the same ledger. */
export interface Subject<E> {
  /** A new, empty ledger with these settings, under both keys: one for each run of each law. */
  readonly ledger: (settings: Setting) => Layer.Layer<Ledger | RemoteLedger, E>;
}

/** A kind of Ledger as a client over a connection reaches it: the RemoteLedger alone. Every `Subject` is one. */
export interface RemoteSubject<E> {
  /** A new, empty ledger with these settings: one for each run of each law. */
  readonly ledger: (settings: Setting) => Layer.Layer<RemoteLedger, E>;
}

export interface SuiteOptions {
  /** How many drawn textures each law checks. */
  readonly runs: number;
  /** The most one law may take, in milliseconds. */
  readonly timeout: number;
}

/** The limit a law that is not about the limit runs under: the default of the settings. */
const ROOMY = 2_000_000;

/** The entry a law that is not about the entry sends. */
const PLAIN = { type: "T", body: {} } as const;

/** The first entry the first stream holds when a law needs the stream to hold something. */
const OTHER = "ci/results";

const REQUESTS = "ci/requests";

/** A moved clock, as `play` takes it. */
const clock = (at: number) => TestClock.setTime(at);

/** The revisions of a read, as a list of numbers a failure prints. */
const revisionList = (entries: ReadonlyArray<{ readonly revision: number }>): ReadonlyArray<number> =>
  entries.map((entry) => entry.revision);

/** What a stream holds after `after`, among the types given (every type when none is). */
const wanted = (
  held: ReadonlyArray<Held>,
  stream: string,
  after: number,
  types: ReadonlyArray<string> | undefined,
): ReadonlyArray<Held> =>
  inStream(held, stream).filter(
    (entry) => entry.revision > after && (types === undefined || types.includes(entry.type)),
  );

/**
 * The classes whose entry a read gave other than it must be, by the JSON text of each. Only the class is printed: a body 2,000 levels deep is
 * more than the assertion's own printer can hold.
 */
const differing = (
  entries: ReadonlyArray<Entry>,
  expected: ReadonlyArray<Held>,
  classes: ReadonlyArray<Sample<Json>>,
): ReadonlyArray<string> =>
  expected.flatMap((held, at) => {
    const entry = entries[at];

    return entry !== undefined && JSON.stringify(unclocked(entry)) === JSON.stringify(held)
      ? []
      : [classes[at]?.id ?? `entry ${at}`];
  });

/** The ledger a law runs on: new, with these settings, for the law's whole body. */
const onFresh =
  <E>(subject: Subject<E>) =>
  <A, E2>(body: Effect.Effect<A, E2, Ledger | RemoteLedger>, bytes: number = ROOMY) =>
    Effect.provide(body, subject.ledger(settingsWithLimit(bytes)));

/** The same for a law that needs the RemoteLedger alone. */
const onFreshRemote =
  <E>(subject: RemoteSubject<E>) =>
  <A, E2>(body: Effect.Effect<A, E2, RemoteLedger>, bytes: number) =>
    Effect.provide(body, subject.ledger(settingsWithLimit(bytes)));

/** The revisions 1 to `count`, oldest first: what a stream of `count` entries reads after 0. */
const upTo = (count: number): ReadonlyArray<number> => Array.from({ length: count }, (_, at) => at + 1);

/** The two handles of one build, by the index the handle law draws. */
const HANDLE_NAMES = ["Ledger", "RemoteLedger"] as const;

/** Every entry a ledger holds, by the streams a run wrote to, as reads give them. */
const everything = (ledger: Service, streams: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const entries = yield* Effect.forEach(streams, (stream) => take(ledger, stream, asRevision(0)), { concurrency: 1 });

    return entries.flat();
  });

export const suite = <E>(name: string, subject: Subject<E>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const fresh = onFresh(subject);

  describe(`${name}: the shared laws of a Ledger`, () => {
    // Plant: store `String(body)` (a), keep `metadata` as `undefined` when none was sent, add `sentAt` to each entry read.
    it.effect.prop(
      "A1 placed and read back: each append under a new id answers a Placed whose revision counts its stream and whose position counts the log, and a read gives the entry back with exactly the eight keys, its body and metadata equal to what JSON writes of what was sent, and metadata {} when none was sent",
      { texture: bodyTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;
            const drawn = bodies(texture);
            const slotted = slots(texture);

            expect(
              drawn.map((sample) => sample.id),
              "the generator reaches every body class",
            ).toEqual(BODY_CLASSES);

            const moves = drawn.map((sample, at) => ({
              stream: Arr.getUnsafe(STREAMS, at % 2),
              id: `a${at}`,
              type: "T",
              body: sample.value,
              // None is sent for every fifth entry, and the empty record for the next, so both ways of sending nothing are met.
              metadata: at % 5 === 0 ? undefined : Arr.getUnsafe(slotted, at % slotted.length).value,
              clock: 0,
            }));

            const expected = kept(moves);
            const placed = yield* play(ledger, moves, clock);

            expect(
              placed.map(({ revision, position }) => [revision, position]),
              "each placement counts its stream and the log",
            ).toEqual(expected.map(({ revision, position }) => [revision, position]));

            for (const stream of streamsWritten(moves)) {
              const entries = yield* take(ledger, stream, asRevision(0));

              expect(entries.map(unclocked), `${stream}: each entry is read back as it was sent`).toEqual(
                inStream(expected, stream),
              );

              for (const entry of entries) {
                expect(Object.keys(entry).toSorted(), `${stream}: exactly the eight keys`).toEqual([...ENTRY_KEYS]);
                expect(Number.isInteger(entry.arrivedAt), `${stream}: arrivedAt is a whole number`).toBe(true);
              }
            }
          }),
        ),
      run,
    );

    // Plant: filter reads by position above `after`; count revisions across the log; count positions inside a stream.
    it.effect.prop(
      "A2 revision and position: over any interleaving of appends to several streams each stream's revisions are 1 to n with no gap, positions only go up across the log in the order of the appends, and a read after a revision gives that stream's entries above it, never chosen by position",
      { texture: interleaving },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;
            const moves = drawnMoves(texture);
            const expected = kept(moves);
            const placed = yield* play(ledger, moves, clock);

            expect(
              placed.map(({ revision, position }) => [revision, position]),
              "revisions count inside a stream, positions across the log, both from 1",
            ).toEqual(expected.map(({ revision, position }) => [revision, position]));

            for (const stream of streamsWritten(moves)) {
              const head = inStream(expected, stream).length;

              // Before the head, at it, past it, and far past it; the middle one is told apart from a position by the other streams' entries before it.
              for (const after of new Set([0, 1, Math.floor(head / 2), head - 1, head, head + 1, head + 40])) {
                if (after < 0) {
                  continue;
                }

                const entries = yield* take(ledger, stream, asRevision(after));

                expect(revisionList(entries), `${stream} after ${after}: the revisions above it, oldest first`).toEqual(
                  revisionList(wanted(expected, stream, after, undefined)),
                );
              }
            }
          }),
        ),
      run,
    );

    // Plant: read from `after` inclusive; keep only entries of the first type named; give the newest first.
    it.effect.prop(
      "A3 read: oldest first, each entry once, only above `after`, with types only the entries whose type is one of them, a type no entry has gives nothing, and at or past the head gives nothing",
      { texture: interleaving },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;
            const moves = drawnMoves(texture);
            const expected = kept(moves);
            yield* play(ledger, moves, clock);

            const lists: ReadonlyArray<Arr.NonEmptyReadonlyArray<string> | undefined> = [
              undefined,
              [Arr.getUnsafe(TYPES, 0)],
              [Arr.getUnsafe(TYPES, 1), Arr.getUnsafe(TYPES, 0)],
              TYPES,
              ["NoSuchType"],
              ["NoSuchType", Arr.getUnsafe(TYPES, 2)],
              [Arr.getUnsafe(TYPES, 3), Arr.getUnsafe(TYPES, 3)],
            ];

            for (const stream of streamsWritten(moves)) {
              const head = inStream(expected, stream).length;

              for (const after of new Set([0, Math.floor(head / 2), head - 1, head, head + 3])) {
                if (after < 0) {
                  continue;
                }

                for (const types of lists) {
                  const given = types === undefined ? undefined : { types };
                  const entries = yield* take(ledger, stream, asRevision(after), given);

                  expect(
                    entries.map(unclocked),
                    `${stream} after ${after} types ${JSON.stringify(types)}: the entries above it of those types, oldest first, once`,
                  ).toEqual(wanted(expected, stream, after, types));
                }
              }
            }
          }),
        ),
      run,
    );

    // Plant: treat an empty list as every type (v); clamp a bad `after` to 0 (t); throw on a stream name that holds a lone surrogate (u); write a bad `after` or `types`
    // into the defect with `String` (t, v); read `options.types` with no guard around the read (v); check a list of types with no guard around the check (v).
    it.effect.prop(
      "A4 a read's own guards: an empty types fails with EmptyTypes and its message, an after through a cast dies with a defect naming after, options whose every read throws die with a defect naming options, and a stream name the append refuses reads nothing, and none of them changes what a later read gives",
      { texture: readTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;
            const moves = drawnMoves(texture.run);
            yield* play(ledger, moves, clock);

            const before = yield* everything(ledger, streamsWritten(moves));
            const stream = Arr.getUnsafe(streamsWritten(moves), 0);

            // (v) A read that asks for types and names none.
            const empty = yield* Effect.exit(take(ledger, stream, asRevision(0), { types: [] }));
            const emptyError = Exit.isFailure(empty) ? Cause.findErrorOption(empty.cause) : Option.none();

            expect(answerKind(empty), "an empty list of types fails as EmptyTypes").toBe("EmptyTypes");
            expect(
              Option.map(emptyError, (error) => (Schema.is(EmptyTypes)(error) ? error.message : "another error")),
              "with the error's own message",
            ).toEqual(Option.some(new EmptyTypes({}).message));

            // (v) Types that are no list of names: a defect that names them, never an answer.
            // A bad list is named by its place: one of them throws on every look, so the law never shows the value itself.
            for (const [at, types] of BAD_TYPES.entries()) {
              const exit = yield* Effect.exit(takeRaw(ledger, { stream, after: 0, options: { types } }));

              expect(answerKind(exit), `bad types ${at}: a defect, no answer and no typed error`).toBe("defect");
              expect(defectText(exit), `bad types ${at}: the defect names types`).toContain("types");
            }

            // (v) Options whose every read throws, as the append's own: a defect that names options, never the throw itself.
            const sprungOptions = yield* Effect.exit(takeRaw(ledger, { stream, after: 0, options: sprung }));

            expect(answerKind(sprungOptions), "options whose every read throws: a defect, no answer").toBe("defect");
            expect(defectText(sprungOptions), "options whose every read throws: the defect names options").toContain(
              "options",
            );

            // (t) An after that is no revision: a defect that names it, never an answer.
            for (const after of BAD_AFTERS) {
              const exit = yield* Effect.exit(takeRaw(ledger, { stream, after }));

              const shown = Inspectable.toStringUnknown(after);

              expect(answerKind(exit), `after ${shown}: a defect, no answer and no typed error`).toBe("defect");
              expect(defectText(exit), `after ${shown}: the defect names after`).toContain("after");
            }

            // (u) A stream name no append would take: nothing to read, and no error.
            for (const refused of refusedStreams(texture.shape)) {
              const exit = yield* Effect.exit(takeRaw(ledger, { stream: refused.value, after: 0 }));

              expect(answerKind(exit), `${refused.id}: reads nothing, with no error`).toBe("ok");
              expect(Exit.isSuccess(exit) ? exit.value : "no answer", `${refused.id}: no entry`).toEqual([]);
            }

            expect(yield* everything(ledger, streamsWritten(moves)), "none of them changed what a read gives").toEqual(
              before,
            );
          }),
        ),
      run,
    );

    // Plant: take the clock as it is, with no max over the last `arrivedAt`.
    it.effect.prop(
      "A5 the clock: as the position goes up, arrivedAt never goes down, whatever the clock does between appends",
      { texture: interleaving },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;
            const moves = drawnMoves(texture);
            yield* play(ledger, moves, clock);

            const entries = (yield* everything(ledger, streamsWritten(moves))).toSorted(
              (left, right) => left.position - right.position,
            );

            expect(
              entries.map((entry) => entry.position),
              "every position of the log, once",
            ).toEqual(Arr.range(1, moves.length));

            expect(
              entries.every((entry, at) => at === 0 || entry.arrivedAt >= (entries[at - 1]?.arrivedAt ?? 0)),
              `arrivedAt never goes down: ${JSON.stringify(entries.map((entry) => entry.arrivedAt))}`,
            ).toBe(true);
          }),
        ),
      run,
    );

    // Plant: keep the caller's objects by reference and parse nothing on the way out.
    it.effect.prop(
      "A6 the ledger keeps its own copy: a change the caller makes to its body or metadata after an append, or to an entry it read, changes nothing a later read gives",
      { texture: bodyTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;

            // Each sample is its own copy, so one sample's change reaches no other.
            const drawn = bodies(texture).map((sample: Sample<Json>) => ({ ...sample, value: viaText(sample.value) }));
            const slotted = slots(texture).map((sample) => viaRecord(sample.value));

            const moves = drawn.map((sample, at) => ({
              stream: REQUESTS,
              id: `c${at}`,
              type: "T",
              body: sample.value,
              metadata: Arr.getUnsafe(slotted, at % slotted.length),
              clock: 0,
            }));

            // What each entry must give, written before the caller's objects are changed.
            const expected = kept(moves);

            yield* play(ledger, moves, clock);

            // The caller changes what it sent.
            for (const move of moves) {
              scribble(move.body);
              scribble(move.metadata);
            }

            const first = yield* take(ledger, REQUESTS, asRevision(0));

            expect(differing(first, expected, drawn), "a change to what was sent changes nothing kept").toEqual([]);

            // The caller changes what it read.
            for (const entry of first) {
              scribble(entry.body);
              scribble(entry.metadata);
            }

            const second = yield* take(ledger, REQUESTS, asRevision(0));

            expect(differing(second, expected, drawn), "a change to what was read changes nothing kept").toEqual([]);
          }),
        ),
      run,
    );

    // Plant: skip the well-formed check on the stream (e); check the id's length only (f); read `type` through the prototype (g); let an extra key through (g); let an empty type
    // through (h); skip the `Schema.Json` check, so a `BigInt` throws in `JSON.stringify` (c); skip the metadata check (i); skip the option's check (j).
    it.effect.prop(
      "B1 a badly shaped entry: each entry of (e) to (j) and (c) fails with BadEntry naming its part, never a defect, and nothing is kept: a read shows no new entry and the next append takes the next position",
      { texture: shapeTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;
            const drawn = shapes(texture);

            expect(
              new Set(drawn.map((shape) => shape.part)),
              "the generator reaches every part the check order names",
            ).toEqual(new Set(["stream", "id", "entry", "type", "body", "metadata", "expectedRevision"]));

            yield* send(ledger, "s", "first", PLAIN);

            for (const shape of drawn) {
              const exit = yield* Effect.exit(
                sendRaw(ledger, {
                  stream: shape.stream,
                  id: shape.entryId,
                  entry: shape.entry,
                  options: shape.options,
                }),
              );

              expect(answered(exit), shape.id).toBe(said.badEntry(shape.part));
            }

            expect(
              (yield* take(ledger, "s", asRevision(0))).map((entry) => entry.id),
              "nothing refused was kept",
            ).toEqual(["first"]);

            // An entry with no prototype is as plain as one with Object's: it is no shape of its own.
            const bare = Object.assign(Object.create(null), PLAIN);

            expect(
              answered(yield* Effect.exit(send(ledger, "s", "second", bare))),
              "the next append takes the next place",
            ).toBe(said.placed(2, 2));
          }),
        ),
      run,
    );

    // Plant: keep the text `JSON.stringify` gave of the metadata with no read back (z), so a `toJSON` that turns into a number on the last read is kept as `5`, and
    // every later read of its stream dies.
    it.effect.prop(
      "B4 a part that changes as it is read: a body or metadata that is another value at a later read ends as BadEntry for that part or as a kept entry, never a defect, and its stream still reads, with metadata a record",
      { texture: changeTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;
            const tally = { body: { kept: 0, refused: 0 }, metadata: { kept: 0, refused: 0 } };
            // The two refusals, built once: each is an error a schema checks, and a run asks for one 880 times.
            const refusal = { body: said.badEntry("body"), metadata: said.badEntry("metadata") };
            // What went wrong, by case: one assertion per run names every case that broke, in order.
            const wrong: Array<string> = [];

            // Each change is sent on a stream of its own, so the log holds one more entry for each one kept and for each next append.
            const log = { position: 0 };

            for (const [at, change] of changes(texture).entries()) {
              const stream = `c${at}`;
              const answer = answered(yield* Effect.exit(sendRaw(ledger, { stream, id: "e1", entry: change.entry })));
              const kept = answer !== refusal[change.part];

              if (kept && answer !== said.placed(1, log.position + 1)) {
                wrong.push(`${change.id}: answered ${answer}, not kept and not BadEntry for its part`);
              }

              const counted = tally[change.part];

              if (kept) {
                counted.kept += 1;
                log.position += 1;
              } else {
                counted.refused += 1;
              }

              // The stream reads: a body or a record that does not parse back would kill every read of it.
              const read = yield* Effect.exit(take(ledger, stream, asRevision(0)));
              const held = Exit.isSuccess(read) ? read.value : [];

              if (answerKind(read) !== "ok") {
                wrong.push(`${change.id}: a read of the stream answered ${answerKind(read)}`);
              }

              if (held.length !== (kept ? 1 : 0)) {
                wrong.push(
                  `${change.id}: the stream holds ${held.length}, ${kept ? "not the entry" : "though nothing was kept"}`,
                );
              }

              if (!held.every((entry) => holdsRecord(entry.metadata))) {
                wrong.push(`${change.id}: the metadata read is no record`);
              }

              const next = answered(yield* Effect.exit(send(ledger, stream, "e2", PLAIN)));

              if (next !== said.placed(held.length + 1, log.position + 1)) {
                wrong.push(`${change.id}: the next append answered ${next}, not the next place`);
              }

              log.position += 1;
            }

            // The message names the first case that broke, since a long list prints as a count.
            expect(
              wrong,
              `each change is kept or BadEntry for its part, never a defect, its stream reads with metadata a record, and the next append takes the next place; first: ${wrong[0] ?? "none"}`,
            ).toEqual([]);

            for (const part of ["body", "metadata"] as const) {
              expect(tally[part].kept, `${part}: a change that is kept is reached`).toBeGreaterThan(0);
              expect(tally[part].refused, `${part}: a change that is refused is reached`).toBeGreaterThan(0);
            }
          }),
        ),
      run,
    );

    // Plant: count UTF-16 units with `.length`; refuse at the limit with `>=`; leave metadata out of the count; read `defaults` in place of the setting.
    it.effect.prop(
      "B2 the size limit is the setting: under a small drawn limit an entry counting the limit is kept and one byte over fails with TooBig carrying the count and the limit, and keeps nothing",
      { texture: sizeTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const drawn = sized(texture);

          expect(
            drawn.map((each) => each.bytes),
            "the sizes are one under, at and one over the limit",
          ).toEqual([texture.limit - 1, texture.limit, texture.limit + 1]);

          for (const each of drawn) {
            const answer = yield* fresh(
              Effect.gen(function* () {
                const ledger = yield* Ledger;
                const exit = yield* Effect.exit(send(ledger, each.stream, each.entryId, each.entry));

                return { exit, held: yield* take(ledger, each.stream, asRevision(0)) };
              }),
              texture.limit,
            );

            expect(answered(answer.exit), `${each.id}: ${each.bytes} bytes under a limit of ${each.limit}`).toBe(
              each.kept ? said.placed(1, 1) : said.tooBig(each.bytes, each.limit),
            );
            expect(answer.held.length, `${each.id}: ${each.kept ? "kept" : "nothing kept"}`).toBe(each.kept ? 1 : 0);
          }
        }),
      run,
    );

    // Plant: compare bodies by their JSON text (b); check the revision before the id (l); keep the newest metadata (l).
    it.effect.prop(
      "C1 a resend: the same stream, id, type and body sent again after any other appends, with other metadata, with a JSON-equal body and with a stale expectedRevision, gets the first Placed, keeps nothing new, and the entry keeps its first metadata",
      { texture: historyTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;
            const body = reusable(texture.json, texture.leaf);
            const noise = noiseMoves(texture, REQUESTS, OTHER);

            yield* send(ledger, REQUESTS, "r1", { type: "Requested", body, metadata: { first: true } });
            yield* play(ledger, noise, clock);

            const before = yield* everything(ledger, [REQUESTS, OTHER]);
            const head = before.filter((entry) => entry.stream === REQUESTS).length;
            const resends: ReadonlyArray<Sample<Json>> = [{ id: "the same body", value: body }, ...equalVariants(body)];

            const options: ReadonlyArray<
              readonly [string, { readonly expectedRevision: ReturnType<typeof asRevision> } | undefined]
            > = [
              ["no option", undefined],
              ["the right expectedRevision", { expectedRevision: asRevision(head) }],
              ["a stale expectedRevision above", { expectedRevision: asRevision(head + 1) }],
              ["a stale expectedRevision below", { expectedRevision: asRevision(0) }],
            ];

            for (const resend of resends) {
              for (const [label, option] of options) {
                const exit = yield* Effect.exit(
                  send(
                    ledger,
                    REQUESTS,
                    "r1",
                    { type: "Requested", body: resend.value, metadata: { resent: resend.id } },
                    option,
                  ),
                );

                expect(answered(exit), `${resend.id} with ${label}: the first Placed`).toBe(said.placed(1, 1));
              }
            }

            expect(
              yield* everything(ledger, [REQUESTS, OTHER]),
              "nothing new was kept, and the first entry keeps its first metadata",
            ).toEqual(before);

            expect(
              answered(yield* Effect.exit(send(ledger, REQUESTS, "next", PLAIN))),
              "the next append takes the next revision and position: the resends left no gap",
            ).toBe(said.placed(head + 1, before.length + 1));
          }),
        ),
      run,
    );

    // Plant: leave `type` out of the comparison; check the revision before the id (a conflict comes back).
    it.effect.prop(
      "C2 a reused id: the same stream and id with another body or another type fails with IdReused, also with a stale expectedRevision, and keeps nothing",
      { texture: historyTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;
            const body = reusable(texture.json, texture.leaf);
            const noise = noiseMoves(texture, REQUESTS, OTHER);

            yield* send(ledger, REQUESTS, "r1", { type: "Requested", body });
            yield* play(ledger, noise, clock);

            const before = yield* everything(ledger, [REQUESTS, OTHER]);
            const head = before.filter((entry) => entry.stream === REQUESTS).length;

            const changed = [
              {
                id: "one leaf changed deep in the body",
                entry: { type: "Requested", body: reusable(texture.json, texture.leaf + 1) },
              },
              { id: "another type", entry: { type: "Done", body } },
              {
                id: "another type and another body",
                entry: { type: "Done", body: reusable(texture.json, texture.leaf + 1) },
              },
            ];

            const options = [
              ["no option", undefined],
              ["the right expectedRevision", { expectedRevision: asRevision(head) }],
              ["a stale expectedRevision above", { expectedRevision: asRevision(head + 1) }],
              ["a stale expectedRevision below", { expectedRevision: asRevision(0) }],
            ] as const;

            for (const each of changed) {
              for (const [label, option] of options) {
                const exit = yield* Effect.exit(send(ledger, REQUESTS, "r1", each.entry, option));

                expect(answered(exit), `${each.id} with ${label}`).toBe(said.idReused);
              }
            }

            expect(yield* everything(ledger, [REQUESTS, OTHER]), "nothing was kept").toEqual(before);
          }),
        ),
      run,
    );

    // Plant: keep ids in one table for the whole log.
    it.effect.prop(
      "C3 an id per stream: the same id and body on another stream is another entry, with its own Placed",
      { texture: historyTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;
            const body = reusable(texture.json, texture.leaf);
            const noise = noiseMoves(texture, REQUESTS, OTHER);

            yield* send(ledger, REQUESTS, "r1", { type: "Requested", body });
            yield* play(ledger, noise, clock);

            const before = yield* everything(ledger, [REQUESTS, OTHER]);
            const there = before.filter((entry) => entry.stream === OTHER).length;
            const exit = yield* Effect.exit(send(ledger, OTHER, "r1", { type: "Requested", body }));

            expect(
              answered(exit),
              "another stream, another entry, at its own revision and the log's next position",
            ).toBe(said.placed(there + 1, before.length + 1));

            const here = yield* take(ledger, REQUESTS, asRevision(0));
            const elsewhere = yield* take(ledger, OTHER, asRevision(0));

            expect(
              here.filter((entry) => entry.id === "r1").length,
              "the first stream still holds its entry once",
            ).toBe(1);
            expect(elsewhere.filter((entry) => entry.id === "r1").length, "the other stream holds its own").toBe(1);
          }),
        ),
      run,
    );

    // Plant: keep when expected is at or below the head (r); take 0 as "any" (r).
    it.effect.prop(
      "K1 the expected revision: an append with expectedRevision equal to the head's revision is kept, below or above it fails with RevisionConflict carrying expected and the head now, keeps nothing and leaves no gap: the next append with that head is kept at the revision after it",
      { texture: conditionTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;
            let head = 0;
            let total = 0;
            let next = 0;

            // The stream and the log hold entries before the cases start.
            for (let at = 0; at < texture.held; at += 1) {
              yield* send(ledger, REQUESTS, `h${at}`, PLAIN);
              head += 1;
              total += 1;
            }

            for (let at = 0; at < texture.elsewhere; at += 1) {
              yield* send(ledger, OTHER, `x${at}`, PLAIN);
              total += 1;
            }

            // Two rounds: the second meets a non-empty stream whatever the first met.
            for (const round of [1, 2]) {
              const wrong: ReadonlyArray<readonly [string, number]> = [
                ["below the head", Math.max(0, head - texture.below)],
                ["above the head", head + texture.above],
                ["zero", 0],
              ];

              for (const [label, expected] of wrong) {
                if (expected === head) {
                  continue;
                }

                const exit = yield* Effect.exit(
                  send(ledger, REQUESTS, `k${next}`, PLAIN, { expectedRevision: asRevision(expected) }),
                );

                next += 1;
                expect(answered(exit), `round ${round}, ${label} (${expected}), the head is ${head}`).toBe(
                  said.conflict(expected, head),
                );
                expect(
                  (yield* take(ledger, REQUESTS, asRevision(0))).length,
                  `round ${round}, ${label}: nothing was kept`,
                ).toBe(head);
              }

              // The head as it is now is kept, at the revision after it, and so is the next with the new head: no gap.
              for (const label of ["the head", "the new head"]) {
                const exit = yield* Effect.exit(
                  send(ledger, REQUESTS, `k${next}`, PLAIN, { expectedRevision: asRevision(head) }),
                );

                next += 1;
                head += 1;
                total += 1;
                expect(answered(exit), `round ${round}, ${label}: kept at the next revision`).toBe(
                  said.placed(head, total),
                );
              }
            }
          }),
        ),
      run,
    );

    // Plant: in the memory ledger, split the modify into `Ref.get`, `Effect.yieldNow` and `Ref.set`.
    it.effect.prop(
      "K2 two callers at the same head: callers that read the same head and append at once with it as their expectedRevision keep exactly one entry, every other gets RevisionConflict with the head one above, and a read after shows the winner's entry",
      { texture: conditionTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          // On an empty stream and on one that holds entries.
          for (const held of [0, Math.max(1, texture.held)]) {
            yield* fresh(
              Effect.gen(function* () {
                const ledger = yield* Ledger;

                for (let at = 0; at < held; at += 1) {
                  yield* send(ledger, REQUESTS, `h${at}`, PLAIN);
                }

                const exits = yield* Effect.all(
                  Arr.range(1, texture.callers).map((caller) =>
                    Effect.exit(
                      send(
                        ledger,
                        REQUESTS,
                        `caller${caller}`,
                        { type: "T", body: { caller } },
                        { expectedRevision: asRevision(held) },
                      ),
                    ),
                  ),
                  { concurrency: "unbounded" },
                );

                const outcomes = exits.map(answered);

                expect(
                  outcomes.filter((outcome) => outcome === said.placed(held + 1, held + 1)),
                  `${held} held: exactly one caller is kept`,
                ).toHaveLength(1);
                expect(
                  outcomes.filter((outcome) => outcome === said.conflict(held, held + 1)),
                  `${held} held: every other caller meets the head one above`,
                ).toHaveLength(texture.callers - 1);

                const winner = outcomes.indexOf(said.placed(held + 1, held + 1)) + 1;
                const entries = yield* take(ledger, REQUESTS, asRevision(held));

                expect(
                  entries.map((entry) => entry.id),
                  `${held} held: a read after shows the winner's entry and no other`,
                ).toEqual([`caller${winner}`]);
              }),
            );
          }
        }),
      run,
    );

    // Plant: on a conflict, append again at the new head.
    it.effect.prop(
      "K3 no retry by the ledger: after a conflict the stream is unchanged, also after the clock moves an hour",
      { texture: conditionTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;

            for (let at = 0; at < texture.held + 1; at += 1) {
              yield* send(ledger, REQUESTS, `h${at}`, PLAIN);
            }

            const before = yield* everything(ledger, [REQUESTS]);
            const exit = yield* Effect.exit(send(ledger, REQUESTS, "late", PLAIN, { expectedRevision: asRevision(0) }));

            expect(answered(exit), "the head moved on").toBe(said.conflict(0, before.length));
            expect(yield* everything(ledger, [REQUESTS]), "nothing was kept at once").toEqual(before);

            yield* TestClock.adjust("1 hour");

            expect(yield* everything(ledger, [REQUESTS]), "nothing was kept an hour later").toEqual(before);
          }),
        ),
      run,
    );

    // Plant: treat `0` as "no check".
    it.effect.prop(
      "K4 an empty stream: expectedRevision 0 keeps the first entry, and another caller's 0 on the same stream then fails with RevisionConflict expected 0 and actual 1",
      { texture: conditionTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;

            // The log holds entries of other streams: the stream is empty, the log is not.
            for (let at = 0; at < texture.elsewhere; at += 1) {
              yield* send(ledger, OTHER, `x${at}`, PLAIN);
            }

            const zero = { expectedRevision: asRevision(0) };

            expect(
              answered(yield* Effect.exit(send(ledger, REQUESTS, "first", PLAIN, zero))),
              "0 keeps the first entry of an empty stream",
            ).toBe(said.placed(1, texture.elsewhere + 1));
            expect(
              answered(yield* Effect.exit(send(ledger, REQUESTS, "second", PLAIN, zero))),
              "another 0 on the same stream is a conflict with the head now",
            ).toBe(said.conflict(0, 1));
            expect(
              (yield* take(ledger, REQUESTS, asRevision(0))).map((entry) => entry.id),
              "only the first was kept",
            ).toEqual(["first"]);
          }),
        ),
      run,
    );

    // Plant: carry the body in `IdReused`; set `BadEntry`'s cause to the `SchemaError`.
    it.effect.prop(
      "X4 [secrets] refusals hold no body or metadata: for every refused flow, the exit's pretty cause, the refusal's text, its JSON, every text reachable from its own properties and its cause chain hold the secret in no form",
      { texture: secretTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const drawn = flows(texture);

          expect(
            drawn.map((flow) => flow.id),
            "the generator reaches every flow",
          ).toEqual([
            "kept",
            "resent",
            "refused as IdReused",
            "refused as TooBig",
            "refused as BadEntry for its metadata",
            "refused as RevisionConflict",
          ]);

          for (const flow of drawn) {
            const exit = yield* fresh(
              Effect.gen(function* () {
                return yield* flow.run(yield* Ledger);
              }),
              flow.limit,
            );

            expect(answerKind(exit), `${flow.id}: the answer`).toBe(flow.answer);

            if (Exit.isFailure(exit)) {
              const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

              expect(error, `${flow.id}: a refusal, not a defect`).toBeDefined();

              const texts = [
                Cause.pretty(exit.cause),
                ...Cause.prettyErrors(exit.cause).map((each) => `${each.message}\n${each.stack ?? ""}`),
                String(error),
                JSON.stringify(error),
                Inspectable.toStringUnknown(error),
                ...(error !== undefined && Predicate.isObject(error) ? reachable(error) : []),
              ];

              expect(showsAny(texts, needles(texture)), `${flow.id}: no secret in any form`).toEqual([]);
            }
          }
        }),
      run,
    );

    // Plant: give the RemoteLedger from a second state, a second build merged beside the first (m).
    it.effect.prop(
      "G1 one ledger under both keys: in one build, an entry appended through the Ledger or the RemoteLedger is read, waited for and listed through the other, with the revision and position one handle would give",
      { texture: handlesTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const handles: ReadonlyArray<Remote> = [yield* Ledger, yield* RemoteLedger];
            const streams = WRITTEN.slice(0, texture.streams);
            const heads = new Heads();

            for (const [at, move] of texture.moves.entries()) {
              const stream = Arr.getUnsafe(streams, move.stream % streams.length);
              const through = Arr.getUnsafe(handles, move.via);
              const other = Arr.getUnsafe(handles, 1 - move.via);
              const id = `g${at}`;
              const label = `append ${at} to ${stream} through the ${Arr.getUnsafe(HANDLE_NAMES, move.via)}`;
              const placed = yield* put(through, stream, id, entryFor(id, texture.leaf));

              heads.kept(stream);

              expect([placed.revision, placed.position], `${label}: the place one handle would give`).toEqual([
                heads.of(stream),
                heads.log,
              ]);
              expect(
                yield* revisionsAfter(other, stream, heads.of(stream) - 1),
                `${label}: read through the other`,
              ).toEqual([heads.of(stream)]);
              expect(
                yield* waitRaw(other, stream, heads.of(stream) - 1),
                `${label}: waited for through the other`,
              ).toBe(heads.of(stream));
              expect(yield* listRaw(other, stream), `${label}: listed through the other`).toContain(stream);
            }

            for (const stream of streams) {
              for (const [via, handle] of handles.entries()) {
                expect(
                  yield* revisionsAfter(handle, stream, 0),
                  `${stream}: the whole stream through the ${Arr.getUnsafe(HANDLE_NAMES, via)}`,
                ).toEqual(upTo(heads.of(stream)));
              }
            }

            const [first, second] = yield* Effect.forEach(handles, (handle) => listRaw(handle, ""));

            expect(sorted(first ?? []), "both handles list the same streams").toEqual(sorted(second ?? []));
          }),
        ),
      run,
    );
  });
};

/** What the transaction of each end of a step answers: it returns, dies with an `Error` thrown, or fails with the refusal thrown. */
const ENDED_AS: Record<End, string> = { returns: "ok", "throws an Error": "defect", "throws a refusal": "IdReused" };

/** A transaction sent as written past the types: a step that answers a Promise or an Effect compiles as a plain function, and the ledger must still refuse it. */
const sentPast = (
  ledger: Service,
  step: (tx: Transaction) => PromiseLike<number> | Effect.Effect<unknown>,
): Effect.Effect<number, Errors.Refusal | Errors.Failure> =>
  Effect.suspend(() => Reflect.apply(ledger.transaction, ledger, [step]));

/** The first stream the transaction laws write to. */
const FIRST = REQUESTS;

/** An append of a twin law, sent as written past the types. */
const sendOp = (ledger: Service, op: Op) => sendRaw(ledger, { stream: op.stream, id: op.entryId, entry: op.entry });

export const transactions = <E>(name: string, subject: Subject<E>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const fresh = onFresh(subject);

  describe(`${name}: the transaction laws of a Ledger`, () => {
    // Plant: let `read` take the state from before the step, so its own appends are missing (a); give `head` the log's position count (a); answer an empty stream's head
    // with the log head's position (b); look `get` up across every stream (a); take the clock with no max over the last `arrivedAt` (c); keep nothing when the step returns (M1).
    // The generator ends every step with the same calls, so each class is reached in every run and the law fails when one is not.
    it.effect.prop(
      "T2 a step sees the log and its own appends: every read, get and head inside a step answers what a model of the log holds with the step's appends so far, a head is the stream's own revision and the log's position of its newest entry and { 0, 0 } when empty, the transaction answers what the step returned, and a plain read after shows exactly the step's new entries at consecutive positions",
      { texture: stepTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          // The first run reads a log that holds entries on the streams the step reaches, the second a log that holds entries only elsewhere, so each stream it reaches is empty.
          for (const loaded of [true, false]) {
            const tally = emptyTally();

            yield* fresh(
              Effect.gen(function* () {
                const ledger = yield* Ledger;
                const log: Log = [];
                const base = 1_000_000;

                yield* clock(base);

                for (const each of heldBefore(texture, loaded)) {
                  modelAppend(log, base, each.stream, each.id, each);
                  yield* send(ledger, each.stream, each.id, { type: each.type, body: each.body });
                }

                // The clock goes forward, is held, and goes back, between transactions.
                const times = [base + texture.forward, base + texture.forward, base + texture.forward - texture.back];

                for (const [round, at] of times.entries()) {
                  yield* clock(at);

                  const inStep = new Set<string>();
                  const returned: Array<unknown> = [];

                  const answer = yield* ledger.transaction((tx) => {
                    const walked = walk(tx, log, at, texture, round, inStep);
                    returned.push(walked);

                    return walked;
                  });

                  expect(answer, `round ${round}: the transaction answers what the step returned`).toBe(returned[0]);

                  for (const each of answer.seen) {
                    expect(each.got, each.label).toEqual(each.expected);
                  }

                  addTally(tally, answer.tally);

                  for (const stream of ALL_STREAMS) {
                    expect(
                      yield* take(ledger, stream, asRevision(0)),
                      `round ${round}: a plain read of ${stream} shows the model's entries, at consecutive positions`,
                    ).toEqual(log.filter((entry) => entry.stream === stream));
                  }
                }
              }),
            );

            expect(
              Object.entries(tally)
                .filter(([, count]) => count === 0)
                .map(([kind]) => kind),
              `${loaded ? "a loaded" : "an empty"} log: every class of call was reached`,
            ).toEqual([]);
          }
        }),
      run,
    );

    // Plant: store the draft before looking at the throw (d); fail with `StorageFailed` for a thrown `Error` (d); die on a thrown refusal, in place of failing with it (d).
    it.effect.prop(
      "T3 all or nothing: a step that appends and then throws keeps none of its appends, whatever it throws, a thrown refusal fails the transaction with that refusal and anything else dies as a defect holding what was thrown, and a later plain append takes the place it would have had if the step had never run",
      { texture: abandonTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const ways = abandons(texture);

          expect(
            ways.map((way) => way.id),
            "the generator reaches every way of giving up",
          ).toHaveLength(4 + 5 + 2);

          for (const way of ways) {
            yield* fresh(
              Effect.gen(function* () {
                const ledger = yield* Ledger;

                for (let at = 0; at < texture.held; at += 1) {
                  yield* send(ledger, FIRST, `h${at}`, { type: "T", body: { at } });
                }

                yield* send(ledger, OTHER, "o0", PLAIN);

                const before = yield* everything(ledger, [FIRST, OTHER]);
                const own: Array<Errors.Refusal> = [];

                const exit = yield* Effect.exit(ledger.transaction(abandonStep(way, texture, own, FIRST, OTHER)));

                if (way.refusal) {
                  const refusal = way.own === undefined ? way.thrown : own[0];

                  expect(Schema.is(Errors.Refusal)(refusal), `${way.id}: a refusal was thrown`).toBe(true);
                  expect(
                    Exit.isFailure(exit) && !Cause.hasDies(exit.cause),
                    `${way.id}: the transaction fails and does not die`,
                  ).toBe(true);
                  expect(answered(exit), `${way.id}: it fails with that refusal`).toBe(
                    Schema.is(Errors.Refusal)(refusal) ? answered(Exit.fail(refusal)) : "no refusal",
                  );
                } else {
                  const found = Exit.isFailure(exit) ? Cause.findDefect(exit.cause) : Result.fail(undefined);

                  expect(answerKind(exit), `${way.id}: the transaction dies`).toBe("defect");
                  expect(
                    Result.isSuccess(found) ? found.success : "no defect",
                    `${way.id}: the defect holds what was thrown`,
                  ).toBe(way.thrown);
                  expect(Exit.isFailure(exit) && Cause.hasFails(exit.cause), `${way.id}: no typed failure`).toBe(false);
                }

                expect(yield* everything(ledger, [FIRST, OTHER]), `${way.id}: none of its appends was kept`).toEqual(
                  before,
                );
                expect(
                  answered(yield* Effect.exit(send(ledger, FIRST, "later", PLAIN))),
                  `${way.id}: the next append takes the place it would have had`,
                ).toBe(said.placed(texture.held + 1, texture.held + 2));
              }),
            );
          }
        }),
      run,
    );

    // Plant: skip the id check inside the step, so a bad id is kept (e); append again on a resend inside (e); throw on a refusal in place of answering it (e).
    it.effect.prop(
      "T4 inside answers as outside: each append of a transaction answers what the same append answers on a twin ledger with the same history, a Placed for a Placed and the same refusal for a refusal, and leaves the same log behind, and a refused append inside keeps nothing while the step goes on",
      { texture: twinTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const history = twinHistory(texture);
          const sizes = twinSizes(texture);
          const everyShape = twinShapes(texture);

          const groups = [
            {
              id: "(e) every bad part, each between two appends that are right",
              limit: ROOMY,
              ops: everyShape,
              from: 0,
              streams: ["s"],
              refuses: true,
              places: true,
            },
            ...sizes.map((each) => ({
              id: `(k) ${each.id}`,
              limit: each.limit,
              ops: [each.op],
              from: 0,
              streams: [String(each.op.stream)],
              refuses: each.id.startsWith("one over"),
              places: !each.id.startsWith("one over"),
            })),
            {
              id: "(l) to (p) with the history kept before the transaction",
              limit: ROOMY,
              ops: [...history.before, ...history.cases],
              from: history.before.length,
              streams: [REQUESTS, OTHER],
              refuses: true,
              places: true,
            },
            {
              id: "(l) to (p) with the history inside the transaction too",
              limit: ROOMY,
              ops: [...history.before, ...history.cases],
              from: 0,
              streams: [REQUESTS, OTHER],
              refuses: true,
              places: true,
            },
          ];

          for (const group of groups) {
            const via = (insideStep: boolean) =>
              fresh(
                Effect.gen(function* () {
                  const ledger = yield* Ledger;

                  yield* Effect.forEach(group.ops.slice(0, group.from), (op) => Effect.exit(sendOp(ledger, op)), {
                    concurrency: 1,
                  });

                  const rest = group.ops.slice(group.from);

                  const answers = insideStep
                    ? yield* ledger.transaction((tx) =>
                        rest.map((op) => {
                          const result: Result.Result<Placed, Errors.BadEntry | Errors.TooBig | Errors.IdReused> =
                            Reflect.apply(tx.append, tx, [op.stream, op.entryId, op.entry]);

                          return answered(
                            Result.isSuccess(result) ? Exit.succeed(result.success) : Exit.fail(result.failure),
                          );
                        }),
                      )
                    : (yield* Effect.forEach(rest, (op) => Effect.exit(sendOp(ledger, op)), { concurrency: 1 })).map(
                        answered,
                      );

                  return { answers, log: yield* everything(ledger, group.streams) };
                }),
                group.limit,
              );

            const inside = yield* via(true);
            const outside = yield* via(false);

            expect(inside.answers, `${group.id}: each append answers as it does outside`).toEqual(outside.answers);
            expect(inside.log, `${group.id}: the same log is left behind`).toEqual(outside.log);
            expect(
              inside.answers.some((each) => !each.startsWith("placed")),
              `${group.id}: a refusal was among them, or none was to be`,
            ).toBe(group.refuses);
            expect(
              inside.answers.some((each) => each.startsWith("placed")),
              `${group.id}: a Placed was among them, or none was to be`,
            ).toBe(group.places);
          }
        }),
      run,
    );

    // Plant: leave the handle open after the step (f); keep an async step's draft as it stood when the step returned (g); delete the `Promise` guard (g); drop the rejection handler on the Promise a step answered (g); give it a handler that throws again (g); call a thenable's `then` outside a `try` (g); read a thenable's `then` outside a `try` (g); delete the `Effect` guard (g).
    it.effect.prop(
      "T5 a step is synchronous and its handle ends with it: each call of a handle kept past its step throws an Error naming the call and adds nothing, and a step that answers a Promise or an Effect dies with a defect saying a step is synchronous, keeping none of its appends, those made before its await included",
      { texture: lateTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          // (f) a handle called after the step returned, after it threw an Error, and after it threw a refusal.
          for (const end of ENDS) {
            yield* fresh(
              Effect.gen(function* () {
                const ledger = yield* Ledger;
                const handles: Array<Transaction> = [];

                yield* send(ledger, FIRST, "h0", PLAIN);

                const exit = yield* Effect.exit(ledger.transaction(endStep(end, texture, FIRST, handles)));

                expect(answerKind(exit), `${end}: the transaction ended as the step did`).toBe(ENDED_AS[end]);

                const after = yield* take(ledger, FIRST, asRevision(0));
                const handle = handles[0];

                expect(handle, `${end}: the step ran`).toBeDefined();

                if (handle !== undefined) {
                  const late = {
                    read: () => handle.read(FIRST, asRevision(0)),
                    get: () => handle.get(FIRST, asId("h0")),
                    head: () => handle.head(FIRST),
                    append: () => handle.append(FIRST, asId("late"), PLAIN),
                  };

                  for (const call of LATE_CALLS) {
                    const outcome = attempt(() => late[call]());
                    const thrown = outcome.threw ? outcome.value : undefined;

                    expect(thrown, `${end}: a late ${call} throws an Error`).toBeInstanceOf(Error);
                    expect(
                      thrown instanceof Error ? thrown.message : "",
                      `${end}: the Error names the call ${call}`,
                    ).toContain(call);
                  }
                }

                expect(yield* take(ledger, FIRST, asRevision(0)), `${end}: a late call added nothing`).toEqual(after);
              }),
            );
          }

          // (g) a step that answers a Promise, appending before and after its await, and one that answers an Effect that would append.
          yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;
              const later: Array<Outcome> = [];
              const done: Array<PromiseLike<void>> = [];

              yield* send(ledger, FIRST, "h0", PLAIN);

              const before = yield* take(ledger, FIRST, asRevision(0));

              // The async step's own continuation runs before the law looks: its late append is waited on, and then one turn more, for the process to report a
              // rejection no one handled.
              const { answer: exit, unhandled } = yield* unhandledDuring(
                Effect.exit(sentPast(ledger, asyncStep(texture, FIRST, later, done))).pipe(
                  Effect.tap(() =>
                    Effect.forEach(
                      done,
                      (each) =>
                        // oxlint-disable-next-line fabrika/no-promises -- edge: waits on the signal that the late append was made, which never rejects.
                        Effect.tryPromise({
                          try: () => each,
                          catch: (cause) => new Errors.Unreachable({ cause: Redacted.make(cause) }),
                        }),
                      { concurrency: 1 },
                    ).pipe(Effect.orDie),
                  ),
                ),
              );

              expect(answerKind(exit), "an async step: the transaction dies").toBe("defect");
              expect(defectText(exit), "an async step: the defect says a step is synchronous").toMatch(/synchronous/iu);
              expect(yield* take(ledger, FIRST, asRevision(0)), "an async step keeps none of its appends").toEqual(
                before,
              );
              expect(
                later.map((outcome) => outcome.threw),
                "an async step's append after its await met a closed handle",
              ).toEqual([true]);
              // Its promise rejects with that throw, so the ledger must handle it, and its handler must not reject again, or the process dies of an unhandled rejection.
              expect(unhandled, "no rejection of the async step's promise went unhandled").toBe(0);

              // A thenable whose then throws: the ledger dies saying a step is synchronous, not with what then threw, and the span says it was a defect.
              const watch = yield* watching;

              const thenThrows = yield* Effect.exit(sentPast(ledger, throwingThenStep(texture, FIRST))).pipe(
                Effect.withTracer(watch.tracer),
              );

              expect(answerKind(thenThrows), "a thenable whose then throws: the transaction dies").toBe("defect");
              expect(
                defectText(thenThrows),
                "a thenable whose then throws: the defect says a step is synchronous",
              ).toMatch(/synchronous/iu);
              expect(yield* take(ledger, FIRST, asRevision(0)), "a thenable whose then throws keeps nothing").toEqual(
                before,
              );
              expect(
                watch.spans.filter((span) => span.name === "ledger.transaction").map(ledgerAttributes),
                "a thenable whose then throws: its span has error.type _OTHER",
              ).toStrictEqual([{ ...TRANSACTION, "error.type": "_OTHER" }]);

              // A thenable whose then is a getter that throws: looking for a then throws, and the ledger still dies saying a step is synchronous, with the span saying a defect.
              const getterWatch = yield* watching;

              const getterThrows = yield* Effect.exit(
                Effect.suspend(() => Reflect.apply(ledger.transaction, ledger, [getterThenStep(texture, FIRST)])),
              ).pipe(Effect.withTracer(getterWatch.tracer));

              expect(answerKind(getterThrows), "a then getter that throws: the transaction dies").toBe("defect");
              expect(
                defectText(getterThrows),
                "a then getter that throws: the defect says a step is synchronous",
              ).toMatch(/synchronous/iu);
              expect(yield* take(ledger, FIRST, asRevision(0)), "a then getter that throws keeps nothing").toEqual(
                before,
              );
              expect(
                getterWatch.spans.filter((span) => span.name === "ledger.transaction").map(ledgerAttributes),
                "a then getter that throws: its span has error.type _OTHER",
              ).toStrictEqual([{ ...TRANSACTION, "error.type": "_OTHER" }]);

              const answersEffect = yield* Effect.exit(sentPast(ledger, effectStep(FIRST)));

              expect(answerKind(answersEffect), "a step that answers an Effect: the transaction dies").toBe("defect");
              expect(defectText(answersEffect), "an Effect step: the defect says a step is synchronous").toMatch(
                /synchronous/iu,
              );
              expect(yield* take(ledger, FIRST, asRevision(0)), "an Effect step keeps nothing").toEqual(before);
            }),
          );
        }),
      run,
    );

    // Plant: clamp a bad `after` to 0 (h); delete the `after` guard (h); treat an empty `types` as every type (h); delete the `types` guard that reads each item (h); throw on a
    // stream name the checks refuse in `head` (h); write a bad `after` or `types` into the Error with `String` (h); drop the name check before the map's lookup (h);
    // read `options.types` with no guard around the read (h); drop the id check before the map's lookup in `get` (h); check a list of types with no guard around the check (h).
    it.effect.prop(
      "T6 a read's guards inside a step: a call with a bad after, types or options throws an Error naming it, so the transaction dies naming it and keeps nothing, and a stream name or id the checks refuse reads nothing, get answers none and head { 0, 0 }, with no change to a later read",
      { texture: guardTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const refused = refusedCalls(texture);

          const bad = [
            ...BAD_AFTERS.map((value, at) => ({
              id: `an after through a cast, ${at}: ${Inspectable.toStringUnknown(value)}`,
              part: "after",
              args: [FIRST, value],
            })),
            ...REFUSED_TYPES.map(([id, value]) => ({
              id: `types as ${id}`,
              part: "types",
              args: [FIRST, 0, { types: value }],
            })),
            { id: "options whose every read throws", part: "options", args: [FIRST, 0, sprung] },
          ];

          const badRead = (tx: Transaction, args: ReadonlyArray<unknown>): ReadonlyArray<Entry> =>
            Reflect.apply(tx.read, tx, args);

          for (const each of bad) {
            yield* fresh(
              Effect.gen(function* () {
                const ledger = yield* Ledger;

                yield* send(ledger, FIRST, "h0", { type: "T", body: { leaf: texture.leaf } });

                const before = yield* take(ledger, FIRST, asRevision(0));

                // The step meets the bad call, keeps going and reads again: the bad call changed nothing.
                const caught = yield* ledger.transaction((tx) => {
                  const first = tx.read(FIRST, asRevision(0));
                  const thrown = attempt(() => badRead(tx, each.args));

                  return { first, thrown, again: tx.read(FIRST, asRevision(0)) };
                });

                const message =
                  caught.thrown.threw && caught.thrown.value instanceof Error ? caught.thrown.value.message : undefined;

                expect(message, `${each.id}: the call throws an Error`).toBeDefined();
                expect(message, `${each.id}: the Error names ${each.part}`).toContain(each.part);
                expect(caught.again, `${each.id}: a later read is the same`).toEqual(caught.first);

                // The step lets it through: the transaction dies naming the part, and the append before it is not kept.
                const exit = yield* Effect.exit(
                  ledger.transaction((tx) => {
                    tx.append(FIRST, asId("g1"), PLAIN);

                    return badRead(tx, each.args);
                  }),
                );

                expect(answerKind(exit), `${each.id}: the transaction dies`).toBe("defect");
                expect(defectText(exit), `${each.id}: the defect names ${each.part}`).toContain(each.part);
                expect(yield* take(ledger, FIRST, asRevision(0)), `${each.id}: nothing was kept`).toEqual(before);
              }),
            );
          }

          // A stream name or an id the append's checks refuse reads nothing: a read gives none, a get none and a head { 0, 0 }, and nothing is thrown.
          yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;

              yield* send(ledger, FIRST, "h0", { type: "T", body: { leaf: texture.leaf } });

              const answer = yield* ledger.transaction((tx) => {
                const first = tx.read(FIRST, asRevision(0));

                const asked = (call: "read" | "get" | "head", args: ReadonlyArray<unknown>) =>
                  attempt(() => Reflect.apply(tx[call], tx, args));

                return {
                  first,
                  streams: refused.streams.map((each) => ({
                    id: each.id,
                    read: asked("read", [each.value, 0]),
                    get: asked("get", [each.value, asId("h0")]),
                    head: asked("head", [each.value]),
                  })),
                  ids: refused.ids.map((each) => ({ id: each.id, get: asked("get", [FIRST, each.value]) })),
                  again: tx.read(FIRST, asRevision(0)),
                };
              });

              expect(answer.streams.length, "the generator reaches every stream class").toBeGreaterThan(0);
              expect(answer.ids.length, "the generator reaches every id class").toBeGreaterThan(0);

              for (const each of answer.streams) {
                expect(each.read, `a read of ${each.id}: nothing`).toEqual({ threw: false, value: [] });
                expect(each.get, `a get under ${each.id}: none`).toEqual({ threw: false, value: Option.none() });
                expect(each.head, `a head of ${each.id}: { 0, 0 }`).toEqual({
                  threw: false,
                  value: { revision: 0, position: 0 },
                });
              }

              for (const each of answer.ids) {
                expect(each.get, `a get of ${each.id}: none`).toEqual({ threw: false, value: Option.none() });
              }

              expect(answer.again, "a later read is the same").toEqual(answer.first);
            }),
          );
        }),
      run,
    );

    // Plant: in the memory ledger, run the step on `Ref.get`, then `Effect.yieldNow`, then `Ref.set` (i).
    it.effect.prop(
      "T7 two callers found one stream: of callers that each append to a stream only if its head revision is 0, on an empty stream exactly one entry is kept and every other caller's step saw it, on a stream that holds entries none is kept, and a read after shows the winner's entry and no other",
      { texture: conditionTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          // On an empty stream and on one that holds entries.
          for (const held of [0, Math.max(1, texture.held)]) {
            yield* fresh(
              Effect.gen(function* () {
                const ledger = yield* Ledger;

                for (let at = 0; at < held; at += 1) {
                  yield* send(ledger, REQUESTS, `h${at}`, PLAIN);
                }

                const callers = Arr.range(1, texture.callers);

                const answers = yield* Effect.all(
                  callers.map((caller) =>
                    ledger.transaction((tx) => {
                      const head = tx.head(REQUESTS);

                      const sawWinners = callers.filter((other) =>
                        Option.isSome(tx.get(REQUESTS, asId(`founder${other}`))),
                      );

                      if (head.revision === 0) {
                        tx.append(REQUESTS, asId(`founder${caller}`), { type: "Founded", body: { caller } });
                      }

                      return { caller, founded: head.revision === 0, head, sawWinners };
                    }),
                  ),
                  { concurrency: "unbounded" },
                );

                const founders = answers.filter((answer) => answer.founded);
                const entries = yield* take(ledger, REQUESTS, asRevision(held));

                if (held === 0) {
                  expect(founders, "an empty stream: exactly one caller founds it").toHaveLength(1);

                  for (const other of answers.filter((answer) => !answer.founded)) {
                    expect(other.head.revision, `caller ${other.caller} saw the stream founded`).toBe(1);
                    expect(other.sawWinners, `caller ${other.caller} saw the winner's entry by its id`).toEqual(
                      founders.map((winner) => winner.caller),
                    );
                  }

                  expect(
                    entries.map((entry) => entry.id),
                    "a read after shows the winner's entry and no other",
                  ).toEqual(founders.map((winner) => `founder${winner.caller}`));
                } else {
                  expect(founders, `${held} held: no caller founds it`).toHaveLength(0);
                  expect(entries, `${held} held: nothing was kept`).toEqual([]);

                  for (const other of answers) {
                    expect(other.head.revision, `${held} held: every caller saw the head`).toBe(held);
                  }
                }
              }),
            );
          }
        }),
      run,
    );

    // Plant: delete the guard that a plain `append` meets while a step runs (j); delete the guard that a `transaction` meets (j); let the outer transaction keep its draft
    // after the ledger was called inside its step (j).
    it.effect.prop(
      "T10 a step may not call the ledger: a plain append or transaction of the same ledger, run while a step runs, dies with a defect saying a step may not call the ledger and keeps nothing, and the transaction around it dies keeping nothing too, whether the step reads the inner exit or lets it throw",
      { texture: reentryTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          for (const call of REENTRIES) {
            for (const way of REENTRY_WAYS) {
              yield* fresh(
                Effect.gen(function* () {
                  const ledger = yield* Ledger;
                  const inner: Array<Outcome> = [];

                  for (let at = 0; at < texture.held; at += 1) {
                    yield* send(ledger, FIRST, `h${at}`, PLAIN);
                  }

                  const before = yield* take(ledger, FIRST, asRevision(0));
                  const watch = yield* watching;

                  const exit = yield* Effect.exit(
                    ledger.transaction(reentryStep(ledger, call, way, texture, FIRST, inner)),
                  ).pipe(Effect.withTracer(watch.tracer));

                  const id = `${call}, the step ${way}`;
                  const met = inner[0];

                  expect(inner, `${id}: the step made its inner call once`).toHaveLength(1);

                  if (met !== undefined && way === "reads the exit" && Exit.isExit(met.value)) {
                    expect(answerKind(met.value), `${id}: the inner call dies`).toBe("defect");
                    expect(
                      defectText(met.value),
                      `${id}: the inner defect says a step may not call the ledger`,
                    ).toMatch(/may not call the ledger/iu);
                  } else {
                    expect(met?.threw, `${id}: the inner call threw, or answered an exit`).toBe(true);
                  }

                  expect(answerKind(exit), `${id}: the transaction dies`).toBe("defect");

                  if (way === "reads the exit") {
                    expect(defectText(exit), `${id}: the defect says a step may not call the ledger`).toMatch(
                      /may not call the ledger/iu,
                    );
                  }

                  expect(yield* take(ledger, FIRST, asRevision(0)), `${id}: nothing was kept`).toEqual(before);
                  expect(
                    watch.spans.filter((span) => span.name === "ledger.transaction").map(ledgerAttributes),
                    `${id}: the transaction's span has error.type _OTHER`,
                  ).toStrictEqual([{ ...TRANSACTION, "error.type": "_OTHER" }]);

                  // The ledger is whole after it: a plain append takes the next place.
                  expect(
                    answered(yield* Effect.exit(send(ledger, FIRST, "later", PLAIN))),
                    `${id}: a later append`,
                  ).toBe(said.placed(texture.held + 1, texture.held + 1));
                }),
              );
            }
          }
        }),
      run,
    );

    // Plant: publish the draft after each tx.append, so a step that throws wakes the wait with a revision its read never holds (n).
    it.effect.prop(
      "T12 a transaction wakes a wait only once it keeps: a step that appends to the waited stream and returns answers the wait with a revision past after and at most the head, which its read holds; a step that appends and then throws a refusal or an Error, and a step that appends only elsewhere, answer no wait",
      { texture: waitTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* Ledger;
            const remote = yield* RemoteLedger;
            const heads = yield* playMoves(remote, historyMoves(texture), texture.leaf);
            const head = heads.of(WAITED);
            const fiber = yield* Effect.forkChild(waitAndRead(remote, WAITED, head));

            yield* letOthersRun;

            expect(ended(fiber), "the wait is open").toBe("running");

            const elsewhere = Arr.getUnsafe(ELSEWHERE, 0);

            const unwaking: ReadonlyArray<{
              readonly id: string;
              readonly answer: string;
              readonly step: Step<number>;
            }> = [
              {
                id: "(n) a step that appends only elsewhere and returns",
                answer: "ok",
                step: (tx) => {
                  tx.append(elsewhere, asId("t-elsewhere"), entryFor("t-elsewhere", texture.leaf));
                  tx.append(Arr.getUnsafe(NEAR, 1), asId("t-near"), entryFor("t-near", texture.leaf));

                  return 1;
                },
              },
              {
                id: "(n) a step that appends to the waited stream and then throws a refusal",
                answer: "IdReused",
                step: (tx) => {
                  tx.append(WAITED, asId("t-refused"), entryFor("t-refused", texture.leaf));

                  throw new Errors.IdReused({});
                },
              },
              {
                id: "(n) a step that appends to the waited stream and then throws an Error",
                answer: "defect",
                step: (tx) => {
                  tx.append(WAITED, asId("t-thrown"), entryFor("t-thrown", texture.leaf));

                  throw new Error("a step that gives up");
                },
              },
            ];

            // The three in a drawn order.
            const order = [...unwaking.slice(texture.beyond % 3), ...unwaking.slice(0, texture.beyond % 3)];

            for (const each of order) {
              expect(answerKind(yield* Effect.exit(ledger.transaction(each.step))), `${each.id}: its answer`).toBe(
                each.answer,
              );

              yield* letOthersRun;

              expect(ended(fiber), `${each.id}: the wait has not answered`).toBe("running");
            }

            const kept = yield* ledger.transaction((tx) => {
              for (const at of upTo(texture.beyond)) {
                tx.append(WAITED, asId(`t-kept-${at}`), entryFor(`t-kept-${at}`, texture.leaf));
                tx.append(elsewhere, asId(`t-also-${at}`), entryFor(`t-also-${at}`, texture.leaf));
              }

              return texture.beyond;
            });

            const answer = yield* Fiber.join(fiber);

            expect(
              answer.revision > head && answer.revision <= head + kept,
              `(n) the step that keeps: answered ${answer.revision}, past ${head} and at most ${head + kept}`,
            ).toBe(true);
            expect(answer.read, "(n) the waiter's own read right after the answer holds it").toContain(answer.revision);
          }),
          WAIT_LIMIT,
        ),
      run,
    );
  });
};

/** What the span laws draw once: where to write, what type, a leaf, a limit and a word. */
const spanTexture = Arbitrary.all({
  stream: between(0, 4),
  type: between(0, 3),
  leaf: between(0, 1_000_000),
  limit: between(200, 600),
  word: textBetween(NAME_CHARS, 1, 20),
});

/** A getter that answers `first` the first time it is read and `later` every time after. */
const changing = <A>(first: A, later: A): (() => A) => {
  const reads = { count: 0 };

  return () => {
    reads.count += 1;

    return reads.count === 1 ? first : later;
  };
};

/** One append of the append span law: what is sent, and the answer and the span attributes it must give. */
interface Spec {
  readonly id: string;
  readonly stream: string;
  readonly entryId: string;
  /** The entry sent. An object with a `type` is the one `typeTwice` changes. */
  readonly entry: { readonly type: string; readonly body: unknown; readonly metadata?: unknown } | null;
  /** The `expectedRevision` sent, when one is. */
  readonly expected?: number;
  /** Whether the check gets as far as reading `expectedRevision` (its step 7), and so reads it once. */
  readonly reads: boolean;
  /** The options as the probe made them; the options of `expected` when it is not there. */
  readonly options?: unknown;
  readonly outcome: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}

const sendSpec = (ledger: Service, call: Spec) =>
  sendRaw(ledger, {
    stream: call.stream,
    id: call.entryId,
    entry: call.entry,
    options: call.options ?? (call.expected === undefined ? undefined : { expectedRevision: call.expected }),
  });

/** The same append with a type that is another text each time it is read: the check reads it once, and a span that reads it again says the other. */
const typeTwice = (call: Spec): Spec =>
  call.entry === null
    ? call
    : {
        ...call,
        id: `${call.id}, with a type that changes each time it is read`,
        entry: Object.defineProperty({ ...call.entry }, "type", {
          enumerable: true,
          get: changing(call.entry.type, `${call.entry.type}-again`),
        }),
      };

/** What an `expectedRevision` that no check reads answers the first time it is read: a number that no span may hold, so a read by the span shows. */
const STRAY = 98;

/** The same append with an `expectedRevision` that is another number each time it is read: it answers what the call sent first, so a refusal before step 7 reads none. */
const expectedTwice = (call: Spec): Spec => ({
  ...call,
  id: `${call.id}, with an expectedRevision that changes each time it is read`,
  options: Object.defineProperty({}, "expectedRevision", {
    enumerable: true,
    get: changing(call.reads ? call.expected : STRAY, 99),
  }),
});

/** Each way an append's parts are read twice, for an append that is refused or resent. */
const readTwice = (call: Spec): ReadonlyArray<Spec> =>
  call.entry === null ? [expectedTwice(call)] : [typeTwice(call), expectedTwice(call)];

/** What an append's span holds before the entry has been checked at all. */
const APPEND = {
  "messaging.system.name": "kalfa.ledger",
  "messaging.operation.name": "append",
  "messaging.operation.type": "send",
} as const;

/** What a transaction's span holds from the start: it has no operation type, since none of the messaging types fits a transaction. */
const TRANSACTION = {
  "messaging.system.name": "kalfa.ledger",
  "messaging.operation.name": "transaction",
} as const;

/** What a read's span holds from the start. */
const READ = {
  "messaging.system.name": "kalfa.ledger",
  "messaging.operation.name": "read",
  "messaging.operation.type": "receive",
} as const;

/** What a wait's span holds from the start: it has no operation type, since a wait answers a revision and no message. */
const WAIT = {
  "messaging.system.name": "kalfa.ledger",
  "messaging.operation.name": "wait",
} as const;

/** What a list's span holds from the start: it has no operation type, since a list of names is no messaging operation. */
const STREAMS_START = {
  "messaging.system.name": "kalfa.ledger",
  "messaging.operation.name": "streams",
} as const;

export const spans = <E>(name: string, subject: Subject<E>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const fresh = onFresh(subject);

  describe(`${name}: the span and log laws of a Ledger`, () => {
    // Plant: check the shape before entering the span (e); drop `kalfa.ledger.expected_revision` (r); write `messaging.system`; name the span `ledger.write`.
    it.effect.prop(
      "S1 the append span: each append ends exactly one span named ledger.append, also when refused, with the attributes of its answer and no other kalfa.ledger or messaging key, and a refusal's span ends failed with that refusal",
      { texture: spanTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const stream = Arr.getUnsafe(STREAMS, texture.stream);
          const type = Arr.getUnsafe(TYPES, texture.type);
          const entry = { type, body: { leaf: texture.leaf } };
          const other = { type, body: { leaf: texture.leaf + 1 } };
          const big = { type, body: { big: "x".repeat(texture.limit) } };

          const counted = (id: string, value: SentEntry) => countBytes(stream, id, value.type, value.body, {});

          const checked = (id: string, value: SentEntry) => ({
            ...APPEND,
            "messaging.destination.name": stream,
            "messaging.message.id": id,
            "kalfa.ledger.type": value.type,
            "kalfa.ledger.bytes": counted(id, value),
          });

          const placed = (revision: number, position: number, answer: string) => ({
            "kalfa.ledger.answer": answer,
            "kalfa.ledger.revision": revision,
            "kalfa.ledger.position": position,
          });

          const spec = (
            id: string,
            call: Pick<Spec, "entryId" | "entry" | "expected" | "reads">,
            outcome: string,
            attributes: Readonly<Record<string, unknown>>,
            at: string = stream,
          ): Spec => ({ id, stream: at, outcome, attributes, ...call });

          // What an append that goes on past the checks of a refused part still says: the refusals' attributes, and the stream and id it read right.
          const named = (id: string) => ({
            ...APPEND,
            "messaging.destination.name": stream,
            "messaging.message.id": id,
          });

          const refusals: ReadonlyArray<Spec> = [
            spec(
              "resent, with a stale expectedRevision",
              { entryId: "s1", entry, expected: 0, reads: true },
              said.placed(1, 1),
              { ...checked("s1", entry), "kalfa.ledger.expected_revision": 0, ...placed(1, 1, "resent") },
            ),
            spec("IdReused", { entryId: "s1", entry: other, reads: true }, said.idReused, {
              ...checked("s1", other),
              "error.type": "IdReused",
            }),
            spec("RevisionConflict", { entryId: "s3", entry, expected: 0, reads: true }, said.conflict(0, 2), {
              ...checked("s3", entry),
              "kalfa.ledger.expected_revision": 0,
              "error.type": "RevisionConflict",
              "kalfa.ledger.actual_revision": 2,
            }),
            // The span carries the bytes the refusal carries.
            spec("TooBig", { entryId: "s4", entry: big, reads: true }, said.tooBig(counted("s4", big), texture.limit), {
              ...checked("s4", big),
              "error.type": "TooBig",
              "kalfa.ledger.limit": texture.limit,
            }),
            // The expected revision passed its check before the size did not, so the span holds it.
            spec(
              "TooBig with an expectedRevision",
              { entryId: "s4b", entry: big, expected: 7, reads: true },
              said.tooBig(counted("s4b", big), texture.limit),
              {
                ...checked("s4b", big),
                "kalfa.ledger.expected_revision": 7,
                "error.type": "TooBig",
                "kalfa.ledger.limit": texture.limit,
              },
            ),
            spec(
              "BadEntry for the stream",
              { entryId: "s5", entry, reads: false },
              said.badEntry("stream"),
              { ...APPEND, "error.type": "BadEntry" },
              "",
            ),
            spec("BadEntry for the id", { entryId: "", entry, reads: false }, said.badEntry("id"), {
              ...APPEND,
              "messaging.destination.name": stream,
              "error.type": "BadEntry",
            }),
            spec("BadEntry for the entry", { entryId: "s6", entry: null, reads: false }, said.badEntry("entry"), {
              ...named("s6"),
              "error.type": "BadEntry",
            }),
            spec(
              "BadEntry for the type",
              { entryId: "s7", entry: { type: "", body: {} }, reads: false },
              said.badEntry("type"),
              { ...named("s7"), "error.type": "BadEntry" },
            ),
            spec(
              "BadEntry for the body",
              { entryId: "s8", entry: { type, body: Number.NaN }, reads: false },
              said.badEntry("body"),
              { ...named("s8"), "kalfa.ledger.type": type, "error.type": "BadEntry" },
            ),
            spec(
              "BadEntry for the metadata",
              { entryId: "s9", entry: { type, body: {}, metadata: null }, reads: false },
              said.badEntry("metadata"),
              { ...named("s9"), "kalfa.ledger.type": type, "error.type": "BadEntry" },
            ),
            spec(
              "BadEntry for the expectedRevision",
              { entryId: "s10", entry, expected: -1, reads: true },
              said.badEntry("expectedRevision"),
              { ...named("s10"), "kalfa.ledger.type": type, "error.type": "BadEntry" },
            ),
          ];

          // Each refusal and each resend is sent again with a type that is another text each time it is read, and again with an expectedRevision that is another
          // number each time it is read: the span says what the check read, whatever answer or refusal it ends with.
          const probed = refusals.flatMap(readTwice);

          const calls: ReadonlyArray<Spec> = [
            spec("kept", { entryId: "s1", entry, reads: true }, said.placed(1, 1), {
              ...checked("s1", entry),
              ...placed(1, 1, "placed"),
            }),
            spec(
              "kept with an expectedRevision",
              { entryId: "s2", entry: other, expected: 1, reads: true },
              said.placed(2, 2),
              { ...checked("s2", other), "kalfa.ledger.expected_revision": 1, ...placed(2, 2, "placed") },
            ),
            ...refusals,
            ...probed,
            typeTwice(
              spec("kept", { entryId: "s11", entry, reads: true }, said.placed(3, 3), {
                ...checked("s11", entry),
                ...placed(3, 3, "placed"),
              }),
            ),
            expectedTwice(
              spec("kept", { entryId: "s12", entry, expected: 3, reads: true }, said.placed(4, 4), {
                ...checked("s12", entry),
                "kalfa.ledger.expected_revision": 3,
                ...placed(4, 4, "placed"),
              }),
            ),
          ];

          const watch = yield* watching;

          const outcomes = yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;

              return yield* Effect.forEach(calls, (call) => Effect.exit(sendSpec(ledger, call)), { concurrency: 1 });
            }),
            texture.limit,
          ).pipe(Effect.withTracer(watch.tracer));

          const appended = watch.spans.filter((span) => span.name === "ledger.append");

          expect(appended.length, "each append ends exactly one span named ledger.append").toBe(calls.length);

          for (const [at, call] of calls.entries()) {
            const span = Arr.getUnsafe(appended, at);

            expect(answered(Arr.getUnsafe(outcomes, at)), `${call.id}: the answer`).toBe(call.outcome);
            expect(span.status._tag, `${call.id}: the span ended`).toBe("Ended");

            expect(
              ledgerAttributes(span),
              `${call.id}: the attributes of its answer, and no other kalfa.ledger or messaging key`,
            ).toStrictEqual(call.attributes);

            const failure = failedWith(span);

            if (call.id.startsWith("kept") || call.id.startsWith("resent")) {
              expect(Option.isNone(failure), `${call.id}: the span did not fail`).toBe(true);
            } else {
              expect(
                Option.map(failure, (error) => answered(Exit.fail(error))),
                `${call.id}: the span ends failed with the refusal`,
              ).toEqual(Option.some(call.outcome));
            }
          }
        }),
      run,
    );

    // Plant: count the stream's entries, not the ones given (p); leave `error.type` off the failed read (v).
    it.effect.prop(
      "S2 the read span: each read run to its end ends exactly one span named ledger.read, with the stream, after, the types when given and the count of entries given, and an EmptyTypes read's span ends failed with error.type",
      { texture: readTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const moves = drawnMoves(texture.run);
          const expected = kept(moves);
          const watch = yield* watching;

          const typeLists: ReadonlyArray<Arr.NonEmptyReadonlyArray<string> | undefined> = [
            undefined,
            [Arr.getUnsafe(TYPES, 0)],
            [Arr.getUnsafe(TYPES, 1), Arr.getUnsafe(TYPES, 2)],
          ];

          const reads: Array<{
            readonly stream: string;
            readonly after: number;
            readonly types: Arr.NonEmptyReadonlyArray<string> | undefined;
          }> = [];

          for (const stream of streamsWritten(moves)) {
            const head = inStream(expected, stream).length;

            for (const after of [0, Math.floor(head / 2), head + 1]) {
              for (const types of typeLists) {
                reads.push({ stream, after, types });
              }
            }
          }

          const answers = yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;
              yield* play(ledger, moves, clock);

              const given = yield* Effect.forEach(
                reads,
                (each) =>
                  take(
                    ledger,
                    each.stream,
                    asRevision(each.after),
                    each.types === undefined ? undefined : { types: each.types },
                  ),
                { concurrency: 1 },
              );

              const empty = yield* Effect.exit(take(ledger, Arr.getUnsafe(STREAMS, 0), asRevision(0), { types: [] }));

              // (u) Streams no append would take, of every class of (e): nothing to read, and a span with no destination.
              const refusedReads = yield* Effect.forEach(
                refusedStreams(texture.shape),
                (each) => Effect.exit(takeRaw(ledger, { stream: each.value, after: 0 })),
                { concurrency: 1 },
              );

              return { given, empty, refusedReads };
            }),
          ).pipe(Effect.withTracer(watch.tracer));

          const read = watch.spans.filter((span) => span.name === "ledger.read");

          expect(read.length, "each read ends exactly one span named ledger.read").toBe(
            reads.length + 1 + refusedStreams(texture.shape).length,
          );

          for (const [at, each] of reads.entries()) {
            const span = Arr.getUnsafe(read, at);
            const { "kalfa.ledger.types": typesGiven, ...attributes } = ledgerAttributes(span);
            const label = `${each.stream} after ${each.after} types ${JSON.stringify(each.types)}`;

            expect(span.status._tag, `${label}: the span ended`).toBe("Ended");
            expect(Option.isNone(failedWith(span)), `${label}: the span did not fail`).toBe(true);
            expect(
              attributes,
              `${label}: the attributes of its answer, and no other kalfa.ledger or messaging key`,
            ).toStrictEqual({
              ...READ,
              "messaging.destination.name": each.stream,
              "kalfa.ledger.after": each.after,
              "messaging.batch.message_count": wanted(expected, each.stream, each.after, each.types).length,
            });

            if (each.types === undefined) {
              expect(typesGiven, `${label}: no types given, no attribute`).toBeUndefined();
            } else {
              const text = Inspectable.toStringUnknown(typesGiven);

              expect(
                each.types.every((type) => text.includes(type)),
                `${label}: the types given are in the attribute`,
              ).toBe(true);
            }
          }

          const failed = Arr.getUnsafe(read, reads.length);
          const { "kalfa.ledger.types": _, ...attributes } = ledgerAttributes(failed);

          expect(answerKind(answers.empty), "an empty list of types fails the read").toBe("EmptyTypes");
          expect(attributes, "the failed read's span says why and holds no count").toStrictEqual({
            ...READ,
            "messaging.destination.name": Arr.getUnsafe(STREAMS, 0),
            "kalfa.ledger.after": 0,
            "error.type": "EmptyTypes",
          });
          expect(
            Option.map(failedWith(failed), (error) => (Schema.is(EmptyTypes)(error) ? "EmptyTypes" : "another error")),
            "the span ends failed with EmptyTypes",
          ).toEqual(Option.some("EmptyTypes"));

          // (u) A stream name no append would take reads nothing, and its span names no destination.
          for (const [at, refused] of refusedStreams(texture.shape).entries()) {
            const span = Arr.getUnsafe(read, reads.length + 1 + at);
            const label = `a read of ${refused.id}`;

            expect(answerKind(Arr.getUnsafe(answers.refusedReads, at)), `${label}: reads nothing`).toBe("ok");
            expect(ledgerAttributes(span), `${label}: the span has no destination`).toStrictEqual({
              ...READ,
              "kalfa.ledger.after": 0,
              "messaging.batch.message_count": 0,
            });
          }
        }),
      run,
    );

    // Plant: turn tracing on again inside `append` with `Effect.withTracerEnabled(true)`; and inside `transaction` (n); and only where a transaction fails with a thrown refusal (n).
    it.effect.prop(
      "S3 the tracer off: appends, reads and transactions under Effect.withTracerEnabled(false) leave the tracer held in memory empty, while the same calls with it on make spans, for a transaction of each ending (n)",
      { texture: interleaving, outcome: outcomeTexture },
      ({ texture, outcome }) =>
        Effect.gen(function* () {
          const moves = drawnMoves(texture);
          const drawn = endings(outcome);

          expect(
            drawn.map((each) => each.id),
            "the generator reaches every ending",
          ).toHaveLength(1 + 5 + 1);

          const scenarios = drawn.flatMap((ending) => [0, 1, outcome.many].map((keeps) => ({ ending, keeps })));

          const program = fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;
              yield* play(ledger, moves, clock);
              yield* Effect.forEach(streamsWritten(moves), (stream) => take(ledger, stream, asRevision(0)), {
                concurrency: 1,
              });

              // A transaction that returns, one that throws each refusal and one that dies each make a span of their own, keeping none, one and many.
              yield* send(ledger, "ci/transactions", "known", { type: "T", body: { leaf: outcome.leaf } });

              for (const [at, scenario] of scenarios.entries()) {
                yield* Effect.exit(
                  ledger.transaction(outcomeStep(scenario.keeps, scenario.ending, at, outcome, "ci/transactions")),
                );
              }
            }),
          );

          const on = yield* watching;
          yield* program.pipe(Effect.withTracer(on.tracer));

          expect(
            on.spans.filter((span) => span.name === "ledger.append").length,
            "with tracing on, each append outside a step makes a span",
          ).toBe(moves.length + 1);
          expect(on.spans.filter((span) => span.name === "ledger.read").length, "and each read").toBe(
            streamsWritten(moves).length,
          );
          expect(on.spans.filter((span) => span.name === "ledger.transaction").length, "and each transaction").toBe(
            scenarios.length,
          );

          const off = yield* watching;
          yield* program.pipe(Effect.withTracerEnabled(false), Effect.withTracer(off.tracer));

          expect(
            off.spans.map((span) => span.name),
            "with tracing off, no span",
          ).toEqual([]);
        }),
      run,
    );

    // Plant: count a resend in `messaging.batch.message_count` (n); set `error.type` on a transaction that returned (n); name the span `ledger.turn` (n); open a `ledger.append` span for each append inside (n).
    it.effect.prop(
      "T8 the transaction span: each transaction ends exactly one span named ledger.transaction and no ledger.append span, with the system and the operation name transaction, the count of entries it kept, error.type the thrown refusal's tag or _OTHER for a defect, no other kalfa.ledger or messaging key, and a failed transaction's span ends failed",
      { texture: outcomeTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const watch = yield* watching;
          const drawn = endings(texture);

          expect(
            drawn.map((each) => each.id),
            "the generator reaches every ending",
          ).toHaveLength(1 + 5 + 1);

          const scenarios = drawn.flatMap((ending) =>
            [0, 1, texture.many].map((keeps) => ({ ending, keeps, id: `${ending.id}, keeping ${keeps}` })),
          );

          yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;

              yield* send(ledger, REQUESTS, "known", { type: "T", body: { leaf: texture.leaf } });

              const appendsBefore = watch.spans.filter((span) => span.name === "ledger.append").length;

              for (const [at, scenario] of scenarios.entries()) {
                yield* Effect.exit(
                  ledger.transaction(outcomeStep(scenario.keeps, scenario.ending, at, texture, REQUESTS)),
                );
              }

              expect(
                watch.spans.filter((span) => span.name === "ledger.append").length,
                "no append inside a step makes a ledger.append span",
              ).toBe(appendsBefore);
            }),
          ).pipe(Effect.withTracer(watch.tracer));

          const made = watch.spans.filter((span) => span.name === "ledger.transaction");

          expect(made.length, "each transaction ends exactly one span named ledger.transaction").toBe(scenarios.length);

          for (const [at, scenario] of scenarios.entries()) {
            const span = Arr.getUnsafe(made, at);
            const { "messaging.batch.message_count": count, ...attributes } = ledgerAttributes(span);
            const ended = Predicate.isTagged(span.status, "Ended") ? span.status : undefined;

            expect(ended, `${scenario.id}: the span ended`).toBeDefined();

            if (scenario.ending.id === "returns") {
              expect(
                attributes,
                `${scenario.id}: its attributes, and no other kalfa.ledger or messaging key`,
              ).toStrictEqual(TRANSACTION);
              expect(count, `${scenario.id}: the entries it kept, and not a resend or a refused append`).toBe(
                scenario.keeps,
              );
              expect(ended !== undefined && Exit.isSuccess(ended.exit), `${scenario.id}: the span did not fail`).toBe(
                true,
              );
            } else {
              expect(
                attributes,
                `${scenario.id}: its attributes, and no other kalfa.ledger or messaging key`,
              ).toStrictEqual({
                ...TRANSACTION,
                "error.type": scenario.ending.refusal?._tag ?? "_OTHER",
              });
              // A transaction that gave up kept nothing: it holds no count, or a count of none.
              expect(count ?? 0, `${scenario.id}: a failed transaction kept none`).toBe(0);
              expect(ended !== undefined && Exit.isFailure(ended.exit), `${scenario.id}: the span ended failed`).toBe(
                true,
              );

              if (scenario.ending.refusal !== undefined) {
                expect(
                  Option.map(failedWith(span), (error) => answered(Exit.fail(error))),
                  `${scenario.id}: the span ends failed with the thrown refusal`,
                ).toEqual(Option.some(answered(Exit.fail(scenario.ending.refusal))));
              } else {
                expect(
                  ended !== undefined && Exit.isFailure(ended.exit) && Cause.hasDies(ended.exit.cause),
                  `${scenario.id}: the span ends failed with a defect`,
                ).toBe(true);
              }
            }
          }
        }),
      run,
    );

    // Plant: annotate the transaction span with the kept entries' bodies (y); `Effect.logDebug` the step's refused entry (y).
    it.effect.prop(
      "T9 [secrets] a transaction holds no body or metadata: for every flow, no span name, attribute, event or failure text, no log line at any level, and no text of the transaction's answer or refusal holds the secret in any form",
      { texture: secretTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const drawn = txFlows(texture);

          expect(
            drawn.map((flow) => flow.id),
            "the generator reaches every flow",
          ).toEqual([
            "kept",
            "resent",
            "refused as IdReused",
            "refused as TooBig",
            "refused as BadEntry for its metadata",
            "thrown as IdReused",
            "thrown as TooBig",
            "thrown as BadEntry for its metadata",
          ]);

          for (const flow of drawn) {
            const watch = yield* watching;
            const log = recording();

            const exit = yield* fresh(
              Effect.gen(function* () {
                return yield* flow.run(yield* Ledger);
              }),
              flow.limit,
            ).pipe(
              Effect.provide(log.layer),
              Effect.provideService(References.MinimumLogLevel, "All"),
              Effect.withTracer(watch.tracer),
            );

            expect(answerKind(exit), `${flow.id}: the answer`).toBe(flow.answer);
            expect(
              watch.spans.some((span) => span.name === "ledger.transaction"),
              `${flow.id}: the tracer saw the transaction`,
            ).toBe(true);

            // What the answer shows: a refusal's own text, or what a step returned (a refusal among it too).
            const answer = Exit.isFailure(exit)
              ? (() => {
                  const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

                  return [
                    Cause.pretty(exit.cause),
                    ...Cause.prettyErrors(exit.cause).map((each) => `${each.message}\n${each.stack ?? ""}`),
                    String(error),
                    JSON.stringify(error),
                    Inspectable.toStringUnknown(error),
                    ...(error !== undefined && Predicate.isObject(error) ? reachable(error) : []),
                  ];
                })()
              : [
                  String(exit.value),
                  JSON.stringify(exit.value),
                  Inspectable.toStringUnknown(exit.value),
                  ...(Predicate.isObject(exit.value) ? reachable(exit.value) : []),
                ];

            expect(
              showsAny([...watch.spans.map(spanText), ...log.lines, ...answer], needles(texture)),
              `${flow.id}: no span, log line or answer holds the secret in any form`,
            ).toEqual([]);
          }
        }),
      run,
    );

    // Plant: annotate the span with the body's JSON (y); annotate a refused entry's metadata (y).
    it.effect.prop(
      "X1 [secrets] spans hold no body or metadata: for every flow, no span name, attribute, event or failure text holds the secret in any form",
      { texture: secretTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          for (const flow of flows(texture)) {
            const watch = yield* watching;

            const exit = yield* fresh(
              Effect.gen(function* () {
                return yield* flow.run(yield* Ledger);
              }),
              flow.limit,
            ).pipe(Effect.withTracer(watch.tracer));

            expect(answerKind(exit), `${flow.id}: the answer`).toBe(flow.answer);
            expect(
              watch.spans.some((span) => span.name === "ledger.append"),
              `${flow.id}: the tracer saw the append`,
            ).toBe(true);
            expect(
              showsAny(watch.spans.map(spanText), needles(texture)),
              `${flow.id}: no span holds the secret in any form`,
            ).toEqual([]);
          }
        }),
      run,
    );

    // Plant: `Effect.logDebug` the entry on `IdReused`.
    it.effect.prop(
      "X2 [secrets] logs hold no body or metadata: for every flow, no line at any level of a recording logger holds the secret in any form",
      { texture: secretTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          for (const flow of flows(texture)) {
            const log = recording();

            const exit = yield* fresh(
              Effect.gen(function* () {
                return yield* flow.run(yield* Ledger);
              }),
              flow.limit,
            ).pipe(Effect.provide(log.layer), Effect.provideService(References.MinimumLogLevel, "All"));

            expect(answerKind(exit), `${flow.id}: the answer`).toBe(flow.answer);
            expect(
              showsAny(log.lines, needles(texture)),
              `${flow.id}: no log line holds the secret in any form`,
            ).toEqual([]);
          }
        }),
      run,
    );

    // Plant: set messaging.destination.name before the name's check (h); drop kalfa.ledger.after (b); set kalfa.ledger.revision to after plus 1 in place of the
    // answer (a); turn the tracer on again inside wait (the tracer off).
    it.effect.prop(
      "S4 the wait span: each wait that answers ends one span named ledger.wait with the system, the operation, the stream, after and the revision answered and no other kalfa.ledger or messaging key, a wait on a name an append refuses has no destination and ends interrupted, and with the tracer off no span is made",
      { texture: waitTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const watch = yield* watching;
          const refused = [
            ...refusedStreams(texture.shape),
            { id: "(h) a stream that is a symbol", value: Symbol("stream") },
          ];

          const answers = yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* RemoteLedger;
              const heads = yield* playMoves(ledger, historyMoves(texture), texture.leaf);
              const head = heads.of(WAITED);

              // (a) At once, from 0 on a stream of two entries or more.
              const atOnce = yield* waitRaw(ledger, WAITED, 0);

              // (b) Once the stream grows.
              const growing = yield* Effect.forkChild(waitRaw(ledger, WAITED, head));

              yield* letOthersRun;
              yield* put(ledger, WAITED, "s4-grow", entryFor("s4-grow", texture.leaf));

              const grown = yield* Fiber.join(growing);

              // (h) A name an append refuses: interrupted while open.
              for (const each of refused) {
                const fiber = yield* Effect.forkChild(waitRaw(ledger, each.value, 0));

                yield* letOthersRun;
                yield* Fiber.interrupt(fiber);
              }

              // The tracer off: a wait at once, and one that waits for an append.
              yield* waitRaw(ledger, WAITED, 0).pipe(Effect.withTracerEnabled(false));

              const quiet = yield* Effect.forkChild(
                waitRaw(ledger, WAITED, head + 1).pipe(Effect.withTracerEnabled(false)),
              );

              yield* letOthersRun;
              yield* put(ledger, WAITED, "s4-quiet", entryFor("s4-quiet", texture.leaf));
              yield* Fiber.join(quiet);

              return { head, atOnce, grown };
            }),
            WAIT_LIMIT,
          ).pipe(Effect.withTracer(watch.tracer));

          const waited = watch.spans.filter((span) => span.name === "ledger.wait");

          expect(waited.length, "each wait ends one span, and none with the tracer off").toBe(2 + refused.length);

          const [atOnce, grown, ...interrupted] = waited;

          for (const [id, span, after, revision] of [
            ["(a) at once", atOnce, 0, answers.atOnce],
            ["(b) once grown", grown, answers.head, answers.grown],
          ] as const) {
            expect(span?.status._tag, `${id}: the span ended`).toBe("Ended");
            expect(
              Option.isNone(span === undefined ? Option.none() : failedWith(span)),
              `${id}: the span did not fail`,
            ).toBe(true);
            expect(
              span === undefined ? {} : ledgerAttributes(span),
              `${id}: the attributes of its answer, and no other kalfa.ledger or messaging key`,
            ).toStrictEqual({
              ...WAIT,
              "messaging.destination.name": WAITED,
              "kalfa.ledger.after": after,
              "kalfa.ledger.revision": revision,
            });
          }

          for (const [at, span] of interrupted.entries()) {
            const id = Arr.getUnsafe(refused, at).id;
            const { status } = span;

            expect(
              Predicate.isTagged(status, "Ended") &&
                Exit.isFailure(status.exit) &&
                Cause.hasInterrupts(status.exit.cause),
              `${id}: the span ended interrupted`,
            ).toBe(true);
            expect(ledgerAttributes(span), `${id}: the span has no destination and no revision`).toStrictEqual({
              ...WAIT,
              "kalfa.ledger.after": 0,
            });
          }
        }),
      run,
    );

    // Plant: count every stream in the log, not the ones given (i); set kalfa.ledger.prefix before the lone-surrogate check (k); count the names with
    // messaging.batch.message_count (i).
    it.effect.prop(
      "S5 the list span: each list run to its end ends one span named ledger.streams with the system, the operation, the prefix and the count of names given and no other kalfa.ledger or messaging key, a prefix that is not well-formed has no prefix attribute, and with the tracer off no span is made",
      { texture: namesTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const watch = yield* watching;
          const names = namesOf(texture);
          const asked = ["", ...NAME_POOL, "ci/", "a_", "no-such-stream"];

          const given = yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* RemoteLedger;

              yield* writeNames(ledger, texture);

              const lists = yield* Effect.forEach(asked, (prefix) => listRaw(ledger, prefix));

              yield* Effect.forEach(LONE_PREFIXES, (prefix) => listRaw(ledger, prefix));
              yield* listRaw(ledger, "").pipe(Effect.withTracerEnabled(false));

              return lists;
            }),
            NAMES_LIMIT,
          ).pipe(Effect.withTracer(watch.tracer));

          const listed = watch.spans.filter((span) => span.name === "ledger.streams");

          expect(listed.length, "each list ends one span, and none with the tracer off").toBe(
            asked.length + LONE_PREFIXES.length,
          );

          for (const [at, prefix] of asked.entries()) {
            const span = Arr.getUnsafe(listed, at);
            const count = Arr.getUnsafe(given, at).length;
            const id = `prefix ${JSON.stringify(prefix)}`;

            expect(count, `${id}: the names given`).toBe(startingWith(names, prefix).length);
            expect(span.status._tag, `${id}: the span ended`).toBe("Ended");
            expect(ledgerAttributes(span), `${id}: the prefix and the count given, and no other key`).toStrictEqual({
              ...STREAMS_START,
              "kalfa.ledger.prefix": prefix,
              "kalfa.ledger.stream_count": count,
            });
          }

          for (const [at, prefix] of LONE_PREFIXES.entries()) {
            expect(
              ledgerAttributes(Arr.getUnsafe(listed, asked.length + at)),
              `(k) prefix ${JSON.stringify(prefix)}: no prefix attribute, and none given`,
            ).toStrictEqual({ ...STREAMS_START, "kalfa.ledger.stream_count": 0 });
          }
        }),
      run,
    );
  });
};

/** One wait a law opened: what it waits for, and its fiber. */
interface Opened<A> {
  readonly id: string;
  readonly stream: string;
  readonly after: number;
  readonly fiber: Fiber.Fiber<A, unknown>;
}

/** A stream name past the types whose every look throws: a ledger that hashes it before the name check dies on it. */
const everyLookThrows: unknown = new Proxy(
  {},
  {
    get: () => {
      throw new Error("a look at the stream name");
    },
    has: () => {
      throw new Error("a look at the stream name");
    },
    ownKeys: () => {
      throw new Error("a look at the stream name");
    },
    getPrototypeOf: () => {
      throw new Error("a look at the stream name");
    },
  },
);

/** A wait as a law names it: what it waits for. */
interface Asked {
  readonly id: string;
  readonly stream: string;
  readonly after: number;
}

/** Opens each wait in its own fiber, each with its own read right after its answer. */
const openWaits = (ledger: Remote, asked: ReadonlyArray<Asked>) =>
  Effect.forEach(asked, (each) =>
    Effect.forkChild(waitAndRead(ledger, each.stream, each.after)).pipe(Effect.map((fiber) => ({ ...each, fiber }))),
  );

/** What a wait whose answer a law checks must say: a revision past its `after` and at most its stream's head now, which its own read held. */
const answeredRight = (
  each: Asked,
  answer: { readonly revision: number; readonly read: ReadonlyArray<number> },
  head: number,
  label: string,
): void => {
  expect(
    answer.revision > each.after && answer.revision <= head,
    `${label}: ${each.id} answered ${answer.revision}, past ${each.after} and at most ${head}`,
  ).toBe(true);
  expect(answer.read, `${label}: ${each.id}: its own read right after the answer holds it`).toContain(answer.revision);
};

/** Lets the other fibers run, then holds that every wait `still` picks has not answered. */
const stillOpen = <A>(
  opened: ReadonlyArray<Opened<A>>,
  label: string,
  still: (each: Opened<A>) => boolean = () => true,
) =>
  Effect.gen(function* () {
    yield* letOthersRun;

    for (const each of opened.filter(still)) {
      expect(ended(each.fiber), `${label}: ${each.id} has not answered`).toBe("running");
    }
  });

export const waits = <E>(name: string, subject: RemoteSubject<E>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const fresh = onFreshRemote(subject);

  describe(`${name}: the wait laws of a Ledger`, () => {
    // Plant: skip the state now and wait only for the next change, so a wait on a stream already past never answers (a): the law's timeout fires.
    it.effect.prop(
      "W1 a wait answers at once when the stream is already past after: with no append after it, each wait answers a revision past after and at most the head, which its own read holds",
      { texture: waitTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const heads = yield* playMoves(ledger, historyMoves(texture), texture.leaf);

            for (const stream of inPlay(texture)) {
              const head = heads.of(stream);
              const afters = new Set([0, Math.floor(head / 2), head - 1].filter((after) => after >= 0 && after < head));

              for (const after of afters) {
                const answer = yield* waitAndRead(ledger, stream, after);

                answeredRight({ id: `a wait on ${stream} after ${after}`, stream, after }, answer, head, "(a)");
              }
            }
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: answer on the first append to the stream, whatever its revision (b); wake on any append and answer the stream's head (c); match the waited
    // stream with startsWith (c); answer the head plus 1 when an append to the stream is refused (d).
    it.effect.prop(
      "W2 a wait answers once the stream grows past after: a wait at or past the head answers only after the append that takes the head past after, with a revision past after and at most the head, which its own read holds; appends to other streams, and appends to the waited stream that keep nothing, never answer it",
      { texture: waitTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const heads = yield* playMoves(ledger, historyMoves(texture), texture.leaf);
            const head = heads.of(WAITED);

            const opened = yield* openWaits(ledger, [
              { id: "(b) a wait at the head", stream: WAITED, after: head },
              { id: `(b) a wait ${texture.beyond} past the head`, stream: WAITED, after: head + texture.beyond },
              { id: "(b) a wait at 0 on an empty stream", stream: UNWRITTEN, after: 0 },
            ]);

            yield* stillOpen(opened, "opened");

            // (c) The names near the waited one, each with the id and the body the waited stream takes next.
            for (const near of NEAR) {
              yield* put(ledger, near, "g1", entryFor("g1", texture.leaf));
              heads.kept(near);
              yield* stillOpen(opened, `(c) an append to ${near}`);
            }

            // (d) Appends to the waited stream that keep nothing.
            for (const call of unkept(head, texture.leaf, said, (id, entry) =>
              countBytes(WAITED, id, entry.type, entry.body, {}),
            )) {
              expect(answered(yield* Effect.exit(call.send(ledger))), `(d) ${call.id}: its answer`).toBe(call.answer);
              yield* stillOpen(opened, `(d) ${call.id}`);
            }

            // (b) The waited stream grows one entry at a time: a wait answers only once its stream is past its after.
            for (let at = 1; heads.of(WAITED) <= head + texture.beyond; at += 1) {
              yield* put(ledger, WAITED, `g${at}`, entryFor(`g${at}`, texture.leaf));
              heads.kept(WAITED);
              yield* stillOpen(
                opened,
                `(b) the waited stream at ${heads.of(WAITED)}`,
                (each) => each.stream === WAITED && each.after >= heads.of(WAITED),
              );
            }

            yield* put(ledger, UNWRITTEN, "g-empty", entryFor("g-empty", texture.leaf));
            heads.kept(UNWRITTEN);

            for (const each of opened) {
              answeredRight(each, yield* Fiber.join(each.fiber), heads.of(each.stream), "(b)");
            }
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: keep one waiter per stream, the last replacing the one before, so an earlier wait never answers (e): the law's timeout fires.
    it.effect.prop(
      "W3 many waits: every wait open at once, on one stream with different afters and on several streams, answers only once its own stream is past its own after, with a revision at most the head, which its own read holds, and every one answers once it is",
      { texture: waitTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const heads = yield* playMoves(ledger, historyMoves(texture), texture.leaf);

            // The first two wait on the waited stream with different afters; the rest on drawn streams.
            const asked = texture.wanted.map((drawn, at): Asked => {
              const stream = at < 2 ? WAITED : streamOf(texture, drawn);
              const room = heads.of(stream) + 4;
              const after = Arr.getUnsafe(texture.afters, at % texture.afters.length) % room;

              return { id: `wait ${at} on ${stream}`, stream, after: at === 1 ? (after + 1) % room : after };
            });

            const opened = yield* openWaits(ledger, asked);

            /** Every wait that answered so far answered only once its stream passed its after, and right. */
            const look = (label: string) =>
              Effect.gen(function* () {
                yield* letOthersRun;

                for (const each of opened) {
                  const exit = each.fiber.pollUnsafe();

                  if (exit !== undefined) {
                    expect(
                      heads.of(each.stream) > each.after,
                      `${label}: ${each.id} after ${each.after} answered only once past`,
                    ).toBe(true);
                    expect(Exit.isSuccess(exit), `${label}: ${each.id} answered`).toBe(true);

                    if (Exit.isSuccess(exit)) {
                      answeredRight(each, exit.value, heads.of(each.stream), label);
                    }
                  }
                }
              });

            yield* look("opened");

            for (const [at, drawn] of texture.later.entries()) {
              const stream = streamOf(texture, drawn);

              yield* put(ledger, stream, `l${at}`, entryFor(`l${at}`, texture.leaf));
              heads.kept(stream);
              yield* look(`append ${at} to ${stream}`);
            }

            // Every stream grows past every after, so every wait must answer.
            for (const each of opened) {
              while (heads.of(each.stream) <= each.after) {
                const id = `f${heads.log}`;

                yield* put(ledger, each.stream, id, entryFor(id, texture.leaf));
                heads.kept(each.stream);
                yield* look(`filling ${each.stream}`);
              }
            }

            for (const each of opened) {
              answeredRight(each, yield* Fiber.join(each.fiber), heads.of(each.stream), "(e) at the end");
            }
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: drop the yieldNow, so a woken wait's own code runs inside the append (f); make the append await each wait it woke, so it hangs on a wait that
    // never ends (f): the law's timeout fires.
    it.effect.prop(
      "W4 no reader's code is part of an append: with waits whose code after the answer leaves a mark and then never ends, and waits interrupted while open, every append answers before any wait it woke has left its mark, every woken wait leaves it afterwards, the log keeps counting, and a wait opened beside them still answers",
      { texture: waitTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const heads = yield* playMoves(ledger, historyMoves(texture), texture.leaf);
            const head = heads.of(WAITED);
            const beside = Arr.getUnsafe(ELSEWHERE, 0);
            const marks: Array<string> = [];

            // (f) Waits woken by the first, second or third append, whose code then leaves a mark and never ends.
            const marking = yield* Effect.forEach(texture.afters, (drawn, at) =>
              Effect.gen(function* () {
                const after = head + (drawn % 3);
                const id = `wait ${at} after ${after}`;
                const marked = yield* Deferred.make<void>();

                const fiber = yield* Effect.forkChild(
                  Effect.gen(function* () {
                    yield* waitRaw(ledger, WAITED, after);
                    marks.push(id);
                    yield* Deferred.succeed(marked, undefined);

                    return yield* Effect.never;
                  }),
                );

                return { id, after, marked, fiber };
              }),
            );

            // (f) Waits interrupted while open, and a wait beside them that must still answer.
            const interrupted = yield* Effect.forEach(upTo(2), () => Effect.forkChild(waitRaw(ledger, WAITED, head)));
            const besideWait = yield* Effect.forkChild(waitRaw(ledger, beside, heads.of(beside)));

            yield* letOthersRun;
            yield* Effect.forEach(interrupted, (fiber) => Fiber.interrupt(fiber), { discard: true });

            for (const step of upTo(3)) {
              const before = [...marks];

              // The append and the look at the marks in one run of this fiber, with no yield to the scheduler between them.
              const { placed, seen } = yield* Effect.gen(function* () {
                const answer = yield* put(ledger, WAITED, `w${step}`, entryFor(`w${step}`, texture.leaf));

                return { placed: answer, seen: [...marks] };
              }).pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true));

              heads.kept(WAITED);

              expect([placed.revision, placed.position], `append ${step}: the log keeps counting`).toEqual([
                heads.of(WAITED),
                heads.log,
              ]);
              expect(seen, `append ${step}: no wait it woke left its mark before it answered`).toEqual(before);

              const woken = marking.filter((each) => each.after === heads.of(WAITED) - 1);

              yield* Effect.forEach(woken, (each) => Deferred.await(each.marked), { discard: true });

              expect(marks.toSorted(), `append ${step}: every woken wait left its mark afterwards`).toEqual(
                marking
                  .filter((each) => each.after < heads.of(WAITED))
                  .map((each) => each.id)
                  .toSorted(),
              );
            }

            for (const fiber of interrupted) {
              expect(Exit.hasInterrupts(yield* Fiber.await(fiber)), "(f) an interrupted wait ends interrupted").toBe(
                true,
              );
            }

            yield* put(ledger, beside, "w-beside", entryFor("w-beside", texture.leaf));
            heads.kept(beside);

            expect(yield* Fiber.join(besideWait), "(f) the wait beside them answers").toBe(heads.of(beside));

            yield* Effect.forEach(marking, (each) => Fiber.interrupt(each.fiber), { discard: true });
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: clamp a bad after to 0 (g); throw on a stream name that holds a lone surrogate (h); hash the stream name before the name check (h).
    it.effect.prop(
      "W5 a wait's own guards: an after through a cast dies with a defect naming after, never a typed error; a wait on a stream name an append refuses gives no defect and no answer while every other stream grows, and ends when interrupted; neither changes what a later read or wait gives",
      { texture: waitTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const heads = yield* playMoves(ledger, historyMoves(texture), texture.leaf);
            const streams = [...inPlay(texture), UNWRITTEN, ...NEAR];

            /** Every stream reads as it holds, and a wait after 0 on the waited stream answers. */
            const whole = (label: string) =>
              Effect.gen(function* () {
                for (const stream of streams) {
                  expect(yield* revisionsAfter(ledger, stream, 0), `${label}: ${stream} reads as it holds`).toEqual(
                    upTo(heads.of(stream)),
                  );
                }

                const answer = yield* waitAndRead(ledger, WAITED, 0);

                answeredRight({ id: "a wait after 0", stream: WAITED, after: 0 }, answer, heads.of(WAITED), label);
              });

            // (g) An after that is no revision.
            for (const after of [...BAD_AFTERS, Symbol("after")]) {
              const exit = yield* Effect.exit(waitRaw(ledger, WAITED, after));
              const shown = Inspectable.toStringUnknown(after);

              expect(answerKind(exit), `(g) after ${shown}: a defect, no answer and no typed error`).toBe("defect");
              expect(defectText(exit), `(g) after ${shown}: the defect names after`).toContain("after");
            }

            yield* whole("(g) after the bad afters");

            // (h) A stream name no append would take, with a good after: it waits while every other stream grows.
            const refused = [
              ...refusedStreams(texture.shape),
              { id: "(e) a stream that is a symbol", value: Symbol("stream") },
              { id: "(e) a stream that is a Proxy whose every look throws", value: everyLookThrows },
            ];

            const fibers = yield* Effect.forEach(refused, (each) =>
              Effect.forkChild(waitRaw(ledger, each.value, 0)).pipe(Effect.map((fiber) => ({ ...each, fiber }))),
            );

            for (const stream of streams) {
              const id = `v${heads.log}`;

              yield* put(ledger, stream, id, entryFor(id, texture.leaf));
              heads.kept(stream);
            }

            yield* letOthersRun;

            for (const each of fibers) {
              expect(ended(each.fiber), `(h) ${each.id}: no defect and no answer`).toBe("running");

              yield* Fiber.interrupt(each.fiber);

              const exit = yield* Fiber.await(each.fiber);

              expect(
                Exit.hasInterrupts(exit) && (Exit.isSuccess(exit) || !Cause.hasDies(exit.cause)),
                `(h) ${each.id}: it ends interrupted`,
              ).toBe(true);
            }

            yield* whole("(h) after the waits on refused names");
          }),
          WAIT_LIMIT,
        ),
      run,
    );
  });
};

export const streams = <E>(name: string, subject: RemoteSubject<E>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const fresh = onFreshRemote(subject);

  describe(`${name}: the listing laws of a Ledger`, () => {
    // Plant: match with a LIKE pattern, `_` any one character and `%` any run (i); give a name once per entry (i); compare without letter case (i); match
    // with includes (i).
    it.effect.prop(
      "N1 streams(prefix) gives every name that holds an entry and starts with the prefix, each once, and no other name, compared as sets; the empty prefix gives every stream",
      { texture: namesTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const names = yield* writeNames(ledger, texture);

            expect(sorted(yield* listRaw(ledger, "")), "the empty prefix gives every stream, each once").toEqual(
              sorted(names),
            );

            for (const prefix of prefixesOf(names)) {
              expect(
                sorted(yield* listRaw(ledger, prefix)),
                `(i) prefix ${JSON.stringify(prefix)}: the names that start with it, each once`,
              ).toEqual(startingWith(names, prefix));
            }
          }),
          NAMES_LIMIT,
        ),
      run,
    );

    // Plant: add the stream to the map before the decision, so a refused append leaves an empty stream (j).
    it.effect.prop(
      "N2 only kept streams exist: a stream whose every append was refused is never listed under any prefix that would match it, and a later kept append lists it once",
      { texture: namesTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const names = yield* writeNames(ledger, texture);
            const lonely = refusedOnly(said, (stream, id, body) => countBytes(stream, id, "T", body, {}));
            const asked = [...new Set(lonely.flatMap((each) => prefixesOfOne(each.stream)))];

            for (const each of lonely) {
              for (const at of upTo(texture.tries)) {
                expect(answered(yield* Effect.exit(each.refused(ledger, at))), `(j) ${each.stream}: refused`).toBe(
                  each.answer,
                );
              }
            }

            for (const prefix of asked) {
              expect(
                sorted(yield* listRaw(ledger, prefix)),
                `(j) prefix ${JSON.stringify(prefix)}: no stream whose every append was refused`,
              ).toEqual(startingWith(names, prefix));
            }

            for (const each of lonely) {
              yield* each.kept(ledger);
            }

            const now = [...names, ...lonely.map((each) => each.stream)];

            for (const prefix of asked) {
              expect(
                sorted(yield* listRaw(ledger, prefix)),
                `(j) prefix ${JSON.stringify(prefix)}: each stream once it kept an entry, once`,
              ).toEqual(startingWith(now, prefix));
            }
          }),
          NAMES_LIMIT,
        ),
      run,
    );

    // Plant: match by UTF-16 units with no lone-surrogate check, so `\uD83D` lists `😀x` (k); read a prefix that is no text as the empty one (l).
    it.effect.prop(
      "N3 a list's own guards: a string prefix that is not well-formed lists nothing, a prefix that is no text dies with a defect naming prefix, and neither changes what a later list gives",
      { texture: namesTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const names = yield* writeNames(ledger, texture);

            expect(names, "a stream whose first character is 4 bytes is written").toContain("😀x");

            for (const prefix of LONE_PREFIXES) {
              const exit = yield* Effect.exit(listRaw(ledger, prefix));

              expect(answerKind(exit), `(k) prefix ${JSON.stringify(prefix)}: an answer, no error`).toBe("ok");
              expect(
                Exit.isSuccess(exit) ? exit.value : "no answer",
                `(k) prefix ${JSON.stringify(prefix)}: no name`,
              ).toEqual([]);
            }

            for (const prefix of BAD_PREFIXES) {
              const exit = yield* Effect.exit(listRaw(ledger, prefix));
              const shown = Inspectable.toStringUnknown(prefix);

              expect(answerKind(exit), `(l) prefix ${shown}: a defect, no answer and no typed error`).toBe("defect");
              expect(defectText(exit), `(l) prefix ${shown}: the defect names prefix`).toContain("prefix");
            }

            expect(sorted(yield* listRaw(ledger, "")), "a later list gives every stream").toEqual(sorted(names));
          }),
          NAMES_LIMIT,
        ),
      run,
    );
  });
};

// ---- stamps (ticket 2084): H3 to H9. The laws wrap the subject's ledger themselves, so every provider runs them unchanged.

/** The ledger `inner` with each entry it is handed, plain or inside a transaction, replaced by what `each` makes of it. */
const handing = (inner: Service, each: (entry: NewEntry) => NewEntry): Service =>
  Ledger.of({
    append: (stream, id, entry, options) => Effect.suspend(() => inner.append(stream, id, each(entry), options)),
    read: inner.read,
    wait: inner.wait,
    streams: inner.streams,
    transaction: <A>(step: Step<A>) =>
      inner.transaction<A>((tx) =>
        step({
          read: tx.read,
          get: tx.get,
          head: tx.head,
          append: (stream, id, entry) => tx.append(stream, id, each(entry)),
        }),
      ),
  });

/** A ledger over the one below that keeps, in order, each entry it is handed: under a wrap, what the stamps made. */
const spying = (handed: Array<NewEntry>): Layer.Layer<Ledger, never, Ledger> =>
  Layer.effect(
    Ledger,
    Effect.map(Effect.service(Ledger), (inner) =>
      handing(inner, (entry) => {
        handed.push(entry);

        return entry;
      }),
    ),
  );

/** A ledger over the one below that sends, in order, the entries a spy kept in place of the ones it is handed: the unwrapped twin, sent what the stamps made. */
const replaying = (handed: ReadonlyArray<NewEntry>): Layer.Layer<Ledger, never, Ledger> =>
  Layer.effect(
    Ledger,
    Effect.map(Effect.service(Ledger), (inner) => {
      const next = { at: 0 };

      return handing(inner, () => {
        next.at += 1;

        return Arr.getUnsafe(handed, next.at - 1);
      });
    }),
  );

/** `Left` and `Right` as two scripts say, each counting what it did. */
const leftRight = (left: Script, right: Script) => {
  const seen = { left: played(), right: played() };

  return { seen, layer: Layer.merge(scripted(Left, left, seen.left), scripted(Right, right, seen.right)) };
};

/** What one run of a program answered, as text, and the log it left on the streams it names. */
interface Ran {
  readonly answers: ReadonlyArray<unknown>;
  readonly log: ReadonlyArray<Entry>;
}

/** The kinds of answer a run gave that died. */
const died = (answers: ReadonlyArray<unknown>): ReadonlyArray<number> =>
  answers.flatMap((answer, at) => (answer === "defect" ? [at] : []));

/** The calls of (b) whose secret ends a run of (y): `Left` holds the secret, `Right` has nothing to say. */
const secretScripts = (secret: string) => leftRight({ kind: "json", value: secret }, { kind: "none" });

/** Every text an answer shows: a failure's causes and its error's own properties, or a success's value. */
const answerTexts = (exit: Exit.Exit<unknown, unknown>): ReadonlyArray<string> => {
  if (Exit.isFailure(exit)) {
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

    return [
      Cause.pretty(exit.cause),
      ...Cause.prettyErrors(exit.cause).map((each) => `${each.message}\n${each.stack ?? ""}`),
      String(error),
      JSON.stringify(error) ?? "",
      Inspectable.toStringUnknown(error),
      ...(error !== undefined && Predicate.isObject(error) ? reachable(error) : []),
    ];
  }

  return [
    String(exit.value),
    JSON.stringify(exit.value) ?? "",
    Inspectable.toStringUnknown(exit.value),
    ...(Predicate.isObject(exit.value) ? reachable(exit.value) : []),
  ];
};

/** What the twin laws draw once: the appends of (a), the histories, shapes and sizes of (e) and (f), and the steps of (g). */
const stampTwinTexture = Arbitrary.all({
  stamped: stampedTexture,
  twin: twinTexture,
  step: stepTexture,
  change: changeTexture,
});

/** What the span law draws once: the appends of (a), the spans of (d), the steps of (g), and a secret for (y). */
const stampSpanTexture = Arbitrary.all({
  stamped: stampedTexture,
  trace: traceTexture,
  step: stepTexture,
  secret: secretTexture,
});

/** What the read-once law draws once: the appends of (a), the steps of (g) and their abandoned ones, and the callers of (c). */
const readOnceTexture = Arbitrary.all({
  stamped: stampedTexture,
  step: stepTexture,
  abandon: abandonTexture,
  context: contextTexture,
});

/** Three transactions of 2083's steps over a log held before, as T2 runs them, each answering what its walk saw. `afterRound` runs after each one. */
const walkedSteps = (
  ledger: Service,
  texture: Drawn<typeof stepTexture>,
  afterRound: (round: number) => Effect.Effect<void, Errors.EmptyTypes | Errors.Failure> = () => Effect.void,
) =>
  Effect.gen(function* () {
    const log: Log = [];
    const base = 1_000_000;

    yield* clock(base);

    for (const each of heldBefore(texture, true)) {
      modelAppend(log, base, each.stream, each.id, each);
      yield* send(ledger, each.stream, each.id, { type: each.type, body: each.body });
    }

    const answers: Array<unknown> = [];

    for (const round of [0, 1, 2]) {
      const inStep = new Set<string>();

      answers.push(
        yield* ledger.transaction((tx) => walk(tx, log, base, texture, round, inStep).seen.map((each) => each.got)),
      );
      yield* afterRound(round);
    }

    return answers;
  });

/** The streams a run of (a) wrote to, each once. */
const stampedStreams = (moves: ReadonlyArray<{ readonly stream: string }>): ReadonlyArray<string> => [
  ...new Set(moves.map((move) => move.stream)),
];

/** What one value of `Arbitrary.all` draws. */
type Drawn<A> = A extends Arbitrary.Arbitrary<infer B> ? B : never;

export const stamps = <E>(name: string, subject: Subject<E>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };

  /** The subject's ledger under `outer`, with the stamps' layers, and a spy under the wrap that keeps what the stamps made. */
  const wrapped = <X>(
    outer: Layer.Layer<Ledger, never, Ledger | X>,
    stampsLayer: Layer.Layer<X>,
    bytes: number = ROOMY,
    handed: Array<NewEntry> = [],
  ): Layer.Layer<Ledger, E> =>
    outer.pipe(
      Layer.provide(
        Layer.merge(spying(handed).pipe(Layer.provide(subject.ledger(settingsWithLimit(bytes)))), stampsLayer),
      ),
    );

  /** The subject's own ledger, unwrapped. */
  const bare = (bytes: number = ROOMY): Layer.Layer<Ledger, E> => subject.ledger(settingsWithLimit(bytes));

  /** The subject's ledger as a stub over a connection gives it: the RemoteLedger alone. */
  const remoteOnly = (bytes: number = ROOMY): Layer.Layer<RemoteLedger, E> =>
    Layer.effect(RemoteLedger, Effect.service(RemoteLedger)).pipe(
      Layer.provide(subject.ledger(settingsWithLimit(bytes))),
    );

  /**
   * The three ways a writer reaches a stamped ledger: the Ledger and the RemoteLedger of `wrap` over the subject, and `wrapRemote` over the RemoteLedger alone.
   * Each runs `program` on a new ledger with the stamps' layer `stampsLayer()` makes for it.
   */
  const throughEach = <X, A, E2>(
    program: (ledger: Remote, way: string) => Effect.Effect<A, E2, never>,
    tags: () => {
      readonly wrap: Layer.Layer<Ledger | RemoteLedger, never, Ledger | X>;
      readonly wrapRemote: Layer.Layer<RemoteLedger, never, RemoteLedger | X>;
    },
    stampsLayer: () => Layer.Layer<X>,
  ) =>
    Effect.gen(function* () {
      const viaLedger = Effect.flatMap(Effect.service(Ledger), (ledger) => program(ledger, "wrap, through the Ledger"));
      const viaRemote = (way: string) => Effect.flatMap(Effect.service(RemoteLedger), (ledger) => program(ledger, way));

      yield* viaLedger.pipe(Effect.provide(tags().wrap.pipe(Layer.provide(Layer.merge(bare(), stampsLayer())))));
      yield* viaRemote("wrap, through the RemoteLedger").pipe(
        Effect.provide(tags().wrap.pipe(Layer.provide(Layer.merge(bare(), stampsLayer())))),
      );
      yield* viaRemote("wrapRemote over the RemoteLedger alone").pipe(
        Effect.provide(tags().wrapRemote.pipe(Layer.provide(Layer.merge(remoteOnly(), stampsLayer())))),
      );
    });

  /**
   * One move of a run sent to a stamped ledger: every other one with `expectedRevision` the head of its stream, as `heads` counts it, so the stamps meet an
   * append with options as well as one without.
   */
  const sendMove = (
    ledger: Remote,
    move: { readonly stream: string; readonly id: string; readonly entry: unknown },
    at: number,
    heads: Map<string, number>,
  ) =>
    Effect.gen(function* () {
      const head = heads.get(move.stream) ?? 0;
      const options = at % 2 === 1 ? { expectedRevision: head } : undefined;

      yield* appendRaw(ledger, { stream: move.stream, id: move.id, entry: move.entry, options });
      heads.set(move.stream, head + 1);
    });

  /** Every entry a ledger holds, by the streams a run wrote to, as reads of the RemoteLedger give them. */
  const everythingOf = (ledger: Remote, streams: ReadonlyArray<string>) =>
    Effect.map(
      Effect.forEach(streams, (stream) => Stream.runCollect(ledger.read(stream, asRevision(0))), { concurrency: 1 }),
      (lists) => lists.flat(),
    );

  /** The unwrapped twin: the subject's ledger sent the entries a spy kept, in order. */
  const twin = (handed: ReadonlyArray<NewEntry>, bytes: number = ROOMY): Layer.Layer<Ledger, E> =>
    replaying(handed).pipe(Layer.provide(bare(bytes)));

  /** One program run on the wrapped ledger and on its twin: what each answered and the log each left. */
  const twins = <X>(
    program: (ledger: Service) => Effect.Effect<ReadonlyArray<unknown>, never>,
    streams: ReadonlyArray<string>,
    outer: Layer.Layer<Ledger, never, Ledger | X>,
    stampsLayer: Layer.Layer<X>,
    bytes: number = ROOMY,
  ) =>
    Effect.gen(function* () {
      const handed: Array<NewEntry> = [];

      const runOn = (layer: Layer.Layer<Ledger, E>) =>
        Effect.gen(function* () {
          const ledger = yield* Ledger;
          const answers = yield* program(ledger);

          return { answers, log: yield* everything(ledger, streams) };
        }).pipe(Effect.provide(layer));

      const stamped: Ran = yield* runOn(wrapped(outer, stampsLayer, bytes, handed));
      const unwrapped: Ran = yield* runOn(twin(handed, bytes));

      return { stamped, unwrapped };
    });

  describe(`${name}: the stamp laws of a Ledger`, () => {
    // Plant: hand an append with options on unstamped (a); hand wrapRemote's append on unstamped (a); give wrap's RemoteLedger as the inner one, unstamped (a); merge the writer's metadata over the stamped one (a); apply only the first tag (b); keep the writer's value on none (b); spread `right` into `left`'s slot (b);
    // make `stamp` answer `entry => entry` (a).
    it.effect.prop(
      "H3 two stamps fill two slots: through wrap(Left, Right) every entry read back has left and right exactly as each fill answered for it (absent for none), every other slot the writer sent unchanged, a writer's value under left or right replaced or removed, its type and body as sent, and Right sees Left's slot as stamped before it; the same appends through wrap's Ledger and RemoteLedger and through wrapRemote over the RemoteLedger alone, every other one with expectedRevision the stream's head, carry every slot alike; and stamp(Left), read now, sets left alone",
      { texture: stampedTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const moves = stampedMoves(texture);

          expect(
            new Set(moves.map((move) => move.writer)),
            "the generator reaches every class of writer's metadata",
          ).toEqual(new Set(writerMetadata(texture).map((each) => each.id)));

          for (const pair of scriptPairs(texture)) {
            const scripts = leftRight(pair.left, pair.right);

            yield* Effect.gen(function* () {
              const ledger = yield* Ledger;

              for (const move of moves) {
                yield* send(ledger, move.stream, move.id, move.entry);
              }

              const expected = moves.map((move, at) => ({
                id: move.id,
                writer: move.writer,
                type: move.entry.type,
                body: JSON.stringify(move.entry.body),
                metadata: stampedMetadata(move.entry.metadata, pair.left, pair.right, at + 1),
              }));

              const read = (yield* everything(ledger, stampedStreams(moves))).toSorted(
                (one, other) => one.position - other.position,
              );

              expect(read.length, `${pair.id}: every append was kept`).toBe(moves.length);

              for (const [at, entry] of read.entries()) {
                const want = Arr.getUnsafe(expected, at);
                const label = `${pair.id}, entry ${want.id} (${want.writer})`;

                expect(entry.id, `${label}: in the order sent`).toBe(want.id);
                expect(entry.type, `${label}: the type as sent`).toBe(want.type);
                expect(JSON.stringify(entry.body) === want.body, `${label}: the body as sent`).toBe(true);
                expect(entry.metadata, `${label}: the stamps' slots, and the writer's others`).toEqual(want.metadata);
              }
            }).pipe(Effect.provide(wrapped(LedgerMiddleware.wrap(Left, Right), scripts.layer)));

            // The same appends through wrap's Ledger and RemoteLedger and through wrapRemote, every other one with expectedRevision: each carries every slot.
            yield* throughEach(
              (ledger, way) =>
                Effect.gen(function* () {
                  const heads = new Map<string, number>();

                  for (const [at, move] of moves.entries()) {
                    yield* sendMove(ledger, move, at, heads);
                  }

                  const read = (yield* everythingOf(ledger, stampedStreams(moves))).toSorted(
                    (one, other) => one.position - other.position,
                  );

                  expect(read.length, `${pair.id}, ${way}: every append was kept`).toBe(moves.length);

                  for (const [at, entry] of read.entries()) {
                    const move = Arr.getUnsafe(moves, at);
                    const label = `${pair.id}, ${way}, entry ${move.id} (${move.writer})`;

                    expect(entry.id, `${label}: in the order sent`).toBe(move.id);
                    expect(entry.metadata, `${label}: the stamps' slots, and the writer's others`).toEqual(
                      stampedMetadata(move.entry.metadata, pair.left, pair.right, at + 1),
                    );
                  }
                }),
              () => ({
                wrap: LedgerMiddleware.wrap(Left, Right),
                wrapRemote: LedgerMiddleware.wrapRemote(Left, Right),
              }),
              () => leftRight(pair.left, pair.right).layer,
            );

            // One tag's stamp, read now with no ledger: it sets `left` as Left answered on its one fill, and changes nothing else.
            const now = yield* LedgerMiddleware.stamp(Left).pipe(Effect.provide(scripted(Left, pair.left, played())));

            for (const move of moves) {
              const made = now(move.entry);
              const label = `${pair.id}, stamp(Left) of ${move.id} (${move.writer})`;

              expect(made.type, `${label}: the type as sent`).toBe(move.entry.type);
              expect(made.body, `${label}: the body as sent`).toBe(move.entry.body);
              expect(
                viaRecord(made.metadata ?? {}),
                `${label}: left as Left answered, and the writer's others`,
              ).toEqual(leftStamped(move.entry.metadata, pair.left));
            }
          }
        }),
      run,
    );

    // Plant: run wrapRemote's fills twice per append (a); run the fills inside each `tx.append` (g); run a fill with the layer's context only (c); read the fills once when the layer is built (b).
    it.effect.prop(
      "H4 read once, in the caller's context: each plain append runs every fill exactly once, through wrap's Ledger, its RemoteLedger and wrapRemote, and each transaction exactly once, whatever number of appends its step makes, every tx.append of one transaction gets the same values, an abandoned step's transaction runs them once and keeps nothing, and a Caller provided around a call or a transaction wins over the layer's while a call with none gets the layer's",
      { texture: readOnceTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const counting = leftRight({ kind: "counter" }, { kind: "counter" });
          const moves = stampedMoves(texture.stamped);

          // (a) and (b): plain appends, each one call.
          yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            for (const [at, move] of moves.entries()) {
              yield* send(ledger, move.stream, move.id, move.entry);

              expect(
                [counting.seen.left.fills, counting.seen.right.fills],
                `append ${at}: each fill ran once for it`,
              ).toEqual([at + 1, at + 1]);
            }
          }).pipe(Effect.provide(wrapped(LedgerMiddleware.wrap(Left, Right), counting.layer)));

          // (a) and (b) again through wrap's Ledger and RemoteLedger and through wrapRemote, every other append with expectedRevision: each runs each fill once.
          const counted = { fills: () => [0, 0] };

          yield* throughEach(
            (ledger, way) =>
              Effect.gen(function* () {
                const heads = new Map<string, number>();

                for (const [at, move] of moves.entries()) {
                  yield* sendMove(ledger, move, at, heads);

                  expect(counted.fills(), `${way}, append ${at}: each fill ran once for it`).toEqual([at + 1, at + 1]);
                }
              }),
            () => ({ wrap: LedgerMiddleware.wrap(Left, Right), wrapRemote: LedgerMiddleware.wrapRemote(Left, Right) }),
            () => {
              const each = leftRight({ kind: "counter" }, { kind: "counter" });

              counted.fills = () => [each.seen.left.fills, each.seen.right.fills];

              return each.layer;
            },
          );

          // (g): 2083's steps, each transaction one call, and one that appends nothing.
          const stepping = leftRight({ kind: "counter" }, { kind: "counter" });

          yield* Effect.gen(function* () {
            const ledger = yield* Ledger;
            const before = heldBefore(texture.step, true).length;

            // The entries each round kept: what the log holds after it that it did not hold before.
            const rounds: Array<ReadonlyArray<Entry>> = [];
            // The log's positions only go up, and the entries held before the steps are the first `before` of them.
            const last = { position: before };

            yield* walkedSteps(ledger, texture.step, () =>
              Effect.map(everything(ledger, ALL_STREAMS), (log) => {
                const kept = log.filter((entry) => entry.position > last.position);

                rounds.push(kept);
                last.position = Math.max(last.position, ...kept.map((entry) => entry.position));
              }),
            );

            expect(
              [stepping.seen.left.fills, stepping.seen.right.fills],
              "each of the three transactions ran each fill once",
            ).toEqual([before + 3, before + 3]);
            expect(rounds.flat().length > 0, "the steps kept entries").toBe(true);

            for (const [round, kept] of rounds.entries()) {
              for (const entry of kept) {
                expect(
                  entry.metadata,
                  `round ${round}, ${entry.id}: the values its transaction's one call read`,
                ).toEqual({
                  left: before + round + 1,
                  right: before + round + 1,
                });
              }
            }

            yield* ledger.transaction(() => 0);

            expect(stepping.seen.left.fills, "a step that appends nothing still reads each fill once").toBe(before + 4);

            // (d): a step that appends and gives up.
            const way = Arr.getUnsafe(abandons(texture.abandon), 0);
            const held = yield* everything(ledger, ALL_STREAMS);

            yield* Effect.exit(
              ledger.transaction(abandonStep(way, texture.abandon, [], Arr.getUnsafe(ALL_STREAMS, 0), OTHER)),
            );

            expect(stepping.seen.left.fills, "an abandoned step's transaction reads each fill once").toBe(before + 5);
            expect(yield* everything(ledger, ALL_STREAMS), "and keeps none of its appends").toEqual(held);
          }).pipe(Effect.provide(wrapped(LedgerMiddleware.wrap(Left, Right), stepping.layer)));

          // (c): who asked, from the layer's Caller and from the caller's.
          const top = `top-${texture.context.top}`;
          const route = `route-${texture.context.route}`;

          yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            yield* send(ledger, REQUESTS, "c1", PLAIN);
            yield* send(ledger, REQUESTS, "c2", PLAIN).pipe(Effect.provideService(Caller, Caller.of({ name: route })));
            yield* ledger
              .transaction((tx) =>
                Arr.range(1, texture.context.appended).map((at) =>
                  tx.append(REQUESTS, asId(`c3-${at}`), { type: "T", body: { at } }),
                ),
              )
              .pipe(Effect.provideService(Caller, Caller.of({ name: route })));
            yield* send(ledger, REQUESTS, "c4", PLAIN);

            expect(
              (yield* take(ledger, REQUESTS, asRevision(0))).map((entry) => [entry.id, entry.metadata]),
              "the caller's Caller wins around its call or transaction, and the layer's is the one with none",
            ).toEqual([
              ["c1", { who: top }],
              ["c2", { who: route }],
              ...Arr.range(1, texture.context.appended).map((at) => [`c3-${at}`, { who: route }]),
              ["c4", { who: top }],
            ]);
          }).pipe(Effect.provide(wrapped(LedgerMiddleware.wrap(Who), whoLayer.pipe(Layer.provide(callerLayer(top))))));
        }),
      run,
    );

    // Plant: spread the caller's entry in `stampAll` without the one read (f); stamp an entry whose metadata is no record (f); drop `options` on the way in (e);
    // judge metadata with `Schema.is(Metadata)` in place of step 6's read (f); hand on the caller's entry when its metadata is `undefined` (f).
    it.effect.prop(
      "H5 nothing in the ledger reads a slot: every call of (a), (e), (f) and (g) through wrap(Left, Right) answers what the same call answers on a twin ledger, unwrapped, sent the entry the stamps made, and the two logs read the same; every bad entry of (f) is refused naming the part it is refused for unwrapped, a size counts the stamps' bytes, metadata that is no record or that turns as it is read (f, z) answers as with no stamp and never carries a writer's left, and no call dies",
      { texture: stampTwinTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const scripts = () => leftRight({ kind: "counter" }, { kind: "json", value: texture.stamped.right });
          const moves = stampedMoves(texture.stamped);
          const history = twinHistory(texture.twin);
          const shaped = shapes(texture.twin.shape);
          const sizes = sized(texture.twin.size);

          const appends = (ops: ReadonlyArray<Op>) => (ledger: Service) =>
            Effect.forEach(ops, (op) => Effect.map(Effect.exit(sendOp(ledger, op)), answered), { concurrency: 1 });

          const groups: ReadonlyArray<{
            readonly id: string;
            readonly program: (ledger: Service) => Effect.Effect<ReadonlyArray<unknown>, never>;
            readonly streams: ReadonlyArray<string>;
            readonly bytes: number;
          }> = [
            {
              id: "(a) appends of every writer's metadata",
              program: appends(
                moves.map((move) => ({ id: move.id, stream: move.stream, entryId: move.id, entry: move.entry })),
              ),
              streams: stampedStreams(moves),
              bytes: ROOMY,
            },
            {
              id: "(e) the histories: resends, JSON-equal resends, reused ids, an id on another stream",
              program: appends([...history.before, ...history.cases]),
              streams: [REQUESTS, OTHER],
              bytes: ROOMY,
            },
            {
              id: "(f) every bad part, between appends that are right",
              program: (ledger) =>
                Effect.forEach(
                  shaped,
                  (shape) =>
                    Effect.map(
                      Effect.exit(
                        sendRaw(ledger, {
                          stream: shape.stream,
                          id: shape.entryId,
                          entry: shape.entry,
                          options: shape.options,
                        }),
                      ),
                      answered,
                    ),
                  { concurrency: 1 },
                ),
              streams: ["s"],
              bytes: ROOMY,
            },
            {
              id: "(g) 2083's steps",
              program: (ledger) => Effect.orDie(walkedSteps(ledger, texture.step)),
              streams: ALL_STREAMS,
              bytes: ROOMY,
            },
          ];

          for (const group of groups) {
            const ran = yield* twins(
              group.program,
              group.streams,
              LedgerMiddleware.wrap(Left, Right),
              scripts().layer,
              group.bytes,
            );

            expect(ran.stamped.answers, `${group.id}: each call answers as on the unwrapped twin`).toEqual(
              ran.unwrapped.answers,
            );
            expect(ran.stamped.log, `${group.id}: the same log`).toEqual(ran.unwrapped.log);
            expect(died(ran.stamped.answers), `${group.id}: no call died`).toEqual([]);
          }

          // (f) each bad part is refused naming the part it is refused for with no stamp at all.
          const direct = yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            return yield* Effect.forEach(
              shaped,
              (shape) =>
                Effect.map(
                  Effect.exit(
                    sendRaw(ledger, {
                      stream: shape.stream,
                      id: shape.entryId,
                      entry: shape.entry,
                      options: shape.options,
                    }),
                  ),
                  answered,
                ),
              { concurrency: 1 },
            );
          }).pipe(Effect.provide(bare()));

          const throughStamps = yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            return yield* Effect.forEach(
              shaped,
              (shape) =>
                Effect.map(
                  Effect.exit(
                    sendRaw(ledger, {
                      stream: shape.stream,
                      id: shape.entryId,
                      entry: shape.entry,
                      options: shape.options,
                    }),
                  ),
                  answered,
                ),
              { concurrency: 1 },
            );
          }).pipe(Effect.provide(wrapped(LedgerMiddleware.wrap(Left, Right), scripts().layer)));

          for (const [at, shape] of shaped.entries()) {
            expect(
              Arr.getUnsafe(throughStamps, at),
              `${shape.id}: refused for its ${shape.part}, as with no stamp`,
            ).toBe(Arr.getUnsafe(direct, at));
            expect(Arr.getUnsafe(direct, at), `${shape.id}: the refusal names the part`).toBe(
              said.badEntry(shape.part),
            );
          }

          // (f) the three sizes, counted with the stamps' bytes: Left holds a fixed value, Right says nothing.
          const fixed = { kind: "json", value: texture.stamped.left } as const;

          for (const each of sizes) {
            const stampedBytes = countBytes(each.stream, each.entryId, each.entry.type, each.entry.body, {
              ...each.entry.metadata,
              left: texture.stamped.left,
            });
            const extra = stampedBytes - each.bytes;
            const limit = each.limit + extra;

            const answer = yield* Effect.gen(function* () {
              const ledger = yield* Ledger;

              return answered(yield* Effect.exit(send(ledger, each.stream, each.entryId, each.entry)));
            }).pipe(
              Effect.provide(
                wrapped(LedgerMiddleware.wrap(Left, Right), leftRight(fixed, { kind: "none" }).layer, limit),
              ),
            );

            expect(answer, `${each.id}, counted with the stamps' bytes`).toBe(
              each.kept ? said.placed(1, 1) : said.tooBig(stampedBytes, limit),
            );
          }

          // (f) at the metadata's own level, and (z): values that are no record, or that turn as they are read. Each is made new for each ledger, since
          // some count their reads: the wrapped ledger answers what the unwrapped one answers, no call dies, and no kept entry holds a writer's left.
          const levels: ReadonlyArray<{ readonly id: string; readonly made: () => ReadonlyArray<Sample<unknown>> }> = [
            { id: "(f) metadata", made: () => metadataShapes(texture.stamped.forged, texture.twin.shape.word) },
            {
              id: "(z) a value that turns as it is read",
              made: () => changes(texture.change).map((change) => ({ id: change.id, value: change.entry })),
            },
          ];

          for (const level of levels) {
            const sentOn = (layer: Layer.Layer<Ledger, E>) =>
              Effect.gen(function* () {
                const ledger = yield* Ledger;
                const made = level.made();

                const answers = yield* Effect.forEach(
                  made,
                  (each, at) =>
                    Effect.map(
                      Effect.exit(sendRaw(ledger, { stream: `m${at}`, id: "e1", entry: each.value })),
                      answered,
                    ),
                  { concurrency: 1 },
                );

                const read = yield* Effect.exit(
                  everything(
                    ledger,
                    made.map((_, at) => `m${at}`),
                  ),
                );

                return { ids: made.map((each) => each.id), answers, read };
              }).pipe(Effect.provide(layer));

            const unwrapped = yield* sentOn(bare());
            const stamped = yield* sentOn(
              wrapped(LedgerMiddleware.wrap(Left, Right), leftRight(fixed, { kind: "none" }).layer),
            );

            for (const [at, id] of stamped.ids.entries()) {
              expect(Arr.getUnsafe(stamped.answers, at), `${level.id}, ${id}: answers as with no stamp`).toBe(
                Arr.getUnsafe(unwrapped.answers, at),
              );
            }

            expect(died(stamped.answers), `${level.id}: no call died`).toEqual([]);
            expect(answerKind(stamped.read), `${level.id}: every stream reads`).toBe("ok");

            const kept = Exit.isSuccess(stamped.read) ? stamped.read.value : [];

            expect(
              kept.filter(
                (entry) => JSON.stringify(entry.metadata["left"]) !== JSON.stringify(viaText(texture.stamped.left)),
              ),
              `${level.id}: every kept entry holds Left's value, never the writer's`,
            ).toEqual([]);
          }
        }),
      run,
    );

    // Plant: in `Checks.decide`, compare the kept metadata too (e); in the wrapper, append under a new child id when the stamps changed (e).
    it.effect.prop(
      "H6 metadata takes no part in a resend: each resend of (e) under stamps whose values changed since the first send, the same body, a JSON-equal one and with a stale expectedRevision, plain and inside a transaction, answers the first Placed and keeps nothing new, and the entry keeps its first metadata",
      { texture: historyTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const scripts = leftRight({ kind: "counter" }, { kind: "counter" });
          const body = reusable(texture.json, texture.leaf);
          const resends: ReadonlyArray<Sample<Json>> = [{ id: "the same body", value: body }, ...equalVariants(body)];

          yield* Effect.gen(function* () {
            const ledger = yield* Ledger;
            const first = yield* send(ledger, REQUESTS, "r1", { type: "Requested", body });
            const firstSaid = said.placed(first.revision, first.position);

            for (const move of noiseMoves(texture, REQUESTS, OTHER)) {
              yield* send(ledger, move.stream, move.id, { type: move.type, body: move.body });
            }

            const before = yield* everything(ledger, [REQUESTS, OTHER]);

            for (const resend of resends) {
              const entry = { type: "Requested", body: resend.value };

              expect(
                answered(yield* Effect.exit(send(ledger, REQUESTS, "r1", entry))),
                `${resend.id}, plain: the first Placed`,
              ).toBe(firstSaid);
              expect(
                answered(yield* Effect.exit(send(ledger, REQUESTS, "r1", entry, { expectedRevision: 0 }))),
                `${resend.id}, plain with a stale expectedRevision: the first Placed`,
              ).toBe(firstSaid);

              const inside = yield* ledger.transaction((tx) => {
                const result = tx.append(REQUESTS, asId("r1"), entry);

                return Result.isSuccess(result)
                  ? said.placed(result.success.revision, result.success.position)
                  : "refused";
              });

              expect(inside, `${resend.id}, inside a transaction: the first Placed`).toBe(firstSaid);
            }

            expect(
              scripts.seen.left.fills > 1 + resends.length,
              "the stamps' values changed since the first send",
            ).toBe(true);
            expect(yield* everything(ledger, [REQUESTS, OTHER]), "nothing new was kept").toEqual(before);
            expect(
              Option.map(
                Arr.findFirst(before, (entry) => entry.id === "r1"),
                (entry) => entry.metadata,
              ),
              "the entry keeps its first metadata",
            ).toEqual(Option.some({ left: 1, right: 1 }));
          }).pipe(Effect.provide(wrapped(LedgerMiddleware.wrap(Left, Right), scripts.layer)));
        }),
      run,
    );

    // Plant: wrap the fills in `Effect.withSpan("ledger.stamp")` (d); read the fills inside the inner append's span (d); write a slot's value as JSON text (d);
    // keep the build's span in what a layer captures (d).
    it.effect.prop(
      "H7 the trace slot comes back whole: each entry's trace slot is exactly the trace id, span id and sampled flag of the innermost span the test opened around its call, and absent with no span, that span is the parent of the call's ledger span, inside a transaction every entry holds the span around the transaction, and a layer built inside a span never writes the build's span",
      { texture: traceTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const watch = yield* watching;
          const opened: Array<Traced> = [];

          /** `effect` inside the drawn spans, the innermost one kept. */
          const within = <A, E2, R>(
            effect: Effect.Effect<A, E2, R>,
            depth: number,
            sampled: ReadonlyArray<number>,
            at: number,
          ) =>
            Arr.range(1, depth).reduce<Effect.Effect<A, E2, R>>(
              (inner, level) =>
                inner.pipe(
                  Effect.withSpan(`test.span.${at}.${level}`, { sampled: Arr.getUnsafe(sampled, level - 1) === 1 }),
                ),
              Effect.flatMap(Effect.orDie(Effect.currentSpan), (span) => {
                opened.push(traced(span));

                return effect;
              }),
            );

          const read = yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            for (const [at, call] of texture.calls.entries()) {
              yield* within(send(ledger, "traced", `t${at}`, PLAIN), call.depth, call.sampled, at);
            }

            yield* send(ledger, "untraced", "u0", PLAIN);

            const last = Arr.getUnsafe(texture.calls, texture.calls.length - 1);

            yield* within(
              ledger.transaction((tx) =>
                Arr.range(1, texture.appended).map((at) => tx.append("in/transaction", asId(`x${at}`), PLAIN)),
              ),
              last.depth,
              last.sampled,
              texture.calls.length,
            );

            return {
              traced: yield* take(ledger, "traced", asRevision(0)),
              untraced: yield* take(ledger, "untraced", asRevision(0)),
              inside: yield* take(ledger, "in/transaction", asRevision(0)),
            };
          }).pipe(Effect.provide(wrapped(LedgerMiddleware.wrap(Trace), traceLayer)), Effect.withTracer(watch.tracer));

          expect(
            read.traced.map((entry) => entry.metadata),
            "each entry holds the innermost span around its call, whole",
          ).toEqual(opened.slice(0, texture.calls.length).map((trace) => ({ trace })));
          expect(
            read.untraced.map((entry) => entry.metadata),
            "a call with no span has no trace slot",
          ).toEqual([{}]);

          const around = Arr.getUnsafe(opened, texture.calls.length);

          expect(
            read.inside.map((entry) => entry.metadata),
            "every entry of the transaction holds the span around it",
          ).toEqual(Arr.range(1, texture.appended).map(() => ({ trace: around })));

          const ledgerSpans = watch.spans.filter(
            (span) => span.name === "ledger.append" || span.name === "ledger.transaction",
          );
          const parents = ledgerSpans
            .filter(
              (span) => span.name === "ledger.transaction" || ledgerSpans.indexOf(span) < texture.calls.length + 1,
            )
            .map((span) => Option.getOrUndefined(Option.map(span.parent, (parent) => parent.spanId)));

          expect(parents, "the span around each call is its ledger span's parent").toEqual([
            ...opened.slice(0, texture.calls.length).map((trace) => trace.spanId),
            undefined,
            around.spanId,
          ]);

          // A layer built inside a span, by Effect.withSpan around its build and by Layer.withSpan: a call with no span has no trace slot, and a call in a span
          // holds that span, never the build's.
          const first = Arr.getUnsafe(texture.calls, 0);
          const sampled = Arr.getUnsafe(first.sampled, 0) === 1;

          const calls = Effect.gen(function* () {
            const ledger = yield* Ledger;

            yield* send(ledger, "built/none", "n1", PLAIN);

            const span = yield* Effect.gen(function* () {
              yield* send(ledger, "built/spanned", "s1", PLAIN);

              return traced(yield* Effect.orDie(Effect.currentSpan));
            }).pipe(Effect.withSpan("test.after.build", { sampled }));

            return {
              span,
              none: (yield* take(ledger, "built/none", asRevision(0))).map((entry) => entry.metadata),
              spanned: (yield* take(ledger, "built/spanned", asRevision(0))).map((entry) => entry.metadata),
            };
          });

          const layered = () => wrapped(LedgerMiddleware.wrap(Trace), traceLayer);

          const builds = [
            {
              id: "Effect.withSpan around Layer.build",
              run: Effect.scoped(
                Effect.flatMap(Layer.build(layered()).pipe(Effect.withSpan("test.build", { sampled })), (built) =>
                  Effect.provide(calls, built),
                ),
              ),
            },
            {
              id: "Layer.withSpan",
              run: Effect.provide(calls, layered().pipe(Layer.withSpan("test.build", { sampled }))),
            },
          ];

          for (const build of builds) {
            const seen = yield* build.run;

            expect(seen.none, `${build.id}: a call with no span has no trace slot`).toEqual([{}]);
            expect(seen.spanned, `${build.id}: a call in a span holds that span`).toEqual([{ trace: seen.span }]);
          }
        }),
      run,
    );

    // Plant: make `wrap`'s `append` an `Effect.fn("ledger.append")` (a); `Effect.annotateCurrentSpan` the stamped metadata (y); `Effect.logDebug` the stamped entry (y).
    it.effect.prop(
      "H8 spans: each call of (a), (d) and (g) through the wrapper ends the same spans, by name, count and attributes, as on the unwrapped twin, one ledger span per call and no other; [secrets] for every flow of (y), no span, log line at any level, or text of the answer or refusal holds a slot's secret in any form",
      { texture: stampSpanTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const moves = stampedMoves(texture.stamped);

          const spanned = (spans: ReadonlyArray<Tracer.Span>) =>
            spans.map((span) => [span.name, ledgerAttributes(span)] as const);

          const groups: ReadonlyArray<{
            readonly id: string;
            readonly program: (ledger: Service) => Effect.Effect<ReadonlyArray<unknown>, never>;
            readonly streams: ReadonlyArray<string>;
          }> = [
            {
              id: "(a) appends",
              program: (ledger) =>
                Effect.forEach(
                  moves,
                  (move) => Effect.map(Effect.exit(send(ledger, move.stream, move.id, move.entry)), answered),
                  {
                    concurrency: 1,
                  },
                ),
              streams: stampedStreams(moves),
            },
            {
              id: "(d) calls inside the test's spans",
              program: (ledger) =>
                Effect.forEach(
                  texture.trace.calls,
                  (call, at) =>
                    Arr.range(1, call.depth).reduce(
                      (inner, level) => inner.pipe(Effect.withSpan(`test.span.${at}.${level}`)),
                      Effect.map(Effect.exit(send(ledger, "traced", `t${at}`, PLAIN)), answered),
                    ),
                  { concurrency: 1 },
                ),
              streams: ["traced"],
            },
            {
              id: "(g) 2083's steps",
              program: (ledger) => Effect.orDie(walkedSteps(ledger, texture.step)),
              streams: ALL_STREAMS,
            },
          ];

          for (const group of groups) {
            const handed: Array<NewEntry> = [];
            const stampedWatch = yield* watching;
            const twinWatch = yield* watching;
            const scripts = leftRight({ kind: "counter" }, { kind: "json", value: texture.stamped.right });

            const runOn = (layer: Layer.Layer<Ledger, E>) =>
              Effect.gen(function* () {
                return yield* group.program(yield* Ledger);
              }).pipe(Effect.provide(layer));

            yield* runOn(
              wrapped(LedgerMiddleware.wrap(Left, Right, Trace), Layer.merge(scripts.layer, traceLayer), ROOMY, handed),
            ).pipe(Effect.withTracer(stampedWatch.tracer));
            yield* runOn(twin(handed)).pipe(Effect.withTracer(twinWatch.tracer));

            expect(spanned(stampedWatch.spans), `${group.id}: the same spans as on the twin`).toEqual(
              spanned(twinWatch.spans),
            );
          }

          // (y) the secret is Left's value.
          const drawn = stampFlows(texture.secret);
          const secret = stampSecret(texture.secret);

          for (const flow of drawn) {
            const watch = yield* watching;
            const log = recording();

            const exit = yield* Effect.gen(function* () {
              const ledger = yield* Ledger;
              const answer = yield* flow.run(ledger);

              if (flow.id === "kept") {
                expect(
                  (yield* take(ledger, "log/stamped", asRevision(0))).map((entry) => entry.metadata),
                  "the secret reached the ledger in Left's slot",
                ).toEqual([{ left: secret }]);
              }

              return answer;
            }).pipe(
              // A span of the caller's own around the flow, so what the wrapper writes on the caller's span is seen too.
              Effect.withSpan("test.flow"),
              Effect.provide(wrapped(LedgerMiddleware.wrap(Left, Right), secretScripts(secret).layer, flow.limit)),
              Effect.provide(log.layer),
              Effect.provideService(References.MinimumLogLevel, "All"),
              Effect.withTracer(watch.tracer),
            );

            expect(answerKind(exit), `${flow.id}: the answer`).toBe(flow.answer);
            expect(
              showsAny([...watch.spans.map(spanText), ...log.lines, ...answerTexts(exit)], needles(texture.secret)),
              `${flow.id}: no span, log line or answer holds the secret in any form`,
            ).toEqual([]);
          }
        }),
      run,
    );

    // Plant: drop the duplicate check (h); drop it from wrapRemote alone (h); catch a throwing function and append unstamped (i).
    it.effect.prop(
      "H9 a wrong build and a broken stamp fail loudly: building wrap or wrapRemote with two tags of one slot, or one tag twice, dies with a defect naming the slot; a fill that dies, or a per-entry function that throws, makes the call die and keeps nothing, and in a transaction keeps none of the step's appends; no defect holds a slot's value",
      { texture: misbuiltTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const secret = stampSecret(texture.secret);
          const holds = { kind: "json", value: secret } as const;

          // (h) two tags of one slot, and one tag twice.
          const builds = [
            {
              id: "two tags of one slot",
              layer: LedgerMiddleware.wrap(Left, LeftAgain).pipe(
                Layer.provide(
                  Layer.mergeAll(
                    bare(),
                    scripted(Left, holds, played()),
                    scripted(LeftAgain, { kind: "none" }, played()),
                  ),
                ),
              ),
            },
            {
              id: "one tag twice",
              layer: LedgerMiddleware.wrap(Left, Left).pipe(
                Layer.provide(Layer.merge(bare(), scripted(Left, holds, played()))),
              ),
            },
            {
              id: "wrapRemote with two tags of one slot",
              layer: LedgerMiddleware.wrapRemote(Left, LeftAgain).pipe(
                Layer.provide(
                  Layer.mergeAll(
                    remoteOnly(),
                    scripted(Left, holds, played()),
                    scripted(LeftAgain, { kind: "none" }, played()),
                  ),
                ),
              ),
            },
            {
              id: "wrapRemote with one tag twice",
              layer: LedgerMiddleware.wrapRemote(Left, Left).pipe(
                Layer.provide(Layer.merge(remoteOnly(), scripted(Left, holds, played()))),
              ),
            },
          ];

          for (const build of builds) {
            const exit = yield* Effect.exit(Effect.scoped(Effect.suspend(() => Layer.build(build.layer))));

            expect(answerKind(exit), `${build.id}: the build dies`).toBe("defect");
            expect(defectText(exit), `${build.id}: the defect names the slot`).toContain("left");
            expect(
              showsAny([defectText(exit) ?? ""], needles(texture.secret)),
              `${build.id}: and holds no slot's value`,
            ).toEqual([]);
          }

          // (i) a fill that dies, and a per-entry function that throws, with Right holding the secret.
          const broken: ReadonlyArray<{ readonly id: string; readonly left: Script; readonly inStep: boolean }> = [
            { id: "a fill that dies, on a plain append", left: { kind: "dies" }, inStep: false },
            { id: "a fill that dies, on a transaction", left: { kind: "dies" }, inStep: true },
            {
              id: "a per-entry function that throws, on a plain append",
              left: { kind: "throws", at: 1 },
              inStep: false,
            },
            {
              id: "a per-entry function that throws, on the second tx.append of a step",
              left: { kind: "throws", at: 2 },
              inStep: true,
            },
          ];

          for (const each of broken) {
            const scripts = leftRight(each.left, holds);

            const ran = yield* Effect.gen(function* () {
              const ledger = yield* Ledger;

              const call: Effect.Effect<unknown, Errors.Refusal | Errors.Failure> = each.inStep
                ? ledger.transaction((tx) =>
                    [1, 2, 3].map((at) =>
                      tx.append(REQUESTS, asId(`i${at}`), { type: "T", body: { leaf: texture.leaf } }),
                    ),
                  )
                : send(ledger, REQUESTS, "i1", { type: "T", body: { leaf: texture.leaf } });

              const exit = yield* Effect.exit(call);

              return { exit, log: yield* take(ledger, REQUESTS, asRevision(0)) };
            }).pipe(Effect.provide(wrapped(LedgerMiddleware.wrap(Left, Right), scripts.layer)));

            expect(answerKind(ran.exit), `${each.id}: the call dies`).toBe("defect");
            expect(ran.log, `${each.id}: nothing is kept`).toEqual([]);
            expect(
              showsAny(answerTexts(ran.exit), needles(texture.secret)),
              `${each.id}: the defect holds no slot's value`,
            ).toEqual([]);
          }
        }),
      run,
    );
  });
};

// ---- admissions (ticket 2085): R3 to R13. The laws hand the subject's ledger the test admissions themselves, so every provider runs them unchanged.

/** A kind of Ledger that takes admissions, as the admission laws reach it. */
export interface AdmissionSubject<E> {
  /** A new, empty ledger with these settings and these admissions, in their order; with no list, the ledger as it is built with none. */
  readonly ledger: <const A extends ReadonlyArray<AnyAdmission> = readonly []>(
    settings: Setting,
    admissions?: A,
  ) => Layer.Layer<Ledger, E, A[number]["Identifier"]>;
}

/** An entry as a law compares it: without the clock's reading. */
type Unclocked = Omit<Entry, "arrivedAt">;

/** What a run of good appends answered, as `answered` writes it, and the log it left on every stream an admission law writes to, oldest first, unclocked. */
interface Admitted {
  readonly answers: ReadonlyArray<string>;
  readonly log: ReadonlyArray<Unclocked>;
}

/** Every entry a ledger holds on the admission laws' streams and on `more`, in the order of the log, without the clock's reading. */
const admittedLog = (ledger: Service, more: ReadonlyArray<string> = []) =>
  Effect.map(everything(ledger, [...new Set([...ADMIT_STREAMS, ...more])]), (entries) =>
    entries.toSorted((one, other) => one.position - other.position).map(unclocked),
  );

/** The good appends, sent in order on the ledger of `layer`: what each answered, and the log after. */
const appendAll = <E>(layer: Layer.Layer<Ledger, E>, moves: ReadonlyArray<Good>) =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;
    const answers: Array<string> = [];

    for (const move of moves) {
      answers.push(
        answered(yield* Effect.exit(send(ledger, move.stream, move.id, { type: move.type, body: move.body }))),
      );
    }

    const admitted: Admitted = { answers, log: yield* admittedLog(ledger) };

    return admitted;
  }).pipe(Effect.provide(layer));

/** The model's run of the same appends under the same rules: what each answers, the log, and every call of an admission. */
const modeled = (rules: ReadonlyArray<Rule>, moves: ReadonlyArray<Good>) => {
  const log: Log = [];
  const calls: Array<Call> = [];
  const answers = moves.map((move) => modelAdmit(log, rules, move, calls));

  return { answers, log: log.map(unclocked), calls };
};

/** The kind of the rule whose tag refused, for each refusal of a run. */
const refusalKinds = (rules: ReadonlyArray<Rule>, answers: ReadonlyArray<string>): ReadonlyArray<string> =>
  answers.flatMap((answer) =>
    RULE_TAGS.flatMap((tag, at) =>
      answer.includes(JSON.stringify(tag.key))
        ? [
            Arr.get(rules, at).pipe(
              Option.map((rule) => rule.kind),
              Option.getOrElse(() => "none"),
            ),
          ]
        : [],
    ),
  );

/** A placement as `placed <revision>`, anything else as `answered` writes it: what a ledger with charges answers like one with none, positions apart. */
const unplaced = (answer: string): string => answer.replace(/^(placed \d+) \d+$/u, "$1");

/** The entries of a log that are no charge. */
const uncharged = (log: ReadonlyArray<Unclocked>): ReadonlyArray<Unclocked> =>
  log.filter((each) => !QUOTAS.includes(each.stream));

/** An append a law sends past the types: any value in any part, and options when it has some. */
interface Sent {
  readonly id: string;
  readonly stream: unknown;
  readonly entryId: unknown;
  readonly entry: unknown;
  readonly options?: unknown;
}

/**
 * The calls of (d), (e) and (f), made new on each call since some count their reads: slice 2's history, a resend and a new id with a stale expectedRevision,
 * and every shape, then a good append.
 */
const skippedCalls = (texture: Drawn<typeof twinTexture>): ReadonlyArray<Sent> => {
  const history = twinHistory(texture);

  return [
    ...history.before,
    ...history.cases,
    {
      ...Arr.getUnsafe(history.before, 0),
      id: "(d) a resend with a stale expectedRevision",
      options: { expectedRevision: 0 },
    },
    {
      id: "(e) a new id with a stale expectedRevision",
      stream: REQUESTS,
      entryId: "stale",
      entry: { type: "T", body: {} },
      options: { expectedRevision: 0 },
    },
    ...shapes(texture.shape),
    {
      id: "a good append after the shapes",
      stream: REQUESTS,
      entryId: "after",
      entry: { type: "T", body: { after: true } },
    },
  ];
};

/** Each call sent in order: what each answered. */
const sendAll = (ledger: Service, calls: ReadonlyArray<Sent>) =>
  Effect.forEach(
    calls,
    (call) =>
      Effect.map(
        Effect.exit(
          sendRaw(ledger, { stream: call.stream, id: call.entryId, entry: call.entry, options: call.options }),
        ),
        answered,
      ),
    { concurrency: 1 },
  );

/** The admission and reason of the refusal a call failed with, or nothing when it did not fail with an `AdmissionRefused`. */
const admissionRefusal = (exit: Exit.Exit<unknown, unknown>): readonly [string, string] | undefined => {
  const error = Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

  return Schema.is(Errors.AdmissionRefused)(error) ? [error.admission, error.reason] : undefined;
};

/** Whether a value thrown or answered is an `Error`, and no refusal: what a call of a closed handle throws. */
const isPlainError = (value: unknown): boolean => value instanceof Error && !Schema.is(Errors.Refusal)(value);

export const admissions = <E>(name: string, subject: AdmissionSubject<E>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };

  /** The subject's ledger under a list of admissions, with their layers. */
  const under = (rules: ReadonlyArray<Rule | Given>, seen: Recorder, bytes: number = ROOMY): Layer.Layer<Ledger, E> => {
    const made = admitting(rules, seen);

    return subject.ledger(settingsWithLimit(bytes), made.tags).pipe(Layer.provide(made.layer));
  };

  describe(`${name}: the admission laws of a Ledger`, () => {
    // Plant: run every admission and answer the last refusal (a); run the list reversed (a); skip step 11 when the list has one admission (a); hand `admit` an
    // entry without its metadata key when none was sent, as the caller's entry is (a); call `admit` detached from its service (a).
    it.effect.prop(
      "R3 every admission must pass, in order: over (a), each admission a class whose admit is a method that reads this, each append answers what the model answers, kept exactly when every admission lets it in and refused as AdmissionRefused with the first refusing admission's key and reason, no later admission called; each admission saw an incoming entry equal to what was kept, or would have been; and (b) the empty list answers and keeps exactly what the ledger with no list does",
      { texture: admittedTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const moves = admittedMoves(texture);
          const reached = new Set<string>();

          for (const listed of admissionLists(texture)) {
            const seen = recorder();
            const got = yield* appendAll(under(listed.rules, seen), moves);
            const model = modeled(listed.rules, moves);

            expect(got.answers, `${listed.id}: each append answers as the model says`).toEqual(model.answers);
            expect(
              seen.calls.map((each) => [each.admission, each.incoming]),
              `${listed.id}: the admissions called, in order, and what each was handed`,
            ).toEqual(model.calls.map((each) => [each.admission, each.incoming]));

            for (const call of seen.calls) {
              const kept = got.log.find((each) => each.stream === call.incoming.stream && each.id === call.incoming.id);

              if (kept !== undefined) {
                const { stream, id, type, body, metadata } = kept;

                expect(call.incoming, `${listed.id}: ${id} was handed what it is kept with`).toEqual(
                  viaText({ stream, id, type, body, metadata }),
                );
              }
            }

            for (const kind of refusalKinds(listed.rules, got.answers)) {
              reached.add(kind);
            }
          }

          expect([...reached].toSorted(), "every kind of admission refused an append").toEqual([
            "charge",
            "reader",
            "refuse",
          ]);

          // (b): the empty list and no list at all, on the same appends.
          const empty = yield* appendAll(subject.ledger(settingsWithLimit(ROOMY), []), moves);
          const none = yield* appendAll(subject.ledger(settingsWithLimit(ROOMY)), moves);

          expect(empty, "(b) the empty list answers and keeps what the ledger with no list does").toEqual(none);
          expect(
            none.answers.every((answer) => answer.startsWith("placed")),
            "(b) with no admission every good append is kept",
          ).toBe(true);
        }),
      run,
    );

    // Plant: keep the admissions' draft, charges and all, on a refusal (a, c); place the entry before the charges (a).
    it.effect.prop(
      "R4 a refusal undoes everything, and a charge commits with its entry: over (a), the log is what the model keeps, each admitted append's charges sit at the positions just before it, and the positions have no gap, so a later append takes the place it would have had had the refused one never run; for (c), two charges in both orders keep the same entries at the same places, each refused append keeps nothing in either order, and only the refusing admission and its reason differ",
      { texture: admittedTexture, order: ordersTexture },
      ({ texture, order }) =>
        Effect.gen(function* () {
          const moves = admittedMoves(texture);
          const charged = { count: 0 };

          for (const listed of admissionLists(texture)) {
            const got = yield* appendAll(under(listed.rules, recorder()), moves);

            expect(got.log, `${listed.id}: the log the model keeps`).toEqual(modeled(listed.rules, moves).log);
            expect(
              got.log.map((each) => each.position),
              `${listed.id}: no position was given to a refused append`,
            ).toEqual(got.log.map((_, at) => at + 1));

            const quotas = listed.rules.flatMap((rule) => (rule.kind === "charge" ? [rule.quota] : []));

            for (const [at, entry] of got.log.entries()) {
              if (QUOTAS.includes(entry.stream) || quotas.length === 0) {
                continue;
              }

              // The entry's charges: one on each quota of its list, in the list's order, just before it.
              const before = got.log.slice(Math.max(0, at - quotas.length), at);

              expect(
                before.map((each) => [each.stream, each.type, each.body]),
                `${listed.id}: ${entry.id}'s charges sit just before it`,
              ).toEqual(quotas.map((quota) => [quota, CHARGE_TYPE, { stream: entry.stream, id: entry.id }]));
              charged.count += 1;
            }
          }

          expect(charged.count > 0, "an entry was kept with its charges").toBe(true);

          // (c): two charges, in both orders, on the same appends.
          const made = orders(order);
          const forward: ReadonlyArray<Rule> = [made.first, made.second];
          const backward: ReadonlyArray<Rule> = [made.second, made.first];
          const one = yield* appendAll(under(forward, recorder()), made.moves);
          const other = yield* appendAll(under(backward, recorder()), made.moves);

          expect(one.log, "(c) first, then second: the log the model keeps").toEqual(modeled(forward, made.moves).log);
          expect(other.log, "(c) second, then first: the log the model keeps").toEqual(
            modeled(backward, made.moves).log,
          );
          expect(uncharged(other.log), "(c) both orders keep the same entries at the same places").toEqual(
            uncharged(one.log),
          );
          expect(one.answers.map(unplaced), "(c) the same appends are kept in both orders").toEqual(
            other.answers.map((answer, at) =>
              answer.includes("AdmissionRefused") ? unplaced(Arr.getUnsafe(one.answers, at)) : unplaced(answer),
            ),
          );
          expect(
            one.answers.map((answer) => answer.includes("AdmissionRefused")),
            "(c) an append refused in one order is refused in the other",
          ).toEqual(other.answers.map((answer) => answer.includes("AdmissionRefused")));
          expect(
            one.answers.some((answer) => answer.includes("AdmissionRefused")),
            "(c) an append is refused",
          ).toBe(true);
        }),
      run,
    );

    // Plant: route the admissions' handle's `append` through the admissions (a): the counts grow.
    it.effect.prop(
      "R5 an admission's append runs no admission: over (a), each admission is called once for each append that reaches it, as the model says, and never for a charge, also when another admission of the list would refuse a charge's type",
      { texture: admittedTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const moves = admittedMoves(texture);
          const refusesCharges: Rule = { kind: "refuse", types: [CHARGE_TYPE], reason: "no charge" };
          const charge: Rule = { kind: "charge", quota: Arr.getUnsafe(QUOTAS, 0), limit: 1_000, reason: "full" };

          const lists = [
            ...admissionLists(texture),
            { id: "a charge before a rule that refuses charges", rules: [charge, refusesCharges] },
            { id: "a rule that refuses charges before a charge", rules: [refusesCharges, charge] },
          ];

          for (const listed of lists) {
            const seen = recorder();
            const got = yield* appendAll(under(listed.rules, seen), moves);

            expect(
              seen.calls.map((call) => [call.admission, call.incoming.stream, call.incoming.id]),
              `${listed.id}: each admission was called for the appends the model calls it for`,
            ).toEqual(
              modeled(listed.rules, moves).calls.map((call) => [
                call.admission,
                call.incoming.stream,
                call.incoming.id,
              ]),
            );
            expect(
              seen.calls.filter((call) => call.incoming.type === CHARGE_TYPE || QUOTAS.includes(call.incoming.stream)),
              `${listed.id}: no admission was asked about a charge`,
            ).toEqual([]);

            if (listed.rules.includes(refusesCharges)) {
              expect(
                got.answers.every((answer) => answer.startsWith("placed")),
                `${listed.id}: every append is kept, with its charge`,
              ).toBe(true);
            }
          }
        }),
      run,
    );

    // Plant: run step 11 before `decide` (d), a resend is asked about; run it before the expected revision (e), a stale new id is asked about.
    it.effect.prop(
      "R6 the id and the checks come first: for (d), (e) and (f), a ledger with two admissions answers what the ledger with no list answers (the first Placed, IdReused, RevisionConflict, BadEntry naming its part, TooBig with its counts), positions apart, keeps the same entries, and asks its admissions only about the new entries that pass every check, each charged once; a ledger with one pass answers and keeps exactly what the one with no list does",
      { texture: twinTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const charge: Rule = { kind: "charge", quota: Arr.getUnsafe(QUOTAS, 0), limit: 1_000_000, reason: "full" };
          const pass: Rule = { kind: "pass" };

          const runOn = <X>(layer: Layer.Layer<Ledger, X>, calls: () => ReadonlyArray<Sent>) =>
            Effect.gen(function* () {
              const ledger = yield* Ledger;
              const made = calls();
              const answers = yield* sendAll(ledger, made);
              const streams = made.flatMap((call) => (Predicate.isString(call.stream) ? [call.stream] : []));

              return { answers, log: yield* admittedLog(ledger, streams) };
            }).pipe(Effect.provide(layer));

          const sizes = twinSizes(texture);

          // The sizes run under a small limit that a charge may not fit, so their list is two passes; the charge is (d), (e) and (f)'s.
          const runs: ReadonlyArray<{
            readonly id: string;
            readonly calls: () => ReadonlyArray<Sent>;
            readonly bytes: number;
            readonly rules: ReadonlyArray<Rule>;
          }> = [
            { id: "(d), (e) and (f)", calls: () => skippedCalls(texture), bytes: ROOMY, rules: [charge, pass] },
            {
              id: "(f) the sizes",
              calls: () => sizes.map((each) => each.op),
              bytes: Arr.getUnsafe(sizes, 0).limit,
              rules: [pass, pass],
            },
          ];

          for (const { id, calls, bytes, rules } of runs) {
            const none = yield* runOn(subject.ledger(settingsWithLimit(bytes)), calls);
            const passing = recorder();
            const passed = yield* runOn(under([pass], passing, bytes), calls);
            const seen = recorder();
            const listed = yield* runOn(under(rules, seen, bytes), calls);

            expect(passed, `${id}: one pass answers and keeps what no list does`).toEqual(none);
            expect(
              listed.answers.map(unplaced),
              `${id}: two admissions answer what no list does, positions apart`,
            ).toEqual(none.answers.map(unplaced));

            const unplacedLog = (log: ReadonlyArray<Unclocked>) =>
              uncharged(log).map((each) => {
                const { position: _, ...rest } = each;

                return rest;
              });

            expect(unplacedLog(listed.log), `${id}: and keep the same entries`).toEqual(unplacedLog(none.log));

            // The new entries that pass every check: what the ledger with no list kept.
            const fresh = none.log.map((each) => each.id);

            const asked = (made: ReadonlyArray<Call>, admission: string) =>
              made.filter((call) => call.admission === admission).map((call) => call.incoming.id);

            expect(fresh.length > 0, `${id}: some appends are new`).toBe(true);
            expect(
              asked(passing.calls, RuleOne.key),
              `${id}: the pass alone was asked about each new entry, and nothing else`,
            ).toEqual(fresh);
            expect(
              asked(seen.calls, RuleOne.key),
              `${id}: the first of two was asked about each new entry, and nothing else`,
            ).toEqual(fresh);
            expect(asked(seen.calls, RuleTwo.key), `${id}: and so was the second`).toEqual(fresh);
            expect(
              listed.log
                .filter((each) => each.stream === Arr.getUnsafe(QUOTAS, 0))
                .map((each) => chargeOf(each.body).id),
              `${id}: each new entry was charged once`,
            ).toEqual(rules.includes(charge) ? fresh : []);
          }
        }),
      run,
    );

    // Plant: skip step 11 when `metadata.identity._tag` is "direct" (g); hand `admit` metadata `{}` (g).
    it.effect.prop(
      "R7 every admission runs on every entry, and reads its slots as kept: for (g), every class of metadata is asked about once, the direct-shaped identity included, each incoming entry's metadata is what the entry is kept with, and through wrap(Left) the left slot is the stamp's and never the forgery",
      { texture: metadataTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const classes = admittedMetadata(texture);
          const seen = recorder();

          const kept = yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            for (const [at, each] of classes.entries()) {
              const entry =
                each.value === undefined
                  ? { type: "T", body: { at } }
                  : { type: "T", body: { at }, metadata: each.value };

              yield* send(ledger, REQUESTS, `g${at}`, entry);
            }

            return yield* take(ledger, REQUESTS, asRevision(0));
          }).pipe(Effect.provide(under([{ kind: "pass" }, { kind: "pass" }], seen)));

          expect(kept.length, "every class is kept").toBe(classes.length);

          for (const admission of [RuleOne.key, RuleTwo.key]) {
            const calls = seen.calls.filter((call) => call.admission === admission);

            expect(calls.length, `${admission} was asked about every class once`).toBe(classes.length);

            for (const [at, each] of classes.entries()) {
              const metadata = Arr.getUnsafe(calls, at).incoming.metadata;

              expect(metadata, `${admission}, ${each.id}: the metadata the entry is kept with`).toEqual(
                Arr.getUnsafe(kept, at).metadata,
              );
              expect(metadata, `${admission}, ${each.id}: and the metadata sent`).toEqual(viaRecord(each.value ?? {}));
            }
          }

          // Through a stamp: the writer forges `left`, and the admission reads the stamp's.
          const stamped = recorder();
          const made = admitting([{ kind: "pass" }], stamped);

          const read = yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            yield* send(ledger, REQUESTS, "forged", {
              type: "T",
              body: {},
              metadata: { left: texture.forged, other: texture.word },
            });

            return yield* take(ledger, REQUESTS, asRevision(0));
          }).pipe(
            Effect.provide(
              LedgerMiddleware.wrap(Left).pipe(
                Layer.provide(
                  Layer.merge(
                    subject.ledger(settingsWithLimit(ROOMY), made.tags).pipe(Layer.provide(made.layer)),
                    scripted(Left, { kind: "json", value: texture.stamp }, played()),
                  ),
                ),
              ),
            ),
          );

          const handed = Arr.getUnsafe(stamped.calls, 0).incoming.metadata;

          expect(handed, "through wrap(Left): the stamp's left, and the writer's other slot").toEqual(
            viaRecord({ left: texture.stamp, other: texture.word }),
          );
          expect(handed, "and what the entry is kept with").toEqual(Arr.getUnsafe(read, 0).metadata);
        }),
      run,
    );

    // Plant: answer the refusal as `tx.append`'s `Result` (h); keep the draft when the step caught the refusal and returned (h); run a step's admissions on the
    // state from before the step (h), the reader misses the blocker.
    it.effect.prop(
      "R8 inside a step: for (h), an admission's refusal fails the transaction with that AdmissionRefused and keeps nothing, the step's earlier appends and every charge, also when the step caught it and returned; the refused tx.append throws it, every handle call after it throws an Error, and no tx.append answers it as a Result; an admitted step keeps each append with its charge just before it; a step that throws after its appends keeps neither; and a reader inside a step sees the step's earlier appends",
      { texture: admittedStepTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const reason = `stop ${texture.word}`;
          const charge: Rule = { kind: "charge", quota: Arr.getUnsafe(QUOTAS, 0), limit: 1_000, reason: "full" };
          const rules: ReadonlyArray<Rule> = [charge, { kind: "refuse", types: [STOP_TYPE], reason }, { kind: "pass" }];
          const refused = texture.stopAt >= 1 && texture.stopAt <= texture.appends;

          for (const way of STEP_WAYS) {
            const seen = recorder();
            const step: StepSeen = { appends: [], after: [] };

            const ran = yield* Effect.gen(function* () {
              const ledger = yield* Ledger;

              for (let at = 1; at <= texture.held; at += 1) {
                yield* send(ledger, STEP_STREAM, `h${at}`, { type: "T", body: { at } });
              }

              const before = yield* admittedLog(ledger);
              const exit = yield* Effect.exit(ledger.transaction(admittedStep(way, texture, step)));

              return { before, exit, after: yield* admittedLog(ledger) };
            }).pipe(Effect.provide(under(rules, seen)));

            const label = `${way}, ${texture.appends} appends, refused at ${texture.stopAt}`;

            for (const each of step.appends) {
              expect(
                Result.isResult(each.value) &&
                  Result.isFailure(each.value) &&
                  Predicate.isTagged(each.value.failure, "AdmissionRefused"),
                `${label}: no tx.append answers AdmissionRefused as a Result`,
              ).toBe(false);
            }

            if (way === "throws after its appends" && !refused) {
              expect(answerKind(ran.exit), `${label}: the step threw, so the transaction dies`).toBe("defect");
              expect(ran.after, `${label}: and keeps neither the appends nor their charges`).toEqual(ran.before);
              continue;
            }

            if (!refused) {
              expect(Exit.isSuccess(ran.exit) ? ran.exit.value : "failed", `${label}: the step's answer`).toBe(
                texture.appends,
              );

              const kept = ran.after.slice(ran.before.length);

              expect(
                kept.map((each) => [each.stream, each.type]),
                `${label}: each append kept with its charge just before it`,
              ).toEqual(
                Arr.range(1, texture.appends).flatMap(() => [
                  [Arr.getUnsafe(QUOTAS, 0), CHARGE_TYPE],
                  [STEP_STREAM, "T"],
                ]),
              );

              // What the pass after the charge saw of each append: the step's earlier appends, and the charge before it.
              const views = seen.calls
                .filter((call) => call.admission === RuleThree.key)
                .slice(texture.held)
                .map((call) => call.view);

              expect(
                views.map((view) => [view.own.revision, Arr.getUnsafe(view.quotas, 0)]),
                `${label}: each admission saw the step's earlier appends`,
              ).toEqual(Arr.range(1, texture.appends).map((at) => [texture.held + at - 1, texture.held + at]));
              continue;
            }

            expect(admissionRefusal(ran.exit), `${label}: the transaction fails with the refusal`).toEqual([
              RuleTwo.key,
              reason,
            ]);
            expect(ran.after, `${label}: and keeps nothing`).toEqual(ran.before);

            if (way !== "lets the refusal through" && way !== "throws after its appends") {
              const thrown = Arr.getUnsafe(step.appends, texture.stopAt - 1);

              expect(
                thrown.threw && Predicate.isTagged(thrown.value, "AdmissionRefused"),
                `${label}: the refused tx.append throws the refusal`,
              ).toBe(true);
              expect(
                [...step.appends.slice(texture.stopAt), ...step.after].map(
                  (each) => each.threw && isPlainError(each.value),
                ),
                `${label}: every handle call after it throws an Error`,
              ).toEqual([...step.appends.slice(texture.stopAt), ...step.after].map(() => true));
            }

            if (way === "catches it and calls the handle again") {
              expect(step.after.length, `${label}: the step called read, get, head and append again`).toBe(4);
            }
          }

          // A reader inside a step: the blocker the step appended stops its next append.
          for (const caught of [false, true]) {
            const step: StepSeen = { appends: [], after: [] };

            const ran = yield* Effect.gen(function* () {
              const ledger = yield* Ledger;
              const exit = yield* Effect.exit(ledger.transaction(blockedStep(caught, step)));

              return { exit, after: yield* admittedLog(ledger) };
            }).pipe(
              Effect.provide(under([{ kind: "reader", look: Arr.getUnsafe(LOOKS, texture.look), reason }], recorder())),
            );

            expect(
              admissionRefusal(ran.exit),
              `a reader inside a step${caught ? ", the step catching" : ""}: refused by what the step appended`,
            ).toEqual([RuleOne.key, reason]);
            expect(ran.after, "and nothing is kept").toEqual([]);
          }
        }),
      run,
    );

    // Plant: put the entry in the draft before step 11 (a), `get` of its own id is some; give each admission a handle over the state before any charge (a); give
    // every admission one handle (a).
    it.effect.prop(
      "R9 the admission's handle: over (a), what each admission's read, get and head showed is what the model's handle shows, the log without the entry it admits and with the earlier admissions' charges of this append; each call gets its own handle, and a call of a handle after its admit returned throws an Error naming the call",
      { texture: admittedTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const moves = admittedMoves(texture);

          for (const listed of admissionLists(texture)) {
            const seen = recorder();

            yield* appendAll(under(listed.rules, seen), moves);

            expect(
              seen.calls.map((call) => call.view),
              `${listed.id}: what each admission's handle showed`,
            ).toEqual(modeled(listed.rules, moves).calls.map((call) => call.view));
            expect(
              seen.calls.filter((call) => call.view.held),
              `${listed.id}: no admission found the entry it admits`,
            ).toEqual([]);
            expect(
              new Set(seen.handles.map((each) => each.tx)).size,
              `${listed.id}: each call got its own handle`,
            ).toBe(seen.handles.length);

            for (const each of seen.handles.slice(0, 3)) {
              const late = [
                ["read", attempt(() => each.tx.read(REQUESTS, asRevision(0)))],
                ["get", attempt(() => each.tx.get(REQUESTS, asId("o0")))],
                ["head", attempt(() => each.tx.head(REQUESTS))],
                ["append", attempt(() => each.tx.append(REQUESTS, asId("late"), PLAIN))],
              ] as const;

              for (const [call, outcome] of late) {
                expect(
                  outcome.threw && isPlainError(outcome.value),
                  `${listed.id}: a late ${call} throws an Error`,
                ).toBe(true);
                expect(
                  outcome.value instanceof Error ? outcome.value.message : "",
                  `${listed.id}: naming the call`,
                ).toContain(call);
              }
            }
          }
        }),
      run,
    );

    // Plant: catch a throw and treat it as a pass (i); treat any truthy answer as a pass (i); drop the stream guard (i), the entry is kept after the admission's own;
    // drop the duplicate check (j); drop the check that a key is text (j); read a key again after its check (j, the turning key); leave the plain append's admissions outside `gate.during` (i), the inner append is kept and lost; let the gate say only that
    // the ledger was called, not by which admission (i, the catching call); read a failure's reason twice, outside a try (i, the turning
    // reason: it must refuse with its first reading).
    it.effect.prop(
      "R10 a broken admission fails loudly and keeps nothing: each way of (i) dies with a defect that names the admission's key, on a plain append and on a step's second tx.append (the transaction dies too, also when the step catches), and keeps nothing, an admission that calls the ledger and catches the throw included, while one whose reason turns from text into a number after its first read is refused with that first reading and keeps nothing; the charge before it included; a thrown refusal dies too; and (j) a list holding one tag twice, or a tag whose key is no text, dies when the layer is built, naming the key or showing what it got",
      { texture: brokenTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const charge: Rule = { kind: "charge", quota: Arr.getUnsafe(QUOTAS, 0), limit: 1_000, reason: "full" };

          for (const way of BROKEN_WAYS) {
            for (const where of [
              "a plain append",
              "a step's second tx.append",
              "a step's second tx.append, caught",
            ] as const) {
              const holder: Holder = { ledger: undefined };
              const admission: Given = { kind: "given", admission: broken(way, holder, texture.word) };

              const ran = yield* Effect.gen(function* () {
                const ledger = yield* Ledger;

                holder.ledger = ledger;

                if (where === "a plain append") {
                  yield* send(ledger, STEP_STREAM, "g1", { type: "T", body: { leaf: texture.leaf } });
                }

                const before = yield* admittedLog(ledger);

                const call: Effect.Effect<unknown, Errors.Refusal | Errors.Failure> =
                  where === "a plain append"
                    ? send(ledger, STEP_STREAM, "b1", { type: BREAK_TYPE, body: { leaf: texture.leaf } })
                    : ledger.transaction(breakingStep(where.endsWith("caught"), texture.leaf));

                const exit = yield* Effect.exit(call);

                return { before, exit, after: yield* admittedLog(ledger) };
              }).pipe(Effect.provide(under([charge, admission], recorder())));

              if (way === "answers a failure whose reason is text when read once and a number after") {
                // The reason is read once: the text it gave then is the refusal's reason, and nothing turns after.
                expect(
                  admissionRefusal(ran.exit),
                  `${way}, on ${where}: refused with the reason as first read`,
                ).toEqual([RuleTwo.key, texture.word]);
              } else {
                expect(answerKind(ran.exit), `${way}, on ${where}: the call dies`).toBe("defect");
                expect(defectText(ran.exit), `${way}, on ${where}: the defect names the admission`).toContain(
                  RuleTwo.key,
                );
              }

              expect(ran.after, `${way}, on ${where}: and nothing is kept`).toEqual(ran.before);
            }
          }

          // (j) one tag twice.
          const made = admitting([{ kind: "pass" }], recorder());
          const exit = yield* Effect.exit(
            Effect.scoped(
              Effect.suspend(() =>
                Layer.build(
                  subject.ledger(settingsWithLimit(ROOMY), [RuleOne, RuleOne]).pipe(Layer.provide(made.layer)),
                ),
              ),
            ),
          );

          expect(answerKind(exit), "(j) a list holding one tag twice: the build dies").toBe("defect");
          expect(defectText(exit), "(j) naming the key").toContain(RuleOne.key);

          // (j) a tag whose key is no text.
          for (const odd of ODD_KEYS) {
            const tag = oddTag(odd.key);
            const exitOdd = yield* Effect.exit(
              Effect.scoped(
                Effect.suspend(() =>
                  Layer.build(
                    subject
                      .ledger(settingsWithLimit(ROOMY), [tag])
                      .pipe(Layer.provide(Layer.succeed(tag, tag.of({ admit: () => Result.void })))),
                  ),
                ),
              ),
            );

            expect(answerKind(exitOdd), `(j) a key that is ${odd.id}: the build dies`).toBe("defect");
            expect(defectText(exitOdd), `(j) a key that is ${odd.id}: naming it as no text`).toMatch(/key/u);
            expect(defectText(exitOdd), `(j) a key that is ${odd.id}: showing what it got`).toContain(odd.shown);
          }

          // (j) a key that is a BigInt on one of its first reads and text on the others: the build dies, or the admission is named by the text it gave, and a
          // step that catches its refusal keeps nothing.
          for (const turnAt of [1, 2, 3, 4, 5, 6]) {
            const tag = turningTag(turnAt);
            const refusing = tag.of({ admit: (entry) => (entry.type === STOP_TYPE ? Result.fail("no") : Result.void) });

            const ran = yield* Effect.exit(
              Effect.gen(function* () {
                const ledger = yield* Ledger;
                const plain = yield* Effect.exit(send(ledger, STEP_STREAM, "a", { type: STOP_TYPE, body: {} }));
                const stepped = yield* Effect.exit(ledger.transaction(blockedByStop()));

                return { plain, stepped, log: yield* admittedLog(ledger) };
              }).pipe(
                Effect.provide(
                  subject.ledger(settingsWithLimit(ROOMY), [tag]).pipe(Layer.provide(Layer.succeed(tag, refusing))),
                ),
              ),
            );

            const label = `(j) a key that is a BigInt on read ${turnAt}`;

            if (Exit.isFailure(ran)) {
              expect(answerKind(ran), `${label}: the build dies`).toBe("defect");
              continue;
            }

            expect(
              admissionRefusal(ran.value.plain),
              `${label}: a plain append is refused, naming the key as the text it read`,
            ).toEqual([TURNING_KEY, "no"]);
            expect(
              admissionRefusal(ran.value.stepped),
              `${label}: a step that catches the refusal fails with it`,
            ).toEqual([TURNING_KEY, "no"]);
            expect(ran.value.log, `${label}: and nothing is kept`).toEqual([]);
          }
        }),
      { ...run, arbitrary: { ...run.arbitrary, runs: Math.max(1, Math.round((options.runs * 2) / 3)) } },
    );

    // Plant: hand every admission one parsed incoming entry (k); keep the entry from the incoming entry (k).
    it.effect.prop(
      "R11 an admission cannot change what is kept or what the next one sees: for (k), whatever the scribbler did to its incoming entry, the next admission is handed the entry as sent, and the entry is kept as sent",
      { texture: scribbleTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const sent: ReadonlyArray<SentEntry> = [
            { type: "T", body: texture.body, metadata: texture.metadata },
            {
              type: "T",
              body: { list: [1, { deep: [texture.leaf] }], more: { k: "v" } },
              metadata: { slot: { deep: [texture.leaf] }, other: [1, 2] },
            },
            { type: "T", body: [[texture.leaf], { k: [texture.leaf] }], metadata: { slot: [[1]] } },
          ];

          const seen = recorder();

          const kept = yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            for (const [at, entry] of sent.entries()) {
              yield* send(ledger, REQUESTS, `k${at}`, entry);
            }

            return yield* take(ledger, REQUESTS, asRevision(0));
          }).pipe(Effect.provide(under([{ kind: "given", admission: scribbler }, { kind: "pass" }], seen)));

          expect(
            seen.calls.map((call) => call.admission),
            "the admission after the scribbler was asked about every entry",
          ).toEqual(sent.map(() => RuleTwo.key));

          for (const [at, entry] of sent.entries()) {
            const expected = {
              stream: REQUESTS,
              id: `k${at}`,
              type: entry.type,
              body: viaText(entry.body),
              metadata: viaRecord(entry.metadata ?? {}),
            };

            expect(
              Arr.getUnsafe(seen.calls, at).incoming,
              `k${at}: the next admission is handed the entry as sent`,
            ).toEqual(expected);

            const { position: _, revision: __, arrivedAt: ___, ...rest } = Arr.getUnsafe(kept, at);

            expect(rest, `k${at}: and it is kept as sent`).toEqual(expected);
          }
        }),
      run,
    );
  });
};

export const admissionSpans = <E>(name: string, subject: AdmissionSubject<E>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };

  /** The subject's ledger under a list of admissions, with their layers. */
  const under = (rules: ReadonlyArray<Rule | Given>): Layer.Layer<Ledger, E> => {
    const made = admitting(rules, recorder());

    return subject.ledger(settingsWithLimit(ROOMY), made.tags).pipe(Layer.provide(made.layer));
  };

  describe(`${name}: the admission span and log laws of a Ledger`, () => {
    // Plant: make a span around the admissions (l); set the admission's key on every append span (l); count only the step's own appends in the batch count (l).
    it.effect.prop(
      "R12 spans: for (l), a refused append ends exactly one ledger.append span, failed, with error.type AdmissionRefused and kalfa.ledger.admission the key, and no answer, revision or position; a refused transaction's one ledger.transaction span has the same two; a broken call has error.type _OTHER; a kept or resent call has no kalfa.ledger.admission; no admission and no charge makes a span; and a kept transaction's messaging.batch.message_count counts its charges",
      { texture: admittedSpanTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const reason = `stop ${texture.word}`;
          const charge: Rule = { kind: "charge", quota: Arr.getUnsafe(QUOTAS, 0), limit: 1_000, reason: "full" };
          const rules: ReadonlyArray<Rule | Given> = [
            charge,
            { kind: "refuse", types: [STOP_TYPE], reason },
            { kind: "given", admission: broken("throws an Error", { ledger: undefined }, texture.word) },
          ];

          const entry = (type: string) => ({ type, body: { leaf: texture.leaf } });
          const step = (types: ReadonlyArray<string>, caught: boolean) => (tx: Transaction) =>
            types.map((type, at) => {
              const append = () => tx.append(REQUESTS, asId(`t-${type}-${at}`), entry(type));

              return caught ? attempt(append) : append();
            });

          const plain = Arr.replicate("T", texture.appends);

          const calls: ReadonlyArray<{
            readonly id: string;
            readonly span: string;
            readonly outcome: string;
            readonly call: (ledger: Service) => Effect.Effect<unknown, Errors.Refusal | Errors.Failure>;
            readonly attributes: Readonly<Record<string, unknown>>;
          }> = [
            {
              id: "a kept append",
              span: "ledger.append",
              outcome: "placed",
              call: (ledger) => send(ledger, REQUESTS, "k1", entry("T")),
              attributes: { "kalfa.ledger.answer": "placed", "kalfa.ledger.revision": 1, "kalfa.ledger.position": 2 },
            },
            {
              id: "a resent append",
              span: "ledger.append",
              outcome: "placed",
              call: (ledger) => send(ledger, REQUESTS, "k1", entry("T")),
              attributes: { "kalfa.ledger.answer": "resent" },
            },
            {
              id: "a refused append",
              span: "ledger.append",
              outcome: "AdmissionRefused",
              call: (ledger) => send(ledger, REQUESTS, "r1", entry(STOP_TYPE)),
              attributes: { "error.type": "AdmissionRefused", "kalfa.ledger.admission": RuleTwo.key },
            },
            {
              id: "a broken append",
              span: "ledger.append",
              outcome: "defect",
              call: (ledger) => send(ledger, REQUESTS, "b1", entry(BREAK_TYPE)),
              attributes: { "error.type": "_OTHER" },
            },
            {
              id: "a kept transaction",
              span: "ledger.transaction",
              outcome: "ok",
              call: (ledger) => ledger.transaction(step(plain, false)),
              attributes: { "messaging.batch.message_count": 2 * texture.appends },
            },
            {
              id: "a refused transaction",
              span: "ledger.transaction",
              outcome: "AdmissionRefused",
              call: (ledger) => ledger.transaction(step([...plain, STOP_TYPE], false)),
              attributes: { "error.type": "AdmissionRefused", "kalfa.ledger.admission": RuleTwo.key },
            },
            {
              id: "a refused transaction whose step caught it",
              span: "ledger.transaction",
              outcome: "AdmissionRefused",
              call: (ledger) => ledger.transaction(step([STOP_TYPE, ...plain], true)),
              attributes: { "error.type": "AdmissionRefused", "kalfa.ledger.admission": RuleTwo.key },
            },
            {
              id: "a broken transaction",
              span: "ledger.transaction",
              outcome: "defect",
              call: (ledger) => ledger.transaction(step([...plain, BREAK_TYPE], true)),
              attributes: { "error.type": "_OTHER" },
            },
          ];

          const watch = yield* watching;

          const exits = yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            return yield* Effect.forEach(calls, (each) => Effect.exit(each.call(ledger)), { concurrency: 1 });
          }).pipe(Effect.provide(under(rules)), Effect.withTracer(watch.tracer));

          expect(
            watch.spans.map((span) => span.name),
            "each call ends exactly one span, and no admission or charge makes one",
          ).toEqual(calls.map((each) => each.span));

          for (const [at, each] of calls.entries()) {
            const span = Arr.getUnsafe(watch.spans, at);
            const attributes = ledgerAttributes(span);

            expect(answerKind(Arr.getUnsafe(exits, at)), `${each.id}: the answer`).toBe(each.outcome);
            expect(span.status._tag, `${each.id}: the span ended`).toBe("Ended");
            expect(
              Object.fromEntries(Object.keys(each.attributes).map((key) => [key, attributes[key]])),
              `${each.id}: the attributes of its answer`,
            ).toEqual(each.attributes);

            if (each.outcome === "AdmissionRefused") {
              expect(
                Option.map(failedWith(span), (error) => error._tag),
                `${each.id}: the span ends failed with the refusal`,
              ).toEqual(Option.some("AdmissionRefused"));
              expect(
                ["kalfa.ledger.answer", "kalfa.ledger.revision", "kalfa.ledger.position"].filter(
                  (key) => key in attributes,
                ),
                `${each.id}: no answer, revision or position`,
              ).toEqual([]);
            } else {
              expect("kalfa.ledger.admission" in attributes, `${each.id}: no admission named`).toBe(false);
            }
          }
        }),
      run,
    );

    // Plant: put the refused entry's type and body in `reason` from the ledger's side (y); `Effect.logDebug` the incoming entry (y); annotate the span with the
    // reason (y), red where the reason quotes the body.
    it.effect.prop(
      "R13 [secrets] no body or metadata: for every flow of (y), a secret in a body and in a slot of an append an admission refuses, one it lets in with a charge, and a transaction that fails by refusal, no span name, attribute, event, log line at any level, or text of the answer holds it in any form; and where the admission's own reason quotes the body, no span or log line holds it",
      { texture: admittedSecretTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const secret = admittedSecret(texture);
          const charge: Rule = { kind: "charge", quota: Arr.getUnsafe(QUOTAS, 0), limit: 1_000, reason: "full" };
          const rules: ReadonlyArray<Rule> = [charge, { kind: "refuse", types: [STOP_TYPE], reason: texture.reason }];
          const entry = (type: string) => ({ type, body: { note: secret }, metadata: { slot: secret } });

          const flows: ReadonlyArray<{
            readonly id: string;
            readonly rules: ReadonlyArray<Rule | Given>;
            readonly answer: string;
            readonly answerShown: boolean;
            readonly call: (ledger: Service) => Effect.Effect<unknown, Errors.Refusal | Errors.Failure>;
          }> = [
            {
              id: "refused by an admission",
              rules,
              answer: "AdmissionRefused",
              answerShown: false,
              call: (ledger) => send(ledger, REQUESTS, "y1", entry(STOP_TYPE)),
            },
            {
              id: "let in with a charge",
              rules,
              answer: "placed",
              answerShown: false,
              call: (ledger) => send(ledger, REQUESTS, "y1", entry("T")),
            },
            {
              id: "a transaction that fails by refusal",
              rules,
              answer: "AdmissionRefused",
              answerShown: false,
              call: (ledger) =>
                ledger.transaction((tx) => [
                  tx.append(REQUESTS, asId("y1"), entry("T")),
                  tx.append(REQUESTS, asId("y2"), entry(STOP_TYPE)),
                ]),
            },
            {
              id: "refused with a reason that quotes the body",
              rules: [{ kind: "given", admission: quoting }],
              answer: "AdmissionRefused",
              answerShown: true,
              call: (ledger) => send(ledger, REQUESTS, "y1", entry("T")),
            },
          ];

          for (const flow of flows) {
            const watch = yield* watching;
            const log = recording();

            const exit = yield* Effect.gen(function* () {
              const ledger = yield* Ledger;

              return yield* Effect.exit(flow.call(ledger));
            }).pipe(
              Effect.provide(under(flow.rules)),
              Effect.provide(log.layer),
              Effect.provideService(References.MinimumLogLevel, "All"),
              Effect.withTracer(watch.tracer),
            );

            expect(answerKind(exit), `${flow.id}: the answer`).toBe(flow.answer);
            expect(
              showsAny(
                [...watch.spans.map(spanText), ...log.lines, ...(flow.answerShown ? [] : answerTexts(exit))],
                needles(texture.secret),
              ),
              `${flow.id}: no span, log line${flow.answerShown ? "" : " or answer"} holds the secret in any form`,
            ).toEqual([]);

            if (flow.answerShown) {
              expect(
                showsAny(answerTexts(exit), needles(texture.secret)).length > 0,
                `${flow.id}: the refusal carries the admission's own reason`,
              ).toBe(true);
            }
          }
        }),
      run,
    );
  });
};
