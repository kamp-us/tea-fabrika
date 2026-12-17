// Ticket 762, amendment A2, fabrika/. A process's first turn is the runner's `init`, OTP's init/1:
// a start alone, or a restart alone, loads the program and arms the object's one alarm.
// Real runner, manager and ledger; only the alarm is a recording double. The driver's module runs
// RunnerInitTest.suite(files), acquiring each world's database files in its own scope (0062, 0061).
import { Machine } from "@demlik/tea/effect";
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Context, Effect, Exit, Layer, Schema, Scope } from "effect";
import * as Arr from "effect/Array";
import { TestClock } from "effect/testing";
import * as fc from "fast-check";

import {
  LedgerError,
  Mailbox,
  ProcessStore,
  SessionManager,
  Writer,
} from "../coordination/index.ts";
import {
  A,
  B,
  brain,
  data,
  first,
  from,
  ids,
  PIDS,
  read,
} from "../processes/Process.test-support.ts";
import { ProcessManager } from "../processes/ProcessManager.ts";
import type { Sql } from "../Sql.ts";
import {
  Alarm,
  CheckedWriter,
  type Incoming,
  ProgramLoader,
  Recording,
  WatcherManager,
} from "./Entry.ts";
import { ANY_CHUNK } from "./internal/chunk.test-support.ts";
import { Supervision } from "./internal/supervisor.ts";
import { Program } from "./Program.ts";
import { recoveryStore } from "./RecoveryStore.ts";
import { ProgramRunner } from "./Runner.ts";

const SEED = 119120;

const NAME = "counter:1";

const BUILD = "build-a";

const SUCCESSOR = "build-b";

const policy = {
  maxDeliveries: 3,
  intensity: 5,
  periodMs: 5000,
  backoff: { minMs: 100, maxMs: 800, resetAfterMs: 5000 },
};

const person = Writer.cases.person.make({ key: "SHA256:person", for: from().for });

const Model = Schema.Struct({ wake: Schema.NullOr(Schema.Number) });

type Model = typeof Model.Type;

const Msg = Schema.TaggedStruct("timer", { at: Schema.Number });

/** Up to 10^12 ms, about 31 years of epoch time, or no wake at all. */
const wake = fc.option(fc.nat({ max: 1_000_000_000_000 }), { nil: null });

/** One store whose Sql follows the current handle when its file is reopened. */
export type Database = { readonly sql: Sql; readonly reopen: () => void };

/** The same init laws on the real database driver supplied by its owning module (0062). */
export const suite = (
  files: Effect.Effect<
    (name: string) => Effect.Effect<Database, never, Scope.Scope>,
    never,
    Scope.Scope
  >,
) => {
  const lives = read(`processes/${NAME}`);

  /** One process name's world. Each build's `init` gives its own first wake and no Cmd: init's Cmds
   *  are ticket 292's (0253, amendment A3). */
  const world = Effect.fnUntraced(function* (
    wakes: Readonly<Record<string, number | null>>,
    fault?: (cut: string) => Effect.Effect<void, LedgerError>,
  ) {
    const database = yield* files;
    const ledger = yield* database("ledger");
    const state = yield* database("state");
    const authority = yield* database("authority");
    const next = ids(...PIDS);
    // `throws`: the program's init throws, as a program bug would; `loaded`: what each init was given.
    const controls = { build: BUILD, throws: false, loaded: Array.of<Model | null>() };
    const alarms: Array<number | null> = [];

    const machine = Machine.make({
      model: Model,
      msg: Msg,
      cmds: [],
      init: (loaded) => {
        controls.loaded.push(loaded ?? null);

        if (controls.throws) {
          throw new RangeError("init threw");
        }

        return [loaded ?? { wake: wakes[controls.build] ?? null }, []];
      },
      update: {
        timer: (s) => [s, []],
      },
    });

    const program = Program.make({
      name: "counter",
      machine,
      state: { v: 1, upgrades: [] },
      view: (s: Model) => s,
      refuse: () => null,
      inputs: {},
      outputs: {},
      writes: {},
      wake: (s: Model) => s.wake,
    });

    const base = () =>
      Layer.mergeAll(
        data(ledger.sql),
        SessionManager.layer(authority.sql, () => Effect.succeed(person), {
          input: () => false,
          event: () => false,
        }),
      );

    const manager = () => ProcessManager.layer(brain(), next.next).pipe(Layer.provideMerge(base()));

    const checked = Layer.effect(
      CheckedWriter,
      Effect.gen(function* () {
        const mailbox = yield* Mailbox;

        return {
          append: (i: Incoming) =>
            mailbox.send(
              NAME,
              i.id,
              i.envelope.input,
              from({ by: i.envelope.by.key, parent: i.envelope.id }),
            ),
          commit: () => Effect.die("this program has no Cmd"),
          own: () => Effect.die("this program has no Cmd"),
        };
      }),
    ).pipe(Layer.provide(Mailbox.layer));

    const recovery = { name: NAME, capacity: 1024 ** 3 };

    // One built layer is one life of the object; building it again is a wake with no memory.
    const layer = () =>
      ProgramRunner.layer(
        { id: A, name: NAME, program: "counter", build: controls.build, owner: person },
        {
          policy,
          recovery: { ...recovery, sql: state.sql },
          chunk: ANY_CHUNK,
          ...(fault === undefined ? {} : { fault }),
        },
      ).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            ProgramLoader.layer({ counter: program }, {}),
            ProcessStore.layer(state.sql, { process: A }),
            checked,
            Layer.succeed(WatcherManager, { publish: () => Effect.void }),
            Layer.succeed(Alarm, { set: (at) => Effect.sync(() => void alarms.push(at)) }),
            Layer.succeed(Recording, { flush: Effect.void }),
            ProcessManager.layer(brain(), next.next),
            Mailbox.layer,
          ).pipe(Layer.provideMerge(base())),
        ),
      );

    return {
      controls,
      alarms,
      layer,
      boot: ProcessManager.use((p) => p.start(first(), from())).pipe(Effect.provide(manager())),
      lives: lives.pipe(Effect.provide(data(ledger.sql))),
      loadRecovery: recoveryStore(state.sql, { ...recovery, schema: Supervision }).load,
      reopen: () => {
        ledger.reopen();
        state.reopen();
        authority.reopen();
      },
    };
  });

  /** The object's alarm after the calls: the last one set, or none ever set. */
  const lastAlarm = (alarms: ReadonlyArray<number | null>) => alarms.at(-1) ?? null;

  describe("ticket 762 A2: a process's first turn arms its alarm", () => {
    it("L8: a start alone, init called 1 to 3 times, arms the first model's wake", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            wake,
            calls: fc.integer({ min: 1, max: 3 }),
            // A resent configure may reach the same live object or a fresh wake of it.
            fresh: fc.boolean(),
          }),
          async ({ wake, calls, fresh }: { wake: number | null; calls: number; fresh: boolean }) =>
            await Effect.runPromise(
              Effect.gen(function* () {
                const w = yield* world({ [BUILD]: wake });
                yield* w.boot;

                const init = ProgramRunner.use((r) => {
                  expect(r.init, "A2's ProgramRunner.init is missing").toBeTypeOf("function");

                  return r.init();
                });

                if (fresh) {
                  for (let n = 0; n < calls; n++) {
                    w.reopen();
                    yield* init.pipe(Effect.provide(w.layer()));
                  }
                } else {
                  yield* Effect.repeat(init, { times: calls - 1 }).pipe(Effect.provide(w.layer()));
                }

                expect(lastAlarm(w.alarms), "the start's alarm is its first model's wake").toBe(
                  wake,
                );
              }).pipe(Effect.scoped),
            ),
        ),
        { seed: SEED, numRuns: runsFor({ fast: 15, full: 150 }) },
      );
    });

    it("L9: a restart alone, with no later open, msg or due, arms the successor's first wake", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({ wake, id: fc.uuid() }),
          async ({ wake, id }: { wake: number | null; id: string }) =>
            await Effect.runPromise(
              Effect.gen(function* () {
                // The first life wakes elsewhere, so an alarm left from it cannot pass for the successor's.
                const before = wake === null ? 1 : wake + 1;
                const w = yield* world({ [BUILD]: before, [SUCCESSOR]: wake });
                yield* w.boot;
                yield* Effect.gen(function* () {
                  const r = yield* ProgramRunner;
                  expect(r.init, "A2's ProgramRunner.init is missing").toBeTypeOf("function");
                  yield* r.init();
                  expect(lastAlarm(w.alarms), "the first life armed its own wake").toBe(before);
                  w.controls.build = SUCCESSOR;
                  yield* r.restart({ id: `restart-${id}`, build: SUCCESSOR });
                }).pipe(Effect.provide(w.layer()));
                expect(lastAlarm(w.alarms), "the successor's alarm is its first model's wake").toBe(
                  wake,
                );
              }).pipe(Effect.scoped),
            ),
        ),
        { seed: SEED, numRuns: 50 },
      );
    });

    // A2: a program that throws in its init is supervision's, as any step that throws. The start
    // still answers, and the crash is observed: the object arms supervision's wait, and the wait's
    // alarm starts a successor. Fresh: no saved model; restored: an earlier life saved one.
    it.effect.prop(
      "L8 init crash: a program that throws in init, fresh or restored, leaves init answering and a successor started",
      {
        restored: Schema.Boolean,
        wake: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1e12 }))),
      },
      ({ restored, wake }) =>
        Effect.gen(function* () {
          // A restored life's earlier model wakes at 0, so its due runs one timer step and saves it.
          const w = yield* world({ [BUILD]: restored ? 0 : wake });
          yield* w.boot;

          if (restored) {
            yield* ProgramRunner.use((r) => r.init()).pipe(Effect.provide(w.layer()));
            yield* ProgramRunner.use((r) => r.due(0)).pipe(Effect.provide(w.layer()));
            w.reopen();
          }

          w.controls.throws = true;
          w.controls.loaded.length = 0;
          yield* Effect.gen(function* () {
            const r = yield* ProgramRunner;
            const started = yield* Effect.exit(r.init());
            expect(w.controls.loaded.length, "the program's init ran").toBeGreaterThan(0);
            expect(
              Arr.every(w.controls.loaded, (m) => (m !== null) === restored),
              restored ? "init was given the saved model" : "init was given no model",
            ).toBe(true);
            expect(
              Exit.isSuccess(started),
              "a start answers although its program's init threw",
            ).toBe(true);
            const deadline = lastAlarm(w.alarms);
            expect(deadline, "the crash is observed: supervision's wait is armed").toBeTypeOf(
              "number",
            );
            const at = yield* Schema.decodeUnknownEffect(Schema.Number)(deadline);
            w.controls.throws = false;
            yield* TestClock.setTime(at);
            yield* r.due(at);
            expect(Arr.filter(yield* lives, (row) => row._tag === "restarted")).toMatchObject([
              { body: { after: A } },
            ]);
          }).pipe(Effect.provide(w.layer()));
        }).pipe(Effect.scoped),
      { arbitrary: { seed: SEED, runs: 50 } },
    );
  });

  for (const retryOn of ["same", "rebuilt"] as const) {
    it.effect(`scenario: committed init crash survives restart on the ${retryOn} Runner`, () =>
      Effect.gen(function* () {
        const at = 10000;
        const client = "crash-evidence-client";
        const failure = { process: A, letter: `${A}/init`, seq: 1, error: "RangeError" };
        let cutHits = 0;
        const w = yield* world({}, (cut) => {
          if (cut !== "after_observation" || cutHits !== 0) {
            return Effect.void;
          }

          cutHits++;

          return Effect.fail(new LedgerError({ reason: "unreachable" }));
        });
        yield* TestClock.setTime(at);
        yield* w.boot;
        const parent = yield* Scope.Scope;
        const firstScope = yield* Scope.fork(parent);
        const firstContext = yield* Layer.buildWithScope(w.layer(), firstScope);
        const firstRunner = Context.get(firstContext, ProgramRunner);
        const firstStart = { _tag: "started", body: { process: A, hash: BUILD } };

        w.controls.throws = true;
        expect(yield* Effect.flip(firstRunner.open(client))).toMatchObject({
          _tag: "ProgramDown",
          reason: "load",
        });
        w.controls.throws = false;
        expect(cutHits).toBe(1);
        const saved = yield* w.loadRecovery;
        expect(saved?.journal).toMatchObject({
          _tag: "writing_exit",
          process: A,
          origin: { _tag: "crash", failure: { _tag: "saved", ...failure, build: BUILD } },
        });
        expect(saved?.observations).toEqual([{ ...failure, at, phase: "saved" }]);
        expect(yield* w.lives).toMatchObject([firstStart]);

        let runner = firstRunner;

        if (retryOn === "rebuilt") {
          yield* Scope.close(firstScope, Exit.void);
          w.reopen();
          const scope = yield* Scope.fork(parent);
          const context = yield* Layer.buildWithScope(w.layer(), scope);
          runner = Context.get(context, ProgramRunner);
          expect(runner).not.toBe(firstRunner);
        }

        expect(yield* Effect.flip(runner.open(client))).toMatchObject({
          _tag: "ProgramDown",
          reason: "saved_letter",
        });
        const deadline = lastAlarm(w.alarms);
        expect(deadline, "recovery arms a backoff alarm").toBeTypeOf("number");
        const due = yield* Schema.decodeUnknownEffect(Schema.Number)(deadline);
        yield* TestClock.setTime(due);
        yield* runner.due(due);
        yield* runner.open(client);

        expect(yield* w.lives).toMatchObject([
          firstStart,
          {
            _tag: "exited",
            body: {
              process: A,
              reason: { _tag: "crashed", phase: "saved_letter", error: "RangeError" },
            },
          },
          { _tag: "started", body: { process: B, hash: BUILD } },
          {
            _tag: "restarted",
            body: { after: A, process: B, reason: "saved_letter", build: BUILD },
          },
        ]);
        const settled = yield* w.loadRecovery;
        expect(settled?.journal).toEqual({ _tag: "idle", process: B });
        expect(
          settled?.observations,
          "settled observations must equal the committed init observation",
        ).toEqual(saved?.observations);
      }),
    );
  }
};
