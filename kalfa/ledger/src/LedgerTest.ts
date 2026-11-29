// The laws every Ledger passes, exported as `/test`. A runner gives a `Subject`: how to make an empty ledger of its own kind with some settings, that gives the
// Ledger and the RemoteLedger as one ledger. `suite` holds the behavior laws (A1 to A6, B1, B2, C1 to C3, G1, K1 to K4, N1 to N3, W1 to W5, X4), and `spans` the
// span and log laws (S1 to S5, X1, X2), which a provider that makes its spans on the Ledger's own side runs apart. A ledger that passes these answers as every other one does, through any stub or connection.
// Each law applies, to each value it draws, one value made for every class the plan names, so every class is reached in every run.
import { describe, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  type Layer,
  Option,
  Predicate,
  References,
  Scheduler,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";
import type { Entry } from "./Entry.ts";
import { EmptyTypes } from "./Errors.ts";
import {
  asRevision,
  BAD_AFTERS,
  BAD_PREFIXES,
  BAD_TYPES,
  begin,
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
  handles,
  holdsRecord,
  historyMoves,
  equalVariants,
  failedWith,
  flows,
  growthAround,
  historyTexture,
  inStream,
  interleaving,
  kept,
  KEPT_STREAM,
  ledgerAttributes,
  listed,
  list,
  listRaw,
  LONE_PREFIXES,
  settingsWithLimit,
  drawnMoves,
  NAME_CHARS,
  names,
  needles,
  noiseMoves,
  answered,
  play,
  playSteps,
  POOL,
  poolMoves,
  PREFIXES,
  reachable,
  readTexture,
  refusedStreams,
  refusedWaits,
  REFUSED_STREAMS,
  recording,
  type RemoteService,
  reusable,
  SEED,
  said,
  scenarios,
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
  showing,
  showsAny,
  sizeTexture,
  sized,
  slots,
  spanText,
  startLog,
  STREAMS,
  streamsWritten,
  stopped,
  TYPES,
  answerKind,
  take,
  textBetween,
  unclocked,
  viaRecord,
  viaText,
  WAIT_LIMIT,
  waiter,
  WAITED,
  waitFor,
  waitRaw,
  waits,
  watching,
  type Woken,
  wokenWrong,
  type Json,
  type Held,
} from "./Ledger.test-support.ts";
import { Ledger, RemoteLedger } from "./Ledger.ts";

/** A kind of Ledger, as the laws reach it. */
export interface Subject<E> {
  /** A new, empty ledger with these settings: one for each run of each law. One build gives the Ledger and the RemoteLedger, and they are one ledger. */
  readonly ledger: (settings: Setting) => Layer.Layer<Ledger | RemoteLedger, E>;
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

/** The handles of the first two moves of G1: appended through one handle and waited for and read through the other, the second the other way round. */
const FIRST_MOVES = [
  { append: 0, waiter: 1, reader: 1 },
  { append: 1, waiter: 0, reader: 0 },
] as const;

/** The ledger a law runs on: new, with these settings, for the law's whole body. */
const onFresh =
  <E>(subject: Subject<E>) =>
  <A, E2>(body: Effect.Effect<A, E2, Ledger | RemoteLedger>, bytes: number = ROOMY) =>
    Effect.provide(body, subject.ledger(settingsWithLimit(bytes)));

/** Every entry a ledger holds, by the streams a run wrote to, as reads give them. */
const everything = (ledger: RemoteService, streams: ReadonlyArray<string>) =>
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

    // Plant: treat an empty list as every type (v); clamp a bad `after` to 0 (t); throw on a stream name that holds a lone surrogate (u); keep `String(after)` or
    // `String(types)` in the message (t, v): an object with no prototype throws a `TypeError` that names nothing.
    it.effect.prop(
      "A4 a read's own guards: an empty types fails with EmptyTypes and its message, an after through a cast dies with a defect naming after, and a stream name the append refuses reads nothing, and none of them changes what a later read gives",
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
            for (const types of BAD_TYPES) {
              const exit = yield* Effect.exit(takeRaw(ledger, { stream, after: 0, options: { types } }));

              expect(
                answerKind(exit),
                `types ${showing({ value: types })}: a defect, no answer and no typed error`,
              ).toBe("defect");
              expect(defectText(exit), `types ${showing({ value: types })}: the defect names types`).toContain("types");
              expect(
                defectText(exit),
                `types ${showing({ value: types })}: the defect is the ledger's own`,
              ).not.toContain("TypeError");
            }

            // (t) An after that is no revision: a defect that names it, never an answer.
            for (const after of BAD_AFTERS) {
              const exit = yield* Effect.exit(takeRaw(ledger, { stream, after }));

              expect(
                answerKind(exit),
                `after ${showing({ value: after })}: a defect, no answer and no typed error`,
              ).toBe("defect");
              expect(defectText(exit), `after ${showing({ value: after })}: the defect names after`).toContain("after");
              expect(
                defectText(exit),
                `after ${showing({ value: after })}: the defect is the ledger's own`,
              ).not.toContain("TypeError");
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

            // Each change is sent on a stream of its own, so the log holds one more entry for each one kept and for each next append.
            const log = { position: 0 };

            for (const [at, change] of changes(texture).entries()) {
              const stream = `c${at}`;
              const answer = answered(yield* Effect.exit(sendRaw(ledger, { stream, id: "e1", entry: change.entry })));

              expect(answer, `${change.id}: kept, or BadEntry for the part, never a defect`).toBeOneOf([
                said.placed(1, log.position + 1),
                said.badEntry(change.part),
              ]);

              const kept = answer !== said.badEntry(change.part);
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

              expect(answerKind(read), `${change.id}: a read of the stream answers`).toBe("ok");
              expect(held.length, `${change.id}: ${kept ? "the entry is there" : "nothing was kept"}`).toBe(
                kept ? 1 : 0,
              );
              expect(
                held.every((entry) => holdsRecord(entry.metadata)),
                `${change.id}: the metadata read is a record`,
              ).toBe(true);

              expect(
                answered(yield* Effect.exit(send(ledger, stream, "e2", PLAIN))),
                `${change.id}: the next append is kept at the next place`,
              ).toBe(said.placed(held.length + 1, log.position + 1));

              log.position += 1;
            }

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

    // ---- wait, streams and the handles of one build (ticket 2086): these laws ask for the RemoteLedger, the small type that read code asks for

    // Plant: skip the value now and wait only for the next change (drop the replayed state).
    it.effect.prop(
      "W1 a wait answers at once when the stream is already past `after`: with no append after it, it answers a revision `r` with `after < r <= head`",
      { texture: waits },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const moves = historyMoves(texture);
            const log = startLog(moves);

            yield* play(ledger, moves, clock);

            expect(log.written().length, "the history leaves streams with entries").toBeGreaterThanOrEqual(2);

            for (const stream of log.written()) {
              const head = log.head(stream);

              // (a) Below the head: the first revision, a middle one and the last one below it.
              for (const after of new Set([0, Math.floor(head / 2), head - 1])) {
                if (after < 0 || after >= head) {
                  continue;
                }

                const revision = yield* waitFor(ledger, stream, after);

                expect(
                  revision > after && revision <= head,
                  `${stream} after ${after}: it answered ${revision}, and the head is ${head}`,
                ).toBe(true);
              }
            }
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: answer on the first append to the stream, whatever its revision (b); wake on any append in the log and answer the stream's head (c); match the waited
    // stream with `startsWith` (c); wake on every append call to the stream, kept or not, and answer the head (d).
    it.effect.prop(
      "W2 a wait answers once the stream grows past `after`: a wait at or past the head answers only after the append that takes the head past `after`, with `after < r <= head`, and its owner's read right after holds revision `r`; appends to other streams, and appends to the waited stream that keep nothing, never answer it",
      { texture: waits },
      ({ texture }) =>
        // One ledger for the history and the six waits: each wait is on a stream of its own or past the head the waits before it left, with ids of its own.
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const moves = historyMoves(texture);
            const log = startLog(moves);

            yield* play(ledger, moves, clock);

            for (const [at, scenario] of scenarios(texture).entries()) {
              const after = log.head(scenario.stream) + scenario.ahead;
              const steps = growthAround(texture, log, scenario.stream, after, `w${at}`);

              // The wait is open before the first append, and the appends come one at a time.
              const waiting = yield* waiter(ledger, scenario.stream, after);

              expect(yield* playSteps(ledger, steps), `${scenario.id}: each append answers as it must`).toEqual([]);

              const woken = yield* Fiber.join(waiting);

              expect(
                wokenWrong(woken, after, log.head(scenario.stream)),
                `${scenario.id}: the wait after ${after}`,
              ).toEqual([]);
            }
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: keep one waiter per stream, the last replacing the one before (e).
    it.effect.prop(
      "W3 many waits: every wait open at once answers exactly when its own stream passes its own `after`, with `after < r <= head` and its own read holding `r`, and a wait whose stream never passes its `after` is still waiting",
      { texture: waits },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const moves = historyMoves(texture);
            const log = startLog(moves);

            yield* play(ledger, moves, clock);

            const first = Arr.getUnsafe(WAITED, texture.target);

            // (e) Two waits on one stream, one the first append passes and one no append of the run reaches, and then waits on several streams.
            const crowd = [
              { stream: first, after: log.head(first) },
              { stream: first, after: log.head(first) + 100 },
              ...texture.crowd.slice(0, texture.size - 2).map((each) => {
                const stream = Arr.getUnsafe(STREAMS, each.stream % STREAMS.length);

                return { stream, after: log.head(stream) + each.ahead };
              }),
            ];

            const open = yield* Effect.forEach(crowd, (each) => waiter(ledger, each.stream, each.after), {
              concurrency: 1,
            });

            // One drawn interleaving of appends, each to the stream of one of the waits; the first is to the first wait's.
            const steps = [0, ...texture.steps].map((pick, at) =>
              log.keep(`append ${at}`, Arr.getUnsafe(crowd, pick % crowd.length).stream, `s${at}`, "T", { s: at }),
            );

            expect(yield* playSteps(ledger, steps), "each append answers as it must").toEqual([]);

            for (const [at, each] of crowd.entries()) {
              const head = log.head(each.stream);
              const label = `wait ${at} on ${each.stream} after ${each.after}, the head is ${head}`;
              const fiber = Arr.getUnsafe(open, at);

              if (head > each.after) {
                expect(wokenWrong(yield* Fiber.join(fiber), each.after, head), label).toEqual([]);
              } else {
                expect(yield* stopped(fiber), `${label}: still waiting`).toBe("waiting");
              }
            }
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: in the memory ledger, make the append await each woken waiter's code (a `Deferred` per waiter that it completes after its own code, joined by the
    // append) (f); in `wait`, answer with no `Effect.yieldNow` first, so the waiter's code runs inside the append (f).
    it.effect.prop(
      "W4 the append never waits on a reader: with waits whose code after the answer never ends, and waits interrupted while open, every append still answers its Placed before the code of any wait it woke has run, the log keeps counting, and a wait opened beside them still answers",
      { texture: waits },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const moves = historyMoves(texture);
            const log = startLog(moves);

            yield* play(ledger, moves, clock);

            const stream = Arr.getUnsafe(WAITED, texture.target);
            const head = log.head(stream);

            // (f) Waits whose code after the answer never ends: the first append wakes some of them, and the next appends meet them woken. Their first code is
            // one synchronous mark, so an append that runs a woken wait's code before it answers shows as a mark set by then.
            const marked: Array<number> = [];

            const endless = yield* Effect.forEach(
              texture.forever,
              (ahead) =>
                begin(
                  Effect.gen(function* () {
                    yield* waitFor(ledger, stream, head + ahead);
                    yield* Effect.sync(() => marked.push(ahead));

                    return yield* Effect.never;
                  }),
                ),
              { concurrency: 1 },
            );

            // (f) Waits no append of the run reaches, each interrupted before a drawn append.
            const open = yield* Effect.forEach(texture.dropped, () => begin(waitFor(ledger, stream, head + 1_000)), {
              concurrency: 1,
            });

            // A wait beside them that must still answer, and one opened after the first append, among waits that were woken and never end.
            const probe = yield* waiter(ledger, stream, head);
            const problems: Array<string> = [];
            const later: Array<Fiber.Fiber<Woken, unknown>> = [];

            for (const round of Arr.range(0, texture.rounds - 1)) {
              for (const [at, fiber] of open.entries()) {
                if (Arr.getUnsafe(texture.dropped, at) % texture.rounds === round) {
                  yield* Fiber.interrupt(fiber);

                  const exit = yield* Fiber.await(fiber);

                  expect(Exit.hasInterrupts(exit), "a wait interrupted while open ends interrupted").toBe(true);
                }
              }

              if (round === 1) {
                later.push(yield* waiter(ledger, stream, log.head(stream)));
              }

              const step = log.keep(`round ${round}`, stream, `w${round}`, "T", { w: round });

              // The mark is read in the same run of the appending fiber as the append's answer: it never hands the scheduler a turn between the two, so a mark set by
              // then was set inside the append. The waits this append wakes, and those it does not wake yet, have none.
              const played = yield* Effect.gen(function* () {
                const found = yield* playSteps(ledger, [step]);

                return { found, early: marked.filter((ahead) => ahead >= round) };
              }).pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true));

              problems.push(...played.found);
              expect(played.early, `round ${round}: no woken wait ran its code before the append answered`).toEqual([]);
            }

            expect(problems, "every append answers its Placed, in order").toEqual([]);

            // The marks are only an observation when the waits ran: each one the appends woke leaves its mark once the fibers have run, and ends only when interrupted.
            for (const fiber of endless) {
              expect(yield* stopped(fiber), "a wait whose code never ends is still running").toBe("waiting");
            }

            expect(
              marked.toSorted((left, right) => left - right),
              "each wait the appends woke ran its code after the answer",
            ).toEqual(
              texture.forever.filter((ahead) => ahead < texture.rounds).toSorted((left, right) => left - right),
            );

            const woken = yield* Fiber.join(probe);

            expect(wokenWrong(woken, head, log.head(stream)), "the wait beside them answers").toEqual([]);
            expect(woken.revision, "a wait at the head is answered by the first append").toBe(head + 1);

            for (const fiber of later) {
              const answer = yield* Fiber.join(fiber);

              expect(
                wokenWrong(answer, head + 1, log.head(stream)),
                "the wait opened after the first append answers",
              ).toEqual([]);
              expect(answer.revision, "and by the second").toBe(head + 2);
            }
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: clamp a bad `after` to 0 (g); build the message with `String(after)` (g); throw on a lone-surrogate stream name (h).
    it.effect.prop(
      "W5 a wait's own guards: a bad `after` through a cast dies with a defect whose message names `after`, never a typed error and never a TypeError of its own; a wait on a stream name step 1 refuses gives no defect and no answer while every other stream grows, and ends when interrupted; neither changes what a later read or wait gives",
      { texture: waits },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const moves = historyMoves(texture);
            const log = startLog(moves);

            yield* play(ledger, moves, clock);

            const written = log.written();
            const stream = Arr.getUnsafe(written, 0);
            const before = yield* everything(ledger, written);

            // (g) A stream that holds entries, so a bad `after` clamped to a number answers at once and shows.
            for (const after of BAD_AFTERS) {
              const exit = yield* Effect.exit(waitRaw(ledger, { stream, after }));

              expect(
                answerKind(exit),
                `after ${showing({ value: after })}: a defect, no answer and no typed error`,
              ).toBe("defect");
              expect(defectText(exit), `after ${showing({ value: after })}: the defect names after`).toContain("after");
              expect(
                defectText(exit),
                `after ${showing({ value: after })}: the defect is the ledger's own`,
              ).not.toContain("TypeError");
            }

            expect(yield* everything(ledger, written), "a bad after changed nothing a read gives").toEqual(before);

            // (h) A name no append would take: the wait is open, every other stream grows, and the wait has neither died nor answered.
            const refused = refusedWaits(texture);

            const open = yield* Effect.forEach(
              refused,
              (each) => begin(waitRaw(ledger, { stream: each.value, after: 0 })),
              { concurrency: 1 },
            );

            const steps = written.flatMap((each, at) => [
              log.keep(`growth ${at}`, each, `x${at}`, "T", { x: at }),
              log.keep(`growth ${at} again`, each, `y${at}`, "T", { y: at }),
            ]);

            expect(yield* playSteps(ledger, steps), "every other stream grows as it must").toEqual([]);

            for (const [at, fiber] of open.entries()) {
              expect(
                yield* stopped(fiber),
                `${Arr.getUnsafe(refused, at).id}: no defect and no answer, and it ends when it is interrupted`,
              ).toBe("waiting");
            }

            // A later wait still answers, and a later read still gives the entries the appends kept.
            const revision = yield* waitFor(ledger, stream, log.head(stream) - 1);

            expect(revision, "a later wait answers the head").toBe(log.head(stream));
            expect(
              (yield* take(ledger, stream, asRevision(0))).length,
              "a later read gives every entry the stream holds",
            ).toBe(log.head(stream));
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: match with a `LIKE`-style pattern where `_` is any one character and `%` any run (i); give a name once per entry (i); compare without letter case (i);
    // match with `includes` in place of `startsWith` (i).
    it.effect.prop(
      "N1 streams lists by prefix: `streams(prefix)` gives every name that holds an entry and starts with the prefix, each once, and no other name, compared as sets; the empty prefix gives every stream",
      { texture: names },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const moves = poolMoves(texture);

            yield* play(ledger, moves, clock);

            expect([...streamsWritten(moves)].toSorted(), "every stream of the pool holds an entry").toEqual(
              [...POOL].toSorted(),
            );

            for (const prefix of PREFIXES) {
              expect(
                (yield* list(ledger, prefix)).toSorted(),
                `prefix ${JSON.stringify(prefix)}: the names that start with it, each once`,
              ).toEqual(listed(prefix));
            }
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: add the stream to the map before the decision, so a refused append leaves an empty stream (j).
    it.effect.prop(
      "N2 only kept streams exist: a stream whose every append was refused is never listed, under any prefix that would match it, and a later kept append lists it once",
      { texture: names },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const log = startLog([]);

            // (j) Streams that every append is refused on: a body JSON cannot write, an entry over the limit, a conflict on an empty stream with
            // `expectedRevision` 1, and the three in turn; and one stream that keeps an entry.
            const refusal = (stream: (typeof REFUSED_STREAMS)[number], at: number) => {
              const id = `r${at}`;
              const label = `(j) ${stream}, try ${at}`;
              const turn = stream === "j/mixed" ? at % 3 : REFUSED_STREAMS.indexOf(stream);

              if (turn === 0) {
                return log.badBody(label, stream, id);
              }

              return turn === 1 ? log.tooBig(label, stream, id) : log.conflict(label, stream, id);
            };

            const tries = REFUSED_STREAMS.flatMap((stream, at) =>
              Arr.range(0, (stream === "j/mixed" ? 2 : 0) + Arr.getUnsafe(texture.refusals, at) - 1).map((each) =>
                refusal(stream, each),
              ),
            );

            const kept = log.keep("kept", KEPT_STREAM, "k0", "T", { k: 0 });

            expect(yield* playSteps(ledger, [kept, ...tries]), "each append answers as it must").toEqual([]);

            const prefixes = [
              "",
              "j",
              "j/",
              ...REFUSED_STREAMS,
              ...REFUSED_STREAMS.map((each) => each.slice(0, -1)),
              KEPT_STREAM,
              KEPT_STREAM.slice(0, -1),
            ];

            for (const prefix of prefixes) {
              expect(
                (yield* list(ledger, prefix)).toSorted(),
                `prefix ${JSON.stringify(prefix)}: only the stream that kept an entry`,
              ).toEqual(KEPT_STREAM.startsWith(prefix) ? [KEPT_STREAM] : []);
            }

            // A kept append to each refused stream lists it, once, and takes its first revision.
            const later = REFUSED_STREAMS.map((stream, at) =>
              log.keep(`later ${stream}`, stream, `z${at}`, "T", { z: at }),
            );

            expect(
              yield* playSteps(ledger, later),
              "the first kept append of each refused stream takes its first place",
            ).toEqual([]);

            for (const prefix of prefixes) {
              expect(
                (yield* list(ledger, prefix)).toSorted(),
                `prefix ${JSON.stringify(prefix)}: each stream once, the refused ones too`,
              ).toEqual([...REFUSED_STREAMS, KEPT_STREAM].filter((each) => each.startsWith(prefix)).toSorted());
            }
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: match by UTF-16 units with no check for a lone surrogate (k); read a non-text prefix as the empty prefix (l); build the message with `String(prefix)` (l).
    it.effect.prop(
      "N3 a list's own guards: a prefix that is not well-formed lists nothing; a prefix through a cast that is not text dies with a defect whose message names `prefix`, never a TypeError of its own; neither changes what a later list gives",
      { texture: names },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;

            yield* play(ledger, poolMoves(texture), clock);

            const before = (yield* list(ledger, "")).toSorted();

            expect(before, "the pool is listed first").toEqual([...POOL].toSorted());

            // (k) Prefixes no stream can have: the half of the first 4-byte character of a stream among them.
            for (const lone of LONE_PREFIXES) {
              const exit = yield* Effect.exit(list(ledger, lone.value));

              expect(answerKind(exit), `${lone.id}: it answers, with no error`).toBe("ok");
              expect(Exit.isSuccess(exit) ? exit.value : "no answer", `${lone.id}: it lists nothing`).toEqual([]);
            }

            // (l) A prefix that is no text.
            for (const prefix of BAD_PREFIXES) {
              const exit = yield* Effect.exit(listRaw(ledger, { prefix }));

              expect(
                answerKind(exit),
                `prefix ${showing({ value: prefix })}: a defect, no answer and no typed error`,
              ).toBe("defect");
              expect(defectText(exit), `prefix ${showing({ value: prefix })}: the defect names prefix`).toContain(
                "prefix",
              );
              expect(
                defectText(exit),
                `prefix ${showing({ value: prefix })}: the defect is the ledger's own`,
              ).not.toContain("TypeError");
            }

            expect((yield* list(ledger, "")).toSorted(), "none of them changed what a later list gives").toEqual(
              before,
            );
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: in the memory ledger, give `RemoteLedger` from a second build of the state (m).
    it.effect.prop(
      "G1 one ledger under both keys: in one build of the subject, an entry appended through either Ledger or RemoteLedger is read, waited for and listed through the other, with the same revisions and positions as one handle would give",
      { texture: handles },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const both: ReadonlyArray<RemoteService> = [yield* Ledger, yield* RemoteLedger];
            const handle = (at: number): RemoteService => Arr.getUnsafe(both, at);
            const moves = drawnMoves(texture.run);
            const expected = kept(moves);

            for (const [at, move] of moves.entries()) {
              // (m) The first move appends through the Ledger and is read through the RemoteLedger, the second the other way round; the rest are drawn.
              const via = at < FIRST_MOVES.length ? Arr.getUnsafe(FIRST_MOVES, at) : Arr.getUnsafe(texture.vias, at);

              const head = inStream(expected.slice(0, at), move.stream).length;
              const waiting = yield* waiter(handle(via.waiter), move.stream, head);
              const placed = yield* play(handle(via.append), [move], clock);

              expect(
                placed.map(({ revision, position }) => [revision, position]),
                `move ${at}: the placement counts the stream and the log as one handle would`,
              ).toEqual(expected.slice(at, at + 1).map(({ revision, position }) => [revision, position]));

              expect(
                (yield* take(handle(via.reader), move.stream, asRevision(0))).map(unclocked),
                `move ${at}: the other handle reads the stream as it is`,
              ).toEqual(inStream(expected.slice(0, at + 1), move.stream));

              expect(
                wokenWrong(yield* Fiber.join(waiting), head, head + 1),
                `move ${at}: the wait through one handle is answered by the append through the other`,
              ).toEqual([]);
            }

            const written = streamsWritten(moves);

            for (const each of both) {
              expect((yield* list(each, "")).toSorted(), "both list every stream").toEqual([...written].toSorted());
              expect(yield* everything(each, written), "both read every stream alike").toEqual(
                yield* everything(handle(0), written),
              );
            }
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

/** What a read's span holds from the start. */
const READ = {
  "messaging.system.name": "kalfa.ledger",
  "messaging.operation.name": "read",
  "messaging.operation.type": "receive",
} as const;

/** What a wait's span holds from the start (`kalfa.ledger.after` follows with the revision asked for). */
const WAIT = {
  "messaging.system.name": "kalfa.ledger",
  "messaging.operation.name": "wait",
  "messaging.operation.type": "receive",
} as const;

/** What a list's span holds from the start: a list is no messaging operation, so it has no `messaging.operation.type`. */
const LIST = {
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

    // Plant: turn tracing on again inside `append` with `Effect.withTracerEnabled(true)`, and inside `wait` and `streams` (e).
    it.effect.prop(
      "S3 the tracer off: appends, reads, waits and lists under Effect.withTracerEnabled(false) leave the tracer held in memory empty, while the same calls with it on make spans",
      { texture: interleaving },
      ({ texture }) =>
        Effect.gen(function* () {
          const moves = drawnMoves(texture);

          const program = fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;
              const remote = yield* RemoteLedger;

              yield* play(ledger, moves, clock);
              yield* Effect.forEach(streamsWritten(moves), (stream) => take(ledger, stream, asRevision(0)), {
                concurrency: 1,
              });

              // Every stream holds entries, so each of these waits answers at once.
              yield* Effect.forEach(streamsWritten(moves), (stream) => waitFor(remote, stream, 0), { concurrency: 1 });
              yield* list(remote, "");

              // A wait that is open before the append that answers it: its answer is made in the fiber the append woke.
              const open = yield* begin(waitFor(remote, "w/late", 0));

              yield* send(remote, "w/late", "late", PLAIN);
              yield* Fiber.join(open);
            }),
          );

          const on = yield* watching;
          yield* program.pipe(Effect.withTracer(on.tracer));

          expect(
            on.spans.filter((span) => span.name === "ledger.append").length,
            "with tracing on, each append makes a span",
          ).toBe(moves.length + 1);
          expect(on.spans.filter((span) => span.name === "ledger.read").length, "and each read").toBe(
            streamsWritten(moves).length,
          );
          expect(on.spans.filter((span) => span.name === "ledger.wait").length, "and each wait").toBe(
            streamsWritten(moves).length + 1,
          );
          expect(on.spans.filter((span) => span.name === "ledger.streams").length, "and each list").toBe(1);

          const off = yield* watching;
          yield* program.pipe(Effect.withTracerEnabled(false), Effect.withTracer(off.tracer));

          expect(
            off.spans.map((span) => span.name),
            "with tracing off, no span",
          ).toEqual([]);
        }),
      run,
    );

    // Plant: set `messaging.destination.name` before the name's check (h); drop `kalfa.ledger.after` (b); set `kalfa.ledger.revision` to `after` plus 1 in place of the
    // answer (a); name the span `ledger.subscribe`.
    it.effect.prop(
      "S4 the wait span: each wait that answers ends exactly one span named ledger.wait with the attributes of its answer and no other kalfa.ledger or messaging key; a wait on a name step 1 refuses has no messaging.destination.name",
      { texture: waits },
      ({ texture }) =>
        Effect.gen(function* () {
          const watch = yield* watching;

          const asked = yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* RemoteLedger;
              const moves = historyMoves(texture);
              const log = startLog(moves);

              yield* play(ledger, moves, clock);

              const answers: Array<{ readonly stream: string; readonly after: number; readonly revision: number }> = [];

              // (a) Waits on streams that are past their `after` already: the first revision and the one before the head.
              for (const stream of log.written()) {
                for (const after of new Set([0, log.head(stream) - 1])) {
                  answers.push({ stream, after, revision: yield* waitFor(ledger, stream, after) });
                }
              }

              // (b) Waits at the head and 1 to 3 past it, answered by the appends that follow.
              const target = Arr.getUnsafe(WAITED, texture.target);
              const head = log.head(target);

              const open = yield* Effect.forEach(Arr.range(0, 3), (ahead) => waiter(ledger, target, head + ahead), {
                concurrency: 1,
              });

              expect(
                yield* playSteps(ledger, growthAround(texture, log, target, head + 3, "s4")),
                "each append answers as it must",
              ).toEqual([]);

              for (const [ahead, fiber] of open.entries()) {
                answers.push({ stream: target, after: head + ahead, revision: (yield* Fiber.join(fiber)).revision });
              }

              // (h) Waits on names no append would take, each with an `after` no other wait has, and each interrupted.
              const refused = refusedWaits(texture);

              const stuck = yield* Effect.forEach(
                refused,
                (each, at) => begin(waitRaw(ledger, { stream: each.value, after: 1_000 + at })),
                { concurrency: 1 },
              );

              for (const fiber of stuck) {
                yield* stopped(fiber);
              }

              return { answers, refused };
            }),
            WAIT_LIMIT,
          ).pipe(Effect.withTracer(watch.tracer));

          const waited = watch.spans.filter((span) => span.name === "ledger.wait");

          expect(waited.length, "each wait ends exactly one span named ledger.wait").toBe(
            asked.answers.length + asked.refused.length,
          );

          for (const answer of asked.answers) {
            const label = `a wait on ${answer.stream} after ${answer.after}`;

            const found = waited.filter(
              (span) =>
                span.attributes.get("messaging.destination.name") === answer.stream &&
                span.attributes.get("kalfa.ledger.after") === answer.after,
            );

            expect(found.length, `${label}: exactly one span`).toBe(1);

            for (const span of found) {
              expect(span.status._tag, `${label}: the span ended`).toBe("Ended");
              expect(Option.isNone(failedWith(span)), `${label}: the span did not fail`).toBe(true);
              expect(
                ledgerAttributes(span),
                `${label}: the attributes of its answer, and no other kalfa.ledger or messaging key`,
              ).toStrictEqual({
                ...WAIT,
                "messaging.destination.name": answer.stream,
                "kalfa.ledger.after": answer.after,
                "kalfa.ledger.revision": answer.revision,
              });
            }
          }

          for (const [at, each] of asked.refused.entries()) {
            const found = waited.filter((span) => span.attributes.get("kalfa.ledger.after") === 1_000 + at);

            expect(found.length, `${each.id}: exactly one span`).toBe(1);

            for (const span of found) {
              expect(span.status._tag, `${each.id}: the span ended when the wait was interrupted`).toBe("Ended");
              expect(ledgerAttributes(span), `${each.id}: no destination, and no revision`).toStrictEqual({
                ...WAIT,
                "kalfa.ledger.after": 1_000 + at,
              });
            }
          }
        }),
      run,
    );

    // Plant: count every stream in the log, not the ones given (i); set `kalfa.ledger.prefix` before the lone-surrogate check (k); reuse `messaging.batch.message_count`
    // for the count.
    it.effect.prop(
      "S5 the streams span: each list run to its end ends exactly one span named ledger.streams with the prefix when it is well-formed, `kalfa.ledger.stream_count` the count of names given, and no other kalfa.ledger or messaging key",
      { texture: names },
      ({ texture }) =>
        Effect.gen(function* () {
          const watch = yield* watching;
          const lone = LONE_PREFIXES.map((each) => each.value);

          yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* RemoteLedger;

              yield* play(ledger, poolMoves(texture), clock);

              for (const prefix of [...PREFIXES, ...lone]) {
                yield* list(ledger, prefix);
              }
            }),
          ).pipe(Effect.withTracer(watch.tracer));

          const listedSpans = watch.spans.filter((span) => span.name === "ledger.streams");

          expect(listedSpans.length, "each list ends exactly one span named ledger.streams").toBe(
            PREFIXES.length + lone.length,
          );

          for (const [at, prefix] of PREFIXES.entries()) {
            const span = Arr.getUnsafe(listedSpans, at);
            const label = `a list of the prefix ${JSON.stringify(prefix)}`;

            expect(span.status._tag, `${label}: the span ended`).toBe("Ended");
            expect(Option.isNone(failedWith(span)), `${label}: the span did not fail`).toBe(true);
            expect(
              ledgerAttributes(span),
              `${label}: the attributes of its answer, and no other kalfa.ledger or messaging key`,
            ).toStrictEqual({
              ...LIST,
              "kalfa.ledger.prefix": prefix,
              "kalfa.ledger.stream_count": listed(prefix).length,
            });
          }

          // (k) A prefix that is not well-formed is never named by the span, and lists no stream.
          for (const [at, each] of LONE_PREFIXES.entries()) {
            const span = Arr.getUnsafe(listedSpans, PREFIXES.length + at);

            expect(ledgerAttributes(span), `${each.id}: no prefix, and no stream`).toStrictEqual({
              ...LIST,
              "kalfa.ledger.stream_count": 0,
            });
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
  });
};
