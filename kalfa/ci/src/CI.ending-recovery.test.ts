// C10 same-append, the law of a live ending whose first append failed: CI resends the same append and seats the waiting build once. It draws its whole class
// through the scene of `CI.ending-recovery.test-support.ts`; the other C10 laws: `CI.ending-failures.test.ts`. It runs in memory on every pull request, on the
// test's own clock.
import { expect, it } from "@effect/vitest";
import { EntryId, type Placed, type RemoteLedger } from "@kalfa/ledger";
import { Deferred, Effect, Stream } from "effect";
import { TestClock } from "effect/testing";

import { quiet } from "./CI.catchup.test-support.ts";
import { type Append, disk, ending, offline, scene } from "./CI.ending-recovery.test-support.ts";
import { follow } from "./CI.test-support.ts";
import {
  RUNS,
  STREAM,
  caughtUp,
  endingsOf,
  get,
  stored,
  withMicrotasks,
} from "./CI.world.test-support.ts";
import { endingTexture } from "./Slots.test-support.ts";

// C10 same-append. Plant: resend only on `Unreachable`, not on `StorageFailed`, in `keepLiveEnding`: "same stream, id, value and unconditional options" red.
it.effect.prop(
  "C10 a same-append resend keeps one ending and starts the waiting build without another pass",
  { drawn: endingTexture },
  ({ drawn }) =>
    withMicrotasks(
      Effect.gen(function* () {
        for (const lostReply of [false, true]) {
          for (const fault of [offline, disk]) {
            for (const report of ["cancel", "pass", "fail"] as const) {
              yield* Effect.scoped(
                Effect.gen(function* () {
                  const test = yield* scene(drawn, 1);
                  const fact = ending(
                    test.target,
                    report === "cancel" ? report : test[report].report,
                  );
                  const held = yield* Deferred.make<void>();
                  let firstInterrupted = false;
                  let reads = 0;
                  let readsAtFailure = 0;
                  let readsBeforeResend: number | undefined;
                  const attempts: Array<Parameters<Append>> = [];
                  const placed: Array<Placed> = [];
                  const append: Append = (...args) =>
                    args[1] !== fact.id
                      ? test.ledger.append(...args)
                      : Effect.gen(function* () {
                          attempts.push(args);
                          if (attempts.length === 1) {
                            if (lostReply) {
                              placed.push(yield* test.ledger.append(...args));
                            }
                            yield* Deferred.await(held).pipe(
                              Effect.onInterrupt(() =>
                                Effect.sync(() => {
                                  firstInterrupted = true;
                                }),
                              ),
                            );
                            readsAtFailure = reads;
                            return yield* fault;
                          }
                          if (attempts.length === 2) {
                            readsBeforeResend = reads - readsAtFailure;
                          }
                          const reply = yield* test.ledger.append(...args);
                          placed.push(reply);
                          return reply;
                        });
                  const read: RemoteLedger["Service"]["read"] = (...args) =>
                    Stream.suspend(() => {
                      reads += 1;
                      return test.ledger.read(...args);
                    });
                  const ci = yield* test.open({ append, read });
                  yield* Effect.gen(function* () {
                    yield* test.prepare;
                    const reader = yield* follow(endingsOf(0));
                    expect(yield* caughtUp).toBe(true);
                    const before = (yield* stored).length;
                    yield* test.send(
                      test.target,
                      report === "cancel" ? report : test[report].report,
                    );
                    yield* quiet(Effect.sync(() => attempts.length === 1));
                    expect(attempts).toHaveLength(1);
                    expect(yield* test.rows(fact.id)).toHaveLength(Number(lostReply));
                    expect((yield* get(test.target))._tag).toBe(
                      lostReply
                        ? report === "cancel"
                          ? "Canceled"
                          : test[report].verdict
                        : "Running",
                    );
                    if (lostReply) {
                      yield* test.inner.append(STREAM, EntryId.make(`unrelated:${test.target}`), {
                        type: "Unrelated",
                        body: null,
                      });
                    }
                    yield* TestClock.adjust("2 seconds");
                    expect(firstInterrupted, "the first send has no added deadline").toBe(false);
                    expect(attempts).toHaveLength(1);
                    expect(test.warnings()).toHaveLength(0);
                    // Park the endings reader at the current head, even if the first append landed.
                    expect(yield* caughtUp).toBe(true);
                    yield* Deferred.succeed(held, undefined);
                    yield* quiet(Effect.sync(() => attempts.length === 2));
                    expect(attempts, "same stream, id, value and unconditional options").toEqual([
                      [STREAM, fact.id, fact.entry, undefined],
                      [STREAM, fact.id, fact.entry, undefined],
                    ]);
                    expect(
                      readsBeforeResend,
                      "no Ledger reads between the first failure and the resend",
                    ).toBe(0);
                    yield* test.waitRunning(test.queued);
                    const verdict = report === "cancel" ? "Canceled" : test[report].verdict;
                    expect((yield* get(test.target))._tag).toBe(verdict);
                    expect((yield* get(test.queued))._tag).toBe("Running");
                    const rows = yield* test.rows(fact.id);
                    expect(
                      rows.map(({ type, body, revision }) => ({ type, body, revision })),
                    ).toEqual([
                      { type: fact.entry.type, body: fact.entry.body, revision: before + 1 },
                    ]);
                    expect(placed.map((reply) => reply.revision)).toEqual(
                      lostReply ? [before + 1, before + 1] : [before + 1],
                    );
                    expect(placed.at(-1)).toEqual(placed[0]);
                    expect(yield* caughtUp).toBe(true);
                    expect(
                      reader.items.map(({ number, ending: each }) => [
                        number,
                        each.build,
                        each._tag,
                      ]),
                    ).toEqual([[1, test.target, verdict]]);
                    yield* test.send(test.queued, test.pass.report);
                    yield* quiet(Effect.sync(() => reader.items.length >= 2));
                    expect(
                      reader.items.map(({ number, ending: each }) => [
                        number,
                        each.build,
                        each._tag,
                      ]),
                    ).toEqual([
                      [1, test.target, verdict],
                      [2, test.queued, "Passed"],
                    ]);
                    expect(test.warnings()).toHaveLength(1);
                    expect(yield* test.hostWork).toEqual([
                      ["changes"],
                      ["start", test.target],
                      ...(report === "cancel" ? [["cancel", test.target]] : []),
                      ["start", test.queued],
                    ]);
                  }).pipe(Effect.provide(ci));
                }),
              );
            }
          }
        }
      }),
    ),
  RUNS,
);
