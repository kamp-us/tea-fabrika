// P34c Q12, next/. The app's real Project and Process services, its door and the runner on SQLite,
// assembled the way brain.ts hands off to them. Only Cloudflare's handles, the platform alarm and
// the loader's transport are supplied here; no quota decision is made in this file.
// The accounts are read with the public quota services from the two stores the objects wrote, and
// the oracle is the committed entries themselves, measured with the ledger's own encoder.
// edge: Effect has no synchronous SQLite handle for the object stores
import { DatabaseSync } from "node:sqlite";
import { Machine } from "@demlik/tea/effect";
import { describe, expect, it } from "@effect/vitest";
import { checklist } from "@kampus/checklist";
import { counter } from "@kampus/counter";
import { nodeExecution, type Descriptor } from "@kampus/libfabrika";
import { programBox } from "@kampus/libfabrika/box";
import { encodedBytes } from "@kampus/libfabrika/ledger/Log";
import { accountingEntries } from "@kampus/libfabrika/ledger/RefereeSql";
import { acked, Start } from "@kampus/libfabrika/processes/Process";
import { Quotas } from "@kampus/libfabrika/processes/Quotas";
import * as QuotasSql from "@kampus/libfabrika/processes/QuotasSql";
import * as Audit from "@kampus/libfabrika/runtime/Audit";
import { hands } from "@kampus/libfabrika/runtime/Hands";
import * as QuotaRunnerTest from "@kampus/libfabrika/runtime/QuotaRunnerTest";
import { send } from "@kampus/libfabrika/runtime/Send";
import { nodeSql } from "@kampus/libfabrika/sqlite";
import { Command } from "@kampus/libfabrika/tasks/Task";
import { targetStream } from "@kampus/libfabrika/tasks/Tasks";
import * as SshsigTest from "@kampus/libfabrika/transport/Sshsig.test-support";
import type { ProcessBinding, ProjectBinding } from "@kampus/libfabrika/workers/bindings";
import {
  commitReply,
  configureProcess,
  processDescriptor,
  processRuntime,
  ProcessService,
  ProjectService,
  signingReply,
} from "@kampus/libfabrika/workers/runtime";
import { runsFor, Stub } from "@kampus/vitest";
import { ByteSize, Clock, Effect, Match, Option, Predicate, Schema, String as Str, Record as Rec } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { programs } from "virtual:fabrika-built";
import { vi } from "vitest";
import * as RecordWireTest from "./record-wire.test-support.ts";
import { projectRuntime, type Env } from "./runtime.ts";

// SAFETY: the program table starts empty, and world() writes only `built(...)` rows into it, each a
// `{ hash, source }` pair.
const table = vi.hoisted(() => ({ programs: {} as Record<string, { hash: string; source: string }> }));

vi.mock("./table.ts", () => table);

// Only the platform base class is fake. The box methods run the real programBox.
vi.mock("cloudflare:workers", () => ({ WorkerEntrypoint: class {} }));

vi.mock("virtual:fabrika-built", () => ({ ...table, assets: {} }));

type ProjectCalls = (typeof ProjectService)["Service"];

type ProcessCalls = (typeof ProcessService)["Service"];

type Limits = QuotaRunnerTest.Limits;

const PROJECT = "quota-laws";

const PERSON = "person_01m6v5270hf3c8x2q7w9z4k5mn";

const SENT = "2026-11-13T04:00:00.000Z";

const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";

const URL = "http://127.0.0.1:18787";

const NAMES = ["alpha:1", "alpha:2", "beta:1"] as const;

const PROGRAMS = ["quota/alpha", "quota/beta"] as const;

// Where the brain records how far each name's reader has read its inbox. An ack is the brain's own
// record, so no account pays for one.
const ACKS: ReadonlyArray<string> = NAMES.map(acked);

const programFor = (name: string) => (Str.startsWith("alpha:")(name) ? "quota/alpha" : "quota/beta");

const required = <A>(value: A | undefined): A => Option.getOrThrow(Option.fromUndefinedOr(value));

const live = TestClock.withLive;

type FixtureClock = {
  readonly advanceTo: (at: number) => Effect.Effect<void>;
};

// The object RPC runtimes use the live clock outside TestClock. Fake only Date so their timers still run.
const fixtureClock = Effect.acquireRelease(
  Effect.sync((): FixtureClock => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(SENT) });

    return {
      advanceTo: (at) =>
        Effect.sync(() => {
          vi.setSystemTime(at);
        }),
    };
  }),
  () => Effect.sync(() => vi.useRealTimers()),
);

// One program under two identities. It counts `inc`, throws on `throw`, on `tell` mails an `inc`
// to another registered name, and on `ask` asks the hands for a task; `told` and `failed` record
// the answers its Cmds got.
const Model = Schema.Struct({
  count: Schema.Int,
  told: Schema.Int,
  failed: Schema.Array(Schema.String),
  text: Schema.String,
});

const Msg = Schema.TaggedUnion({
  inc: { text: Schema.optionalKey(Schema.String), parent: Schema.optionalKey(Schema.String) },
  throw: { parent: Schema.optionalKey(Schema.String) },
  tell: { to: Schema.NonEmptyString, parent: Schema.optionalKey(Schema.String) },
  ask: { parent: Schema.optionalKey(Schema.String) },
});

const worker = (name: string) => ({
  name,
  machine: Machine.make({
    model: Model,
    msg: Msg,
    cmds: [send, hands],
    init: (saved) => [saved ?? { count: 0, told: 0, failed: [], text: "" }, []],
    update: {
      inc: (s, m) => [{ ...s, count: s.count + 1, text: m.text ?? s.text }, []],
      throw: () => {
        throw new TypeError("quota wiring fixture");
      },
      tell: (s, m) => [s, [send({ to: m.to, m: Msg.cases.inc.make({}) })]],
      ask: (s) => [s, [hands({ command: Command.cases.git_version.make({}) })]],
      send_ok: (s) => [{ ...s, told: s.told + 1 }, []],
      send_err: (s, m) => [{ ...s, failed: [...s.failed, m.error._tag] }, []],
      hands_ok: (s) => [s, []],
      hands_err: (s, m) => [{ ...s, failed: [...s.failed, m.error._tag] }, []],
    },
  }),
  state: { v: 1, schema: Model, upgrades: [] },
  msg: Msg,
  view: { data: Model, select: (s: typeof Model.Type) => s },
  refuse: () => null,
  inputs: {
    inc: { _tag: "write", schema: Msg, description: "Count", personOnly: false },
    throw: { _tag: "write", schema: Msg, description: "Fail", personOnly: false },
    tell: { _tag: "write", schema: Msg, description: "Mail another name", personOnly: false },
    ask: { _tag: "write", schema: Msg, description: "Ask the hands", personOnly: false },
  },
  outputs: {},
  writes: {},
  wake: () => null,
});

const View = Schema.Struct({ view: Model });

/** A built program's table row: its hash is the SHA-256 of its source, as the builder's is. */
const built = (source: string) =>
  Effect.runPromise(
    Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, new TextEncoder().encode(source))).pipe(
      Effect.map((hash) => ({ hash, source })),
      Effect.provide(Digest.layerWebCrypto),
    ),
  );

const counterCode = await built("counter");

const checklistCode = await built("checklist");

const tezgahCode = await built("tezgah");

const alphaCode = await built("alpha");

const betaCode = await built("beta");

/** A recovery allowance as the recovery setting's value holds it once decoded. */
const allowance = (limits: Limits["recovery"]["project"]) => ({
  writes: limits.writes,
  bytes: ByteSize.bytes(limits.bytes),
  message: { writes: limits.message.writes, bytes: ByteSize.bytes(limits.message.bytes) },
});

/** The limits as the three quota settings' values, which the start's settings snapshot carries. */
const declared = (limits: Limits) => ({
  writes: limits.writes,
  storage: ByteSize.bytes(limits.storage),
  recovery: { project: allowance(limits.recovery.project), process: allowance(limits.recovery.process) },
});

/** Row counts of every table, so a law can say "nothing was saved" without naming a table. */
const counts = (db: DatabaseSync) =>
  Rec.fromEntries(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map(({ name }) => [
        String(name),
        db.prepare(`SELECT count(*) AS n FROM "${Str.replaceAll('"', '""')(String(name))}"`).get()?.n,
      ]),
  );

type Store = {
  readonly db: DatabaseSync;
  readonly ctx: DurableObjectState;
  readonly values: Map<string, unknown>;
  alarm: number | null;
};

/** The two fields of a saved descriptor a store is found by, each as loose as the old read. */
const Saved = Schema.Struct({ name: Schema.optionalKey(Schema.Unknown), id: Schema.optionalKey(Schema.Unknown) });

/** The descriptor a store's Process saved, decoded once, or undefined where it saved none. */
const saved = (store: Store) =>
  Option.getOrUndefined(Schema.decodeUnknownOption(Saved)(store.values.get("descriptor")));

/** The member a name picks on a service, own or inherited, as the platform's RPC reaches it. */
const picked = (service: object, method: string): unknown =>
  Predicate.hasProperty(service, method) ? service[method] : undefined;

/** The platform's storage handles over one SQLite database. The alarm is a saved time, fired by `settle`. */
const storage = (db: DatabaseSync, alarm: (at: number | null) => void) => {
  const sql = nodeSql(db);
  const values = new Map<string, unknown>();

  return {
    values,
    sql: {
      exec: sql.exec,
      get databaseSize() {
        return sql.size();
      },
    },
    transactionSync: sql.transaction,
    get: async (key: string) => values.get(key),
    put: async (key: string, value: unknown) => {
      values.set(key, value);
    },
    delete: async (key: string) => values.delete(key),
    sync: async () => {},
    setAlarm: async (at: number) => alarm(at),
    deleteAlarm: async () => alarm(null),
  };
};

// The assembled instance. The Project and each Process run their real services; a platform restart
// (`reopen`) ends every runtime and keeps every store and saved alarm.
const world = Effect.fnUntraced(function* (limits: Limits, clock?: FixtureClock) {
  table.programs["fabrika/counter"] = counterCode;
  // The boot list's later entries, the checklist and the founder's tezgah, so the table holds them too.
  table.programs["fabrika/checklist"] = checklistCode;
  table.programs["fabrika/tezgah"] = tezgahCode;
  table.programs["quota/alpha"] = alphaCode;
  table.programs["quota/beta"] = betaCode;
  const key = yield* SshsigTest.identity;
  // A hands key the person named, which never connects: a hands Cmd's task stays waiting.
  const handsKey = yield* SshsigTest.identity;

  const db = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(":memory:")),
    (held) => Effect.sync(() => held.close()),
  );

  const loopbacks = { IsolateTail: () => ({ fetch: async () => new Response() }) };

  // SAFETY: cloudflare/runtime.ts's Project reads `id.name`, the `storage` handles and, for the tail,
  // `exports.IsolateTail`, all supplied here; the WebSocket members are read only by the Connection
  // object, which this file never builds, and workerd's own state class cannot be made in Node.
  const ctx = {
    id: { name: PROJECT },
    storage: storage(db, () => {}),
    exports: loopbacks,
  } as unknown as DurableObjectState;

  const stores = new Map<string, Store>();
  const runtimes = new Map<Store, ReturnType<typeof processRuntime>>();

  const from = {
    by: key.fingerprint,
    for: PERSON,
    sentAt: SENT,
    seen: 0,
    parent: null,
    traceId: TRACE,
    build: "quota-laws",
  };

  const everyone = Rec.fromEntries(NAMES.map((name) => [name, NAMES.filter((other) => other !== name)]));
  // SAFETY: `undefined` is a member of the union, so the cast only widens the declared type, and
  // each read below goes through required(), which refuses the value while boot has not set it.
  let projectHeld = undefined as ReturnType<typeof projectRuntime> | undefined;

  // What the Project class hands off: one service call on the object's runtime.
  const project = <A, E>(use: (p: ProjectCalls) => Effect.Effect<A, E>) =>
    Effect.flatMap(required(projectHeld).contextEffect, (services) =>
      ProjectService.use(use).pipe(Effect.provideContext(services)),
    );

  // What the Process class hands off, with the descriptor calls on its own handles.
  const process = <A, E>(store: Store, use: (p: ProcessCalls) => Effect.Effect<A, E>) =>
    Effect.flatMap(required(runtimes.get(store)).contextEffect, (services) =>
      ProcessService.use(use).pipe(Effect.provideContext(services)),
    );

  /** The start's whole input, as `INSTANCE` carries it, with these limits under its own start id. */
  const instance = (values: Limits, start?: string) =>
    RecordWireTest.settingsFixture({
      name: PROJECT,
      person: PERSON,
      founder: key.line,
      window: key.raw,
      port: 18787,
      build: "quota-laws",
      ...(start === undefined ? {} : { start }),
      mail: { grants: everyone },
      limits: { recordBytes: 1_000_000_000 },
      values: { ...declared(values), handsTarget: handsKey.fingerprint },
    }).pipe(Effect.map((input) => JSON.stringify(input)));

  // The start's input the platform hands the next boot; a widen replaces it, and `env` reads it.
  let instanceInput = yield* instance(limits);

  // SAFETY: the runtime reaches each Durable Object namespace only through `getByName` and the
  // loader through `get`, which these doubles answer; DurableObjectNamespace is workerd's abstract
  // class with RPC brand types, which no plain Node object can carry.
  const env = {
    get INSTANCE() {
      return instanceInput;
    },
    // Every Project RPC a Process makes reaches the real service, with the two typed replies the class adds.
    PROJECT: {
      getByName: () =>
        Stub.make<ProjectBinding>(
          (method) =>
            (...args: ReadonlyArray<unknown>) =>
              Effect.runPromise(
                project((p) => {
                  const member = picked(p, method);
                  const work = Predicate.isFunction(member) ? Reflect.apply(member, p, args) : member;

                  return Match.value(method).pipe(
                    Match.when("sign", () => signingReply(work)),
                    Match.when("commit", () => commitReply(work)),
                    Match.orElse(() => work),
                  );
                }),
              ),
          {
            // A Process records its start on the Project's own small runtime, beside its service.
            settingsStart: (input: Parameters<ReturnType<typeof projectRuntime>["settingsStart"]>[0]) =>
              Effect.runPromise(required(projectHeld).settingsStart(input)),
            settingsRead: (start: string) => Effect.runPromise(required(projectHeld).settingsRead(start)),
          },
        ),
    },
    PROCESS: {
      getByName: (name: string) => {
        const [, storageKey] = Schema.decodeSync(Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])))(
          name,
        );

        let store = stores.get(storageKey);

        if (store === undefined) {
          const processDb = new DatabaseSync(":memory:");

          const handles = storage(processDb, (at) => {
            made.alarm = at;
          });

          // SAFETY: a Process runtime reads its object's `id.name`, its `storage` (SQL, values, alarm)
          // and the IsolateTail loopback in `exports`; this object holds those three and nothing else
          // a Process touches.
          const processCtx = { id: { name }, storage: handles, exports: loopbacks } as unknown as DurableObjectState;
          const made: Store = { db: processDb, ctx: processCtx, values: handles.values, alarm: null };
          stores.set(storageKey, made);
          runtimes.set(made, processRuntime(processCtx, env, programs));
          store = made;
        }

        const current = store;

        return Stub.make<ProcessBinding>(
          (method) =>
            (...args: ReadonlyArray<unknown>) =>
              Effect.runPromise(
                Match.value(method).pipe(
                  Match.when("configure", () =>
                    configureProcess(
                      current.ctx,
                      // SAFETY: the Project's deliver in cloudflare/runtime.ts sends
                      // `configure(descriptor, drain)` through ProcessClient, whose binding types
                      // that first argument as a Descriptor; this stub hands it on unchanged.
                      args[0] as Descriptor,
                      required(runtimes.get(current)),
                      args[1] === true,
                    ),
                  ),
                  Match.when("descriptor", () => processDescriptor(current.ctx)),
                  Match.orElse(() =>
                    process(current, (p): Effect.Effect<unknown, unknown> => {
                      const member = picked(p, method);

                      return Predicate.isFunction(member) ? Reflect.apply(member, p, args) : Effect.void;
                    }),
                  ),
                ),
              ),
        );
      },
    },
    CONNECTION: {
      getByName: () => ({ ring: async () => {}, notify: async () => {}, probe: async () => 42 }),
    },
    RECORD: { getByName: () => ({ write: async () => ({ _tag: "written" }) }) },
    MEASUREMENTS: {},
    LOADER: {
      get: (id: string) => ({
        getEntrypoint: () => {
          const alpha = Str.startsWith(`${alphaCode.hash}/`)(id);

          if (alpha || Str.startsWith(`${betaCode.hash}/`)(id)) {
            // The real box around the fixture program.
            const Box = programBox(
              worker(alpha ? "quota/alpha" : "quota/beta"),
              alpha ? alphaCode.hash : betaCode.hash,
            );

            const box: InstanceType<typeof Box> = Reflect.construct(Box, []);

            return {
              describe: () => box.describe(),
              init: (saved: unknown) => box.init(saved),
              step: (model: unknown, msg: unknown) => box.step(model, msg),
              fresh: (model: unknown, msg: unknown) => box.fresh(model, msg),
              update: (model: unknown, msg: unknown) => box.update(model, msg),
              audit: (msg: unknown) => box.audit(msg),
              fold: (model: unknown, msg: unknown) => box.fold(model, msg),
              upgrade: (saved: unknown) => box.upgrade(saved),
              reply: (cmd: unknown, outcome: unknown) => box.reply(cmd, outcome),
              check: (kind: string, event: unknown) => box.check(kind, event),
              admit: (msg: unknown) => box.admit(msg),
            };
          }

          if (Str.startsWith(`${checklistCode.hash}/`)(id)) {
            const Box = programBox(checklist, checklistCode.hash);

            return Reflect.construct(Box, []);
          }

          // The app's own bootstrap, `fabrika/counter`, and the founder's tezgah, which no law here drives.
          const execution = nodeExecution(counter);

          return {
            describe: async () => ({
              name: counter.name,
              v: 1,
              writes: {},
              inputs: {
                inc: { write: true, personOnly: false },
                dec: { write: true, personOnly: false },
                reset: { write: true, personOnly: false },
              },
              cmds: [],
            }),
            init: (saved: unknown) => Effect.runPromise(execution.init(saved)),
            step: (model: unknown, msg: unknown) => Effect.runPromise(execution.step(model, msg)),
            fresh: (model: unknown, msg: unknown) => Effect.runPromise(execution.fresh(model, msg)),
            update: (model: unknown, msg: unknown) => Effect.runPromise(execution.update(model, msg)),
            audit: (msg: unknown) =>
              Effect.runPromise(
                execution.audit(msg).pipe(
                  Effect.match({
                    onSuccess: (value) => Audit.Answer.cases.ok.make({ value }),
                    onFailure: Audit.failure,
                  }),
                ),
              ),
            fold: (model: unknown, msg: unknown) => Effect.runPromise(execution.fold(model, msg)),
            upgrade: (saved: unknown) => Effect.runPromise(execution.upgrade(saved)),
            reply: (cmd: unknown, outcome: unknown) => Effect.runPromise(execution.reply(cmd, outcome)),
            check: (kind: string, event: unknown) => Effect.runPromise(execution.check(kind, event)),
            admit: (msg: unknown) => Effect.runPromise(execution.admit(msg)),
          };
        },
      }),
    },
  } as unknown as Env;

  const boot = Effect.sync(() => {
    projectHeld = projectRuntime(ctx, env);

    for (const store of stores.values()) {
      runtimes.set(store, processRuntime(store.ctx, env, programs));
    }
  });

  const halt = Effect.gen(function* () {
    for (const runtime of runtimes.values()) {
      yield* runtime.disposeEffect;
    }

    yield* required(projectHeld).disposeEffect;
  });

  yield* Effect.acquireRelease(boot, () =>
    Effect.andThen(
      halt,
      Effect.sync(() => {
        for (const store of stores.values()) {
          store.db.close();
        }
      }),
    ),
  );
  yield* project((p) => p.info);

  // The law's own lookup of a name's process runs with tracing off, so it writes no span rows
  // itself: a count of the Project's rows then holds only what the instance wrote.
  const pid = Effect.fnUntraced(function* (name: string) {
    const info = yield* project((p) => p.info).pipe(Effect.withTracerEnabled(false));

    return required(info.find((row) => row.name === name)).process;
  });

  /** The store of a registered name, found by the descriptor its Process saved. */
  const storeFor = Effect.fnUntraced(function* (name: string) {
    const current = yield* pid(name);
    const named = [...stores.values()].filter((store) => saved(store)?.name === name);

    return required(named.find((store) => saved(store)?.id === current) ?? named[0]);
  });

  for (const name of NAMES) {
    const program = programFor(name);
    yield* project((p) =>
      p.start(
        Start.cases.first.make({
          id: `start:${name}`,
          name,
          code: { program, hash: required(table.programs[program]).hash },
        }),
        from,
      ),
    );
  }

  const client = yield* project((p) => p.connect());
  const nonce = yield* project((p) => p.challenge(client));
  const tab = "quota-laws";
  const signed = yield* key.proof(`fabrika-hello\n${URL}\n${tab}\n${nonce}`);
  expect(
    yield* project((p) =>
      p.initialize(
        client,
        {
          versions: [1],
          has: ["seal"],
          ping: "30s",
          key: key.raw,
          tab,
          nonce,
          platform: "headless",
          os: "linux",
          sentAt: SENT,
          signed,
        },
        { url: URL, tab, name: key.fingerprint },
      ),
    ),
  ).toMatchObject({ _tag: "online" });

  const journal = Effect.fnUntraced(function* (name: string) {
    const { db } = yield* storeFor(name);

    return yield* Schema.decodeUnknownEffect(Schema.String)(
      db.prepare("SELECT value FROM process_recovery WHERE name=?").get(name)?.value,
    );
  });

  const view = Effect.fnUntraced(function* (name: string) {
    const store = yield* storeFor(name);

    return (yield* Schema.decodeUnknownEffect(View)(yield* process(store, (p) => p.open("audit")))).view;
  });

  /** Fires each saved alarm that is due, as the platform would, until `done` holds and none is saved. */
  const settle = Effect.fnUntraced(function* (done: Effect.Effect<boolean, unknown>) {
    for (let n = 0; n < 2_000; n++) {
      let now = yield* live(Clock.currentTimeMillis);

      if (clock !== undefined) {
        let nextAlarm: number | null = null;

        for (const { alarm } of stores.values()) {
          if (alarm !== null && (nextAlarm === null || alarm < nextAlarm)) {
            nextAlarm = alarm;
          }
        }

        if (nextAlarm !== null && nextAlarm > now) {
          yield* clock.advanceTo(nextAlarm);
          now = yield* live(Clock.currentTimeMillis);
        }
      }

      for (const store of stores.values()) {
        if (store.alarm !== null && store.alarm <= now) {
          store.alarm = null;
          const fired = yield* Effect.exit(process(store, (p) => p.alarm()));

          // workerd runs a failed alarm handler again; so does this stand-in.
          if (fired._tag === "Failure" && store.alarm === null) {
            store.alarm = now + 100;
          }
        }
      }

      const quiet = [...stores.values()].every((store) => store.alarm === null);
      const reached = yield* Effect.exit(done);

      if (quiet && reached._tag === "Success" && reached.value) {
        return;
      }

      yield* live(Effect.sleep("5 millis"));
    }

    return yield* Effect.die("the instance did not settle");
  });

  const sql = nodeSql(db);
  const quotas = QuotasSql.layer(sql, { brain: `brain:${PROJECT}`, limits });

  /** Every account in both stores. A read of an installed account adds no row to either store. */
  const accounts = Effect.gen(function* () {
    const found = yield* Effect.forEach(
      NAMES,
      (name) => Effect.map(storeFor(name), (store) => [name, store] as const),
      {
        concurrency: 1,
      },
    );

    const rows = { project: counts(db), process: found.map(([, store]) => counts(store.db)) };

    const program = yield* Effect.forEach(
      PROGRAMS,
      (id) =>
        Effect.map(
          Quotas.use((q) => q.program(id)),
          (use) => [id, use] as const,
        ),
      { concurrency: 1 },
    ).pipe(Effect.provide(quotas), live);

    const recovery = yield* Effect.forEach(
      NAMES,
      (name) =>
        Effect.map(
          Quotas.use((q) => q.recovery(name)),
          (use) => [name, use] as const,
        ),
      { concurrency: 1 },
    ).pipe(Effect.provide(quotas), live);

    const local = yield* Effect.forEach(
      found,
      ([name, store]) =>
        Effect.map(
          QuotasSql.accounting(nodeSql(store.db), { name, limits: limits.recovery.process }).status,
          (use) => [name, use] as const,
        ),
      { concurrency: 1 },
    ).pipe(live);

    expect(
      { project: counts(db), process: found.map(([, store]) => counts(store.db)) },
      "the live assembly installs accounting in both stores; a read never creates it",
    ).toEqual(rows);

    return {
      program: Rec.fromEntries(program),
      recovery: Rec.fromEntries(recovery),
      local: Rec.fromEntries(local),
    };
  });

  return {
    pid,
    view,
    journal,
    settle,
    handsKey: handsKey.fingerprint,
    accounts,
    rows: Effect.gen(function* () {
      const found = yield* Effect.forEach(NAMES, storeFor, { concurrency: 1 });

      return { project: counts(db), process: found.map((store) => counts(store.db)) };
    }),
    /**
     * The committed entries after `rev` that an account pays for: all but the door's own record
     * (0153) and the brain's own acks, which `acks` reads.
     */
    entries: (rev: number) =>
      Effect.sync(() =>
        accountingEntries(sql).filter(
          (entry) =>
            entry.rev > rev &&
            entry.stream !== "gateway" &&
            !Str.startsWith("gateway/")(entry.stream) &&
            !ACKS.includes(entry.stream),
        ),
      ),
    /** The names whose reader's ack the brain recorded after `rev`, in the order it recorded them. */
    acks: (rev: number) =>
      Effect.sync(() =>
        accountingEntries(sql)
          .filter((entry) => entry.rev > rev && ACKS.includes(entry.stream))
          .map((entry) => required(NAMES.find((name) => acked(name) === entry.stream))),
      ),
    head: Effect.sync(() => accountingEntries(sql).at(-1)?.rev ?? 0),
    /** One input through the door, to the name's live process. */
    input: Effect.fnUntraced(function* (name: string, id: string, m: Schema.Json) {
      const to = yield* pid(name);

      // `letter` is the door's own key for the message id (0547 keeps saved and wire names).
      return yield* project((p) => p.route(client, "process.send", { pid: to, letter: id, m, sentAt: SENT, seen: 0 }));
    }),
    reopen: Effect.gen(function* () {
      yield* halt;
      yield* boot;
      yield* project((p) => p.info);
    }),
    /** A platform restart into a new start whose program storage wall is the decided ceiling. */
    widen: Effect.gen(function* () {
      yield* halt;
      instanceInput = yield* instance({ ...limits, storage: 1_000_000_000 }, "quota-laws-widened");
      yield* boot;
      yield* project((p) => p.info);
    }),
  };
});

const Cell = Schema.Struct({
  pick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  amount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  reopen: Schema.Boolean,
});

const Tape = Schema.Array(Cell).check(Schema.isMinLength(3), Schema.isMaxLength(10));

// Keep generated charge tapes short for CI; the pinned tape reaches 10 cells.
const Narrow = Schema.Array(Cell).check(Schema.isMinLength(3), Schema.isMaxLength(4));

const WIDE_TAPE = Array.from({ length: 10 }, (_, i) => ({ pick: i, amount: (i * 37) % 251, reopen: i % 2 === 0 }));

// The two Q12 property laws took 14.3 and 17.4 s of CI's 60 s limit at 40 runs, so each runs as 2 laws of 20 runs (3 fast each) with their own seeds.
const PARTS = [1, 2] as const;

const half = (part: number) => ({ arbitrary: { seed: 119120 + part, runs: runsFor({ fast: 3, full: 20 }) } });

const accepted = { _tag: "ok", result: { _tag: "accepted" } };

const refused = { _tag: "refused", reason: "quota" };

const none = { writes: 0, bytes: 0 };

const cost = (entries: ReadonlyArray<Parameters<typeof encodedBytes>[0]>) => ({
  writes: entries.length,
  bytes: entries.reduce((n, entry) => n + encodedBytes(entry), 0),
});

describe("P34c live wiring, both object stores", { concurrent: false }, () => {
  const charged = (tape: typeof Tape.Type) =>
    Effect.scoped(
      Effect.gen(function* () {
        const clock = yield* fixtureClock;
        const w = yield* world(QuotaRunnerTest.defaults, clock);
        const counted = new Map<string, number>(NAMES.map((name) => [name, 0]));
        const told = new Map<string, number>(NAMES.map((name) => [name, 0]));
        const crashes = new Map<string, number>(NAMES.map((name) => [name, 0]));

        for (const name of NAMES) {
          expect(yield* w.view(name)).toMatchObject({ count: 0 });
        }

        for (const [n, c] of tape.entries()) {
          const name = required(NAMES[c.pick % NAMES.length]);
          const program = programFor(name);
          const other = required(PROGRAMS.find((id) => id !== program));
          // A name is crashed at most twice, so the supervisor's own restart limit is never the subject.
          const moves = ["inc", "tell", "ask", ...(required(crashes.get(name)) < 2 ? ["throw"] : [])];
          const move = required(moves[c.amount % moves.length]);
          const before = yield* w.accounts;
          const head = yield* w.head;

          if (move === "throw") {
            const old = yield* w.pid(name);
            yield* Effect.exit(w.input(name, `throw:${n}`, Msg.cases.throw.make({})));
            crashes.set(name, required(crashes.get(name)) + 1);
            yield* w.settle(Effect.map(w.pid(name), (current) => current !== old));
            const after = yield* w.accounts;
            const fresh = cost(yield* w.entries(head));
            expect(fresh.writes).toBeGreaterThan(0);
            // A throwing input never reaches the inbox, so no reader acks it, and the brain pays
            // for the recovery.
            expect(yield* w.acks(head)).toEqual([]);
            expect(after.program).toEqual(before.program);
            const paid = required(after.recovery[name]).total;
            const owed = required(before.recovery[name]).total;
            expect({ writes: paid.writes - owed.writes, bytes: paid.bytes - owed.bytes }).toEqual(fresh);
            expect(required(after.local[name]).recovery.total.writes).toBeGreaterThan(
              required(before.local[name]).recovery.total.writes,
            );

            for (const bystander of NAMES.filter((registered) => registered !== name)) {
              expect(after.recovery[bystander]).toEqual(before.recovery[bystander]);
              expect(after.local[bystander]).toEqual(before.local[bystander]);
            }
          } else {
            const peer = required(NAMES.filter((registered) => registered !== name)[c.amount % 2]);
            const stepped = move === "tell" ? [name, peer] : [name];

            const m = Match.value(move).pipe(
              Match.when("tell", () => Msg.cases.tell.make({ to: peer })),
              Match.when("ask", () => Msg.cases.ask.make({})),
              Match.orElse(() => Msg.cases.inc.make({ text: Str.repeat(c.amount % 64)("é😀") })),
            );

            expect(yield* w.input(name, `${move}:${n}`, m)).toMatchObject(accepted);

            if (move === "tell") {
              told.set(name, required(told.get(name)) + 1);
              counted.set(peer, required(counted.get(peer)) + 1);
            } else if (move === "inc") {
              counted.set(name, required(counted.get(name)) + 1);
            }

            yield* w.settle(
              Effect.gen(function* () {
                const sender = yield* w.view(name);
                const receiver = yield* w.view(peer);

                // A hands Cmd is done here once its task request points the hands key at it.
                const requested =
                  move !== "ask" || (yield* w.entries(head)).some((entry) => entry.stream === targetStream(w.handsKey));

                return (
                  requested &&
                  sender.told === required(told.get(name)) &&
                  sender.count === required(counted.get(name)) &&
                  receiver.count === required(counted.get(peer))
                );
              }),
            );
            const after = yield* w.accounts;
            const fresh = cost(yield* w.entries(head));
            // Each reader that stepped a message acked it, and the ack moves no account: the
            // program's charge below is the other entries alone, and every other account is as
            // it was. Plant: answer the runner's ack through a manager that speaks as the
            // reader's process, so the ack is charged as the program's own write.
            expect(new Set(yield* w.acks(head))).toEqual(new Set(stepped));
            // The message, its step, a Send's receipt, the mailed message and its step, the answer
            // message and its step, a hands task's request and its pointer for the hands key: all
            // of it is the work of the program that took the input.
            const paid = required(after.program[program]);
            const owed = required(before.program[program]);
            expect({ writes: paid.writes - owed.writes, bytes: paid.bytes - owed.bytes }).toEqual(fresh);
            expect(paid.ahead).toEqual(none);
            expect(after.program[other]).toEqual(before.program[other]);
            // Ordinary work never spends reserved room, in either store.
            expect(after.recovery).toEqual(before.recovery);

            for (const registered of NAMES) {
              const local = required(after.local[registered]);
              const old = required(before.local[registered]);
              expect(local.recovery).toEqual(old.recovery);
              expect(local.fault).toBeNull();

              if (stepped.includes(registered)) {
                expect(local.program.writes).toBeGreaterThan(old.program.writes);
              } else {
                expect(local).toEqual(old);
              }
            }
          }

          if (c.reopen) {
            const saved = yield* w.accounts;
            yield* w.reopen;
            expect(yield* w.accounts).toEqual(saved);
          }
        }
      }),
    );

  for (const part of PARTS) {
    it.effect.prop(
      "Q12 every entry a live call commits is charged to the account of its cause, and each step to its name's own store" +
        ` (part ${part} of ${PARTS.length})`,
      { tape: Narrow },
      ({ tape }) => charged(tape),
      half(part),
    );
  }

  it.effect("pinned: Q12 charges a tape of 10 cells", () => charged(WIDE_TAPE));

  it.effect("pinned: Q12 idle open at the reset boundary charges one write and no bytes", () =>
    Effect.gen(function* () {
      const clock = yield* fixtureClock;
      const w = yield* world(QuotaRunnerTest.defaults, clock);
      const name = "alpha:2";
      const start = Date.parse(SENT);
      const decodeJournal = Schema.decodeUnknownEffect(
        Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
      );

      yield* w.view(name);
      const before = yield* w.accounts;
      const text = yield* w.journal(name);
      const journal = yield* decodeJournal(text);
      expect(journal).toMatchObject({ healthyAt: start, journal: { _tag: "idle" } });

      yield* clock.advanceTo(start + 4_999);
      yield* w.view(name);
      expect(yield* w.journal(name), "saved journal before reset").toBe(text);
      expect(yield* w.accounts).toEqual(before);

      const boundary = start + 5_000;
      yield* clock.advanceTo(boundary);
      yield* w.view(name);
      const updated = yield* w.journal(name);
      expect(yield* decodeJournal(updated), "saved journal at reset").toEqual({ ...journal, healthyAt: boundary });
      const encoder = new TextEncoder();
      expect(encoder.encode(updated).length).toBe(encoder.encode(text).length);

      const local = required(before.local[name]);
      expect(yield* w.accounts).toEqual({
        ...before,
        local: {
          ...before.local,
          [name]: { ...local, program: { ...local.program, writes: local.program.writes + 1 } },
        },
      });
    }),
  );

  for (const part of PARTS) {
    it.effect.prop(
      "Q12 at the exact cap the door gives the typed quota answer and saves nothing, while the other program stays writable" +
        ` (part ${part} of ${PARTS.length})`,
      { tape: Tape },
      ({ tape }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const first = required(tape[0]);
            const resource = first.pick % 2 === 0 ? "writes" : "storage";
            // An input counts 2 writes, so an odd cap also meets "one write short". A bare input and its
            // step take about 900 bytes in the canonical encoding, so the storage caps hold a few.
            const cap = resource === "writes" ? 2 + (first.amount % 8) : 4_000 + (first.amount % 8) * 2_000;

            const limits = {
              ...QuotaRunnerTest.defaults,
              ...(resource === "writes" ? { writes: cap } : { storage: cap }),
            };

            const w = yield* world(limits);
            const counted = new Map<string, number>(NAMES.map((name) => [name, 0]));
            let refusals = 0;
            let admitted = 0;

            const one = Effect.fnUntraced(function* (name: string, id: string, text: string) {
              const program = programFor(name);
              const before = yield* w.accounts;
              const rows = yield* w.rows;
              const head = yield* w.head;
              const used = required(before.program[program]);
              const reply = yield* w.input(name, id, Msg.cases.inc.make({ text }));

              if (Schema.is(Schema.Struct({ _tag: Schema.Literal("refused") }))(reply)) {
                // The typed answer, before an envelope, a binding, a reply or a local step is saved.
                expect(reply).toMatchObject(refused);
                expect(yield* w.rows).toEqual(rows);
                expect(yield* w.accounts).toEqual(before);
                expect(yield* w.view(name)).toMatchObject({ count: required(counted.get(name)) });
                refusals++;

                if (resource === "writes") {
                  // Refused only when the message and its step do not both fit.
                  expect(used.writes + 2).toBeGreaterThan(cap);
                }

                return false;
              }

              expect(reply).toMatchObject(accepted);
              counted.set(name, required(counted.get(name)) + 1);
              admitted++;
              yield* w.settle(Effect.map(w.view(name), (view) => view.count === required(counted.get(name))));
              const after = yield* w.accounts;
              const paid = required(after.program[program]);
              const fresh = cost(yield* w.entries(head));
              // The reader's ack is written at the cap too, and it is no part of the charge.
              expect(yield* w.acks(head)).toEqual([name]);
              expect({ writes: paid.writes - used.writes, bytes: paid.bytes - used.bytes }).toEqual(fresh);
              expect(paid.ahead).toEqual(none);
              // The write that reaches the cap is admitted; nothing passes it.
              expect(resource === "writes" ? paid.writes : paid.bytes).toBeLessThanOrEqual(cap);

              if (resource === "storage") {
                // A message bigger than the room left is never admitted.
                expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(cap - used.bytes);
              }

              return true;
            });

            // With room for it, the first bare input is admitted: the wall is not shut from the start.
            expect(yield* one("alpha:1", "first", "")).toBe(true);

            if (resource === "storage") {
              // The write that reaches the cap is admitted, so the door must try a message where it
              // will land. Aim one, with its step, at the room left, a drawn few bytes short, under an
              // id as long as the first's, so only its text adds bytes to what the first pair cost.
              const pair = (ids: ReadonlyArray<string>) =>
                Effect.map(w.entries(0), (entries) => cost(entries.filter((e) => ids.includes(e.id))).bytes);

              const bare = yield* pair(["first", "step:first"]);
              const left = cap - required((yield* w.accounts).program["quota/alpha"]).bytes;
              const text = Str.repeat(Math.max(0, left - bare - (Math.floor(first.amount / 8) % 12)))("a");

              if (!(yield* one("alpha:1", "aimed", text))) {
                // A refusal is true only if the message did not fit: with the wall moved away the same
                // message lands, and its committed charge, the message and its step, passes that room.
                yield* w.widen;
                expect(yield* w.input("alpha:1", "aimed", Msg.cases.inc.make({ text }))).toMatchObject(accepted);
                yield* w.settle(Effect.map(w.view("alpha:1"), (view) => view.count === 2));
                expect(yield* pair(["aimed", "step:aimed"])).toBeGreaterThan(left);

                return;
              }
            }

            for (const [n, c] of tape.entries()) {
              const name = required(NAMES[c.pick % 2]);
              const text = resource === "storage" ? Str.repeat(c.amount)("é😀") : "";
              yield* one(name, `fill:${n}`, text);

              if (c.reopen) {
                const saved = yield* w.accounts;
                yield* w.reopen;
                expect(yield* w.accounts).toEqual(saved);
              }
            }

            // Drive to the wall: the refusal must occur, and it repeats without a new row.
            for (let n = 0; n < 12 && refusals < 2; n++) {
              yield* one("alpha:2", `wall:${n}`, resource === "storage" ? Str.repeat(cap)("😀") : "");
            }

            expect(refusals).toBeGreaterThanOrEqual(2);
            expect(admitted).toBeGreaterThan(0);
            // The other program has its own room in the same Project.
            expect(yield* one("beta:1", "other-program", "")).toBe(true);
          }),
        ),
      half(part),
    );
  }
});
