// The stamp laws (H3 to H9). The laws wrap the subject's ledger themselves, so every provider runs them unchanged.
import { describe, expect, it } from "@effect/vitest";
import { Array as Arr, Effect, Exit, Layer, Option, References, Result, type Tracer } from "effect";

import { draw } from "../Draw.test-support.ts";
import type { Entry, NewEntry } from "../Entry.ts";
import type * as Errors from "../Errors.ts";
import {
  abandonStep,
  abandons,
  ALL_STREAMS,
  asId,
  heldBefore,
  type Op,
  twinHistory,
  asRevision,
  changes,
  countBytes,
  defectText,
  equalVariants,
  historyTexture,
  ledgerAttributes,
  needles,
  noiseMoves,
  answered,
  recording,
  reusable,
  said,
  type Service,
  type Sample,
  send,
  sendRaw,
  shapes,
  showsAny,
  sized,
  spanText,
  answerKind,
  take,
  viaRecord,
  viaText,
  watching,
  type Json,
  Caller,
  callerLayer,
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
} from "../Ledger.test-support.ts";
import { Ledger } from "../Ledger.ts";
import * as LedgerMiddleware from "../LedgerMiddleware.ts";
import {
  type Subject,
  type SuiteOptions,
  ROOMY,
  PLAIN,
  OTHER,
  REQUESTS,
  everything,
} from "./common.test-support.ts";
import {
  leftRight,
  died,
  secretScripts,
  answerTexts,
  stampTwinTexture,
  stampSpanTexture,
  readOnceTexture,
  walkedSteps,
  stampedStreams,
  stampKit,
} from "./stamp-kit.test-support.ts";
import { sendOp } from "./transactions.test-support.ts";

export const stamps = <E>(name: string, subject: Subject<E>, options: SuiteOptions): void => {
  const run = draw(options.runs, options.timeout);
  const { wrapped, bare, remoteOnly, throughEach, sendMove, everythingOf, twin, twins } =
    stampKit(subject);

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
                expect(JSON.stringify(entry.body) === want.body, `${label}: the body as sent`).toBe(
                  true,
                );
                expect(
                  entry.metadata,
                  `${label}: the stamps' slots, and the writer's others`,
                ).toEqual(want.metadata);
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

                  expect(read.length, `${pair.id}, ${way}: every append was kept`).toBe(
                    moves.length,
                  );

                  for (const [at, entry] of read.entries()) {
                    const move = Arr.getUnsafe(moves, at);
                    const label = `${pair.id}, ${way}, entry ${move.id} (${move.writer})`;

                    expect(entry.id, `${label}: in the order sent`).toBe(move.id);
                    expect(
                      entry.metadata,
                      `${label}: the stamps' slots, and the writer's others`,
                    ).toEqual(stampedMetadata(move.entry.metadata, pair.left, pair.right, at + 1));
                  }
                }),
              () => ({
                wrap: LedgerMiddleware.wrap(Left, Right),
                wrapRemote: LedgerMiddleware.wrapRemote(Left, Right),
              }),
              () => leftRight(pair.left, pair.right).layer,
            );

            // One tag's stamp, read now with no ledger: it sets `left` as Left answered on its one fill, and changes nothing else.
            const now = yield* LedgerMiddleware.stamp(Left).pipe(
              Effect.provide(scripted(Left, pair.left, played())),
            );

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

                  expect(
                    counted.fills(),
                    `${way}, append ${at}: each fill ran once for it`,
                  ).toEqual([at + 1, at + 1]);
                }
              }),
            () => ({
              wrap: LedgerMiddleware.wrap(Left, Right),
              wrapRemote: LedgerMiddleware.wrapRemote(Left, Right),
            }),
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

            expect(
              stepping.seen.left.fills,
              "a step that appends nothing still reads each fill once",
            ).toBe(before + 4);

            // (d): a step that appends and gives up.
            const way = Arr.getUnsafe(abandons(texture.abandon), 0);
            const held = yield* everything(ledger, ALL_STREAMS);

            yield* Effect.exit(
              ledger.transaction(
                abandonStep(way, texture.abandon, [], Arr.getUnsafe(ALL_STREAMS, 0), OTHER),
              ),
            );

            expect(
              stepping.seen.left.fills,
              "an abandoned step's transaction reads each fill once",
            ).toBe(before + 5);
            expect(yield* everything(ledger, ALL_STREAMS), "and keeps none of its appends").toEqual(
              held,
            );
          }).pipe(Effect.provide(wrapped(LedgerMiddleware.wrap(Left, Right), stepping.layer)));

          // (c): who asked, from the layer's Caller and from the caller's.
          const top = `top-${texture.context.top}`;
          const route = `route-${texture.context.route}`;

          yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            yield* send(ledger, REQUESTS, "c1", PLAIN);
            yield* send(ledger, REQUESTS, "c2", PLAIN).pipe(
              Effect.provideService(Caller, Caller.of({ name: route })),
            );
            yield* ledger
              .transaction((tx) =>
                Arr.range(1, texture.context.appended).map((at) =>
                  tx.append(REQUESTS, asId(`c3-${at}`), { type: "T", body: { at } }),
                ),
              )
              .pipe(Effect.provideService(Caller, Caller.of({ name: route })));
            yield* send(ledger, REQUESTS, "c4", PLAIN);

            expect(
              (yield* take(ledger, REQUESTS, asRevision(0))).map((entry) => [
                entry.id,
                entry.metadata,
              ]),
              "the caller's Caller wins around its call or transaction, and the layer's is the one with none",
            ).toEqual([
              ["c1", { who: top }],
              ["c2", { who: route }],
              ...Arr.range(1, texture.context.appended).map((at) => [`c3-${at}`, { who: route }]),
              ["c4", { who: top }],
            ]);
          }).pipe(
            Effect.provide(
              wrapped(LedgerMiddleware.wrap(Who), whoLayer.pipe(Layer.provide(callerLayer(top)))),
            ),
          );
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
          const scripts = () =>
            leftRight({ kind: "counter" }, { kind: "json", value: texture.stamped.right });
          const moves = stampedMoves(texture.stamped);
          const history = twinHistory(texture.twin);
          const shaped = shapes(texture.twin.shape);
          const sizes = sized(texture.twin.size);

          const appends = (ops: ReadonlyArray<Op>) => (ledger: Service) =>
            Effect.forEach(ops, (op) => Effect.map(Effect.exit(sendOp(ledger, op)), answered), {
              concurrency: 1,
            });

          const groups: ReadonlyArray<{
            readonly id: string;
            readonly program: (ledger: Service) => Effect.Effect<ReadonlyArray<unknown>, never>;
            readonly streams: ReadonlyArray<string>;
            readonly bytes: number;
          }> = [
            {
              id: "(a) appends of every writer's metadata",
              program: appends(
                moves.map((move) => ({
                  id: move.id,
                  stream: move.stream,
                  entryId: move.id,
                  entry: move.entry,
                })),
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

            expect(
              ran.stamped.answers,
              `${group.id}: each call answers as on the unwrapped twin`,
            ).toEqual(ran.unwrapped.answers);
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
            const stampedBytes = countBytes(
              each.stream,
              each.entryId,
              each.entry.type,
              each.entry.body,
              {
                ...each.entry.metadata,
                left: texture.stamped.left,
              },
            );
            const extra = stampedBytes - each.bytes;
            const limit = each.limit + extra;

            const answer = yield* Effect.gen(function* () {
              const ledger = yield* Ledger;

              return answered(
                yield* Effect.exit(send(ledger, each.stream, each.entryId, each.entry)),
              );
            }).pipe(
              Effect.provide(
                wrapped(
                  LedgerMiddleware.wrap(Left, Right),
                  leftRight(fixed, { kind: "none" }).layer,
                  limit,
                ),
              ),
            );

            expect(answer, `${each.id}, counted with the stamps' bytes`).toBe(
              each.kept ? said.placed(1, 1) : said.tooBig(stampedBytes, limit),
            );
          }

          // (f) at the metadata's own level, and (z): values that are no record, or that turn as they are read. Each is made new for each ledger, since
          // some count their reads: the wrapped ledger answers what the unwrapped one answers, no call dies, and no kept entry holds a writer's left.
          const levels: ReadonlyArray<{
            readonly id: string;
            readonly made: () => ReadonlyArray<Sample<unknown>>;
          }> = [
            {
              id: "(f) metadata",
              made: () => metadataShapes(texture.stamped.forged, texture.twin.shape.word),
            },
            {
              id: "(z) a value that turns as it is read",
              made: () =>
                changes(texture.change).map((change) => ({ id: change.id, value: change.entry })),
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
                      Effect.exit(
                        sendRaw(ledger, { stream: `m${at}`, id: "e1", entry: each.value }),
                      ),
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
              expect(
                Arr.getUnsafe(stamped.answers, at),
                `${level.id}, ${id}: answers as with no stamp`,
              ).toBe(Arr.getUnsafe(unwrapped.answers, at));
            }

            expect(died(stamped.answers), `${level.id}: no call died`).toEqual([]);
            expect(answerKind(stamped.read), `${level.id}: every stream reads`).toBe("ok");

            const kept = Exit.isSuccess(stamped.read) ? stamped.read.value : [];

            expect(
              kept.filter(
                (entry) =>
                  JSON.stringify(entry.metadata["left"]) !==
                  JSON.stringify(viaText(texture.stamped.left)),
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
          const resends: ReadonlyArray<Sample<Json>> = [
            { id: "the same body", value: body },
            ...equalVariants(body),
          ];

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
                answered(
                  yield* Effect.exit(send(ledger, REQUESTS, "r1", entry, { expectedRevision: 0 })),
                ),
                `${resend.id}, plain with a stale expectedRevision: the first Placed`,
              ).toBe(firstSaid);

              const inside = yield* ledger.transaction((tx) => {
                const result = tx.append(REQUESTS, asId("r1"), entry);

                return Result.isSuccess(result)
                  ? said.placed(result.success.revision, result.success.position)
                  : "refused";
              });

              expect(inside, `${resend.id}, inside a transaction: the first Placed`).toBe(
                firstSaid,
              );
            }

            expect(
              scripts.seen.left.fills > 1 + resends.length,
              "the stamps' values changed since the first send",
            ).toBe(true);
            expect(yield* everything(ledger, [REQUESTS, OTHER]), "nothing new was kept").toEqual(
              before,
            );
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
                  Effect.withSpan(`test.span.${at}.${level}`, {
                    sampled: Arr.getUnsafe(sampled, level - 1) === 1,
                  }),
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
                Arr.range(1, texture.appended).map((at) =>
                  tx.append("in/transaction", asId(`x${at}`), PLAIN),
                ),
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
          }).pipe(
            Effect.provide(wrapped(LedgerMiddleware.wrap(Trace), traceLayer)),
            Effect.withTracer(watch.tracer),
          );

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
              (span) =>
                span.name === "ledger.transaction" ||
                ledgerSpans.indexOf(span) < texture.calls.length + 1,
            )
            .map((span) =>
              Option.getOrUndefined(Option.map(span.parent, (parent) => parent.spanId)),
            );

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
              none: (yield* take(ledger, "built/none", asRevision(0))).map(
                (entry) => entry.metadata,
              ),
              spanned: (yield* take(ledger, "built/spanned", asRevision(0))).map(
                (entry) => entry.metadata,
              ),
            };
          });

          const layered = () => wrapped(LedgerMiddleware.wrap(Trace), traceLayer);

          const builds = [
            {
              id: "Effect.withSpan around Layer.build",
              run: Effect.scoped(
                Effect.flatMap(
                  Layer.build(layered()).pipe(Effect.withSpan("test.build", { sampled })),
                  (built) => Effect.provide(calls, built),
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
            expect(seen.spanned, `${build.id}: a call in a span holds that span`).toEqual([
              { trace: seen.span },
            ]);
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
                  (move) =>
                    Effect.map(
                      Effect.exit(send(ledger, move.stream, move.id, move.entry)),
                      answered,
                    ),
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
            const scripts = leftRight(
              { kind: "counter" },
              { kind: "json", value: texture.stamped.right },
            );

            const runOn = (layer: Layer.Layer<Ledger, E>) =>
              Effect.gen(function* () {
                return yield* group.program(yield* Ledger);
              }).pipe(Effect.provide(layer));

            yield* runOn(
              wrapped(
                LedgerMiddleware.wrap(Left, Right, Trace),
                Layer.merge(scripts.layer, traceLayer),
                ROOMY,
                handed,
              ),
            ).pipe(Effect.withTracer(stampedWatch.tracer));
            yield* runOn(twin(handed)).pipe(Effect.withTracer(twinWatch.tracer));

            expect(
              spanned(stampedWatch.spans),
              `${group.id}: the same spans as on the twin`,
            ).toEqual(spanned(twinWatch.spans));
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
                  (yield* take(ledger, "log/stamped", asRevision(0))).map(
                    (entry) => entry.metadata,
                  ),
                  "the secret reached the ledger in Left's slot",
                ).toEqual([{ left: secret }]);
              }

              return answer;
            }).pipe(
              // A span of the caller's own around the flow, so what the wrapper writes on the caller's span is seen too.
              Effect.withSpan("test.flow"),
              Effect.provide(
                wrapped(
                  LedgerMiddleware.wrap(Left, Right),
                  secretScripts(secret).layer,
                  flow.limit,
                ).pipe(Layer.provideMerge(log.layer)),
              ),
              Effect.provideService(References.MinimumLogLevel, "All"),
              Effect.withTracer(watch.tracer),
            );

            expect(answerKind(exit), `${flow.id}: the answer`).toBe(flow.answer);
            expect(
              showsAny(
                [...watch.spans.map(spanText), ...log.lines, ...answerTexts(exit)],
                needles(texture.secret),
              ),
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
            const exit = yield* Effect.exit(
              Effect.scoped(Effect.suspend(() => Layer.build(build.layer))),
            );

            expect(answerKind(exit), `${build.id}: the build dies`).toBe("defect");
            expect(defectText(exit), `${build.id}: the defect names the slot`).toContain("left");
            expect(
              showsAny([defectText(exit) ?? ""], needles(texture.secret)),
              `${build.id}: and holds no slot's value`,
            ).toEqual([]);
          }

          // (i) a fill that dies, and a per-entry function that throws, with Right holding the secret.
          const broken: ReadonlyArray<{
            readonly id: string;
            readonly left: Script;
            readonly inStep: boolean;
          }> = [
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
                      tx.append(REQUESTS, asId(`i${at}`), {
                        type: "T",
                        body: { leaf: texture.leaf },
                      }),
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
