// The behavior laws every Ledger passes through the RemoteLedger alone (A1 to A6, B1, B2, B4, C1 to C3, K1 to K4, X4, and L1 and L2 from `pages.test-support.ts`), so a stub runs them too.
import { describe, expect, it } from "@effect/vitest";
import { Array as Arr, Cause, Effect, Exit, Inspectable, Option, Predicate, Schema } from "effect";
import { TestClock } from "effect/testing";

import { draw } from "../Draw.test-support.ts";
import { EmptyTypes } from "../Errors.ts";
import {
  sprung,
  asRevision,
  BAD_AFTERS,
  BAD_TYPES,
  BODY_CLASSES,
  bodies,
  bodyTexture,
  changes,
  changeTexture,
  conditionTexture,
  defectText,
  ENTRY_KEYS,
  holdsJson,
  holdsRecord,
  equalVariants,
  flows,
  historyTexture,
  inStream,
  interleaving,
  kept,
  drawnMoves,
  needles,
  noiseMoves,
  answered,
  play,
  reachable,
  readTexture,
  refusedStreams,
  reusable,
  said,
  scribble,
  secretTexture,
  type Sample,
  send,
  sendRaw,
  takeRaw,
  shapeTexture,
  shapes,
  showsAny,
  sizeTexture,
  sized,
  slots,
  STREAMS,
  streamsWritten,
  TYPES,
  answerKind,
  take,
  unclocked,
  viaRecord,
  viaText,
  type Json,
} from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import {
  type RemoteSubject,
  type SuiteOptions,
  onFreshRemote,
  PLAIN,
  OTHER,
  REQUESTS,
  clock,
  revisionList,
  wanted,
  differing,
  everything,
} from "./common.test-support.ts";
import { readPages } from "./pages.test-support.ts";

const noTextTrap = (): never => {
  throw new Error("a trap of the stream name was sprung");
};

/** Stream names that are no text, sent past the types: a number, null, a record, a symbol, and a record whose every look throws. Named by their place. */
const NO_TEXT_STREAMS: ReadonlyArray<unknown> = [
  5,
  null,
  {},
  Symbol("ci/requests"),
  new Proxy(
    {},
    {
      get: noTextTrap,
      has: noTextTrap,
      ownKeys: noTextTrap,
      getPrototypeOf: noTextTrap,
      getOwnPropertyDescriptor: noTextTrap,
    },
  ),
];

export const suite = <E>(name: string, subject: RemoteSubject<E>, options: SuiteOptions): void => {
  const run = draw(options.runs, options.timeout);
  const fresh = onFreshRemote(subject);

  describe(`${name}: the shared laws of a Ledger`, () => {
    // Plant: store `String(body)` (a), keep `metadata` as `undefined` when none was sent, add `sentAt` to each entry read.
    it.effect.prop(
      "A1 placed and read back: each append under a new id answers a Placed whose revision counts its stream and whose position counts the log, and a read gives the entry back with exactly the eight keys, its body and metadata equal to what JSON writes of what was sent, and metadata {} when none was sent",
      { texture: bodyTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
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
              metadata:
                at % 5 === 0 ? undefined : Arr.getUnsafe(slotted, at % slotted.length).value,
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

              expect(
                entries.map(unclocked),
                `${stream}: each entry is read back as it was sent`,
              ).toEqual(inStream(expected, stream));

              for (const entry of entries) {
                expect(Object.keys(entry).toSorted(), `${stream}: exactly the eight keys`).toEqual([
                  ...ENTRY_KEYS,
                ]);
                expect(
                  Number.isInteger(entry.arrivedAt),
                  `${stream}: arrivedAt is a whole number`,
                ).toBe(true);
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
            const ledger = yield* RemoteLedger;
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
              for (const after of new Set([
                0,
                1,
                Math.floor(head / 2),
                head - 1,
                head,
                head + 1,
                head + 40,
              ])) {
                if (after < 0) {
                  continue;
                }

                const entries = yield* take(ledger, stream, asRevision(after));

                expect(
                  revisionList(entries),
                  `${stream} after ${after}: the revisions above it, oldest first`,
                ).toEqual(revisionList(wanted(expected, stream, after, undefined)));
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
            const ledger = yield* RemoteLedger;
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
            const ledger = yield* RemoteLedger;
            const moves = drawnMoves(texture.run);
            yield* play(ledger, moves, clock);

            const before = yield* everything(ledger, streamsWritten(moves));
            const stream = Arr.getUnsafe(streamsWritten(moves), 0);

            // (v) A read that asks for types and names none.
            const empty = yield* Effect.exit(take(ledger, stream, asRevision(0), { types: [] }));
            const emptyError = Exit.isFailure(empty)
              ? Cause.findErrorOption(empty.cause)
              : Option.none();

            expect(answerKind(empty), "an empty list of types fails as EmptyTypes").toBe(
              "EmptyTypes",
            );
            expect(
              Option.map(emptyError, (error) =>
                Schema.is(EmptyTypes)(error) ? error.message : "another error",
              ),
              "with the error's own message",
            ).toEqual(Option.some(new EmptyTypes({}).message));

            // (v) Types that are no list of names: a defect that names them, never an answer.
            // A bad list is named by its place: one of them throws on every look, so the law never shows the value itself.
            for (const [at, types] of BAD_TYPES.entries()) {
              const exit = yield* Effect.exit(
                takeRaw(ledger, { stream, after: 0, options: { types } }),
              );

              expect(
                answerKind(exit),
                `bad types ${at}: a defect, no answer and no typed error`,
              ).toBe("defect");
              expect(defectText(exit), `bad types ${at}: the defect names types`).toContain(
                "types",
              );
            }

            // (v) Options whose every read throws, as the append's own: a defect that names options, never the throw itself.
            const sprungOptions = yield* Effect.exit(
              takeRaw(ledger, { stream, after: 0, options: sprung }),
            );

            expect(
              answerKind(sprungOptions),
              "options whose every read throws: a defect, no answer",
            ).toBe("defect");
            expect(
              defectText(sprungOptions),
              "options whose every read throws: the defect names options",
            ).toContain("options");

            // (t) An after that is no revision: a defect that names it, never an answer.
            for (const after of BAD_AFTERS) {
              const exit = yield* Effect.exit(takeRaw(ledger, { stream, after }));

              const shown = Inspectable.toStringUnknown(after);

              expect(
                answerKind(exit),
                `after ${shown}: a defect, no answer and no typed error`,
              ).toBe("defect");
              expect(defectText(exit), `after ${shown}: the defect names after`).toContain("after");
            }

            // (u) A stream name no append would take: nothing to read, and no error.
            for (const refused of refusedStreams(texture.shape)) {
              const exit = yield* Effect.exit(takeRaw(ledger, { stream: refused.value, after: 0 }));

              expect(answerKind(exit), `${refused.id}: reads nothing, with no error`).toBe("ok");
              expect(
                Exit.isSuccess(exit) ? exit.value : "no answer",
                `${refused.id}: no entry`,
              ).toEqual([]);
            }

            // (u) A stream name that is no text at all, sent past the types: nothing to read, and no error. The read never hands it to storage.
            for (const [at, name] of NO_TEXT_STREAMS.entries()) {
              const exit = yield* Effect.exit(takeRaw(ledger, { stream: name, after: 0 }));

              expect(answerKind(exit), `no text ${at}: reads nothing, with no error`).toBe("ok");
              expect(
                Exit.isSuccess(exit) ? exit.value : "no answer",
                `no text ${at}: no entry`,
              ).toEqual([]);
            }

            expect(
              yield* everything(ledger, streamsWritten(moves)),
              "none of them changed what a read gives",
            ).toEqual(before);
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
            const ledger = yield* RemoteLedger;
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
              entries.every(
                (entry, at) => at === 0 || entry.arrivedAt >= (entries[at - 1]?.arrivedAt ?? 0),
              ),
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
            const ledger = yield* RemoteLedger;

            // Each sample is its own copy, so one sample's change reaches no other.
            const drawn = bodies(texture).map((sample: Sample<Json>) => ({
              ...sample,
              value: viaText(sample.value),
            }));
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

            expect(
              differing(first, expected, drawn),
              "a change to what was sent changes nothing kept",
            ).toEqual([]);

            // The caller changes what it read.
            for (const entry of first) {
              scribble(entry.body);
              scribble(entry.metadata);
            }

            const second = yield* take(ledger, REQUESTS, asRevision(0));

            expect(
              differing(second, expected, drawn),
              "a change to what was read changes nothing kept",
            ).toEqual([]);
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
            const ledger = yield* RemoteLedger;
            const drawn = shapes(texture);

            expect(
              new Set(drawn.map((shape) => shape.part)),
              "the generator reaches every part the check order names",
            ).toEqual(
              new Set(["stream", "id", "entry", "type", "body", "metadata", "expectedRevision"]),
            );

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
    // every later read of its stream dies; keep the body's text with no read back, so `JSON.rawJSON("1e999")` is kept as text that parses to Infinity.
    it.effect.prop(
      "B4 a part that changes as it is read: a body or metadata that is another value at a later read, or a raw number written as another value than the one checked, ends as BadEntry for that part or as a kept entry, never a defect, and its stream still reads, with a body that is JSON and metadata a record",
      { texture: changeTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const tally = { body: { kept: 0, refused: 0 }, metadata: { kept: 0, refused: 0 } };
            // The two refusals, built once: each is an error a schema checks, and a run asks for one 880 times.
            const refusal = { body: said.badEntry("body"), metadata: said.badEntry("metadata") };
            // What went wrong, by case: one assertion per run names every case that broke, in order.
            const wrong: Array<string> = [];

            // Each change is sent on a stream of its own, so the log holds one more entry for each one kept and for each next append.
            const log = { position: 0 };

            for (const [at, change] of changes(texture).entries()) {
              const stream = `c${at}`;
              const answer = answered(
                yield* Effect.exit(sendRaw(ledger, { stream, id: "e1", entry: change.entry })),
              );
              const kept = answer !== refusal[change.part];

              if (kept && answer !== said.placed(1, log.position + 1)) {
                wrong.push(
                  `${change.id}: answered ${answer}, not kept and not BadEntry for its part`,
                );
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

              if (!held.every((entry) => holdsJson(entry.body))) {
                wrong.push(`${change.id}: the body read is no JSON`);
              }

              if (change.ends === "refused" && kept) {
                wrong.push(`${change.id}: kept, not BadEntry for its part`);
              }

              if (Predicate.isObject(change.ends)) {
                const reads = JSON.stringify(held.map((entry) => entry[change.part]));

                if (reads !== JSON.stringify([change.ends.reads])) {
                  wrong.push(`${change.id}: reads back as ${reads}`);
                }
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
              `each change is kept or BadEntry for its part, never a defect, its stream reads with a body that is JSON and metadata a record, and the next append takes the next place; first: ${wrong[0] ?? "none"}`,
            ).toEqual([]);

            for (const part of ["body", "metadata"] as const) {
              expect(tally[part].kept, `${part}: a change that is kept is reached`).toBeGreaterThan(
                0,
              );
              expect(
                tally[part].refused,
                `${part}: a change that is refused is reached`,
              ).toBeGreaterThan(0);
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
                const ledger = yield* RemoteLedger;
                const exit = yield* Effect.exit(
                  send(ledger, each.stream, each.entryId, each.entry),
                );

                return { exit, held: yield* take(ledger, each.stream, asRevision(0)) };
              }),
              texture.limit,
            );

            expect(
              answered(answer.exit),
              `${each.id}: ${each.bytes} bytes under a limit of ${each.limit}`,
            ).toBe(each.kept ? said.placed(1, 1) : said.tooBig(each.bytes, each.limit));
            expect(answer.held.length, `${each.id}: ${each.kept ? "kept" : "nothing kept"}`).toBe(
              each.kept ? 1 : 0,
            );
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
            const ledger = yield* RemoteLedger;
            const body = reusable(texture.json, texture.leaf);
            const noise = noiseMoves(texture, REQUESTS, OTHER);

            yield* send(ledger, REQUESTS, "r1", {
              type: "Requested",
              body,
              metadata: { first: true },
            });
            yield* play(ledger, noise, clock);

            const before = yield* everything(ledger, [REQUESTS, OTHER]);
            const head = before.filter((entry) => entry.stream === REQUESTS).length;
            const resends: ReadonlyArray<Sample<Json>> = [
              { id: "the same body", value: body },
              ...equalVariants(body),
            ];

            const options: ReadonlyArray<
              readonly [
                string,
                { readonly expectedRevision: ReturnType<typeof asRevision> } | undefined,
              ]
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

                expect(answered(exit), `${resend.id} with ${label}: the first Placed`).toBe(
                  said.placed(1, 1),
                );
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
            const ledger = yield* RemoteLedger;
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

            expect(yield* everything(ledger, [REQUESTS, OTHER]), "nothing was kept").toEqual(
              before,
            );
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
            const ledger = yield* RemoteLedger;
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
            expect(
              elsewhere.filter((entry) => entry.id === "r1").length,
              "the other stream holds its own",
            ).toBe(1);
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
            const ledger = yield* RemoteLedger;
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
                  send(ledger, REQUESTS, `k${next}`, PLAIN, {
                    expectedRevision: asRevision(expected),
                  }),
                );

                next += 1;
                expect(
                  answered(exit),
                  `round ${round}, ${label} (${expected}), the head is ${head}`,
                ).toBe(said.conflict(expected, head));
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
                const ledger = yield* RemoteLedger;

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
            const ledger = yield* RemoteLedger;

            for (let at = 0; at < texture.held + 1; at += 1) {
              yield* send(ledger, REQUESTS, `h${at}`, PLAIN);
            }

            const before = yield* everything(ledger, [REQUESTS]);
            const exit = yield* Effect.exit(
              send(ledger, REQUESTS, "late", PLAIN, { expectedRevision: asRevision(0) }),
            );

            expect(answered(exit), "the head moved on").toBe(said.conflict(0, before.length));
            expect(yield* everything(ledger, [REQUESTS]), "nothing was kept at once").toEqual(
              before,
            );

            yield* TestClock.adjust("1 hour");

            expect(yield* everything(ledger, [REQUESTS]), "nothing was kept an hour later").toEqual(
              before,
            );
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
            const ledger = yield* RemoteLedger;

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
                return yield* flow.run(yield* RemoteLedger);
              }),
              flow.limit,
            );

            expect(answerKind(exit), `${flow.id}: the answer`).toBe(flow.answer);

            if (Exit.isFailure(exit)) {
              const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

              expect(error, `${flow.id}: a refusal, not a defect`).toBeDefined();

              const texts = [
                Cause.pretty(exit.cause),
                ...Cause.prettyErrors(exit.cause).map(
                  (each) => `${each.message}\n${each.stack ?? ""}`,
                ),
                String(error),
                JSON.stringify(error),
                Inspectable.toStringUnknown(error),
                ...(error !== undefined && Predicate.isObject(error) ? reachable(error) : []),
              ];

              expect(
                showsAny(texts, needles(texture)),
                `${flow.id}: no secret in any form`,
              ).toEqual([]);
            }
          }
        }),
      run,
    );

    readPages(subject, options);
  });
};
