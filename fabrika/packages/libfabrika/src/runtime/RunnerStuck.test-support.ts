// The stuck-attempt world of tickets 2952 and 2993: a real runner whose program throws in one place
// and whose recovery store fails one save after that throw, as a full disk would. The failed save
// leaves an attempt open in the journal, and each law checks the same runner's next call clears it.
import { Machine } from "@demlik/tea/effect";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import {
  Mailbox,
  ProcessManager,
  ProcessStore,
  SessionManager,
  Writer,
} from "../coordination/index.ts";
import type { LedgerError } from "../ledger/Ledger.ts";
import { InputId } from "../ledger/Log.ts";
import {
  A,
  brain,
  data,
  first,
  from,
  ids,
  PIDS,
  storage,
} from "../processes/Process.test-support.ts";
import { mailChunk } from "../settings/Declarations.ts";
import type { Sql } from "../Sql.ts";
import {
  Alarm,
  CheckedWriter,
  type Incoming,
  ProgramLoader,
  Recording,
  WatcherManager,
} from "./Entry.ts";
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

const runnerLayer: (p: Descriptor, options: Wiring) => ReturnType<typeof ProgramRunner.layer> =
  ProgramRunner.layer;

/** A saved recovery row, decoded as the store writes it. */
const decodeRow = Schema.decodeUnknownSync(Schema.fromJsonString(Supervision));

/** A journal with an attempt open: the begin of an attempt saves one of these, and it must not fail. */
const attempting = Supervision.fields.journal.isAnyOf(["checking", "stepping"]);

/** Where the stand-in program throws while `controls.throws` is set: its init, its update, or its fresh check. */
type Where = "init" | "update" | "refuse";

export const world = (where: Where) => {
  const ledger = storage(),
    state = storage(),
    authority = storage();

  const next = ids(...PIDS);

  const controls = {
    inits: 0,
    /** Whether the program throws at `where`, as a program bug would; otherwise it returns. */
    throws: true,
    /** Set by the first throw only: the next journal save that opens no attempt fails. */
    armed: false,
    /** Whether each init was given a saved model. */
    restored: Array.of<boolean>(),
    failed: Array.of<string>(),
    saves: Array.of<string>(),
  };

  /** Throws when the program is set to throw here. The stand-in fails one recovery save, as the
   *  tickets' store does: a later throw saves fine. */
  const bug = (here: Where) => {
    if (controls.throws && where === here) {
      controls.armed = controls.failed.length === 0;
      throw new TypeError(`private ${here} failure`);
    }
  };

  const machine = Machine.make({
    model: Model,
    msg: Msg,
    cmds: [],
    init: (loaded) => {
      controls.inits++;
      controls.restored.push(loaded !== undefined && loaded !== null);
      bug("init");

      return [loaded ?? { count: 0 }, []];
    },
    update: {
      add: (s, m) => {
        bug("update");

        return [{ count: s.count + m.n }, []];
      },
    },
  });

  const p = {
    name: "counter",
    machine,
    state: { v: 1, schema: Model, upgrades: [] },
    msg: Msg,
    view: { data: Model, select: (s: typeof Model.Type) => s },
    refuse: () => {
      bug("refuse");

      return null;
    },
    inputs: { add: { _tag: "write", schema: Msg, description: "Add", personOnly: false } },
    outputs: {},
    writes: {},
    wake: () => null,
  };

  // The stand-in storage: the first journal save after a throw that opens no attempt fails as a full disk.
  const recoverySql: Sql = {
    ...state.sql,
    exec: (q, ...args) => {
      if (/^\s*INSERT INTO process_recovery \(/i.test(q)) {
        const value = String(args[1]);
        controls.saves.push(value);

        if (controls.armed && !attempting(decodeRow(value).journal)) {
          controls.armed = false;
          controls.failed.push(value);
          throw new Error("SQLITE_FULL");
        }
      }

      return state.sql.exec(q, ...args);
    },
  };

  let sent = 0;

  /** One delivered input. Each call carries its own input id, so two calls are two letters. */
  const input = (id: string, n: number): Incoming => ({
    id,
    envelope: {
      id: Schema.decodeUnknownSync(InputId)(
        `input_0000000000e008${String(++sent).padStart(12, "0")}`,
      ),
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
                append: (i: Incoming) =>
                  m.send(NAME, i.id, i.envelope.input, from({ parent: i.envelope.id })),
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

/** The journal's `_tag` as the recovery store holds it, or null before any save. */
export const journal = (sql: Sql) =>
  recoveryStore(sql, { name: NAME, capacity: 1024 ** 3, schema: Supervision }).load.pipe(
    Effect.map((s) => s?.journal._tag ?? null),
  );
