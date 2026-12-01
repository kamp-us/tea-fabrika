import { expect, it } from "@effect/vitest";
import {
  AdmissionRefused,
  BadRow,
  EntryId,
  IdReused,
  type Placed,
  RemoteLedger,
  Revision,
  StorageFailed,
  TooBig,
  Unreachable,
} from "@kalfa/ledger";
import { Arbitrary, Array as Arr, Context, DateTime, Deferred, Effect, Redacted, Stream } from "effect";
import { TestClock } from "effect/testing";
import { type BuildId, type Report } from "./Build.ts";
import { asBuildId, buildText, commitsFrom } from "./BuildHost.test-support.ts";
import { BuildHost, HostRunning } from "./BuildHost.ts";
import { copyOf, quiet, sharedWorld } from "./CI.catchup.test-support.ts";
import { follow, recording, Watched } from "./CI.test-support.ts";
import { RUNS, STREAM, ask, calls, caughtUp, endingsOf, get, request, stored } from "./CI.world.test-support.ts";
import { Canceled, Ended, toEntry } from "./Fact.ts";
import { MemoryBuildHost } from "./MemoryBuildHost.ts";
import { startedValues } from "./Settings.test-support.ts";
import { endings, endingSettings, endingTexture } from "./Slots.test-support.ts";

type Drawn = typeof endingTexture extends Arbitrary.Arbitrary<infer A> ? A : never;
type Append = RemoteLedger["Service"]["append"];

const cause = Redacted.make("test fault");
const disk = new StorageFailed({ cause });
const offline = new Unreachable({ cause });
const broken = new BadRow({ cause });

const ending = (build: BuildId, report: Report | "cancel") =>
  toEntry(report === "cancel" ? Canceled.make({ build, canceler: "person" }) : Ended.make({ build, jobs: report }));

const scene = (drawn: Drawn, slots: number) =>
  Effect.gen(function* () {
    const raw = { ...endingSettings(drawn), slots };
    const values = yield* startedValues(raw);
    const commit = Arr.getUnsafe(commitsFrom(drawn.commit, 1), 0);
    const shared = yield* sharedWorld(values, [commit]);
    const ledger = Context.get(shared, RemoteLedger);
    const inner = Context.get(shared, Watched).inner;
    const host = Context.get(shared, BuildHost);
    const controls = Context.get(shared, MemoryBuildHost);
    const logs = recording();
    const id = (part: string) => `${drawn.pool.slice(0, 20)}.${part}`;
    const target = asBuildId(buildText(id("target")));
    const later = asBuildId(buildText(id("later")));
    const queued = asBuildId(buildText(id("queued")));
    const [pass, fail] = [Arr.getUnsafe(endings(drawn), 0), Arr.getUnsafe(endings(drawn), 3)];
    const send = (build: BuildId, report: Report | "cancel") =>
      report === "cancel"
        ? Effect.flatMap(DateTime.now, (at) => host.cancel(new HostRunning({ build, at })))
        : controls.end(build, report);
    const askFor = (part: string) => request(ask(commit, Arr.getUnsafe(raw.classes, 0)), id(part));
    const open = (patch: Partial<RemoteLedger["Service"]>) => {
      const wrapped = Context.add(shared, RemoteLedger, RemoteLedger.of({ ...ledger, ...patch }));
      return copyOf(values, wrapped).pipe(
        Effect.map((ci) => Context.merge(wrapped, ci)),
        Effect.provide(logs.layer),
      );
    };
    const prepare = Effect.gen(function* () {
      yield* askFor("target");
      if (slots === 2) {
        yield* askFor("later");
      }
      yield* askFor("queued");
      expect((yield* get(queued))._tag).toBe("Waiting");
    });
    const hostWork = calls.pipe(
      Effect.map((all) =>
        all
          .filter(({ call }) => call !== "holds")
          .map(({ call, about }) => (call === "start" || call === "cancel" ? [call, about] : [call])),
      ),
    );
    const warnings = () => logs.lines.filter(({ level }) => level === "Warn");
    const rows = (id: EntryId) => stored.pipe(Effect.map((all) => all.filter((entry) => entry.id === id)));
    const waitRunning = (build: BuildId) => quiet(Effect.map(get(build), (now) => now._tag === "Running"));

    return {
      ledger,
      inner,
      target,
      later,
      queued,
      pass,
      fail,
      send,
      open,
      prepare,
      hostWork,
      warnings,
      rows,
      waitRunning,
    };
  });

it.effect.prop(
  "C10 a same-append resend keeps one ending and starts the waiting build without another pass",
  { drawn: endingTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const lostReply of [false, true]) {
        for (const fault of [offline, disk]) {
          for (const report of ["cancel", "pass", "fail"] as const) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const test = yield* scene(drawn, 1);
                const fact = ending(test.target, report === "cancel" ? report : test[report].report);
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
                  yield* test.send(test.target, report === "cancel" ? report : test[report].report);
                  yield* quiet(Effect.sync(() => attempts.length === 1));
                  expect(attempts).toHaveLength(1);
                  expect(yield* test.rows(fact.id)).toHaveLength(Number(lostReply));
                  expect((yield* get(test.target))._tag).toBe(
                    lostReply ? (report === "cancel" ? "Canceled" : test[report].verdict) : "Running",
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
                  expect(readsBeforeResend, "no Ledger reads between the first failure and the resend").toBe(0);
                  yield* test.waitRunning(test.queued);
                  const verdict = report === "cancel" ? "Canceled" : test[report].verdict;
                  expect((yield* get(test.target))._tag).toBe(verdict);
                  expect((yield* get(test.queued))._tag).toBe("Running");
                  const rows = yield* test.rows(fact.id);
                  expect(rows.map(({ type, body, revision }) => ({ type, body, revision }))).toEqual([
                    { type: fact.entry.type, body: fact.entry.body, revision: before + 1 },
                  ]);
                  expect(placed.map((reply) => reply.revision)).toEqual(
                    lostReply ? [before + 1, before + 1] : [before + 1],
                  );
                  expect(placed.at(-1)).toEqual(placed[0]);
                  expect(yield* caughtUp).toBe(true);
                  expect(reader.items.map(({ number, ending: each }) => [number, each.build, each._tag])).toEqual([
                    [1, test.target, verdict],
                  ]);
                  yield* test.send(test.queued, test.pass.report);
                  yield* quiet(Effect.sync(() => reader.items.length >= 2));
                  expect(reader.items.map(({ number, ending: each }) => [number, each.build, each._tag])).toEqual([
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
  RUNS,
);

it.effect.prop(
  "C10 a failed, refused or stalled resend does not seat; the same reader progresses at the deadline and shutdown discards a late reply",
  { drawn: endingTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const second of ["failure", "rival report", "rival cancel", "never", "late", "close"] as const) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const test = yield* scene(drawn, 2);
            const target = ending(test.target, test.pass.report);
            const later = ending(test.later, test.pass.report);
            const rival = ending(test.target, second === "rival cancel" ? "cancel" : test.fail.report);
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
                  expect(order, second).toEqual([target.id, target.id, later.id, "seat"]);
                  expect((yield* get(test.queued))._tag).toBe("Running");
                  expect((yield* get(test.later))._tag).toBe("Passed");
                  expect(interrupted).toBe(held);
                  if (second === "late") {
                    expect(lateReply).toBeDefined();
                    const beforeLateReply = reads;
                    lateReply?.();
                    yield* quiet();
                    expect(reads, "no round runs for a late reply").toBe(beforeLateReply);
                    expect(order).toEqual([target.id, target.id, later.id, "seat"]);
                  }
                  const first = second === "rival report" || second === "rival cancel" ? rival : target;
                  expect((yield* test.rows(target.id)).map(({ type, body }) => ({ type, body }))).toEqual([
                    first.entry,
                  ]);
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
              const entries = yield* test.inner.read(STREAM, Revision.make(0)).pipe(Stream.runCollect);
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
  RUNS,
);

it.effect.prop(
  "C10 a nonretryable append or failed fold or round warns once without repeating that work",
  { drawn: endingTexture },
  ({ drawn }) =>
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
              expect((yield* get(test.target))._tag).toBe(fault === "round" ? "Passed" : "Running");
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
  RUNS,
);
