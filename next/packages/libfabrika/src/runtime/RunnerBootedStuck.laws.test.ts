// T2952, next/. A throw in init opens a `<pid>/init` attempt; when its `threw` save fails on
// storage, the same runner's next call must still record the crash, not refuse its own journal.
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
    /** Set by init's throw: the next journal save that is not the init attempt's begin fails once. */
    armed: false,
    failed: Array.of<string>(),
    saves: Array.of<string>(),
  };

  const machine = Machine.make({
    model: Model,
    msg: Msg,
    cmds: [],
    init: () => {
      controls.inits++;
      controls.armed = true;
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
    boot: ProcessManager.use((m) => m.start(first(), from())).pipe(Effect.provide(manager())),
  };
};

const journal = (sql: Sql) =>
  recoveryStore(sql, { name: NAME, capacity: 1024 ** 3, schema: Supervision }).load.pipe(
    Effect.map((s) => s?.journal._tag ?? null),
  );

describe("T2952 booted leaves its init attempt open", () => {
  it.effect("T2952 L1: a failed threw save during booted does not wedge the same runner's next call", () =>
    Effect.gen(function* () {
      const w = world();
      yield* w.boot;

      yield* Effect.gen(function* () {
        const r = yield* ProgramRunner;

        const one = yield* Effect.exit(r.open("one"));
        expect(Exit.isFailure(one), "init throws, so the first call fails").toBe(true);
        expect(w.controls.failed, "exactly one recovery save failed: the init attempt's threw").toHaveLength(1);
        expect(yield* journal(w.state.sql), "the failed save left the init attempt open").toBe("stepping");

        const two = yield* Effect.exit(r.open("two"));
        const error = Exit.isFailure(two) ? Cause.findError(two.cause) : null;
        const refused =
          error !== null &&
          Result.isSuccess(error) &&
          Schema.is(LedgerError)(error.success) &&
          error.success.reason === "bad_row";

        expect(
          { refused, inits: w.controls.inits, journal: yield* journal(w.state.sql) },
          "the same runner's second call records the crash instead of refusing its own open attempt",
        ).toMatchObject({ refused: false, inits: 2 });
        expect(yield* journal(w.state.sql), "the journal moved past the open init attempt").not.toBe("stepping");
      }).pipe(Effect.provide(w.layer()));
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
