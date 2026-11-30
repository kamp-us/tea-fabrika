// T2952, next/. A throw in init opens a `<pid>/init` attempt; when its `threw` save fails on
// storage, the same runner's next call must start from a journal with no stale attempt: it records
// a second crash, or, when init returns, answers with the journal idle.
import { Machine } from "@demlik/tea/effect";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import { Mailbox, ProcessManager, ProcessStore, SessionManager, Writer } from "../coordination/index.ts";
import { LedgerError } from "../ledger/Ledger.ts";
import { InputId } from "../ledger/Log.ts";
import { A, brain, data, first, from, ids, PIDS, storage } from "../processes/Process.test-support.ts";
import { mailChunk } from "../settings/Declarations.ts";
import type { Sql } from "../Sql.ts";
import { Alarm, CheckedWriter, type Incoming, ProgramLoader, Recording, WatcherManager } from "./Entry.ts";
import { Supervision } from "./internal/supervisor.ts";
import { recoveryStore } from "./RecoveryStore.ts";
import { type Descriptor, ProgramRunner } from "./Runner.ts";

const NAME = "counter:1";

const policy = {
  maxDeliveries: 3,
  intensity: 5,
  periodMs: 5000,
  backoff: { minMs: 100, maxMs: 800, resetAfterMs: 5000 },
};

const owner = Writer.cases.person.make({ key: "SHA256:caller", for: from().for });

const Model = Schema.Struct({ count: Schema.Int });

const Msg = Schema.TaggedUnion({ add: { n: Schema.Int } });

type Wiring = {
  policy: typeof policy;
  recovery: { sql: Sql; name: string; capacity: number };
  chunk: typeof mailChunk.default;
  fault: (cut: string) => Effect.Effect<void, LedgerError>;
};

const runnerLayer: (p: Descriptor, options: Wiring) => ReturnType<typeof ProgramRunner.layer> = ProgramRunner.layer;

const world = () => {
  const ledger = storage(),
    state = storage(),
    authority = storage();

  const next = ids(...PIDS);

  const controls = {
    inits: 0,
    /** Whether the program's init throws, as a program bug would; otherwise it returns `{ count: 0 }`. */
    throws: true,
    /** Set by the first init throw only: the next journal save that is not the init attempt's begin fails. */
    armed: false,
    /** Whether each init was given a saved model. */
    restored: Array.of<boolean>(),
    failed: Array.of<string>(),
    saves: Array.of<string>(),
  };

  const machine = Machine.make({
    model: Model,
    msg: Msg,
    cmds: [],
    init: (loaded) => {
      controls.inits++;
      controls.restored.push(loaded !== undefined && loaded !== null);

      if (!controls.throws) {
        return [loaded ?? { count: 0 }, []];
      }

      // The stand-in fails one recovery save, as the ticket's store does: a later throw saves fine.
      controls.armed = controls.failed.length === 0;
      throw new TypeError("private init failure");
    },
    update: {
      add: (s, m) => [{ count: s.count + m.n }, []],
    },
  });

  const p = {
    name: "counter",
    machine,
    state: { v: 1, schema: Model, upgrades: [] },
    msg: Msg,
    view: { data: Model, select: (s: typeof Model.Type) => s },
    refuse: () => null,
    inputs: { add: { _tag: "write", schema: Msg, description: "Add", personOnly: false } },
    outputs: {},
    writes: {},
    wake: () => null,
  };

  // The stand-in storage: one journal write after init has thrown, past the begin, fails as a full disk.
  const recoverySql: Sql = {
    ...state.sql,
    exec: (q, ...args) => {
      if (/^\s*INSERT INTO process_recovery \(/i.test(q)) {
        const value = String(args[1]);
        controls.saves.push(value);

        if (controls.armed && !value.includes('"stepping"')) {
          controls.armed = false;
          controls.failed.push(value);
          throw new Error("SQLITE_FULL");
        }
      }

      return state.sql.exec(q, ...args);
    },
  };

  const input = (id: string, n: number): Incoming => ({
    id,
    envelope: {
      id: Schema.decodeUnknownSync(InputId)("input_0000000000e008000000000001"),
      by: owner,
      arrivedAt: 0,
      input: { _tag: "add", n },
    },
    sentAt: from().sentAt,
    seen: 0,
    span: { traceId: from().traceId, spanId: "00f067aa0ba902b7" },
  });

  const base = () =>
    Layer.mergeAll(
      data(ledger.sql),
      SessionManager.layer(authority.sql, () => Effect.succeed(owner), {
        input: () => false,
        event: () => false,
      }),
    );

  const manager = () => ProcessManager.layer(brain(), next.next).pipe(Layer.provideMerge(base()));

  const layer = () =>
    runnerLayer(
      { id: A, name: NAME, program: p.name, build: "build-a", owner },
      {
        policy,
        recovery: { sql: recoverySql, name: NAME, capacity: 1024 ** 3 },
        chunk: mailChunk.default,
        fault: () => Effect.void,
      },
    ).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          ProgramLoader.layer({ counter: p }, {}),
          ProcessStore.layer(state.sql, { process: A }),
          Layer.effect(
            CheckedWriter,
            Effect.gen(function* () {
              const m = yield* Mailbox;

              return {
                append: (i: Incoming) => m.send(NAME, i.id, i.envelope.input, from({ parent: i.envelope.id })),
                commit: () => Effect.die("this program has no write Cmd"),
                own: () => Effect.die("this program has no write Cmd"),
              };
            }),
          ).pipe(Layer.provide(Mailbox.layer)),
          Layer.succeed(WatcherManager, { publish: () => Effect.void }),
          Layer.succeed(Alarm, { set: () => Effect.void }),
          Layer.succeed(Recording, { flush: Effect.void }),
          ProcessManager.layer(brain(), next.next),
          Mailbox.layer,
        ).pipe(Layer.provideMerge(base())),
      ),
    );

  return {
    state,
    controls,
    layer,
    input,
    boot: ProcessManager.use((m) => m.start(first(), from())).pipe(Effect.provide(manager())),
  };
};

const journal = (sql: Sql) =>
  recoveryStore(sql, { name: NAME, capacity: 1024 ** 3, schema: Supervision }).load.pipe(
    Effect.map((s) => s?.journal._tag ?? null),
  );

/** The four kinds of load L1 runs: fresh or restored, and a second init that throws again or returns. */
const cases = [
  { name: "(a) fresh load, second init throws", restored: false, second: "throws" },
  { name: "(b) restored load, second init throws", restored: true, second: "throws" },
  { name: "(c) fresh load, second init returns", restored: false, second: "returns" },
  { name: "(d) restored load, second init returns", restored: true, second: "returns" },
] as const;

describe("T2952 booted leaves its init attempt open", () => {
  // Enumerated, not drawn: the inputs are two booleans, so all four cases run every time.
  for (const c of cases) {
    it.effect(
      `T2952 L1 scenario ${c.name}: a failed threw save during booted does not wedge the same runner's next call`,
      () =>
        Effect.gen(function* () {
          const w = world();
          yield* w.boot;

          if (c.restored) {
            // An earlier life whose init returned saved a model, so the next life's booted restores it.
            w.controls.throws = false;
            yield* ProgramRunner.use((r) => r.msg(w.input("earlier", 1))).pipe(Effect.provide(w.layer()));
            w.controls.inits = 0;
            w.controls.restored.length = 0;
            w.controls.throws = true;
          }

          yield* Effect.gen(function* () {
            const r = yield* ProgramRunner;

            const one = yield* Effect.exit(r.open("one"));
            expect(Exit.isFailure(one), "init throws, so the first call fails").toBe(true);
            expect(w.controls.failed, "exactly one recovery save failed: the init attempt's threw").toHaveLength(1);
            expect(yield* journal(w.state.sql), "the failed save left the init attempt open").toBe("stepping");

            w.controls.throws = c.second === "throws";
            const two = yield* Effect.exit(r.open("two"));
            const error = Exit.isFailure(two) ? Cause.findError(two.cause) : null;
            const refused =
              error !== null &&
              Result.isSuccess(error) &&
              Schema.is(LedgerError)(error.success) &&
              error.success.reason === "bad_row";
            const after = yield* journal(w.state.sql);

            expect(
              { refused, inits: w.controls.inits, failed: w.controls.failed.length },
              "the second call ran init again, refused nothing, and no other save failed",
            ).toEqual({ refused: false, inits: 2, failed: 1 });
            expect(w.controls.restored, c.restored ? "both inits got the saved model" : "no init got a model").toEqual([
              c.restored,
              c.restored,
            ]);

            if (c.second === "throws") {
              // A recorded crash moves the journal into recovery: the successor's start waits.
              expect(after, "the second crash was recorded and recovery began").toBe("waiting_start");
            } else {
              expect(Exit.isSuccess(two), "the second open answers").toBe(true);
              expect(after, "the stale init attempt is gone while the runner is live").toBe("idle");
            }
          }).pipe(Effect.provide(w.layer()));
        }).pipe(Effect.provide(TestClock.layer())),
    );
  }
});
