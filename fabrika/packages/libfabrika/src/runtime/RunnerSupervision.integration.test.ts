// P34, fabrika/. Real P11 runner, P33 manager and ledger with SQLite-backed state.
// Test wiring contract: layer(descriptor, {policy, recovery:{sql,name,capacity}}).
// restart({id, build}) is the trusted H3 operation. These are implementation choices the plan
// left unnamed, not a second runner. All stepping, counts and replacement are product code.
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import {
  Cause,
  type Context,
  Effect,
  Exit,
  type Layer as LayerType,
  Layer,
  Schema,
  Stream,
} from "effect";
import * as Arr from "effect/Array";
import * as Formatter from "effect/Formatter";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import * as Tracer from "effect/Tracer";
import * as fc from "fast-check";

import { Archive, Mailbox, ProcessStore, RecordManager } from "../coordination/index.ts";
import { processIds } from "../Id.test-support.ts";
import { Ledger, LedgerError } from "../ledger/Ledger.ts";
import { lineFor, valueFor } from "../ledger/Log.ts";
import {
  A,
  B,
  W,
  again,
  brain,
  CRASHED,
  ExitReason,
  fcErrorClass,
  fcExitReason,
  first,
  from,
  ids,
  PIDS,
  read,
  SHUTDOWN,
  storage,
  watcher,
} from "../processes/Process.test-support.ts";
import { Activity, Down, ProcessEvent, Recipient } from "../processes/Process.ts";
import { ProcessManager } from "../processes/ProcessManager.ts";
import { legacyReasonExamples, legacyReasons } from "../processes/RestartReason.test-support.ts";
import type { Sql } from "../Sql.ts";
import { SpanSink } from "../telemetry/Sink.ts";
import { Recording } from "./Entry.ts";
import { Journal, Supervision } from "./internal/supervisor.ts";
import { Refusal } from "./Program.ts";
import { RecoveryStore, recoveryStore } from "./RecoveryStore.ts";
import { ProgramRunner } from "./Runner.ts";
import {
  BUILD,
  NAME,
  policy,
  Tag,
  type WiringPolicy,
  work,
  world,
} from "./RunnerSupervision.test-support.ts";

/** A saved letter's fold that throws RangeError, as `crashAdd` and `savedThrows` do. */
const SAVED_RANGE = ExitReason.cases.crashed.make({ phase: "saved_letter", error: "RangeError" });

const lives = read(`processes/${NAME}`);

const inbox = read(`${NAME}/inbox`);

const dead = Effect.forEach(PIDS, (p) => read(`${p}/dead`), { concurrency: 1 }).pipe(
  Effect.map((rows) => rows.flat()),
);

const failed = <A, E, R>(e: Effect.Effect<A, E, R>) =>
  e.pipe(
    Effect.exit,
    Effect.tap((exit) => Effect.sync(() => expect(Exit.isFailure(exit)).toBe(true))),
  );

/** A letter accepted before the saved model, as P11 marks one: sent and indexed as placed. */
const accepted = (
  id: string,
  m: unknown,
  saved: { saved: unknown; turn: unknown; cmds: ReadonlyArray<unknown> } | null,
) =>
  Effect.gen(function* () {
    const sent = yield* Mailbox.use((box) => box.send(NAME, id, m, from()));

    const checkpoint = saved ?? {
      saved: { v: 1, build: BUILD, model: { count: 0, replies: 0 }, after: 0 },
      turn: null,
      cmds: [],
    };

    if (sent._tag === "placed") {
      yield* ProcessStore.use((s) => s.save(checkpoint, [{ id, rev: sent.rev, pos: sent.pos }]));
    }
  });

const recover = (w: ReturnType<typeof world>) =>
  Effect.gen(function* () {
    const deadline = w.alarms.at(-1);
    expect(deadline, "failed process must schedule its saved recovery").toBeTypeOf("number");
    yield* TestClock.setTime(deadline!);
    yield* ProgramRunner.use((r) => r.due(deadline!)).pipe(Effect.provide(w.layer()));
  });

/** P37's real recording: a runner layer given `layer` keeps its spans as job records. */
const traced = () => {
  const sink = storage();
  const parts = new Map<string, ReturnType<typeof storage>>();

  const records = RecordManager.sql((name) => {
    let part = parts.get(name);

    if (part === undefined) {
      part = storage();
      parts.set(name, part);
    }

    return part.sql;
  }, 1024 ** 3);

  const store = Layer.mergeAll(SpanSink.layer(sink.sql, { object: A }), records, Archive.memory);

  return {
    layer: Recording.layer.pipe(Layer.provideMerge(store)),
    rows: (process: string) =>
      RecordManager.use((r) => Stream.runCollect(r.read({ _tag: "job", process }))).pipe(
        Effect.provide(records),
      ),
  };
};

describe("T337 down event identity, fabrika/", () => {
  /** Policy text the manager accepts and a saved writing_down can carry, not a fresh supervisor choice. */
  const DownPolicy = Schema.Struct({
    reason: Schema.NonEmptyString,
    crashes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    until: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  });

  it.effect.prop(
    "public down ids track policy and each caller retries its own event through reopen",
    { process: processIds, down: DownPolicy },
    ({ process, down }) =>
      Effect.gen(function* () {
        const publicId = (policy: typeof DownPolicy.Type) =>
          Effect.gen(function* () {
            const w = world(false, false, null, {}, "bad_msg", process);
            yield* w.boot;
            yield* ProcessManager.use((p) =>
              Effect.gen(function* () {
                yield* p.exit(process, CRASHED, from());
                yield* p.down(process, policy, from());
              }),
            ).pipe(Effect.provide(w.manager()));
            const first = Arr.filter(w.ledger.rows(), (row) => row._tag === "down");
            expect(first).toHaveLength(1);
            yield* ProcessManager.use((p) => p.down(process, policy, from())).pipe(
              Effect.provide(w.manager()),
            );
            expect(Arr.filter(w.ledger.rows(), (row) => row._tag === "down")).toEqual(first);
            w.reopen();
            yield* ProcessManager.use((p) => p.down(process, policy, from())).pipe(
              Effect.provide(w.manager()),
            );
            const rows = Arr.filter(w.ledger.rows(), (row) => row._tag === "down");
            expect(rows).toEqual(first);

            return rows[0]!.id;
          });

        const expected = yield* publicId(down);

        // Each changed field must change identity. This kills a process-only id plant.
        const changed = yield* Effect.forEach(
          [
            { ...down, reason: `${down.reason}x` },
            { ...down, crashes: down.crashes + 1 },
            { ...down, until: down.until + 1 },
          ],
          publicId,
          { concurrency: 1 },
        );

        for (const id of changed) {
          expect(id).not.toBe(expected);
        }

        const w = world(false, false, null, {}, "bad_msg", process);
        yield* w.boot;
        yield* ProcessManager.use((p) => p.exit(process, CRASHED, from())).pipe(
          Effect.provide(w.manager()),
        );

        const recovery = () =>
          recoveryStore(w.state.sql, { name: NAME, capacity: 1024 ** 3, schema: Supervision });

        const original = { process, ...down };
        const origin = {
          _tag: "crash" as const,
          failure: { _tag: "interrupted" as const, process, letter: "cut", build: BUILD, seq: 1 },
          reason: CRASHED,
        };
        const saved: Supervision = {
          v: 2,
          name: NAME,
          policy,
          seq: 0,
          build: BUILD,
          // This partial snapshot supplies compatibility input: the journal owes a write with
          // its saved policy and origin, without reconstructing restart history.
          journal: {
            _tag: "writing_down",
            recovery: original,
            origin,
            from: from(),
          },
          restarts: [],
          observations: [],
          receipts: [],
          crashes: down.crashes,
          healthyAt: 0,
          requests: [],
        };
        yield* recovery().save(saved);
        w.reopen();
        expect(yield* recovery().load).toEqual(saved);
        // Lose the runner's answer after the real down append, then resume its saved action.
        w.controls.cut = "after_down";
        yield* ProgramRunner.use((r) => Effect.exit(r.open("first"))).pipe(
          Effect.provide(w.layer()),
        );
        expect(w.controls.hits).toEqual(["after_down"]);
        const first = Arr.filter(w.ledger.rows(), (row) => row._tag === "down");
        expect(first.map(({ id, body }) => ({ id, body }))).toEqual([
          {
            id: JSON.stringify(["down", process, { process, ...down }]),
            body: { process, ...down, asked: from().by },
          },
        ]);
        w.reopen();
        expect(yield* recovery().load).toEqual(saved);
        yield* ProgramRunner.use((r) => Effect.exit(r.open("retry"))).pipe(
          Effect.provide(w.layer()),
        );
        expect(Arr.filter(w.ledger.rows(), (row) => row._tag === "down")).toEqual(first);
        w.reopen();
        expect((yield* recovery().load)?.journal).toEqual({
          _tag: "waiting_recovery",
          recovery: original,
          origin,
        });
        yield* ProgramRunner.use((r) => Effect.exit(r.open("reopen"))).pipe(
          Effect.provide(w.layer()),
        );
        const retried = Arr.filter(w.ledger.rows(), (row) => row._tag === "down");
        expect(retried).toEqual(first);
      }),
    { arbitrary: { seed: 119120, runs: runsFor({ fast: 4, full: 40 }) } },
  );
});

describe("R5 saved restart reasons", () => {
  it.effect(
    "waiting_start and waiting_recovery finish old work without choosing another reason",
    () =>
      Effect.gen(function* () {
        const context = yield* Effect.context<never>();
        const law = (reason: string) =>
          Effect.gen(function* () {
            for (const stage of ["manual", "scheduled", "recovery"] as const) {
              yield* TestClock.setTime(0);
              const w = world();
              const journalStore = () =>
                recoveryStore(w.state.sql, {
                  name: NAME,
                  capacity: 1024 ** 3,
                  schema: Supervision,
                });
              yield* w.boot;
              const until = 100;
              const recovery = { process: A, reason, crashes: 1, until };
              yield* ProcessManager.use((p) =>
                Effect.gen(function* () {
                  yield* p.exit(A, CRASHED, from());
                  if (stage === "recovery") {
                    yield* p.down(A, recovery, from());
                  }
                }),
              ).pipe(Effect.provide(w.manager()));

              const request = {
                ...again(A, stage === "manual" ? "old-request" : `recover:${A}:1`),
                reason,
              };
              const origin =
                stage === "manual"
                  ? { _tag: "manual" as const, request: { id: request.id, build: BUILD } }
                  : {
                      _tag: "crash" as const,
                      failure: {
                        _tag: "interrupted" as const,
                        process: A,
                        letter: "cut",
                        build: BUILD,
                        seq: 1,
                      },
                      reason: CRASHED,
                    };
              const timing =
                stage === "manual"
                  ? { _tag: "immediate" as const }
                  : { _tag: "scheduled" as const, until };
              const savedFrom = from();
              // The alarm starts on the runner owner's behalf, with no parent input.
              const alarmSpan = Tracer.externalSpan({
                traceId: "b2f92f3577b34da6a3ce929d0e0e4736",
                spanId: "00f067aa0ba902b7",
              });
              const expectedFrom =
                stage === "recovery"
                  ? from({
                      by: "SHA256:person",
                      parent: null,
                      sentAt: new Date(until).toISOString(),
                      traceId: alarmSpan.traceId,
                      build: BUILD,
                    })
                  : savedFrom;
              // These partial journals carry old text verbatim; the runner resumes, not chooses, the reason.
              const journal =
                stage === "recovery"
                  ? Journal.cases.waiting_recovery.make({ recovery, origin })
                  : Journal.cases.waiting_start.make({ request, origin, timing, from: savedFrom });
              const saved: Supervision = {
                v: 2,
                name: NAME,
                policy,
                seq: 1,
                build: BUILD,
                journal,
                restarts: [],
                observations: [],
                receipts: [],
                crashes: 1,
                healthyAt: 0,
                requests: [],
              };
              yield* journalStore().save(saved);
              const before = w.ledger.rows();
              w.reopen();
              expect(yield* journalStore().load).toEqual(saved);

              yield* ProgramRunner.use((r) =>
                Effect.gen(function* () {
                  if (stage !== "manual") {
                    yield* TestClock.setTime(until - 1);
                    yield* r.due(until - 1);
                    expect(w.ledger.rows()).toEqual(before);
                    expect(yield* journalStore().load).toEqual(saved);
                    expect(w.alarm()).toBe(until);
                    yield* TestClock.setTime(until);
                    w.consumeAlarm();
                  }
                  w.controls.cut = "after_start";
                  yield* failed(
                    stage === "manual"
                      ? r.open("cut")
                      : r.due(until).pipe(Effect.withParentSpan(alarmSpan)),
                  );
                }),
              ).pipe(Effect.provide(w.layer()));
              expect(w.controls.hits).toEqual(["after_start"]);
              const committed = w.ledger.rows();
              const [placed, restarted] = committed.slice(before.length);
              expect(committed.slice(before.length)).toMatchObject([
                { _tag: "started", id: request.id, body: { process: B } },
                {
                  _tag: "restarted",
                  id: JSON.stringify(["restarted", B]),
                  body: { process: B, after: A, name: NAME, reason, build: BUILD },
                },
              ]);

              w.reopen();
              const pending = (yield* journalStore().load)?.journal;
              expect(pending).toMatchObject({ _tag: "waiting_start", request, origin, timing });
              if (pending === undefined || !Journal.isAnyOf(["waiting_start"])(pending)) {
                throw new Error("the lost answer left no pending start");
              }
              expect(pending.from).toEqual(expectedFrom);
              for (const row of [placed, restarted]) {
                expect(row).toMatchObject({
                  for: expectedFrom.for,
                  parent: expectedFrom.parent,
                  body: { asked: expectedFrom.by },
                });
              }
              if (stage !== "recovery") {
                expect(pending).toEqual(journal);
              }
              yield* ProgramRunner.use((r) => r.open("retry")).pipe(Effect.provide(w.layer()));
              yield* ProcessManager.use((p) =>
                Effect.gen(function* () {
                  expect(yield* p.start(request, expectedFrom)).toEqual({
                    process: B,
                    rev: placed!.rev,
                  });
                  expect(
                    (yield* Effect.flip(p.start({ ...request, reason: "restart" }, expectedFrom)))
                      .reason,
                  ).toBe("id_reused");
                  expect((yield* p.status(NAME)).restarts).toEqual([restarted!.arrivedAt]);
                }),
              ).pipe(Effect.provide(w.manager()));
              expect(w.ledger.rows()).toEqual(committed);
            }
          });
        yield* Effect.promise(() =>
          fc.assert(
            fc.asyncProperty(legacyReasons, (reason) =>
              Effect.runPromiseWith(context)(law(reason)),
            ),
            {
              seed: 119120,
              numRuns: runsFor({ fast: 3, full: 12 }),
              examples: legacyReasonExamples.map((reason) => [reason]),
            },
          ),
        );
      }),
  );
});

describe("P34 runner supervision", () => {
  for (const pending of ["fresh", "saved retry"] as const) {
    for (const path of ["open", "msg", "due", "restart"] as const) {
      it(`storage plant, gate dispatch or repeat answered jobs on flush failure: ${pending} write completes before one flush through ${path}`, async () => {
        await fc.assert(
          fc.asyncProperty(fc.uuid(), fc.integer({ min: 1000, max: 60_000 }), (id, time) =>
            Effect.runPromise(
              Effect.gen(function* () {
                const w = world(false, true);
                const sink = storage();
                const parts = new Map<string, ReturnType<typeof storage>>();

                const records = RecordManager.sql((name) => {
                  let part = parts.get(name);

                  if (part === undefined) {
                    part = storage();
                    parts.set(name, part);
                  }

                  return part.sql;
                }, 1024 ** 3);

                const recording = Recording.layer.pipe(
                  Layer.provideMerge(
                    Layer.mergeAll(
                      SpanSink.layer(sink.sql, { object: A }),
                      records,
                      Archive.memory,
                    ),
                  ),
                );

                const held = () => sink.sql.exec("SELECT spanId, row FROM unsent ORDER BY spanId");

                const shipped = () =>
                  Arr.flatMap([...parts.values()], (part) =>
                    Arr.map(part.sql.exec("SELECT spanId FROM spans"), (row) => row.spanId),
                  );

                const process = path === "restart" ? B : A;
                const request = { id: `restart-${id}`, build: BUILD };
                const input = w.input(id, { ...Tag.cases.save.make({}), token: id });

                const checkpoint = ProcessStore.use((s) =>
                  s.select(process).pipe(Effect.flatMap((selected) => selected.load)),
                );

                yield* w.boot;

                if (pending === "saved retry") {
                  // Leave a real dispatched write behind before constructing the tested runner.
                  yield* Effect.gen(function* () {
                    const r = yield* ProgramRunner;

                    if (path === "restart") {
                      yield* r.restart(request);
                    }

                    w.controls.loseWriteReply = true;
                    yield* failed(r.msg(input));
                  }).pipe(Effect.provide(w.layer()));
                }

                expect(w.controls.loseWriteReply).toBe(false);
                expect(w.controls.writes).toHaveLength(pending === "saved retry" ? 1 : 0);
                // One runner owns the failed flush and every later call. No storage reopen.
                yield* Effect.gen(function* () {
                  const r = yield* ProgramRunner;

                  if (pending === "fresh" && path === "restart") {
                    yield* r.restart(request);
                  }

                  const wake = Effect.gen(function* () {
                    if (path === "open") {
                      yield* r.open(id);
                    } else if (path === "msg") {
                      yield* r.msg(input);
                    }
                    // Repeat the completed request; replacing a process must not run its old Cmds.
                    else if (path === "restart") {
                      yield* r.restart(request);
                    } else {
                      w.consumeAlarm();
                      yield* r.due(time);
                    }
                  });

                  const before = [...w.controls.writes];
                  const flushes = w.controls.flushes.length;
                  w.controls.flushOnce = true;
                  const exit = yield* failed(pending === "fresh" ? r.msg(input) : wake);

                  if (Exit.isFailure(exit)) {
                    expect(Cause.squash(exit.cause)).toMatchObject({ reason: "storage" });
                  }

                  expect(w.controls.flushFailures).toBe(1);
                  expect(w.controls.flushOnce).toBe(false);
                  expect(
                    w.controls.flushes,
                    "one flush after the call, even when it fails",
                  ).toHaveLength(flushes + 1);
                  const job = w.controls.writes[before.length];
                  expect(
                    job,
                    "the call dispatches its fresh or saved write before flushing",
                  ).toBeTypeOf("string");

                  if (pending === "saved retry") {
                    expect(job).toBe(before[0]);
                  }

                  expect(w.controls.writes, "the call dispatches each pending write once").toEqual([
                    ...before,
                    job,
                  ]);
                  expect(w.controls.flushes.at(-1), "flush follows dispatch").toEqual([
                    ...before,
                    job,
                  ]);
                  expect(
                    Arr.filter(yield* inbox, (row) => row.id === `${job}/answer`),
                  ).toMatchObject([{ body: { m: Tag.cases.write_ok.make({}) } }]);
                  expect(yield* checkpoint).toMatchObject({ cmds: [] });
                  const spans = held();

                  const call =
                    pending === "fresh" || path === "msg"
                      ? "step"
                      : path === "restart"
                        ? "restart.request"
                        : path;

                  expect(Arr.map(spans, (row) => JSON.parse(String(row.row)))).toEqual(
                    expect.arrayContaining([
                      expect.objectContaining({ name: `runner.${call}` }),
                      expect.objectContaining({ name: "runner.cmd" }),
                      expect.objectContaining({ name: "runner.write" }),
                    ]),
                  );
                  const sent = shipped();
                  expect(Arr.map(spans, (row) => row.spanId)).toEqual(
                    Arr.filter(
                      Arr.map(
                        sink.sql.exec("SELECT spanId FROM measurements ORDER BY spanId"),
                        (row) => row.spanId,
                      ),
                      (id) => !sent.includes(id),
                    ),
                  );
                  const lifecycle = yield* lives;
                  yield* wake;
                  expect(w.controls.flushes).toHaveLength(flushes + 2);
                  expect(held(), "the next call ships every retained span").toEqual([]);
                  expect(shipped()).toEqual(
                    expect.arrayContaining(Arr.map(spans, (row) => row.spanId)),
                  );
                  yield* wake;
                  expect(w.controls.writes, "an answered write must not dispatch again").toEqual([
                    ...before,
                    job,
                  ]);
                  expect(yield* read("facts")).toMatchObject([
                    { _tag: "saved", body: { token: id } },
                  ]);
                  expect(
                    Arr.filter(yield* inbox, (row) => row.id === `${job}/answer`),
                  ).toHaveLength(1);
                  expect(yield* lives).toEqual(lifecycle);
                  expect(w.controls.flushFailures).toBe(1);
                }).pipe(Effect.provide(w.layer(recording)));
              }).pipe(Effect.provide(TestClock.layer())),
            ),
          ),
          {
            seed: 119120,
            numRuns: runsFor({ fast: 3, full: 12 }),
            // Review 7 lost pending writes; round 12 keeps them without gating dispatch on flush.
            examples: [["00000000-0000-4000-8000-000000000271", 1000]],
          },
        );
      });
    }
  }

  for (const path of ["open", "msg", "due idle", "due early", "due ready", "restart"] as const) {
    it(`p35 plant, skip takeRetry in ${path}: a same-process wake retries and answers a saved write`, async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.uuid(),
          fc.integer({ min: 1000, max: 60_000 }),
          fc.integer({ min: 1, max: 1000 }),
          (id, time, delay) =>
            Effect.runPromise(
              Effect.gen(function* () {
                const wakeAt = Match.value(path).pipe(
                  Match.when("due ready", () => time),
                  Match.when("due early", () => time + delay),
                  Match.orElse(() => null),
                );

                const w = world(false, true, wakeAt);
                const process = path === "restart" ? B : A;
                const request = { id: `restart-${id}`, build: BUILD };

                const checkpoint = ProcessStore.use((s) =>
                  s.select(process).pipe(Effect.flatMap((selected) => selected.load)),
                );

                yield* w.boot;
                yield* Effect.gen(function* () {
                  const r = yield* ProgramRunner;

                  // Repeat an already completed Restart to keep this process alive.
                  // A fresh Restart must not execute its predecessor's Cmds.
                  if (path === "restart") {
                    yield* r.restart(request);
                  }

                  w.controls.loseWriteReply = true;
                  yield* failed(r.msg(w.input(id, { ...Tag.cases.save.make({}), token: id })));
                  expect(w.controls.loseWriteReply).toBe(false);
                  expect(w.controls.writes).toHaveLength(1);
                  expect(yield* read("facts")).toMatchObject([
                    { _tag: "saved", body: { token: id } },
                  ]);
                  expect(yield* inbox).toHaveLength(1);
                  expect(yield* checkpoint).toMatchObject({
                    cmds: [{ id: w.controls.writes[0], state: "dispatched" }],
                  });
                }).pipe(Effect.provide(w.layer()));
                const [writeId] = w.controls.writes;
                const before = yield* lives.pipe(Effect.provide(w.manager()));
                w.reopen();
                yield* Effect.gen(function* () {
                  const r = yield* ProgramRunner;

                  const wake = Effect.gen(function* () {
                    if (path === "open") {
                      yield* r.open(id);
                    } else if (path === "msg") {
                      yield* r.msg(w.input(`next-${id}`, { ...Tag.cases.add.make({}), n: delay }));
                    } else if (path === "restart") {
                      yield* r.restart(request);
                    } else {
                      w.consumeAlarm();
                      yield* r.due(time);
                    }
                  });

                  yield* wake;
                  expect(w.controls.writes, "the wake must retry the original write ID").toEqual([
                    writeId,
                    writeId,
                  ]);
                  const answers = Arr.filter(yield* inbox, (row) => row.id === `${writeId}/answer`);
                  expect(answers).toMatchObject([{ body: { m: Tag.cases.write_ok.make({}) } }]);
                  expect(yield* checkpoint).toMatchObject({ cmds: [] });
                  yield* wake;
                  expect(
                    w.controls.writes,
                    "a second wake must not retry an answered write",
                  ).toEqual([writeId, writeId]);
                  expect(yield* read("facts")).toHaveLength(1);
                  expect(
                    Arr.filter(yield* inbox, (row) => row.id === `${writeId}/answer`),
                  ).toHaveLength(1);
                  expect(yield* lives).toEqual(before);
                  expect(yield* ProcessManager.use((p) => p.isLive(process))).toBe(true);
                }).pipe(Effect.provide(w.layer()));
              }).pipe(Effect.provide(TestClock.layer())),
            ),
        ),
        {
          seed: 119120,
          numRuns: runsFor({ fast: 3, full: 12 }),
          // Review 6: an alarm-only wake lost main's saved-write retry.
          examples: [["00000000-0000-4000-8000-000000000271", 1000, 7]],
        },
      );
    });
  }

  // Cover every exit explicitly; generate the schedule and history inside each.
  // The alarm is one slot. Firing it clears the slot before calling due.
  for (const path of [
    "after_observation",
    "after_exit",
    "after_down",
    "after_start",
    "after_checkpoint",
    "due",
    "Restart live",
    "Restart stopped within budget",
    "external adoption",
    "wake",
  ] as const) {
    for (const history of [false, true]) {
      it(`p80 plant, rearm only some paths: ${path}, ${history ? "saved" : "empty"} inbox`, async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.uuid(),
            fc.integer({ min: 1001, max: 60_000 }),
            fc.integer({ min: 1, max: 1000 }),
            (id, time, n) =>
              Effect.runPromise(
                Effect.gen(function* () {
                  const restarting =
                    path === "Restart live" || path === "Restart stopped within budget";
                  // A selected Restart build gets a timer even if the old build had none.
                  // P34 amendment: after_down crashes until the brake trips, past 2300 ms, so its
                  // program wake sits beyond every recovery deadline.
                  const wakeAt = path === "after_down" ? time + 10_000 : time;
                  const w = world(false, false, restarting ? null : wakeAt);
                  yield* w.boot;

                  if (history) {
                    yield* ProgramRunner.use((r) =>
                      r.msg(w.input(id, { ...Tag.cases.add.make({}), n })),
                    ).pipe(Effect.provide(w.layer()));
                  }

                  const before = yield* inbox.pipe(Effect.provide(w.manager()));
                  let crashes = 1;

                  // A platform alarm has fired before due enters the runner.
                  const fire = (r: Context.Service.Shape<typeof ProgramRunner>, at: number) => {
                    w.consumeAlarm();

                    return r.due(at);
                  };

                  if (path === "wake") {
                    w.reopen();
                    yield* ProgramRunner.use((r) => r.open("wake")).pipe(Effect.provide(w.layer()));
                  } else if (path === "Restart live") {
                    w.controls.build = `build-${id}`;
                    w.controls.wakeAt = time;
                    const trace = traced();
                    yield* ProgramRunner.use((r) =>
                      r.restart({ id: `restart-${id}`, build: w.controls.build }),
                    ).pipe(Effect.provide(w.layer(trace.layer)));
                    // The restart span names the build being started, not the replaced process's build.
                    expect(
                      Arr.map(
                        Arr.filter(yield* trace.rows(A), (row) => row.name === "runner.restart"),
                        (row) => row.attributes,
                      ),
                    ).toMatchObject([{ "fab.process": A, "fab.runner.build": w.controls.build }]);
                  } else {
                    const earlyCut = ["after_observation", "after_exit", "after_down"].includes(
                      path,
                    );

                    if (earlyCut) {
                      w.controls.cut = path;
                    }

                    yield* ProgramRunner.use((r) => failed(r.msg(w.input(`crash-${id}`)))).pipe(
                      Effect.provide(w.layer()),
                    );

                    // P34 amendment: down is written only when the brake trips, so after_down
                    // crashes a fresh letter after each recovery until the cut is reached.
                    for (let n = 0; path === "after_down" && w.controls.hits.length === 0; n++) {
                      expect(n, "the brake trips within the restart intensity").toBeLessThan(
                        policy.intensity,
                      );
                      const at = w.alarm()!;
                      w.reopen();
                      yield* TestClock.setTime(at);
                      yield* ProgramRunner.use((r) => fire(r, at)).pipe(Effect.provide(w.layer()));
                      yield* ProgramRunner.use((r) =>
                        failed(r.msg(w.input(`crash-${n}-${id}`))),
                      ).pipe(Effect.provide(w.layer()));
                    }

                    // The tripped brake's deadline is the down event's own `until`.
                    const tripped = Arr.filter(
                      yield* lives.pipe(Effect.provide(w.manager())),
                      (row) => row._tag === "down",
                    );

                    const deadline =
                      path === "after_down"
                        ? (yield* Schema.decodeUnknownEffect(Schema.Struct({ until: Schema.Int }))(
                            tripped.at(-1)?.body,
                          )).until
                        : 100;

                    // Each crash's successor takes the next ID; A was the first.
                    crashes = path === "after_down" ? w.controls.steps.length : 1;
                    w.reopen();

                    if (earlyCut) {
                      yield* ProgramRunner.use((r) => failed(r.open("resume-down"))).pipe(
                        Effect.provide(w.layer()),
                      );
                    }

                    expect(w.alarm(), "only recovery is eligible while down").toBe(deadline);

                    if (earlyCut) {
                      expect(w.controls.hits).toEqual([path]);
                    }

                    if (path === "Restart stopped within budget") {
                      w.controls.build = `build-${id}`;
                      w.controls.wakeAt = time;
                      const trace = traced();
                      yield* ProgramRunner.use((r) =>
                        r.restart({ id: `restart-${id}`, build: w.controls.build }),
                      ).pipe(Effect.provide(w.layer(trace.layer)));
                      // The restart span names the build being started, not the replaced process's build.
                      expect(
                        Arr.map(
                          Arr.filter(yield* trace.rows(A), (row) => row.name === "runner.restart"),
                          (row) => row.attributes,
                        ),
                      ).toMatchObject([{ "fab.process": A, "fab.runner.build": w.controls.build }]);
                    } else if (path === "external adoption") {
                      yield* ProcessManager.use((p) =>
                        p.start(again(A, `external-${id}`), from()),
                      ).pipe(Effect.provide(w.manager()));
                      w.reopen();
                      yield* ProgramRunner.use((r) => r.open("adopt")).pipe(
                        Effect.provide(w.layer()),
                      );
                    } else {
                      yield* TestClock.setTime(deadline!);
                      const lateCut = path === "after_start" || path === "after_checkpoint";

                      if (lateCut) {
                        w.controls.cut = path;
                      }

                      yield* ProgramRunner.use((r) =>
                        lateCut ? failed(fire(r, deadline!)) : fire(r, deadline!),
                      ).pipe(Effect.provide(w.layer()));

                      if (lateCut) {
                        expect(w.controls.hits).toEqual([path]);
                        w.reopen();
                        yield* ProgramRunner.use((r) => r.open("resume-live")).pipe(
                          Effect.provide(w.layer()),
                        );
                      }
                    }
                  }

                  const armed = w.alarm();

                  const recovery = yield* recoveryStore(w.state.sql, {
                    name: NAME,
                    capacity: 1024 ** 3,
                    schema: Supervision,
                  }).load;

                  // The program is live, so no recovery deadline remains. Earlier down
                  // exits above checked the other side of the same earliest-deadline law.
                  // P34c slice 2: a live program with no deadline is an idle journal.
                  expect(recovery?.journal._tag ?? "idle").toBe("idle");
                  expect(
                    yield* ProcessManager.use((p) =>
                      p.isLive(path === "wake" ? A : PIDS[crashes]!),
                    ).pipe(Effect.provide(w.manager())),
                  ).toBe(true);
                  expect(yield* inbox.pipe(Effect.provide(w.manager()))).toEqual(before);
                  expect(w.controls.timers).toEqual([]);
                  yield* Effect.gen(function* () {
                    const r = yield* ProgramRunner;
                    const timerRev = (yield* r.open("before-timer")).rev;
                    yield* TestClock.setTime(wakeAt);
                    yield* fire(r, wakeAt);
                    yield* fire(r, wakeAt);
                    expect({
                      armed,
                      timers: w.controls.timers,
                      view: (yield* r.open("timer")).view,
                    }).toEqual({
                      armed: wakeAt,
                      timers: [wakeAt],
                      view: { count: history ? n : 0, replies: 1 },
                    });
                    expect(w.alarm()).toBeNull();
                    const rows = yield* inbox;
                    expect(rows).toHaveLength(before.length + 1);
                    expect(rows.at(-1)?.id).toBe(
                      `${path === "wake" ? A : PIDS[crashes]!}/due/${wakeAt}/${timerRev}`,
                    );
                  }).pipe(Effect.provide(w.layer()));
                }).pipe(Effect.provide(TestClock.layer())),
              ),
          ),
          {
            seed: 119120,
            numRuns: runsFor({ fast: 3, full: 12 }),
            // Review 5: Restart with no old timer and no accepted inbox letter.
            examples: [["00000000-0000-4000-8000-000000000271", 1000, 7]],
          },
        );
      });
    }
  }

  it.effect("scenario: T3118, manual restart replaces the brake's alarm before it is due", () =>
    Effect.gen(function* () {
      const w = world(false, false, null, {
        // Keep each first throw nonterminal while the wiring uses the smallest valid restart budget.
        program: 2,
        policy: { ...policy, intensity: 1, maxDeliveries: 1 },
      });
      yield* TestClock.setTime(0);
      yield* w.boot;
      yield* ProgramRunner.use((r) =>
        Effect.gen(function* () {
          yield* failed(r.msg(w.input("poison-a")));
          const backoff = w.alarm();
          if (backoff === null) {
            throw new Error("the first crash must arm its backoff");
          }
          yield* TestClock.setTime(backoff);
          w.consumeAlarm();
          yield* r.due(backoff);
          yield* failed(r.msg(w.input("poison-b")));
        }),
      ).pipe(Effect.provide(w.layer()));

      w.reopen();
      const [before, stopped] = yield* Effect.all([
        lives,
        ProcessManager.use((p) => p.status(NAME)),
      ]).pipe(Effect.provide(w.manager()));
      const history = Arr.filter(before, (row) =>
        Match.value(row).pipe(
          Match.tag("restarted", "down", () => true),
          Match.orElse(() => false),
        ),
      );
      const { until } = yield* Schema.decodeUnknownEffect(Schema.Struct({ until: Schema.Int }))(
        history.at(-1)?.body,
      );
      const recovery = { process: B, reason: "step", crashes: 2, until };
      expect(history).toMatchObject([
        { _tag: "restarted", body: { process: B, after: A } },
        { _tag: "down", by: brain().by, body: recovery },
      ]);
      expect(stopped.state).toMatchObject({ _tag: "down", ...recovery });
      const load = recoveryStore(w.state.sql, {
        name: NAME,
        capacity: 1024 ** 3,
        schema: Supervision,
      }).load;
      const pending = (yield* load)?.journal;
      if (pending === undefined || !Journal.isAnyOf(["waiting_recovery"])(pending)) {
        throw new Error("the brake must save an acknowledged recovery wait");
      }
      expect(pending.recovery).toEqual(recovery);
      expect(w.alarm()).toBe(until);
      expect(stopped.at).toBeLessThan(until);

      const request = { id: "restart-before-brake-alarm", build: "build-b" };
      const wakeAt = until + 1;
      w.controls.build = request.build;
      w.controls.wakeAt = wakeAt;
      yield* Effect.gen(function* () {
        const r = yield* ProgramRunner;
        const manager = yield* ProcessManager;
        yield* r.restart(request);
        expect(w.alarm(), "manual restart replaces the recovery slot").toBe(wakeAt);
        const live = { _tag: "live", process: W, code: { hash: request.build } };
        expect(yield* manager.status(NAME)).toMatchObject({ at: stopped.at, state: live });
        const after = yield* lives;
        expect(after.slice(0, before.length)).toEqual(before);
        expect(after.slice(before.length)).toMatchObject([
          { _tag: "started", id: request.id, body: { process: W, hash: request.build } },
          {
            _tag: "restarted",
            body: { process: W, after: B, reason: "restart", build: request.build },
          },
        ]);
        expect((yield* load)?.journal).toEqual(Journal.cases.idle.make({ process: W }));

        // Deliver the old callback without consuming the replacement alarm.
        yield* TestClock.setTime(until);
        yield* r.due(until);
        expect(yield* lives).toEqual(after);
        expect((yield* manager.status(NAME)).state).toMatchObject(live);
        expect(w.controls.timers).toEqual([]);
        expect(w.alarm(), "stale recovery callback preserves the program alarm").toBe(wakeAt);
      }).pipe(Effect.provide(w.layer()));
    }),
  );

  it("T2996 L3: on resume after a cut at after_checkpoint, the replayed checkpointing step reads no checkpoint text for either process", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uuid(),
        fc.integer({ min: 1, max: 1000 }),
        fc.boolean(),
        (id, n, history) =>
          Effect.runPromise(
            Effect.gen(function* () {
              const w = world();
              yield* w.boot;

              if (history) {
                yield* ProgramRunner.use((r) =>
                  r.msg(w.input(id, { ...Tag.cases.add.make({}), n })),
                ).pipe(Effect.provide(w.layer()));
              }

              yield* ProgramRunner.use((r) => failed(r.msg(w.input(`crash-${id}`)))).pipe(
                Effect.provide(w.layer()),
              );
              w.reopen();
              const deadline = w.alarm()!;
              yield* TestClock.setTime(deadline);
              w.controls.cut = "after_checkpoint";
              w.consumeAlarm();
              yield* ProgramRunner.use((r) => failed(r.due(deadline))).pipe(
                Effect.provide(w.layer()),
              );
              expect(w.controls.hits).toEqual(["after_checkpoint"]);

              // The successor already holds its checkpoint; the replay only asks whether it does.
              w.reopen();
              w.controls.trail.length = 0;
              yield* ProgramRunner.use((r) => r.open("resume-live")).pipe(
                Effect.provide(w.layer()),
              );
              const window = w.controls.trail.slice(
                0,
                w.controls.trail.indexOf("after_checkpoint") + 1,
              );
              expect(window.at(-1), "the replay reached the after_checkpoint seam").toBe(
                "after_checkpoint",
              );
              expect(Arr.filter(window, (entry) => entry === "checkpoint")).toEqual([]);
              expect(
                yield* ProcessManager.use((p) => p.isLive(PIDS[1]!)).pipe(
                  Effect.provide(w.manager()),
                ),
              ).toBe(true);
            }).pipe(Effect.provide(TestClock.layer())),
          ),
      ),
      { seed: 2996, numRuns: runsFor({ fast: 3, full: 12 }) },
    );
  });

  it("p80 p55 plant, adopt without handoff: external successor folds unindexed person-only mail once across reopen", async () => {
    await fc.assert(
      fc.asyncProperty(fc.uuid(), fc.integer({ min: 1, max: 1000 }), (id, n) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const w = world(true);
            yield* w.boot;
            w.controls.crashAdd = 2;
            const letter = w.input(id, { ...Tag.cases.add.make({}), n });

            const before = yield* Effect.gen(function* () {
              yield* ProgramRunner.use((r) => failed(r.msg(letter)));
              expect(w.controls.adds).toBe(2);
              expect(yield* ProcessStore.use((s) => s.load)).toMatchObject({
                turn: { _tag: "prepared", id },
                saved: { model: { count: 0 } },
              });
              expect(yield* ProcessStore.use((s) => s.placedByAny(id))).toBeNull();
              // P34 amendment: one crash inside the restart budget writes no down event.
              expect(Arr.filter(yield* lives, (row) => row._tag === "down")).toEqual([]);
              expect((yield* lives).at(-1)).toMatchObject({
                _tag: "exited",
                body: { process: A, reason: SAVED_RANGE },
              });
              const rows = yield* inbox;
              expect(rows).toMatchObject([{ id, body: { m: { ...Tag.cases.add.make({}), n } } }]);

              return rows;
            }).pipe(Effect.provide(w.layer()));

            // A trusted caller starts B outside the runner's recovery action.
            yield* ProcessManager.use((p) => p.start(again(A, `external-${id}`), from())).pipe(
              Effect.provide(w.manager()),
            );
            w.reopen();
            const adopted = yield* ProgramRunner.use((r) => r.open("adopt")).pipe(
              Effect.provide(w.layer()),
            );
            w.reopen();
            yield* Effect.gen(function* () {
              const runner = yield* ProgramRunner;
              const reopened = yield* runner.open("reopened");
              expect({
                adopted: adopted.view,
                reopened: reopened.view,
                adds: w.controls.adds,
              }).toEqual({
                adopted: { count: n, replies: 0 },
                reopened: { count: n, replies: 0 },
                adds: 3,
              });
              expect(yield* ProcessManager.use((p) => p.isLive(B))).toBe(true);
              expect(yield* inbox).toEqual(before);
              expect(yield* ProcessStore.use((s) => s.placedByAny(id))).toMatchObject({
                id,
                rev: before[0]!.rev,
                pos: before[0]!.pos,
              });
              expect(yield* runner.msg(letter)).toMatchObject({ _tag: "accepted" });
              expect((yield* runner.open("resend")).view).toMatchObject({ count: n });
              expect(w.controls.adds).toBe(3);
              expect(yield* dead).toEqual([]);
            }).pipe(Effect.provide(w.layer()));
          }).pipe(Effect.provide(TestClock.layer())),
        ),
      ),
      {
        seed: 119120,
        numRuns: runsFor({ fast: 3, full: 12 }),
        // T271 review 3: external adoption drops the only acceptance marker before indexing.
        examples: [["00000000-0000-4000-8000-000000000271", 7]],
      },
    );
  });

  it("p80 plant, never restore program wake: recovery rearms a future alarm without new mail and due runs its timer", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uuid(),
        fc.integer({ min: 101, max: 60_000 }),
        fc.integer({ min: 1, max: 1000 }),
        (id, time, n) =>
          Effect.runPromise(
            Effect.gen(function* () {
              const w = world(false, false, time);
              yield* w.boot;

              const before = yield* Effect.gen(function* () {
                const runner = yield* ProgramRunner;
                yield* runner.msg(w.input(id, { ...Tag.cases.add.make({}), n }));
                expect(w.alarms.at(-1)).toBe(time);
                yield* failed(runner.msg(w.input(`crash-${id}`)));
                expect(w.alarms.at(-1)).toBe(policy.backoff.minMs);

                return yield* inbox;
              }).pipe(Effect.provide(w.layer()));

              w.reopen();
              yield* Effect.gen(function* () {
                const runner = yield* ProgramRunner;
                yield* TestClock.setTime(policy.backoff.minMs);
                yield* runner.due(policy.backoff.minMs);
                const restored = w.alarms.at(-1);
                expect(yield* ProcessManager.use((p) => p.isLive(B))).toBe(true);
                expect(yield* inbox).toEqual(before);
                expect(w.controls.timers).toEqual([]);
                yield* TestClock.setTime(time);
                yield* runner.due(time);
                yield* runner.due(time);
                expect({
                  restored,
                  timers: w.controls.timers,
                  view: (yield* runner.open("timer")).view,
                }).toEqual({
                  restored: time,
                  timers: [time],
                  view: { count: n, replies: 1 },
                });
                expect(w.alarms.at(-1)).toBeNull();
              }).pipe(Effect.provide(w.layer()));
            }).pipe(Effect.provide(TestClock.layer())),
          ),
      ),
      {
        seed: 119120,
        numRuns: runsFor({ fast: 3, full: 12 }),
        // T271 review 3: recovery consumes the object's alarm while its saved program wake is future.
        examples: [["00000000-0000-4000-8000-000000000271", 1000, 7]],
      },
    );
  });

  it("p80 H3 plant, restart clears turn: explicit Restart keeps unindexed person-only acceptance after a failed fold", async () => {
    await fc.assert(
      fc.asyncProperty(fc.uuid(), fc.integer({ min: 1, max: 1000 }), (id, n) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const w = world(true);
            yield* w.boot;
            w.controls.crashAdd = 2;
            const letter = w.input(id, { ...Tag.cases.add.make({}), n });

            const before = yield* Effect.gen(function* () {
              yield* ProgramRunner.use((r) => failed(r.msg(letter)));
              expect(w.controls.adds).toBe(2);
              expect(yield* ProcessStore.use((s) => s.load)).toMatchObject({
                turn: { _tag: "prepared", id },
                saved: { model: { count: 0 } },
              });
              expect(yield* ProcessStore.use((s) => s.placedByAny(id))).toBeNull();
              // P34 amendment: one crash inside the restart budget writes no down event.
              expect(Arr.filter(yield* lives, (row) => row._tag === "down")).toEqual([]);
              expect((yield* lives).at(-1)).toMatchObject({
                _tag: "exited",
                body: { process: A, reason: SAVED_RANGE },
              });

              return yield* inbox;
            }).pipe(Effect.provide(w.layer()));

            w.reopen();
            w.controls.build = "build-restart";
            yield* Effect.gen(function* () {
              const runner = yield* ProgramRunner;
              yield* runner.restart({ id: `restart-${id}`, build: w.controls.build });
              expect(w.controls.init).toContainEqual({ build: w.controls.build, loaded: null });
              expect((yield* runner.open("restarted")).view).toMatchObject({ count: n });
              expect(yield* inbox).toEqual(before);
              expect(yield* ProcessStore.use((s) => s.placedByAny(id))).toMatchObject({
                id,
                rev: before[0]!.rev,
                pos: before[0]!.pos,
              });
              expect(yield* runner.msg(letter)).toMatchObject({ _tag: "accepted" });
              expect((yield* runner.open("resend")).view).toMatchObject({ count: n });
              expect(yield* dead).toEqual([]);
            }).pipe(Effect.provide(w.layer()));
          }).pipe(Effect.provide(TestClock.layer())),
        ),
      ),
      {
        seed: 119120,
        numRuns: runsFor({ fast: 3, full: 12 }),
        // T271 re-review: Restart loses the only acceptance marker for person-only mail.
        examples: [["00000000-0000-4000-8000-000000000271", 7]],
      },
    );
  });

  it("wake probe plant, never clear marker on handoff: storage.get recovery survives a second wake with the same live successor", async () => {
    await fc.assert(
      fc.asyncProperty(fc.uuid(), (id) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const w = world(false, true);
            yield* w.boot;
            w.controls.cut = "after_observation";
            yield* ProgramRunner.use((r) => failed(r.msg(w.input(id)))).pipe(
              Effect.provide(w.layer()),
            );
            expect(w.controls.hits).toEqual(["after_observation"]);
            w.reopen();
            yield* Effect.gen(function* () {
              expect(yield* ProcessStore.use((s) => s.readActivity)).toMatchObject({
                _tag: "stepping",
                process: A,
                letter: id,
              });
              yield* ProgramRunner.use((r) => failed(r.open("recover")));
            }).pipe(Effect.provide(w.layer()));
            yield* recover(w);

            const before = yield* Effect.gen(function* () {
              expect(yield* ProcessManager.use((p) => p.isLive(B))).toBe(true);

              return yield* lives;
            }).pipe(Effect.provide(w.manager()));

            w.reopen();
            yield* Effect.gen(function* () {
              const opened = yield* Effect.exit(ProgramRunner.use((r) => r.open("wake-again")));
              const stillLive = yield* ProcessManager.use((p) => p.isLive(B));
              const after = yield* lives;
              expect({ opened, stillLive, lives: after }).toMatchObject({
                opened: { _tag: "Success", value: { view: { count: 0 } } },
                stillLive: true,
                lives: before,
              });
            }).pipe(Effect.provide(w.layer()));
          }).pipe(Effect.provide(TestClock.layer())),
        ),
      ),
      {
        seed: 119120,
        numRuns: runsFor({ fast: 3, full: 12 }),
        // T271 re-review: the object-wide stepping key outlives A's recovered failure.
        examples: [["00000000-0000-4000-8000-000000000271"]],
      },
    );
  });

  it("H6 p80 plant, keep old build: adopting an external successor uses its build in records and later recovery", async () => {
    await fc.assert(
      fc.asyncProperty(fc.uuid(), fc.integer({ min: 1, max: 1000 }), (id, n) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const w = world();
            yield* w.boot;
            yield* ProgramRunner.use((r) => failed(r.msg(w.input()))).pipe(
              Effect.provide(w.layer()),
            );
            const build = `build-${id}`;
            yield* ProcessManager.use((p) =>
              p.start(again(A, `external-${id}`, { program: "counter", hash: build }), from()),
            ).pipe(Effect.provide(w.manager()));
            w.controls.build = build;
            w.reopen();

            const records = yield* Effect.gen(function* () {
              const runner = yield* ProgramRunner;
              expect(
                yield* runner.msg(w.input(id, { ...Tag.cases.add.make({}), n })),
              ).toMatchObject({
                _tag: "accepted",
              });
              const records = yield* read(B);
              expect(records).toHaveLength(1);
              yield* failed(runner.msg(w.input(`poison-${id}`)));

              return records;
            }).pipe(Effect.provide(w.layer()));

            w.reopen();
            yield* recover(w);
            const status = yield* ProcessManager.use((p) => p.status(NAME)).pipe(
              Effect.provide(w.manager()),
            );

            const saved = yield* recoveryStore(w.state.sql, {
              name: NAME,
              capacity: 1024 ** 3,
              schema: Supervision,
            }).load;

            expect({ records, saved, state: status.state }).toMatchObject({
              records: [{ build, body: { build, input: id } }],
              saved: { build },
              state: { _tag: "live", process: W, code: { hash: build } },
            });
          }).pipe(Effect.provide(TestClock.layer())),
        ),
      ),
      {
        seed: 119120,
        numRuns: runsFor({ fast: 3, full: 12 }),
        // T271 re-review: an external replacement selects a different build from A's.
        examples: [["00000000-0000-4000-8000-000000000271", 7]],
      },
    );
  });

  it("p80 p55 plant, clear turn in handoff: person-only mail survives a successor's first failed fold", async () => {
    await fc.assert(
      fc.asyncProperty(fc.uuid(), fc.integer({ min: 1, max: 1000 }), (id, n) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const w = world(true);
            yield* w.boot;
            yield* ProgramRunner.use((r) => failed(r.msg(w.input()))).pipe(
              Effect.provide(w.layer()),
            );
            yield* recover(w);
            // B is A's successor. Preparation succeeds; B's first accepted fold throws.
            w.controls.crashAdd = 2;
            const letter = w.input(id, { ...Tag.cases.add.make({}), n });

            const before = yield* Effect.gen(function* () {
              const runner = yield* ProgramRunner;
              yield* failed(runner.msg(letter));
              expect(w.controls.adds).toBe(2);
              // P34 amendment: both crashes are inside the restart budget, so no down event.
              expect(Arr.filter(yield* lives, (row) => row._tag === "down")).toEqual([]);
              expect(Arr.filter(yield* lives, (row) => row._tag === "exited")).toMatchObject([
                { body: { process: A } },
                { body: { process: B, reason: SAVED_RANGE } },
              ]);
              const store = yield* ProcessStore;
              const successor = yield* store.select(B);
              expect(yield* successor.load).toMatchObject({
                turn: { _tag: "prepared", id },
                saved: { model: { count: 0 } },
              });
              expect(yield* store.placedByAny(id)).toBeNull();
              const rows = yield* inbox;
              expect(rows).toMatchObject([{ id, body: { m: { ...Tag.cases.add.make({}), n } } }]);

              return rows;
            }).pipe(Effect.provide(w.layer()));

            w.reopen();
            yield* recover(w);
            w.reopen();
            yield* Effect.gen(function* () {
              const runner = yield* ProgramRunner;
              expect((yield* runner.open("recovered")).view).toMatchObject({ count: n });
              expect(w.controls.adds).toBe(3);
              expect(yield* inbox).toEqual(before);
              expect(yield* ProcessStore.use((s) => s.placedByAny(id))).toMatchObject({
                id,
                rev: before[0]!.rev,
                pos: before[0]!.pos,
              });
              expect(yield* runner.msg(letter)).toMatchObject({ _tag: "accepted" });
              expect((yield* runner.open("resend")).view).toMatchObject({ count: n });
              expect(yield* dead).toEqual([]);
            }).pipe(Effect.provide(w.layer()));
          }).pipe(Effect.provide(TestClock.layer())),
        ),
      ),
      {
        seed: 119120,
        numRuns: runsFor({ fast: 3, full: 12 }),
        // T271 review: an appended person-only letter has a turn but no placing yet.
        examples: [["00000000-0000-4000-8000-000000000271", 7]],
      },
    );
  });

  it("P34 p79 plant, skip untyped mail: the watcher program steps on real monitor DOWN signals", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.uuid(), { minLength: 1, maxLength: 3 }),
        fcExitReason,
        (refs, reason) =>
          Effect.runPromise(
            Effect.gen(function* () {
              const w = world();
              yield* w.boot;
              yield* ProcessManager.use((p) =>
                p.start(first("child:start", "child:1"), from()),
              ).pipe(Effect.provide(w.manager()));

              const watching = ProcessManager.layer({ ...brain(), ...watcher(A) }, ids().next).pipe(
                Layer.provideMerge(w.base()),
              );

              for (const ref of refs) {
                yield* ProcessManager.use((p) => p.monitor(ref, B, from())).pipe(
                  Effect.provide(watching),
                );
              }

              yield* ProcessManager.use((p) => p.exit(B, reason, from())).pipe(
                Effect.provide(w.manager()),
              );

              const expected = Arr.map(refs, (ref) =>
                Down.make({
                  ref,
                  process: B,
                  reason,
                  to: Recipient.cases.process.make({ process: A }),
                }),
              );

              // Inspect the manager's actual untyped letters. The test does no translation.
              const before = yield* inbox.pipe(Effect.provide(w.manager()));
              expect(Arr.map(before, (row) => row.body)).toEqual(
                Arr.map(expected, (m) => expect.objectContaining({ m })),
              );
              w.reopen();

              for (let wake = 0; wake < 2; wake++) {
                yield* Effect.gen(function* () {
                  const runner = yield* ProgramRunner;
                  expect((yield* runner.open("watcher")).view).toMatchObject({
                    count: 0,
                    replies: refs.length,
                  });
                  expect(w.controls.downs).toEqual(expected);
                  expect(yield* inbox).toEqual(before);
                }).pipe(Effect.provide(w.layer()));
                w.reopen();
              }
            }),
          ),
      ),
      {
        seed: 119120,
        numRuns: runsFor({ fast: 3, full: 12 }),
        // T271 review: the manager writes _tag: DOWN, with no tea Msg type.
        examples: [[["00000000-0000-4000-8000-000000000271"], CRASHED]],
      },
    );
  });

  it.effect.prop(
    "p80 bounded objects plant, keep every input in one row: a good step writes flat supervision bytes after 1 or 50 good letters without losing receipts",
    { generated: Schema.NonEmptyString.check(Schema.isMaxLength(256)) },
    ({ generated }) =>
      Effect.forEach(
        ["poison", generated],
        (value) =>
          Effect.gen(function* () {
            const w = world();
            yield* w.boot;
            // Identify P11's tables before supervision creates any. Audit all other tables,
            // whether recovery uses one JSON row or separate rows for letters and observations.
            yield* ProcessStore.use((s) => s.load).pipe(Effect.provide(w.layer()));

            const tables = () =>
              w.state.sql.exec(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
              );

            const processTables = new Set(Arr.map(tables(), (row) => String(row.name)));
            const poison = w.input(value);
            yield* ProgramRunner.use((r) => failed(r.msg(poison))).pipe(Effect.provide(w.layer()));
            w.reopen();
            yield* recover(w);
            const goodId = (n: number) => `good-${Str.padStart(3, "0")(String(n))}`;

            const good = (n: number) =>
              ProgramRunner.use((r) =>
                r.msg(w.input(goodId(n), { ...Tag.cases.add.make({}), n: 1 })),
              ).pipe(
                Effect.tap((answer) =>
                  Effect.sync(() => expect(answer).toMatchObject({ _tag: "accepted", pos: n })),
                ),
                Effect.provide(w.layer()),
              );

            yield* good(1);
            const recoveryTables = Arr.filter(
              tables(),
              (row) => !processTables.has(String(row.name)),
            );
            expect(
              recoveryTables.length,
              "audit must cover real supervision storage",
            ).toBeGreaterThan(0);
            const quote = (name: string) => `"${Str.replaceAll('"', '""')(name)}"`;
            w.state.sql.exec("CREATE TEMP TABLE p34_supervision_writes (bytes INTEGER NOT NULL)");

            for (const [index, { name }] of recoveryTables.entries()) {
              const table = quote(String(name));
              const columns = w.state.sql.exec(`PRAGMA table_info(${table})`);

              for (const event of ["INSERT", "UPDATE", "DELETE"]) {
                const record = event === "DELETE" ? "OLD" : "NEW";

                const bytes = Arr.join(
                  Arr.map(
                    columns,
                    ({ name }) =>
                      `coalesce(length(CAST(${record}.${quote(String(name))} AS BLOB)),0)`,
                  ),
                  " + ",
                );

                w.state.sql.exec(
                  `CREATE TEMP TRIGGER ${quote(`p34_write_${index}_${event}`)} AFTER ${event} ON ${table}
							BEGIN INSERT INTO p34_supervision_writes (bytes) VALUES (${bytes}); END`,
                );
              }
            }

            const measure = (n: number) =>
              Effect.gen(function* () {
                w.state.sql.exec("DELETE FROM p34_supervision_writes");
                yield* good(n);
                const [row] = w.state.sql.exec(
                  "SELECT coalesce(sum(bytes),0) AS bytes FROM p34_supervision_writes",
                );

                return Number(row?.bytes);
              });

            // Sum full row images written by SQL, not the difference in database size.
            // A growing JSON row adds a constant size but rewrites all the older inputs.
            const afterOne = yield* measure(2);

            for (let n = 3; n <= 50; n++) {
              yield* good(n);
            }

            const afterFifty = yield* measure(51);

            const recovery = () =>
              RecoveryStore.layer(w.state.sql, {
                name: NAME,
                capacity: 1024 ** 3,
                schema: Supervision,
              });

            w.reopen();
            yield* Effect.gen(function* () {
              const r = yield* ProgramRunner;
              expect(
                yield* r.msg(w.input(goodId(1), { ...Tag.cases.add.make({}), n: 2 })),
              ).toMatchObject({
                _tag: "refused",
                reason: "id_reused",
              });
              expect(
                yield* r.msg(w.input(goodId(1), { ...Tag.cases.add.make({}), n: 1 })),
              ).toMatchObject({
                _tag: "accepted",
                pos: 1,
              });
            }).pipe(Effect.provide(w.layer()));
            expect(
              yield* RecoveryStore.use((s) => s.receipt(poison.id)).pipe(
                Effect.provide(recovery()),
              ),
            ).toMatchObject({ tries: 1, errors: ["TypeError"], result: null });
            yield* ProgramRunner.use((r) => failed(r.msg(poison))).pipe(Effect.provide(w.layer()));
            w.reopen();
            expect(
              yield* RecoveryStore.use((s) => s.receipt(poison.id)).pipe(
                Effect.provide(recovery()),
              ),
            ).toMatchObject({ tries: 2, errors: ["TypeError", "RangeError"], result: null });
            yield* recover(w);
            expect(
              yield* ProgramRunner.use((r) => r.msg(poison)).pipe(Effect.provide(w.layer())),
            ).toMatchObject({
              _tag: "refused",
              reason: "dead",
            });
            w.reopen();
            expect(
              yield* RecoveryStore.use((s) => s.input(poison.id)).pipe(Effect.provide(recovery())),
            ).toEqual(poison);
            expect(
              yield* RecoveryStore.use((s) => s.receipt(poison.id)).pipe(
                Effect.provide(recovery()),
              ),
            ).toMatchObject({
              tries: 3,
              errors: ["TypeError", "RangeError", "TypeError"],
              result: { _tag: "refused", reason: "dead" },
            });
            yield* Effect.gen(function* () {
              const r = yield* ProgramRunner;
              expect(yield* r.msg(poison)).toMatchObject({ _tag: "refused", reason: "dead" });
              expect(
                yield* r.msg({
                  ...poison,
                  envelope: {
                    ...poison.envelope,
                    input: { ...Tag.cases.poison.make({}), key: "changed" },
                  },
                }),
              ).toMatchObject({ _tag: "refused", reason: "id_reused" });
              expect(w.controls.steps).toEqual([value, value, value]);
              expect(Arr.map(yield* inbox, (row) => row.id)).toEqual(
                Array.from({ length: 51 }, (_, n) => goodId(n + 1)),
              );
              expect(Arr.map(yield* dead, (row) => row.body)).toMatchObject([
                { m: poison.id, tries: 3 },
              ]);
            }).pipe(Effect.provide(w.layer()));
            // Fixed-width IDs and identical good bodies. Allow 256 bytes for decimal
            // metadata gaining digits across all writes; never an allowance per old letter.
            expect(
              Math.abs(afterFifty - afterOne),
              `supervision bytes per good step: after 1=${afterOne}, after 50=${afterFifty}`,
            ).toBeLessThanOrEqual(256);
          }),
        { concurrency: 1, discard: true },
      ),
    { arbitrary: { seed: 119120, runs: runsFor({ fast: 3, full: 12 }) } },
  );

  it.effect(
    "P33 authority plant, trust forged dead row: foreign ledger data cannot manufacture a terminal answer",
    () =>
      Effect.gen(function* () {
        const w = world();
        yield* w.boot;
        w.controls.throws = false;
        yield* Effect.gen(function* () {
          yield* Ledger.use((l) =>
            l.append(
              `${A}/dead`,
              "foreign-dead",
              lineFor(from({ by: "SHA256:foreign" }), {
                _tag: "dead",
                process: A,
                program: "counter",
                name: NAME,
                tries: 3,
                limit: 3,
                m: "poison",
                build: BUILD,
                errors: ["TypeError", "TypeError", "TypeError"],
              }),
            ),
          );
          expect(yield* ProgramRunner.use((r) => r.msg(w.input()))).toMatchObject({
            _tag: "accepted",
          });
          expect(w.controls.steps).toEqual(["poison", "poison"]);
          expect(Arr.map(yield* inbox, (row) => row.id)).toEqual(["poison"]);
        }).pipe(Effect.provide(w.layer()));
      }),
  );
  it.effect(
    "p25 p80 plant, append before preparation or return refusal: first two throws stay unaccepted",
    () =>
      Effect.gen(function* () {
        const w = world();
        yield* w.boot;

        for (let n = 0; n < 2; n++) {
          yield* Effect.gen(function* () {
            const r = yield* ProgramRunner;
            yield* failed(r.msg(w.input()));
            expect(yield* inbox).toEqual([]);
            expect(yield* ProcessStore.use((s) => s.load)).toBeNull();
            expect(w.controls.cmds).toBe(0);
            expect(Arr.filter(yield* lives, (row) => row._tag === "exited")).toHaveLength(n + 1);
          }).pipe(Effect.provide(w.layer()));
          w.reopen();
          yield* recover(w);
        }
      }),
  );

  it.effect.prop(
    "p80 plant, reset by process or allow try four: third throw records ordered original classes once",
    { generated: Schema.NonEmptyString.check(Schema.isMaxLength(256)) },
    ({ generated }) =>
      Effect.forEach(
        ["poison", generated],
        (value) =>
          Effect.gen(function* () {
            const w = world();
            yield* w.boot;

            for (let n = 1; n <= 3; n++) {
              yield* Effect.gen(function* () {
                const r = yield* ProgramRunner;
                const answer = yield* Effect.exit(r.msg(w.input(value)));
                expect(answer).toMatchObject(
                  n < 3
                    ? { _tag: "Failure" }
                    : {
                        _tag: "Success",
                        value: { _tag: "refused", reason: "dead" },
                      },
                );
              }).pipe(Effect.provide(w.layer()));
              w.reopen();

              if (n < 3) {
                yield* recover(w);
              }
            }

            yield* Effect.gen(function* () {
              const r = yield* ProgramRunner;
              expect(yield* dead).toMatchObject([
                {
                  stream: `${W}/dead`,
                  body: {
                    tries: 3,
                    limit: 3,
                    m: value,
                    build: BUILD,
                    errors: ["TypeError", "RangeError", "TypeError"],
                  },
                },
              ]);
              expect(yield* r.msg(w.input(value))).toMatchObject({
                _tag: "refused",
                reason: "dead",
              });
              expect(w.controls.steps).toEqual([value, value, value]);
              expect(yield* inbox).toEqual([]);
              // The sender has stopped retrying. Read the original body through the real durable store.
              const path = "./RecoveryStore.ts";

              type Store = { input: (letter: string) => Effect.Effect<unknown, LedgerError> };

              const {
                RecoveryStore: S,
              }: {
                RecoveryStore: Context.Service<Store, Store> & {
                  layer: (
                    sql: Sql,
                    options: { name: string; capacity: number; schema: typeof Supervision },
                  ) => LayerType.Layer<Store>;
                };
              } = yield* Effect.promise(() => import(path));

              expect(
                yield* Effect.gen(function* () {
                  return yield* (yield* S).input(value);
                }).pipe(
                  Effect.provide(
                    S.layer(w.state.sql, { name: NAME, capacity: 1024 ** 3, schema: Supervision }),
                  ),
                ),
              ).toMatchObject({
                id: value,
                envelope: { input: { ...Tag.cases.poison.make({}), key: value } },
              });
            }).pipe(Effect.provide(w.layer()));
          }),
        { concurrency: 1, discard: true },
      ),
    { arbitrary: { seed: 119120, runs: runsFor({ fast: 3, full: 12 }) } },
  );

  it.effect.prop(
    "p80 plant, global count or reset on unrelated mail: interleaved IDs keep independent counts",
    {
      generated: Schema.NonEmptyString.check(
        Schema.isMaxLength(200),
        Schema.makeFilter((s) => s !== "b" && !Str.startsWith("good-")(s)),
      ),
    },
    ({ generated }) =>
      Effect.forEach(
        ["a", generated],
        (value) =>
          Effect.gen(function* () {
            const w = world();
            yield* w.boot;

            for (const id of [value, "b", value]) {
              yield* ProgramRunner.use((r) => failed(r.msg(w.input(id)))).pipe(
                Effect.provide(w.layer()),
              );
              w.reopen();
              yield* recover(w);
              yield* ProgramRunner.use((r) =>
                r.msg(
                  w.input(`good-${id}-${w.controls.steps.length}`, {
                    ...Tag.cases.add.make({}),
                    n: 1,
                  }),
                ),
              ).pipe(Effect.provide(w.layer()));
            }

            yield* Effect.gen(function* () {
              const r = yield* ProgramRunner;
              expect(yield* r.msg(w.input(value))).toMatchObject({
                _tag: "refused",
                reason: "dead",
              });
              expect(Arr.map(yield* dead, (row) => row.body)).toMatchObject([
                { m: value, tries: 3 },
              ]);
              expect(Arr.filter(w.controls.steps, (id) => id === "b")).toHaveLength(1);
            }).pipe(Effect.provide(w.layer()));
          }),
        { concurrency: 1, discard: true },
      ),
    { arbitrary: { seed: 119120, runs: runsFor({ fast: 3, full: 12 }) } },
  );

  it.effect(
    "p80 plant, early or duplicate alarm: exactly one successor starts when the saved deadline arrives",
    () =>
      Effect.gen(function* () {
        const w = world();
        yield* w.boot;
        yield* Effect.gen(function* () {
          const r = yield* ProgramRunner;
          yield* failed(r.msg(w.input()));
          expect(w.alarms.at(-1)).toBe(100);
          const loads = w.controls.loads;
          yield* TestClock.setTime(99);
          yield* r.due(99);
          expect(w.controls.loads).toBe(loads);
          expect(Arr.filter(yield* lives, (row) => row._tag === "restarted")).toEqual([]);
          yield* TestClock.setTime(100);
          yield* r.due(100);
          yield* r.due(100);
          expect(Arr.filter(yield* lives, (row) => row._tag === "restarted")).toMatchObject([
            { body: { after: A, process: B } },
          ]);
        }).pipe(Effect.provide(w.layer()));
      }),
  );

  it.effect.prop(
    "p80 plant, ignore invalid step output: malformed fresh data consumes the same three-attempt allowance",
    { generated: Schema.NonEmptyString.check(Schema.isMaxLength(256)) },
    ({ generated }) =>
      Effect.forEach(
        ["poison", generated],
        (value) =>
          Effect.gen(function* () {
            const w = world();
            yield* w.boot;
            w.controls.invalid = true;

            for (let n = 0; n < 3; n++) {
              yield* Effect.gen(function* () {
                const answer = yield* Effect.exit(ProgramRunner.use((r) => r.msg(w.input(value))));

                if (n < 2) {
                  expect(Exit.isFailure(answer)).toBe(true);
                } else {
                  expect(answer).toMatchObject({
                    _tag: "Success",
                    value: { _tag: "refused", reason: "dead" },
                  });
                }

                expect(yield* inbox).toEqual([]);
              }).pipe(Effect.provide(w.layer()));
              w.reopen();

              if (n < 2) {
                yield* recover(w);
              }
            }
          }),
        { concurrency: 1, discard: true },
      ),
    { arbitrary: { seed: 119120, runs: runsFor({ fast: 3, full: 12 }) } },
  );

  it.effect.prop(
    "p80 plant, count refusal or a failed Cmd as poison: only fresh preparation failures consume attempts",
    { generated: Refusal.fields.reason },
    ({ generated }) =>
      Effect.forEach(
        ["bad_msg", generated],
        (value) =>
          Effect.gen(function* () {
            const w = world(false, false, null, {}, value);
            yield* w.boot;
            yield* Effect.gen(function* () {
              const r = yield* ProgramRunner;

              for (let n = 0; n < 4; n++) {
                expect(yield* r.msg(w.input("refusal", Tag.cases.refuse.make({})))).toMatchObject({
                  _tag: "refused",
                  reason: value,
                });
              }

              yield* r.msg(w.input("work", Tag.cases.work.make({})));
              expect(yield* dead).toEqual([]);
              expect(Arr.filter(yield* lives, (row) => row._tag === "exited")).toEqual([]);
              expect(w.controls.cmds).toBe(1);
            }).pipe(Effect.provide(w.layer()));
          }),
        { concurrency: 1, discard: true },
      ),
    { arbitrary: { seed: 119120, runs: runsFor({ fast: 3, full: 12 }) } },
  );

  it.effect.prop(
    "p80 p55 plant, skip or dead-letter saved input: failure preserves the inbox and checkpoint",
    { generated: Schema.Int },
    ({ generated }) =>
      Effect.forEach(
        [9, generated],
        (value) =>
          Effect.gen(function* () {
            const w = world();
            yield* w.boot;
            yield* ProgramRunner.use((r) =>
              r.msg(w.input("good", { ...Tag.cases.add.make({}), n: 7 })),
            ).pipe(Effect.provide(w.layer()));
            let before: unknown;
            yield* Effect.gen(function* () {
              const saved = yield* ProcessStore.use((s) => s.load);
              before = saved;
              yield* accepted("saved-bad", { ...Tag.cases.add.make({}), n: value }, saved);
            }).pipe(Effect.provide(w.layer()));
            w.controls.savedThrows = true;
            w.reopen();
            yield* Effect.gen(function* () {
              yield* failed(ProgramRunner.use((r) => r.open("wake")));
              // P34 amendment: inside the restart budget the wake exits, waits and writes no down.
              expect(Arr.filter(yield* lives, (row) => row._tag === "down")).toEqual([]);
              expect(Arr.filter(yield* lives, (row) => row._tag === "exited")).toMatchObject([
                { body: { process: A, reason: SAVED_RANGE } },
              ]);
              expect(w.alarms.at(-1)).toBe(policy.backoff.minMs);
              expect(Arr.map(yield* inbox, (row) => row.id)).toEqual(["good", "saved-bad"]);
              expect(yield* ProcessStore.use((s) => s.load)).toEqual(before);
              expect(yield* dead).toEqual([]);
            }).pipe(Effect.provide(w.layer()));
          }),
        { concurrency: 1, discard: true },
      ),
    { arbitrary: { seed: 119120, runs: runsFor({ fast: 3, full: 12 }) } },
  );

  it.effect(
    "p80 plant, resend wakes down or moves until: no load, step or start before saved deadline",
    () =>
      Effect.gen(function* () {
        const w = world();
        yield* w.boot;
        yield* ProcessStore.use((s) => s.load).pipe(
          Effect.flatMap((saved) => accepted("saved", { ...Tag.cases.add.make({}), n: 1 }, saved)),
          Effect.provide(w.layer()),
        );
        w.controls.savedThrows = true;
        yield* ProgramRunner.use((r) => failed(r.open("wake"))).pipe(Effect.provide(w.layer()));
        const loads = w.controls.loads;
        const rows = yield* lives.pipe(Effect.provide(w.manager()));
        // P34 amendment: one saved failure is inside the restart budget, so it writes no down;
        // the saved wait is the backoff's.
        expect(Arr.filter(rows, (row) => row._tag === "down")).toEqual([]);
        const until = w.alarms.at(-1);
        expect(until).toBe(policy.backoff.minMs);
        w.reopen();
        yield* Effect.gen(function* () {
          const r = yield* ProgramRunner;

          for (let n = 0; n < 3; n++) {
            yield* Effect.exit(r.msg(w.input()));
          }

          expect(w.controls.loads).toBe(loads);
          expect(w.controls.steps).toEqual([]);
          expect(yield* lives).toEqual(rows);
          expect(w.alarms.at(-1)).toBe(until);
        }).pipe(Effect.provide(w.layer()));
      }),
  );

  it.effect(
    "wake probe plant, constructor means crash: idle or absent marker keeps the live ID",
    () =>
      Effect.gen(function* () {
        const w = world();
        yield* w.boot;

        for (const mark of [false, true]) {
          if (mark) {
            yield* ProcessStore.use((s) =>
              s.activity(Activity.cases.idle.make({ process: A })),
            ).pipe(Effect.provide(w.layer()));
          }

          w.reopen();
          yield* Effect.gen(function* () {
            yield* ProgramRunner.use((r) => r.open("wake"));
            expect(yield* ProcessManager.use((p) => p.info)).toMatchObject([{ process: A }]);
            expect(
              Arr.filter(yield* lives, (row) => ["exited", "restarted"].includes(row._tag)),
            ).toEqual([]);
          }).pipe(Effect.provide(w.layer()));
        }
      }),
  );

  it.effect(
    "wake probe plant, startup-only handler: caught throw exits before runner reconstruction",
    () =>
      Effect.gen(function* () {
        const w = world();
        yield* w.boot;
        yield* Effect.gen(function* () {
          const r = yield* ProgramRunner;
          yield* failed(r.msg(w.input()));
          expect(yield* ProcessManager.use((p) => p.isLive(A))).toBe(false);
          expect(Arr.filter(yield* lives, (row) => row._tag === "exited")).toHaveLength(1);
          expect(w.alarms.at(-1)).toBe(100);
        }).pipe(Effect.provide(w.layer()));
      }),
  );

  it.effect(
    "p80 H3 plant, reuse rejected model or old build: explicit restart calls new init and folds without old Cmds",
    () =>
      Effect.gen(function* () {
        const w = world();
        yield* w.boot;
        yield* ProgramRunner.use((r) =>
          r.msg(w.input("accepted", { ...Tag.cases.add.make({}), n: 7 })),
        ).pipe(Effect.provide(w.layer()));
        yield* ProcessStore.use((s) =>
          s.save({
            saved: { v: 999, build: BUILD, after: 0, model: { rejected: true } },
            turn: null,
            cmds: [
              {
                id: `${A}/1/0`,
                cmd: work({}),
                state: "dispatched",
                parent: null,
                traceId: from().traceId,
                build: BUILD,
              },
            ],
          }),
        ).pipe(Effect.provide(w.layer()));
        w.controls.build = "build-b";
        w.reopen();
        yield* Effect.gen(function* () {
          const r = yield* ProgramRunner;
          expect(r.restart, "P34 trusted Restart operation is missing").toBeTypeOf("function");
          yield* r.restart({ id: "restart-explicit", build: "build-b" });
          expect(w.controls.init).toContainEqual({ build: "build-b", loaded: null });
          expect((yield* r.open("new")).view).toEqual({ count: 7, replies: 0 });
          expect(w.controls.cmds).toBe(0);
          expect(Arr.map(yield* inbox, (row) => row.id)).toEqual(["accepted"]);
          expect(Arr.filter(yield* lives, (row) => row._tag === "restarted")).toMatchObject([
            { body: { after: A, build: "build-b" } },
          ]);
        }).pipe(Effect.provide(w.layer()));
      }),
  );
});

describe("P34 amendment, 2026-11-08: down only at the brake; a program's own maxDeliveries", () => {
  const decodeUntil = Schema.decodeUnknownSync(Schema.Struct({ until: Schema.Int }));
  const restartedRows = lives.pipe(
    Effect.map((rows) => Arr.filter(rows, (row) => row._tag === "restarted").length),
  );

  it("p80 plant, down after one crash: the runner writes down only on the crash that trips the brake, and no successor starts before its wait", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: policy.intensity + 1 }),
        fc.uuid(),
        (crashes, id) =>
          Effect.runPromise(
            Effect.gen(function* () {
              const w = world();
              yield* w.boot;
              let now = 0;

              for (let n = 1; n <= crashes; n++) {
                // A different letter each time: each crash is one fresh throw, never a dead letter.
                yield* ProgramRunner.use((r) => failed(r.msg(w.input(`poison-${n}-${id}`)))).pipe(
                  Effect.provide(w.layer()),
                );
                const rows = yield* lives.pipe(Effect.provide(w.manager()));
                const downs = Arr.filter(rows, (row) => row._tag === "down");
                const deadline = w.alarms.at(-1);
                expect(deadline, `crash ${n} schedules its successor`).toBeTypeOf("number");

                if (n <= policy.intensity) {
                  expect(downs, `crash ${n} is inside the restart budget`).toEqual([]);
                  const wait = Math.min(policy.backoff.minMs * 2 ** (n - 1), policy.backoff.maxMs);
                  expect(deadline, "the saved wait is the backoff").toBe(now + wait);
                } else {
                  expect(downs, `crash ${n} trips the brake`).toHaveLength(1);
                  expect(deadline).toBe(decodeUntil(downs[0]!.body).until);
                  const process = PIDS[n - 1]!;
                  const before = { process, reason: "step", crashes: n, until: deadline };
                  expect(downs[0]).toMatchObject({
                    id: JSON.stringify(["down", process, before]),
                    body: before,
                  });
                }

                const before = yield* restartedRows.pipe(Effect.provide(w.manager()));
                w.reopen();
                yield* TestClock.setTime(deadline! - 1);
                yield* ProgramRunner.use((r) => Effect.exit(r.due(deadline! - 1))).pipe(
                  Effect.provide(w.layer()),
                );
                expect(
                  yield* restartedRows.pipe(Effect.provide(w.manager())),
                  "no successor before the wait",
                ).toBe(before);
                w.reopen();
                yield* TestClock.setTime(deadline!);
                yield* ProgramRunner.use((r) => r.due(deadline!)).pipe(Effect.provide(w.layer()));
                expect(
                  yield* restartedRows.pipe(Effect.provide(w.manager())),
                  "one successor when the wait is due",
                ).toBe(before + 1);
                now = deadline!;
              }

              const downs = Arr.filter(
                yield* lives.pipe(Effect.provide(w.manager())),
                (row) => row._tag === "down",
              );
              expect(downs).toHaveLength(crashes > policy.intensity ? 1 : 0);
            }).pipe(Effect.provide(TestClock.layer())),
          ),
      ),
      {
        seed: 119120,
        numRuns: runsFor({ fast: 4, full: 12 }),
        // T271 decision check: one crash inside the budget wrote a down event.
        examples: [
          [1, "00000000-0000-4000-8000-000000000271"],
          [policy.intensity + 1, "00000000-0000-4000-8000-000000000271"],
        ],
      },
    );
  });

  it("p80 T319 plant, ignore the program's limit or use successor identity: a letter moves to dead at its limit with its process's started identity", async () => {
    const limit = fc.option(fc.integer({ min: 1, max: 32 }), { nil: undefined });
    const { maxDeliveries: _default, ...rest } = policy;
    await fc.assert(
      fc.asyncProperty(limit, limit, fc.uuid(), (program, wiring, id) =>
        Effect.runPromise(
          Effect.gen(function* () {
            // A wide budget, so every generated limit fits under the restart intensity.
            const wide: WiringPolicy = {
              ...rest,
              intensity: 32,
              periodMs: 30_000,
              ...(wiring === undefined ? {} : { maxDeliveries: wiring }),
            };

            const expected = program ?? wiring ?? 3;
            const w = world(false, false, null, { program, policy: wide });
            yield* w.boot;
            const letter = w.input(id);

            for (let n = 1; n < expected; n++) {
              yield* ProgramRunner.use((r) => failed(r.msg(letter))).pipe(
                Effect.provide(w.layer()),
              );
              w.reopen();
              yield* recover(w);
            }

            yield* Effect.gen(function* () {
              const r = yield* ProgramRunner;
              expect(yield* r.msg(letter), `throw ${expected} is the last`).toMatchObject({
                _tag: "refused",
                reason: "dead",
              });
              expect(yield* r.msg(letter)).toMatchObject({ _tag: "refused", reason: "dead" });
              expect(w.controls.steps).toEqual(Array.from({ length: expected }, () => id));
              const errors = Array.from({ length: expected }, (_, n) =>
                n === 1 ? "RangeError" : "TypeError",
              );
              const rows = yield* dead;
              expect(Arr.map(rows, (row) => row.body)).toMatchObject([
                { m: id, tries: expected, limit: expected, errors },
              ]);
              const process = PIDS[expected - 1]!;

              const started = Option.getOrUndefined(
                Arr.findFirst(
                  Arr.map(
                    Arr.filter(
                      yield* lives,
                      (row) => row._tag === "started" && row.by === brain().by,
                    ),
                    (row) => Schema.decodeUnknownSync(ProcessEvent.cases.started)(valueFor(row)),
                  ),
                  (event) => event.process === process,
                ),
              );

              expect(started).toBeDefined();
              expect(rows[0]!.stream).toBe(`${process}/dead`);
              expect(rows[0]!.body).toMatchObject({
                process: started!.process,
                program: started!.program,
                name: started!.name,
              });
            }).pipe(Effect.provide(w.layer()));
          }).pipe(Effect.provide(TestClock.layer())),
        ),
      ),
      {
        seed: 119120,
        numRuns: runsFor({ fast: 6, full: 12 }),
        // Each order case once: neither, program only, wiring only, both.
        examples: [
          [undefined, undefined, "00000000-0000-4000-8000-000000000271"],
          [5, undefined, "00000000-0000-4000-8000-000000000271"],
          [undefined, 7, "00000000-0000-4000-8000-000000000271"],
          [2, 9, "00000000-0000-4000-8000-000000000271"],
        ],
      },
    );
  });
});

describe("P34c slice 1: the runner records each exit's structured reason", () => {
  /** A wide restart budget, so a walk measures reasons and never trips the brake. */
  const roomy = {
    intensity: 32,
    periodMs: 1_000_000,
    backoff: { minMs: 1, maxMs: 1, resetAfterMs: 1_000_000 },
  };
  const SENTINEL = "~private-message~";

  type RunnerMove = "fresh" | "saved" | "interrupt" | "restart" | "restart_again" | "reopen";

  const Cell = fc.record({
    move: fc.nat(),
    error: fcErrorClass.filter((name) => name !== "__proto__"),
    message: fc.string({ maxLength: 40 }).map((text) => `${SENTINEL}${text}`),
  });

  const Tape = fc.array(Cell, { minLength: 3, maxLength: 8 });

  /** The exits and restarts the fold expects, from its own moves alone. */
  type Expected = {
    exits: Array<{ process: string; reason: ExitReason }>;
    restarts: Array<string>;
  };

  const walk =
    (moves: ReadonlyArray<RunnerMove>, done: Set<RunnerMove>) =>
    (tape: ReadonlyArray<typeof Cell extends fc.Arbitrary<infer A> ? A : never>) =>
      Effect.gen(function* () {
        const w = world(false, false, null, { policy: roomy });
        yield* w.boot;
        const expected: Expected = { exits: [], restarts: [] };
        let process = A;
        let letters = 0;

        /** One good step, so the live process has a checkpoint a saved letter can sit behind. */
        const good = ProgramRunner.use((r) =>
          r.msg(w.input(`good-${++letters}`, { ...Tag.cases.add.make({}), n: 1 })),
        ).pipe(Effect.provide(w.layer()));

        yield* good;

        const watch = (target: string) =>
          ProcessManager.use((p) => p.monitor(`watch:${target}`, target, from())).pipe(
            Effect.provide(w.manager()),
          );

        yield* watch(process);

        /** The successor the runner's recovery starts, read from the ledger the runner wrote. */
        const successor = Effect.gen(function* () {
          const status = yield* ProcessManager.use((p) => p.status(NAME)).pipe(
            Effect.provide(w.manager()),
          );
          expect(status.state._tag, "recovery leaves a live successor").toBe("live");
          expect(status.state.process, "a successor has a new process ID").not.toBe(process);
          process = status.state.process;
          yield* watch(process);
          yield* good;
        });

        for (const cell of tape) {
          // A saved letter needs the live process's own checkpoint to sit behind; a retry needs a request.
          const checkpoint = yield* ProcessStore.use((store) =>
            Effect.flatMap(store.select(process), (own) => own.load),
          ).pipe(Effect.provide(w.layer()));

          const options = Arr.filter(
            moves,
            (move) =>
              (move !== "restart_again" || expected.restarts.length > 0) &&
              (move !== "saved" || checkpoint !== null),
          );

          const move = options[cell.move % options.length]!;

          const crashed = (
            phase: ExitReason extends infer R ? (R extends { phase: infer P } ? P : never) : never,
          ) =>
            phase === "interrupted"
              ? ExitReason.cases.crashed.make({ phase })
              : ExitReason.cases.crashed.make({ phase, error: cell.error });

          switch (move) {
            case "fresh": {
              w.controls.throws = true;
              w.controls.error = { name: cell.error, message: cell.message };
              yield* ProgramRunner.use((r) => failed(r.msg(w.input(`fresh-${++letters}`)))).pipe(
                Effect.provide(w.layer()),
              );
              w.controls.throws = false;
              expected.exits.push({ process, reason: crashed("step") });
              yield* recover(w);
              yield* successor;
              break;
            }

            case "saved": {
              const id = `saved-${++letters}`;
              yield* Effect.gen(function* () {
                const store = yield* ProcessStore;
                const own = yield* store.select(process);
                const saved = yield* own.load;

                const sent = yield* Mailbox.use((box) =>
                  box.send(NAME, id, { ...Tag.cases.add.make({}), n: 1 }, from()),
                );

                expect(
                  saved !== null && sent._tag === "placed",
                  "the saved letter is placed behind a checkpoint",
                ).toBe(true);

                if (saved !== null && sent._tag === "placed") {
                  yield* own.save(saved, [{ id, rev: sent.rev, pos: sent.pos }]);
                }
              }).pipe(Effect.provide(w.layer()));
              w.controls.savedThrows = true;
              w.controls.error = { name: cell.error, message: cell.message };
              w.reopen();
              yield* ProgramRunner.use((r) => Effect.exit(r.open("saved"))).pipe(
                Effect.provide(w.layer()),
              );
              w.controls.savedThrows = false;
              expected.exits.push({ process, reason: crashed("saved_letter") });
              yield* recover(w);
              yield* successor;
              break;
            }

            case "interrupt": {
              // The object ended mid-step: its stepping marker is all that survives the reopen.
              const marker = Activity.cases.stepping.make({
                process,
                letter: `cut-${++letters}`,
                build: BUILD,
              });
              yield* ProcessStore.use((store) =>
                Effect.flatMap(store.select(process), (own) => own.activity(marker)),
              ).pipe(Effect.provide(w.layer()));
              w.reopen();
              yield* ProgramRunner.use((r) => Effect.exit(r.open("interrupted"))).pipe(
                Effect.provide(w.layer()),
              );
              expected.exits.push({ process, reason: crashed("interrupted") });
              yield* recover(w);
              yield* successor;
              break;
            }

            case "restart": {
              const id = `restart-${++letters}`;
              yield* ProgramRunner.use((r) => r.restart({ id, build: BUILD })).pipe(
                Effect.provide(w.layer()),
              );
              expected.exits.push({ process, reason: SHUTDOWN });
              expected.restarts.push(id);
              yield* successor;
              break;
            }

            case "restart_again": {
              // A retried request answers from saved work: no second exit, no second successor.
              const id = expected.restarts[cell.move % expected.restarts.length]!;
              yield* ProgramRunner.use((r) => r.restart({ id, build: BUILD })).pipe(
                Effect.provide(w.layer()),
              );
              break;
            }

            case "reopen":
              w.reopen();
              yield* ProgramRunner.use((r) => r.open("reopen")).pipe(Effect.provide(w.layer()));
              break;
          }

          done.add(move);
          const rows = yield* lives.pipe(Effect.provide(w.manager()));

          const exits = Arr.map(
            Arr.map(
              Arr.filter(rows, (row) => row._tag === "exited"),
              // SAFETY: an `exited` row's value names the process and its reason.
              (row) => valueFor(row) as { process: string; reason: unknown },
            ),
            ({ process, reason }) => ({ process, reason }),
          );

          expect(exits, "each exit holds its producer's phase and captured class").toEqual(
            expected.exits,
          );

          const restarted = Arr.map(
            Arr.filter(rows, (row) => row._tag === "restarted"),
            (row) => valueFor(row),
          );

          expect(
            restarted,
            "a person's restart keeps its request's reason for starting again",
          ).toHaveLength(
            expected.restarts.length +
              Arr.filter(expected.exits, (e) => e.reason._tag === "crashed").length,
          );

          const signals = Arr.map(
            Arr.map(
              yield* read(`client:${brain().recipient.client}/inbox`).pipe(
                Effect.provide(w.manager()),
              ),
              // SAFETY: each row of a client's inbox here is a DOWN letter, its value `{ m }`.
              (row) => valueFor(row) as { m: typeof Down.Type },
            ),
            ({ m }) => [m.process, m.reason] as const,
          );

          expect(signals, "each DOWN carries its exit's reason unchanged").toEqual(
            Arr.map(expected.exits, ({ process, reason }) => [process, reason] as const),
          );

          // L8: the message stays in deletable trace content, never in a lifecycle fact or signal.
          const serialized = Formatter.formatJson([
            rows,
            signals,
            Arr.filter(w.ledger.rows(), (row) => row._tag === "send"),
          ]);

          expect(
            Str.includes(SENTINEL)(serialized),
            "no exception message in exit facts or monitor payloads",
          ).toBe(false);
        }
      }).pipe(Effect.provide(TestClock.layer()));

  const law = (
    name: string,
    moves: ReadonlyArray<RunnerMove>,
    required: ReadonlyArray<RunnerMove>,
  ) =>
    it(
      name,
      async () => {
        const done = new Set<RunnerMove>();
        await fc.assert(
          fc.asyncProperty(Tape, (tape) => Effect.runPromise(walk(moves, done)(tape))),
          { seed: 119120, numRuns: runsFor({ fast: 10, full: 40 }), includeErrorInReport: true },
        );
        // An empty flow cannot pass: each move this law is about ran.
        expect([...done]).toEqual(expect.arrayContaining([...required]));
      },
      300_000,
    );

  law(
    "L4: a crash records its phase and captured error class: fresh step, saved letter or interruption",
    ["fresh", "saved", "interrupt", "reopen"],
    ["fresh", "saved", "interrupt"],
  );
  law(
    "L5: a person's restart records shutdown, keeps its request and new process ID, and answers a retry from saved work",
    ["restart", "restart_again", "fresh", "reopen"],
    ["restart", "restart_again"],
  );
  law(
    "L8: error messages stay out of exit facts and monitor payloads",
    ["fresh", "saved", "restart"],
    ["fresh", "saved"],
  );
});
