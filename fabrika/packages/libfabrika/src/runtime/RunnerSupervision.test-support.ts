// P34's real runner, manager and ledger over SQLite and an alarm stand-in.
import { Outcome } from "@demlik/tea";
import { Cmd, Machine } from "@demlik/tea/effect";
import * as TestDatabase from "@kampus/vitest/TestDatabase";
import { Effect, type Layer as LayerType, Layer, Schema } from "effect";
import * as Arr from "effect/Array";
import * as Formatter from "effect/Formatter";
import * as Str from "effect/String";

import { Mailbox, ProcessStore, SessionManager, Writer } from "../coordination/index.ts";
import { Ledger, LedgerError } from "../ledger/Ledger.ts";
import { InputId, lineFor } from "../ledger/Log.ts";
import { nodeSql } from "../ledger/NodeSqlite.ts";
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
import { Down, Recipient } from "../processes/Process.ts";
import { ProcessManager } from "../processes/ProcessManager.ts";
import { mailChunk } from "../settings/Declarations.ts";
import type { Sql, SqlValue } from "../Sql.ts";
import {
  Alarm,
  CheckedWriter,
  type Incoming,
  ProgramLoader,
  Recording,
  WatcherManager,
} from "./Entry.ts";
import { type Descriptor, ProgramRunner } from "./Runner.ts";

/** The key of each Msg, Cmd and answer these laws write or expect, made by a schema.
 *  A law hands over only the fields it reads, so a case holds the key alone. */
export const Tag = Schema.TaggedUnion({
  add: {},
  poison: {},
  refuse: {},
  save: {},
  work: {},
  write_ok: {},
});

export const NAME = "counter:1";

export const BUILD = "build-a";

export const policy = {
  maxDeliveries: 3,
  intensity: 5,
  periodMs: 5000,
  backoff: { minMs: 100, maxMs: 800, resetAfterMs: 5000 },
};

const person = Writer.cases.person.make({ key: "SHA256:person", for: from().for });

const Model = Schema.Struct({ count: Schema.Int, replies: Schema.Int });

type Model = typeof Model.Type;

const Msg = Schema.TaggedUnion({
  add: { n: Schema.Int },
  save: { token: Schema.String },
  poison: { key: Schema.String },
  work: {},
  refuse: {},
  timer: { at: Schema.Int },
  DOWN: { ref: Schema.String, process: Schema.String, reason: Down.fields.reason, to: Recipient },
});

export const work = Cmd.make("work", {
  input: Schema.Struct({}),
  ok: Schema.Null,
  err: ["failed"],
});

const write = Cmd.make("write", {
  input: Schema.Struct({ stream: Schema.String, write: Schema.Json }),
  ok: Schema.Json,
  err: ["failed"],
});

const Saved = Schema.TaggedStruct("saved", { token: Schema.String });

/** The wiring's policy. P34 amendment: its `maxDeliveries` may be absent (then 3). */
export type WiringPolicy = Omit<typeof policy, "maxDeliveries"> & {
  readonly maxDeliveries?: number;
};

/** Limits a law sets: the program's own `maxDeliveries`, and the wiring's policy. */
type Limits = { readonly program?: number | undefined; readonly policy?: WiringPolicy };

/** An Error whose class is named `name`, as a program's own error class would be. */
const thrown = ({ name, message }: { readonly name: string; readonly message: string }): Error => {
  const named = { [name]: class extends Error {} }[name]!;

  return new named(message);
};

type Wiring = {
  policy: WiringPolicy;
  recovery: { sql: Sql; name: string; capacity: number };
  chunk: typeof mailChunk.default;
  fault: (cut: string) => Effect.Effect<void, LedgerError>;
};

type StoreWrite = {
  readonly table: string;
  readonly process: SqlValue;
  readonly secondBind: SqlValue | undefined;
};

const storeDml =
  /^\s*(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+(process_state|process_checkpoint_parts|process_letters)\b/i;

/** Keep write attempts even when SQLite skips them, and keep the checkpoint read marker. */
const trailing = (sql: Sql, trail: Array<string | StoreWrite>): Sql => ({
  exec: (query, ...params) => {
    const table = storeDml.exec(query)?.[1];
    const [process, secondBind] = params;

    if (table !== undefined && process !== undefined) {
      trail.push({ table: table.toLowerCase(), process, secondBind });
    }

    const rows = sql.exec(query, ...params);

    if (rows.some((row) => "checkpoint" in row)) {
      trail.push("checkpoint");
    }

    return rows;
  },
  transaction: (step) => sql.transaction(step),
  size: () => sql.size(),
});

const runnerLayer: (p: Descriptor, wiring: Wiring) => ReturnType<typeof ProgramRunner.layer> =
  ProgramRunner.layer;

const worldWithSql = (
  { ledger, state, authority }: { ledger: Sql; state: Sql; authority: Sql },
  personOnly = false,
  platformActivity = false,
  wakeAt: number | null = null,
  limits: Limits = {},
  refusalReason = "bad_msg",
  initialProcess = A,
) => {
  const next = ids(initialProcess, ...Arr.filter(PIDS, (process) => process !== initialProcess));

  const controls = {
    throws: true,
    savedThrows: false,
    invalid: false,
    build: BUILD,
    loads: 0,
    init: Array.of<{ build: string; loaded: unknown }>(),
    steps: Array.of<string>(),
    cmds: 0,
    writes: Array.of<string>(),
    loseWriteReply: false,
    flushOnce: false,
    flushFailures: 0,
    flushes: Array.of<string[]>(),
    adds: 0,
    crashAdd: 0,
    cut: "",
    wakeAt,
    hits: Array.of<string>(),
    /** Fault seams, checkpoint text reads and process-store writes in the order they happen. */
    trail: Array.of<string | StoreWrite>(),
    downs: Array.of<typeof Down.Type>(),
    timers: Array.of<number>(),
    /** P34c: when set, the poison step and the saved fold throw this instead of their fixed errors. */
    // SAFETY: error starts unset; P34c sets it to the name and message to throw.
    error: null as { readonly name: string; readonly message: string } | null,
  };

  // The platform has one activity key per object, shared by every selected process.
  // Back it with SQLite so rebuilding the runner keeps the key.
  if (platformActivity) {
    state.exec("CREATE TABLE p34_activity (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  }

  const activityStorage = platformActivity
    ? {
        put: (key: string, value: unknown) =>
          Effect.sync(() => {
            state.exec(
              "INSERT INTO p34_activity (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
              key,
              Formatter.formatJson(value),
            );
          }),
        // A row this stand-in wrote itself: one that does not decode is a bug in the test, so a defect.
        get: (key: string) =>
          Effect.sync(() => state.exec("SELECT value FROM p34_activity WHERE key=?", key)).pipe(
            Effect.flatMap(([row]) =>
              row === undefined
                ? Effect.succeed(undefined)
                : Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))(String(row.value)),
            ),
            Effect.orDie,
          ),
        // SQLite has already committed each put when it returns.
        sync: () => Effect.void,
      }
    : undefined;

  const alarms: Array<number | null> = [];
  let alarm: number | null = null;

  const input = (
    id = "poison",
    m: unknown = { ...Tag.cases.poison.make({}), key: id },
  ): Incoming => ({
    id,
    envelope: {
      id: Schema.decodeUnknownSync(InputId)(
        `input_0000000000e008${Str.padStart(12, "0")((controls.steps.length + 1).toString(16))}`,
      ),
      by: person,
      arrivedAt: 0,
      input: m,
    },
    sentAt: "2099-01-01T00:00:00Z",
    seen: 0,
    span: { traceId: from().traceId, spanId: "00f067aa0ba902b7" },
  });

  const makeProgram = () => {
    const machine = Machine.make({
      model: Model,
      msg: Msg,
      cmds: [work, write],
      init: (loaded) => {
        controls.init.push({ build: controls.build, loaded });

        return [loaded ?? { count: 0, replies: 0 }, []];
      },
      update: {
        add: (s, m) => {
          controls.adds++;

          if (controls.adds === controls.crashAdd) {
            throw new RangeError("private fold failure");
          }

          if (controls.savedThrows) {
            throw controls.error === null
              ? new RangeError("private saved failure")
              : thrown(controls.error);
          }

          return [{ ...s, count: s.count + m.n }, []];
        },
        poison: (s, m) => {
          controls.steps.push(m.key);

          if (controls.invalid) {
            return [{ count: Number.NaN, replies: 0 }, []];
          }

          if (controls.throws && controls.error !== null) {
            throw thrown(controls.error);
          }

          if (controls.throws) {
            const n = Arr.filter(controls.steps, (key) => key === m.key).length;

            if (n === 2) {
              throw new RangeError("private second failure");
            }

            throw new TypeError("private fresh failure");
          }

          return [{ ...s, count: s.count + 1 }, []];
        },
        work: (s) => [s, [work({})]],
        save: (s, m) => [
          s,
          [
            write({
              stream: "facts",
              write: { _tag: "own", event: Saved.make({ token: m.token }) },
            }),
          ],
        ],
        refuse: (s) => [s, []],
        timer: (s, m) => {
          controls.timers.push(m.at);

          return [{ ...s, replies: s.replies + 1 }, []];
        },
        DOWN: (s, m) => {
          controls.downs.push(
            Down.make({ ref: m.ref, process: m.process, reason: m.reason, to: m.to }),
          );

          return [{ ...s, replies: s.replies + 1 }, []];
        },
        work_ok: (s) => [{ ...s, replies: s.replies + 1 }, []],
        work_err: (s) => [{ ...s, replies: s.replies + 1 }, []],
        write_ok: (s) => [{ ...s, replies: s.replies + 1 }, []],
        write_err: (s) => [{ ...s, replies: s.replies + 1 }, []],
      },
    });

    return {
      name: "counter",
      ...(limits.program === undefined ? {} : { maxDeliveries: limits.program }),
      machine,
      state: { v: 1, schema: Model, upgrades: [] },
      msg: Msg,
      view: { data: Model, select: (s: Model) => s },
      refuse: (_s: Model, m: typeof Msg.Type) =>
        m._tag === "refuse" ? { reason: refusalReason } : null,
      inputs: {
        add: { _tag: "write", schema: Msg, description: "Add", personOnly },
        poison: { _tag: "write", schema: Msg, description: "Poison", personOnly: false },
        work: { _tag: "write", schema: Msg, description: "Work", personOnly: false },
        save: { _tag: "write", schema: Msg, description: "Save", personOnly: false },
        refuse: { _tag: "write", schema: Msg, description: "Refuse", personOnly: false },
      },
      outputs: {},
      writes: { saved: { schema: Saved, personOnly: false } },
      wake: (s: Model) => (s.replies === 0 ? controls.wakeAt : null),
    };
  };

  const base = () =>
    Layer.mergeAll(
      data(ledger),
      SessionManager.layer(authority, () => Effect.succeed(person), {
        input: () => false,
        event: () => false,
      }),
    );

  const manager = () => ProcessManager.layer(brain(), next.next).pipe(Layer.provideMerge(base()));

  const layer = (
    recording: LayerType.Layer<Recording> = Layer.succeed(Recording, { flush: Effect.void }),
  ) => {
    const loader = Layer.effect(
      ProgramLoader,
      Effect.gen(function* () {
        const real = yield* ProgramLoader;

        return {
          load: (name: string) =>
            Effect.sync(() => {
              controls.loads++;
            }).pipe(Effect.andThen(real.load(name))),
        };
      }),
    ).pipe(
      Layer.provide(
        ProgramLoader.layer(
          { counter: makeProgram() },
          {
            work: () =>
              Effect.sync(() => {
                controls.cmds++;

                return Outcome.ok(null);
              }),
          },
        ),
      ),
    );

    const checked = Layer.effect(
      CheckedWriter,
      Effect.gen(function* () {
        const mailbox = yield* Mailbox;
        const ledger = yield* Ledger;

        return {
          append: (i: Incoming) =>
            mailbox.send(
              NAME,
              i.id,
              i.envelope.input,
              from({ by: i.envelope.by.key, parent: i.envelope.id, sentAt: i.sentAt }),
            ),
          commit: () => Effect.die("this program has no write Cmd"),
          own: (id, stream, event) =>
            Effect.gen(function* () {
              controls.writes.push(id);
              const answer = yield* ledger.append(
                stream,
                id,
                lineFor(from({ by: person.key, parent: null }), event),
              );

              // Commit the real event, then lose only its reply.
              if (controls.loseWriteReply) {
                controls.loseWriteReply = false;

                return yield* new LedgerError({ reason: "unreachable" });
              }

              return answer;
            }),
        };
      }),
    ).pipe(Layer.provide(Mailbox.layer));

    return runnerLayer(
      { id: initialProcess, name: NAME, program: "counter", build: controls.build, owner: person },
      {
        policy: limits.policy ?? policy,
        recovery: { sql: state, name: NAME, capacity: 1024 ** 3 },
        chunk: mailChunk.default,
        fault: (cut) =>
          Effect.suspend(() => {
            controls.trail.push(cut);

            if (controls.cut !== cut) {
              return Effect.void;
            }

            controls.cut = "";
            controls.hits.push(cut);

            return Effect.fail(new LedgerError({ reason: "unreachable" }));
          }),
      },
    ).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          loader,
          ProcessStore.layer(trailing(state, controls.trail), {
            process: initialProcess,
            storage: activityStorage,
          }),
          checked,
          Layer.succeed(WatcherManager, { publish: () => Effect.void }),
          Layer.succeed(Alarm, {
            set: (at) =>
              Effect.sync(() => {
                alarm = at;
                alarms.push(at);
              }),
          }),
          Layer.effect(
            Recording,
            Effect.gen(function* () {
              const real = yield* Recording;

              return {
                flush: Effect.suspend(() => {
                  controls.flushes.push([...controls.writes]);

                  if (!controls.flushOnce) {
                    return real.flush;
                  }

                  controls.flushOnce = false;
                  controls.flushFailures++;

                  return Effect.fail(new LedgerError({ reason: "storage" }));
                }),
              };
            }),
          ).pipe(Layer.provideMerge(recording)),
          ProcessManager.layer(brain(), next.next),
          Mailbox.layer,
        ).pipe(Layer.provideMerge(base())),
      ),
    );
  };

  return {
    controls,
    alarms,
    alarm: () => alarm,
    consumeAlarm: () => {
      alarm = null;
    },
    input,
    base,
    manager,
    layer,
    boot: ProcessManager.use((p) => p.start(first(), from())).pipe(Effect.provide(manager())),
  };
};

export const world = (
  personOnly?: boolean,
  platformActivity?: boolean,
  wakeAt?: number | null,
  limits?: Limits,
  refusalReason?: string,
  initialProcess?: string,
) => {
  const ledger = storage(),
    state = storage(),
    authority = storage();

  return {
    ...worldWithSql(
      { ledger: ledger.sql, state: state.sql, authority: authority.sql },
      personOnly,
      platformActivity,
      wakeAt,
      limits,
      refusalReason,
      initialProcess,
    ),
    ledger,
    state,
    authority,
    reopen: () => {
      ledger.reopen();
      state.reopen();
      authority.reopen();
    },
  };
};

export const memoryWorld = Effect.fnUntraced(function* (personOnly = false) {
  const memory = TestDatabase.make(":memory:").pipe(Effect.map(nodeSql));
  const ledger = yield* memory;
  const state = yield* memory;
  const authority = yield* memory;

  return { ...worldWithSql({ ledger, state, authority }, personOnly), stateSql: state };
});
