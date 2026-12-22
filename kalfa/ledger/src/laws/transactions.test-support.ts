// The transaction laws (T2 to T7, T10, T12, and L4 from `pages.test-support.ts`) and G1, one ledger under both keys: they need the Ledger itself, not the RemoteLedger alone.
import { describe, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";

import { draw } from "../Draw.test-support.ts";
import type { Placed } from "../Entry.ts";
import * as Errors from "../Errors.ts";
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
  throwingThenStep,
  getterThenStep,
  REENTRIES,
  REENTRY_WAYS,
  reentryStep,
  reentryTexture,
  unhandledDuring,
  type Outcome,
  guardTexture,
  heldBefore,
  lateTexture,
  LATE_CALLS,
  type Log,
  modelAppend,
  type Op,
  REFUSED_TYPES,
  refusedCalls,
  sprung,
  stepTexture,
  twinHistory,
  twinShapes,
  twinSizes,
  twinTexture,
  walk,
  asRevision,
  BAD_AFTERS,
  badLimits,
  limitTexture,
  type Sample,
  conditionTexture,
  defectText,
  ledgerAttributes,
  answered,
  said,
  settingsWithLimit,
  type Service,
  send,
  sendRaw,
  answerKind,
  take,
  watching,
} from "../Ledger.test-support.ts";
import { Ledger, type Page, RemoteLedger, type Step, type Transaction } from "../Ledger.ts";
import type * as LedgerAdmission from "../LedgerAdmission.ts";
import { handlesTexture, listRaw, sorted } from "../Streams.test-support.ts";
import {
  ELSEWHERE,
  ended,
  entryFor,
  Heads,
  historyMoves,
  letOthersRun,
  NEAR,
  playMoves,
  put,
  type Remote,
  revisionsAfter,
  WAIT_LIMIT,
  waitAndRead,
  WAITED,
  waitRaw,
  waitTexture,
  WRITTEN,
} from "../Wait.test-support.ts";
import {
  type Subject,
  type SuiteOptions,
  ROOMY,
  PLAIN,
  OTHER,
  REQUESTS,
  clock,
  onFresh,
  upTo,
  HANDLE_NAMES,
  everything,
} from "./common.test-support.ts";
import { stepPages } from "./pages.test-support.ts";
import { TRANSACTION } from "./spans.test-support.ts";

/** What the transaction of each end of a step answers: it returns, dies with an `Error` thrown, or fails with the refusal thrown. */
const ENDED_AS: Record<End, string> = {
  returns: "ok",
  "throws an Error": "defect",
  "throws a refusal": "IdReused",
};

/** A transaction sent as written past the types: a step that answers a Promise or an Effect compiles as a plain function, and the ledger must still refuse it. */
const sentPast = (
  ledger: Service,
  step: (tx: Transaction) => PromiseLike<number> | Effect.Effect<unknown>,
): Effect.Effect<number, Errors.Refusal | Errors.Failure> =>
  Effect.suspend(() => Reflect.apply(ledger.transaction, ledger, [step]));

/** The first stream the transaction laws write to. */
const FIRST = REQUESTS;

/** (m) The limits a step's read refuses, sent past the types: the settings' bad limits, drawn, and `null`. None is a whole number from 1. */
const badStepLimits = (
  texture: Parameters<typeof badLimits>[0],
): ReadonlyArray<Sample<unknown>> => [...badLimits(texture), { id: "null", value: null }];

/** (m) Options whose `types` reads as none and whose `limit` throws when it is read: the one read of the options meets it. */
const limitSprung: unknown = {
  get limit(): never {
    throw new Error("the limit sprang");
  },
};

/** An append of a twin law, sent as written past the types. */
export const sendOp = (ledger: Service, op: Op) =>
  sendRaw(ledger, { stream: op.stream, id: op.entryId, entry: op.entry });

export const transactions = <E>(name: string, subject: Subject<E>, options: SuiteOptions): void => {
  const run = draw(options.runs, options.timeout);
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
                const times = [
                  base + texture.forward,
                  base + texture.forward,
                  base + texture.forward - texture.back,
                ];

                for (const [round, at] of times.entries()) {
                  yield* clock(at);

                  const inStep = new Set<string>();
                  const returned: Array<unknown> = [];

                  const answer = yield* ledger.transaction((tx) => {
                    const walked = walk(tx, log, at, texture, round, inStep);
                    returned.push(walked);

                    return walked;
                  });

                  expect(
                    answer,
                    `round ${round}: the transaction answers what the step returned`,
                  ).toBe(returned[0]);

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

                const exit = yield* Effect.exit(
                  ledger.transaction(abandonStep(way, texture, own, FIRST, OTHER)),
                );

                if (way.refusal) {
                  const refusal = way.own === undefined ? way.thrown : own[0];

                  expect(
                    Schema.is(Errors.Refusal)(refusal),
                    `${way.id}: a refusal was thrown`,
                  ).toBe(true);
                  expect(
                    Exit.isFailure(exit) && !Cause.hasDies(exit.cause),
                    `${way.id}: the transaction fails and does not die`,
                  ).toBe(true);
                  expect(answered(exit), `${way.id}: it fails with that refusal`).toBe(
                    Schema.is(Errors.Refusal)(refusal)
                      ? answered(Exit.fail(refusal))
                      : "no refusal",
                  );
                } else {
                  const found = Exit.isFailure(exit)
                    ? Cause.findDefect(exit.cause)
                    : Result.fail(undefined);

                  expect(answerKind(exit), `${way.id}: the transaction dies`).toBe("defect");
                  expect(
                    Result.isSuccess(found) ? found.success : "no defect",
                    `${way.id}: the defect holds what was thrown`,
                  ).toBe(way.thrown);
                  expect(
                    Exit.isFailure(exit) && Cause.hasFails(exit.cause),
                    `${way.id}: no typed failure`,
                  ).toBe(false);
                }

                expect(
                  yield* everything(ledger, [FIRST, OTHER]),
                  `${way.id}: none of its appends was kept`,
                ).toEqual(before);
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

                  yield* Effect.forEach(
                    group.ops.slice(0, group.from),
                    (op) => Effect.exit(sendOp(ledger, op)),
                    {
                      concurrency: 1,
                    },
                  );

                  const rest = group.ops.slice(group.from);

                  const answers = insideStep
                    ? yield* ledger.transaction((tx) =>
                        rest.map((op) => {
                          const result: Result.Result<
                            Placed,
                            Errors.BadEntry | Errors.TooBig | Errors.IdReused
                          > = Reflect.apply(tx.append, tx, [op.stream, op.entryId, op.entry]);

                          return answered(
                            Result.isSuccess(result)
                              ? Exit.succeed(result.success)
                              : Exit.fail(result.failure),
                          );
                        }),
                      )
                    : (yield* Effect.forEach(rest, (op) => Effect.exit(sendOp(ledger, op)), {
                        concurrency: 1,
                      })).map(answered);

                  return { answers, log: yield* everything(ledger, group.streams) };
                }),
                group.limit,
              );

            const inside = yield* via(true);
            const outside = yield* via(false);

            expect(inside.answers, `${group.id}: each append answers as it does outside`).toEqual(
              outside.answers,
            );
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

                const exit = yield* Effect.exit(
                  ledger.transaction(endStep(end, texture, FIRST, handles)),
                );

                expect(answerKind(exit), `${end}: the transaction ended as the step did`).toBe(
                  ENDED_AS[end],
                );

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

                expect(
                  yield* take(ledger, FIRST, asRevision(0)),
                  `${end}: a late call added nothing`,
                ).toEqual(after);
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
              expect(
                defectText(exit),
                "an async step: the defect says a step is synchronous",
              ).toMatch(/synchronous/iu);
              expect(
                yield* take(ledger, FIRST, asRevision(0)),
                "an async step keeps none of its appends",
              ).toEqual(before);
              expect(
                later.map((outcome) => outcome.threw),
                "an async step's append after its await met a closed handle",
              ).toEqual([true]);
              // Its promise rejects with that throw, so the ledger must handle it, and its handler must not reject again, or the process dies of an unhandled rejection.
              expect(unhandled, "no rejection of the async step's promise went unhandled").toBe(0);

              // A thenable whose then throws: the ledger dies saying a step is synchronous, not with what then threw, and the span says it was a defect.
              const watch = yield* watching;

              const thenThrows = yield* Effect.exit(
                sentPast(ledger, throwingThenStep(texture, FIRST)),
              ).pipe(Effect.withTracer(watch.tracer));

              expect(
                answerKind(thenThrows),
                "a thenable whose then throws: the transaction dies",
              ).toBe("defect");
              expect(
                defectText(thenThrows),
                "a thenable whose then throws: the defect says a step is synchronous",
              ).toMatch(/synchronous/iu);
              expect(
                yield* take(ledger, FIRST, asRevision(0)),
                "a thenable whose then throws keeps nothing",
              ).toEqual(before);
              expect(
                watch.spans
                  .filter((span) => span.name === "ledger.transaction")
                  .map(ledgerAttributes),
                "a thenable whose then throws: its span has error.type _OTHER",
              ).toStrictEqual([{ ...TRANSACTION, "error.type": "_OTHER" }]);

              // A thenable whose then is a getter that throws: looking for a then throws, and the ledger still dies saying a step is synchronous, with the span saying a defect.
              const getterWatch = yield* watching;

              const getterThrows = yield* Effect.exit(
                Effect.suspend(() =>
                  Reflect.apply(ledger.transaction, ledger, [getterThenStep(texture, FIRST)]),
                ),
              ).pipe(Effect.withTracer(getterWatch.tracer));

              expect(
                answerKind(getterThrows),
                "a then getter that throws: the transaction dies",
              ).toBe("defect");
              expect(
                defectText(getterThrows),
                "a then getter that throws: the defect says a step is synchronous",
              ).toMatch(/synchronous/iu);
              expect(
                yield* take(ledger, FIRST, asRevision(0)),
                "a then getter that throws keeps nothing",
              ).toEqual(before);
              expect(
                getterWatch.spans
                  .filter((span) => span.name === "ledger.transaction")
                  .map(ledgerAttributes),
                "a then getter that throws: its span has error.type _OTHER",
              ).toStrictEqual([{ ...TRANSACTION, "error.type": "_OTHER" }]);

              const answersEffect = yield* Effect.exit(sentPast(ledger, effectStep(FIRST)));

              expect(
                answerKind(answersEffect),
                "a step that answers an Effect: the transaction dies",
              ).toBe("defect");
              expect(
                defectText(answersEffect),
                "an Effect step: the defect says a step is synchronous",
              ).toMatch(/synchronous/iu);
              expect(
                yield* take(ledger, FIRST, asRevision(0)),
                "an Effect step keeps nothing",
              ).toEqual(before);
            }),
          );
        }),
      run,
    );

    // Plant: no check of the limit, so a limit of 0 answers an empty page and the step goes on (m); read `options.limit` a second time outside the guard, so
    // the throwing getter throws its own error, not one naming options (m).
    // Plant: clamp a bad `after` to 0 (h); delete the `after` guard (h); treat an empty `types` as every type (h); delete the `types` guard that reads each item (h); throw on a
    // stream name the checks refuse in `head` (h); write a bad `after` or `types` into the Error with `String` (h); drop the name check before the map's lookup (h);
    // read `options.types` with no guard around the read (h); drop the id check before the map's lookup in `get` (h); check a list of types with no guard around the check (h).
    it.effect.prop(
      "T6 a read's guards inside a step: a call with a bad after, types, limit or options throws an Error naming it, so the transaction dies naming it and keeps nothing, and a stream name or id the checks refuse reads nothing, get answers none and head { 0, 0 }, with no change to a later read",
      { texture: guardTexture, limits: limitTexture },
      ({ texture, limits }) =>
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
            // (m) A limit that is no whole number from 1, past a good after and no types, so it reaches the limit's check.
            ...badStepLimits(limits).map(({ id, value }) => ({
              id: `a limit through a cast, ${id}: ${Inspectable.toStringUnknown(value)}`,
              part: "limit",
              args: [FIRST, 0, { limit: value }],
            })),
            {
              id: "options whose limit throws when it is read",
              part: "options",
              args: [FIRST, 0, limitSprung],
            },
          ];

          const badRead = (tx: Transaction, args: ReadonlyArray<unknown>): Page =>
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
                  caught.thrown.threw && caught.thrown.value instanceof Error
                    ? caught.thrown.value.message
                    : undefined;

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
                expect(defectText(exit), `${each.id}: the defect names ${each.part}`).toContain(
                  each.part,
                );
                expect(
                  yield* take(ledger, FIRST, asRevision(0)),
                  `${each.id}: nothing was kept`,
                ).toEqual(before);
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
                  ids: refused.ids.map((each) => ({
                    id: each.id,
                    get: asked("get", [FIRST, each.value]),
                  })),
                  again: tx.read(FIRST, asRevision(0)),
                };
              });

              expect(
                answer.streams.length,
                "the generator reaches every stream class",
              ).toBeGreaterThan(0);
              expect(answer.ids.length, "the generator reaches every id class").toBeGreaterThan(0);

              for (const each of answer.streams) {
                expect(each.read, `a read of ${each.id}: nothing`).toEqual({
                  threw: false,
                  value: { entries: [], next: Option.none() },
                });
                expect(each.get, `a get under ${each.id}: none`).toEqual({
                  threw: false,
                  value: Option.none(),
                });
                expect(each.head, `a head of ${each.id}: { 0, 0 }`).toEqual({
                  threw: false,
                  value: { revision: 0, position: 0 },
                });
              }

              for (const each of answer.ids) {
                expect(each.get, `a get of ${each.id}: none`).toEqual({
                  threw: false,
                  value: Option.none(),
                });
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
                        tx.append(REQUESTS, asId(`founder${caller}`), {
                          type: "Founded",
                          body: { caller },
                        });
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
                    expect(
                      other.head.revision,
                      `caller ${other.caller} saw the stream founded`,
                    ).toBe(1);
                    expect(
                      other.sawWinners,
                      `caller ${other.caller} saw the winner's entry by its id`,
                    ).toEqual(founders.map((winner) => winner.caller));
                  }

                  expect(
                    entries.map((entry) => entry.id),
                    "a read after shows the winner's entry and no other",
                  ).toEqual(founders.map((winner) => `founder${winner.caller}`));
                } else {
                  expect(founders, `${held} held: no caller founds it`).toHaveLength(0);
                  expect(entries, `${held} held: nothing was kept`).toEqual([]);

                  for (const other of answers) {
                    expect(other.head.revision, `${held} held: every caller saw the head`).toBe(
                      held,
                    );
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
                    expect(met?.threw, `${id}: the inner call threw, or answered an exit`).toBe(
                      true,
                    );
                  }

                  expect(answerKind(exit), `${id}: the transaction dies`).toBe("defect");

                  if (way === "reads the exit") {
                    expect(
                      defectText(exit),
                      `${id}: the defect says a step may not call the ledger`,
                    ).toMatch(/may not call the ledger/iu);
                  }

                  expect(
                    yield* take(ledger, FIRST, asRevision(0)),
                    `${id}: nothing was kept`,
                  ).toEqual(before);
                  expect(
                    watch.spans
                      .filter((span) => span.name === "ledger.transaction")
                      .map(ledgerAttributes),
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
                  tx.append(
                    Arr.getUnsafe(NEAR, 1),
                    asId("t-near"),
                    entryFor("t-near", texture.leaf),
                  );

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
            const order = [
              ...unwaking.slice(texture.beyond % 3),
              ...unwaking.slice(0, texture.beyond % 3),
            ];

            for (const each of order) {
              expect(
                answerKind(yield* Effect.exit(ledger.transaction(each.step))),
                `${each.id}: its answer`,
              ).toBe(each.answer);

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
            expect(
              answer.read,
              "(n) the waiter's own read right after the answer holds it",
            ).toContain(answer.revision);
          }),
          WAIT_LIMIT,
        ),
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

              expect(
                [placed.revision, placed.position],
                `${label}: the place one handle would give`,
              ).toEqual([heads.of(stream), heads.log]);
              expect(
                yield* revisionsAfter(other, stream, heads.of(stream) - 1),
                `${label}: read through the other`,
              ).toEqual([heads.of(stream)]);
              expect(
                yield* waitRaw(other, stream, heads.of(stream) - 1),
                `${label}: waited for through the other`,
              ).toBe(heads.of(stream));
              expect(yield* listRaw(other, stream), `${label}: listed through the other`).toContain(
                stream,
              );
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

            expect(sorted(first ?? []), "both handles list the same streams").toEqual(
              sorted(second ?? []),
            );
          }),
        ),
      run,
    );

    // Plant: answer the head as `committed` (the step's own appends count); drop the second argument in `LedgerMiddleware.wrap` (red under `wrap()` alone); make the
    // key per transaction; let a prefix outlive its step.
    it.effect.prop(
      "T13 a step is told what was committed before it: for each stream, the revision committed before the transaction, the same before and after the step's own appends and after a step that kept nothing, with one key for one ledger and another for another ledger, and only while the step runs",
      { held: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))) },
      ({ held }) =>
        fresh(
          Effect.scoped(
            Effect.gen(function* () {
              const ledger = yield* Ledger;
              const others = Context.get(
                yield* Layer.build(subject.ledger(settingsWithLimit(ROOMY))),
                Ledger,
              );
              for (let at = 0; at < held; at += 1) yield* send(ledger, FIRST, `h${at}`, PLAIN);
              const kept: Array<LedgerAdmission.Prefix> = [];
              const keys = new Set<object>();
              const look = (fails: boolean) =>
                ledger.transaction((tx, prefix) => {
                  if (prefix === undefined) throw new Error("no prefix");
                  kept.push(prefix);
                  const seen = [prefix(FIRST), prefix("never written")];
                  Result.getOrThrow(tx.append(FIRST, asId(`own${kept.length}`), PLAIN));
                  seen.push(prefix(FIRST));
                  for (const { ledger: key } of seen) keys.add(key);
                  expect(seen.map(({ committed }) => Number(committed))).toEqual([
                    committed,
                    0,
                    committed,
                  ]);
                  if (fails) throw new Error("given up");
                });
              let committed = held;
              expect(Exit.isFailure(yield* Effect.exit(look(true)))).toBe(true);
              yield* look(false);
              committed += 1;
              yield* look(false);
              expect(keys.size, "one key for one ledger").toBe(1);
              yield* others.transaction((_tx, prefix) => {
                keys.add(prefix!(FIRST).ledger);
              });
              expect(keys.size, "another key for another ledger").toBe(2);
              for (const prefix of kept) expect(() => prefix(FIRST)).toThrow(/prefix/u);
            }),
          ),
        ),
      run,
    );

    stepPages(subject, options);
  });
};
