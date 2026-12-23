// The other two C10 laws, of a live ending whose resend does not land: a failed, refused or stalled resend, and a nonretryable fault. Each draws its whole class
// through the scene of `CI.ending-recovery.test-support.ts`; C10 same-append: `CI.ending-recovery.test.ts`. They run in memory on every pull request, on the
// test's own clock.
import { expect, it } from "@effect/vitest";
import {
  AdmissionRefused,
  IdReused,
  type Placed,
  type RemoteLedger,
  Revision,
  StorageFailed,
  TooBig,
} from "@kalfa/ledger";
import { Effect, Stream } from "effect";
import { TestClock } from "effect/testing";

import { quiet } from "./CI.catchup.test-support.ts";
import {
  type Append,
  broken,
  disk,
  ending,
  offline,
  scene,
} from "./CI.ending-recovery.test-support.ts";
import { RUNS, STREAM, get, withMicrotasks } from "./CI.world.test-support.ts";
import { endingTexture } from "./Slots.test-support.ts";

// C10 failed resend. Plant: give `endingResendDeadline` "3 seconds" in place of "1 second": the "never" scene red.
it.effect.prop(
  "C10 a failed, refused or stalled resend does not seat; the same reader progresses at the deadline and shutdown discards a late reply",
  { drawn: endingTexture },
  ({ drawn }) =>
    withMicrotasks(
      Effect.gen(function* () {
        for (const second of [
          "failure",
          "rival report",
          "rival cancel",
          "never",
          "late",
          "close",
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const test = yield* scene(drawn, 2);
              const target = ending(test.target, test.pass.report);
              const later = ending(test.later, test.pass.report);
              const rival = ending(
                test.target,
                second === "rival cancel" ? "cancel" : test.fail.report,
              );
              const order: Array<string> = [];
              let attempts = 0;
              let stalled = false;
              let reads = 0;
              let warnedAtResend = 0;
              let interrupted = false;
              let lateReply: (() => void) | undefined;
              const append: Append = (...args) =>
                Effect.gen(function* () {
                  const [, id, entry] = args;
                  order.push(entry.type === "Seated" ? "seat" : id);
                  if (id !== target.id) {
                    return yield* test.ledger.append(...args);
                  }
                  attempts += 1;
                  if (attempts === 1) {
                    if (second !== "rival report" && second !== "rival cancel") {
                      yield* test.inner.append(STREAM, target.id, target.entry);
                    }
                    return yield* offline;
                  }
                  if (attempts === 2) {
                    warnedAtResend = test.warnings().length;
                  }
                  if (second === "rival report" || second === "rival cancel") {
                    yield* test.inner.append(STREAM, rival.id, rival.entry);
                  }
                  if (second === "failure") {
                    return yield* disk;
                  }
                  if (second === "never") {
                    stalled = true;
                    return yield* Effect.never.pipe(
                      Effect.onInterrupt(() =>
                        Effect.sync(() => {
                          interrupted = true;
                        }),
                      ),
                    );
                  }
                  if (second === "late" || second === "close") {
                    return yield* Effect.callback<Placed, StorageFailed>((resume, signal) => {
                      stalled = true;
                      lateReply = () => resume(test.ledger.append(...args).pipe(Effect.orDie));
                      signal.addEventListener(
                        "abort",
                        () => {
                          interrupted = true;
                        },
                        { once: true },
                      );
                    });
                  }
                  return yield* test.ledger.append(...args);
                });
              const read: RemoteLedger["Service"]["read"] = (...args) =>
                Stream.suspend(() => {
                  reads += 1;
                  return test.ledger.read(...args);
                });
              yield* Effect.scoped(
                Effect.gen(function* () {
                  const ci = yield* test.open({ append, read });
                  yield* Effect.gen(function* () {
                    yield* test.prepare;
                    order.length = 0;
                    yield* test.send(test.target, test.pass.report);
                    yield* quiet(Effect.sync(() => attempts >= 2));
                    expect(attempts, second).toBe(2);
                    expect(warnedAtResend, "the first failure warns before resending").toBe(1);
                    const held = second === "never" || second === "late" || second === "close";
                    expect(stalled, second).toBe(held);
                    expect((yield* get(test.queued))._tag, second).toBe("Waiting");
                    yield* test.send(test.later, test.pass.report);
                    if (held) {
                      yield* TestClock.adjust("999 millis");
                      expect(order, second).toEqual([target.id, target.id]);
                      expect((yield* get(test.later))._tag).toBe("Running");
                      if (second === "close") {
                        return;
                      }
                      yield* TestClock.adjust("1 millis");
                    }
                    yield* test.waitRunning(test.queued);
                    // The slot is free on record, so as the deadline ends the owed round may seat before the reader saves the later ending.
                    const saves = () => (held ? order.slice(2).toSorted() : order.slice(2));
                    const last = held ? [later.id, "seat"].toSorted() : [later.id, "seat"];
                    expect(order.slice(0, 2), second).toEqual([target.id, target.id]);
                    expect(saves(), second).toEqual(last);
                    expect((yield* get(test.queued))._tag).toBe("Running");
                    expect((yield* get(test.later))._tag).toBe("Passed");
                    expect(interrupted).toBe(held);
                    if (second === "late") {
                      expect(lateReply).toBeDefined();
                      const beforeLateReply = reads;
                      lateReply?.();
                      yield* quiet();
                      expect(reads, "no round runs for a late reply").toBe(beforeLateReply);
                      expect(saves()).toEqual(last);
                    }
                    const first =
                      second === "rival report" || second === "rival cancel" ? rival : target;
                    expect(
                      (yield* test.rows(target.id)).map(({ type, body }) => ({ type, body })),
                    ).toEqual([first.entry]);
                    expect(test.warnings(), second).toHaveLength(1);
                    expect(yield* test.hostWork).toEqual([
                      ["changes"],
                      ["start", test.target],
                      ["start", test.later],
                      ["start", test.queued],
                    ]);
                  }).pipe(Effect.provide(ci));
                }),
              );
              if (second === "close") {
                expect(interrupted).toBe(true);
                expect(lateReply).toBeDefined();
                lateReply?.();
                yield* TestClock.adjust("2 seconds");
                expect(order).toEqual([target.id, target.id]);
                expect(test.warnings()).toHaveLength(1);
                const entries = yield* test.inner
                  .read(STREAM, Revision.make(0))
                  .pipe(Stream.runCollect);
                expect(entries.map(({ type }) => type)).toEqual([
                  "Requested",
                  "Seated",
                  "Requested",
                  "Seated",
                  "Requested",
                  "Ended",
                ]);
              }
            }),
          );
        }
      }),
    ),
  RUNS,
);

// C10 nonretryable. Plant: resend on `BadRow` too, beside `Unreachable` and `StorageFailed`: `targetWrites` 2 for 1, red.
it.effect.prop(
  "C10 a nonretryable append or failed fold or round warns once without repeating that work",
  { drawn: endingTexture },
  ({ drawn }) =>
    withMicrotasks(
      Effect.gen(function* () {
        for (const fault of [
          broken,
          new TooBig({ bytes: 2, limit: 1 }),
          new AdmissionRefused({ admission: "guard", reason: "no" }),
          new IdReused({}),
          "fold",
          "round",
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const test = yield* scene(drawn, 2);
              const target = ending(test.target, test.pass.report);
              let armed = false;
              let affected = 0;
              let targetWrites = 0;
              const append: Append = (...args) =>
                Effect.suspend(() => {
                  if (args[1] === target.id) {
                    targetWrites += 1;
                    if (typeof fault !== "string" && affected++ === 0) {
                      return Effect.fail(fault);
                    }
                    if (fault === "round") {
                      armed = true;
                    }
                  }
                  return test.ledger.append(...args);
                });
              const read: RemoteLedger["Service"]["read"] = (...args) =>
                Stream.suspend(() => {
                  if (armed && affected++ === 0) {
                    return Stream.fail(offline);
                  }
                  return test.ledger.read(...args);
                });
              const ci = yield* test.open({ append, read });
              yield* Effect.gen(function* () {
                yield* test.prepare;
                armed = fault === "fold";
                yield* test.send(test.target, test.pass.report);
                yield* quiet(Effect.sync(() => test.warnings().length > 0));
                armed = false;
                expect(affected).toBe(1);
                expect(targetWrites).toBe(fault === "fold" ? 0 : 1);
                expect((yield* get(test.target))._tag).toBe(
                  fault === "round" ? "Passed" : "Running",
                );
                expect((yield* get(test.queued))._tag).toBe("Waiting");
                yield* test.send(test.later, test.pass.report);
                yield* test.waitRunning(test.queued);
                expect((yield* get(test.queued))._tag).toBe("Running");
                expect((yield* get(test.later))._tag).toBe("Passed");
                expect(test.warnings()).toHaveLength(1);
                expect(yield* test.hostWork).toEqual([
                  ["changes"],
                  ["start", test.target],
                  ["start", test.later],
                  ["start", test.queued],
                ]);
              }).pipe(Effect.provide(ci));
            }),
          );
        }
      }),
    ),
  RUNS,
);
