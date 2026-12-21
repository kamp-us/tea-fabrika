import type * as cf from "@cloudflare/workers-types";
import { EntryId, RemoteLedger, Revision, Unreachable } from "@kalfa/ledger";
import { ParkedWaits, serve, Waker, type Calls } from "@kalfa/ledger/cloudflare";
import * as Memory from "@kalfa/ledger/memory";
import { Effect, Option, Redacted, Schema, Stream } from "effect";

import { Process, Program, State } from "../index.ts";
import { ProcessLedger } from "../ledger.ts";
import { RegisteredRunnerObject, startHosted } from "./index.ts";
import { between, check, pick } from "./Runner.test-support.ts";

export const draws = {
  n: between(1, 9999),
  seed: between(0, 999),
  batch: between(2, 5),
  prefix: pick(["", "runner/team/"]),
  order: pick([true, false]),
};
export const depth = check(8);

const unexpected = (): never => {
  throw new Error("unexpected platform call");
};
const storageOf = (name: string) => {
  const rows = new Map<string, string>();
  let alarm: number | null = null;
  const cut = {
    live: false,
    crash: false,
    badList: 0,
    temporaryList: 0,
    pending: false,
    outage: false,
  };
  const kv: cf.SyncKvStorage = {
    get(key) {
      const value = rows.get(key);
      return value === undefined ? undefined : JSON.parse(value);
    },
    list({ prefix = "" } = {}) {
      if (cut.outage || --cut.temporaryList === 0) throw new Error("temporary KV outage");
      if (--cut.badList === 0) return [["hosted/broken", {}] as const];
      return [...rows]
        .filter(([k]) => k.startsWith(prefix))
        .map(([key, v]) => [key, JSON.parse(v)] as const);
    },
    put(key, value) {
      if (cut.pending && Schema.is(Schema.Struct({ pending: Schema.JsonObject }))(value))
        throw new Error("cut before pending output");
      if (cut.crash && Schema.is(Schema.Struct({ crash: Schema.JsonObject }))(value))
        throw new Error("before staging");
      if (cut.live && Schema.is(Schema.Struct({ _tag: Schema.Literal("live") }))(value))
        throw new Error("cut before live");
      rows.set(key, JSON.stringify(value));
    },
    delete(key) {
      return rows.delete(key);
    },
  };
  // Only the object name, synchronous KV and the alarm survive eviction.
  const state: cf.DurableObjectState = {
    id: { name, equals: unexpected },
    waitUntil: unexpected,
    get exports() {
      return unexpected();
    },
    props: {},
    get facets() {
      return unexpected();
    },
    blockConcurrencyWhile: unexpected,
    acceptWebSocket: unexpected,
    getWebSockets: unexpected,
    setWebSocketAutoResponse: unexpected,
    getWebSocketAutoResponse: unexpected,
    getWebSocketAutoResponseTimestamp: unexpected,
    setHibernatableWebSocketEventTimeout: unexpected,
    getHibernatableWebSocketEventTimeout: unexpected,
    getTags: unexpected,
    abort: unexpected,
    storage: {
      get: unexpected,
      put: unexpected,
      delete: unexpected,
      list: unexpected,
      deleteAll: unexpected,
      transaction: unexpected,
      transactionSync: unexpected,
      sync: unexpected,
      get sql() {
        return unexpected();
      },
      getCurrentBookmark: unexpected,
      getBookmarkForTime: unexpected,
      onNextSessionRestoreBookmark: unexpected,
      kv,
      getAlarm: async () => alarm,
      setAlarm: async (at) => {
        alarm = Number(at);
      },
      deleteAlarm: async () => {
        alarm = null;
      },
    },
  };
  return { cut, rows, state, alarm: () => alarm };
};

export const started = (answer: typeof Process.StartAnswer.Type) => {
  if (answer._tag !== "started" || !answer.id) throw new Error("expected a registered start");
  return { id: answer.id, pid: answer.pid };
};

export const project = Effect.fnUntraced(function* (
  draw: {
    n: number;
    seed: number;
    batch: number;
    prefix: string;
    order: boolean;
  },
  refuse = false,
  supplied?: RemoteLedger["Service"],
) {
  const ledger = supplied ?? (yield* RemoteLedger.pipe(Effect.provide(Memory.layer())));
  const name = Process.Name.make(draw.prefix + "t" + draw.n);
  const place = Process.Place.make("machine:" + draw.seed);
  const room = "room" + draw.n;
  const version = draw.n.toString(16).padStart(64, "0");
  const selection = "pack/" + room + "/counter";
  const calls: string[] = [];
  const steps: unknown[] = [];
  const total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });
  const counter = (mark: string) =>
    Program.make("counter", { args: Schema.Struct({ seed: Schema.Int }) }).pipe(
      Program.inputs(Schema.Int, function* (message) {
        const step = yield* Program.Step;
        steps.push({
          id: step.id,
          metadata: step.metadata,
          message,
          recipient: yield* ProcessLedger.Recipient,
        });
        yield* total.update((sum) => sum + message);
        if (message === 0) yield* Process.finish;
      }),
      Program.init(({ args }) =>
        Effect.gen(function* () {
          calls.push(mark);
          if (refuse) return yield* Effect.fail("no");
          yield* total.set(args.seed);
        }),
      ),
      Program.outputs(Schema.Int, function* () {
        return yield* total;
      }),
    );
  const program = counter("init");
  const installed = { program, version, selection };
  const spec = { ...installed, name, room, request: "run" + draw.n, args: { seed: draw.seed } };
  const stream = "processes/" + name;
  const inbox = "inbox/" + name;
  const read = (s: string) => Stream.runCollect(ledger.read(s, Revision.make(0)));
  const facts = read(stream);
  const outputs = Effect.map(read("outputs/" + name), (entries) => entries.map((e) => e.body));
  const fact = (body: Schema.Json & { readonly _tag: string }) =>
    ledger.append(stream, EntryId.make(crypto.randomUUID()), { type: body._tag, body });
  const issuer = Process.Id.make(crypto.randomUUID());
  const mail = (id: string, local: string, message = draw.n, target = name) =>
    ledger.append("inbox/" + target, EntryId.make(local), {
      type: "addressed",
      metadata: { source: local },
      body: {
        to: { name: target, id, room, computer: place },
        send: { issuer, local },
        senders: ["guest"],
        message,
      },
    });
  const parked = new Map<string, string>();
  const rpc = yield* serve.pipe(
    Effect.provideService(RemoteLedger, ledger),
    Effect.provideService(ParkedWaits, {
      wait: (reader, s, after) =>
        Effect.gen(function* () {
          const last = yield* ledger
            .read(s, after)
            .pipe(Stream.runLast, Effect.catchTag("EmptyTypes", Effect.die));
          if (Option.isSome(last)) return { _tag: "Ready", revision: last.value.revision } as const;
          parked.set(s, reader);
          return { _tag: "Parked" } as const;
        }),
    }),
  );
  const faults = {
    close: false,
    before: "",
    after: "",
    offline: false,
    conflicts: 0,
    bad: "",
    dispatch: false,
    lost: false,
  };
  const writes: Parameters<Calls["append"]>[0][] = [];
  const boundary: Calls = {
    ...rpc,
    read: async (call) => {
      if (faults.offline) throw new Error("offline");
      if (faults.bad && call.stream.startsWith(faults.bad + "/"))
        return new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode("bad\n"));
            c.close();
          },
        });
      return rpc.read(call);
    },
    append: async (call) => {
      writes.push(call);
      if (call.type === faults.bad) return {};
      if (call.type === "shown" && faults.bad === "refusal")
        return rpc.append({ ...call, expectedRevision: 99 });
      if (call.type === "exited" && faults.conflicts > 0) {
        faults.conflicts--;
        await Effect.runPromise(fact({ _tag: "owed", pid: "stale" }));
      }
      if (faults.before === call.type) throw new Error("cut before");
      if (faults.close && call.type === "started") {
        faults.close = false;
        const closing = {
          _tag: "closing",
          process: name,
          id: Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ id: Process.Id })))(
            call.body,
          ).id,
        };
        await Effect.runPromise(fact(closing));
      }
      const reply = await rpc.append(call);
      if (faults.after === call.type) {
        faults.offline = true;
        throw new Error("cut after");
      }
      return reply;
    },
  };
  const stores = new Map<string, ReturnType<typeof storageOf>>();
  const storage = (id: string) => {
    const found = stores.get(id) ?? storageOf(id);
    stores.set(id, found);
    return found;
  };
  const build = (
    id: string,
    programs: readonly (typeof installed)[] = [installed],
    computer = place,
  ) => {
    const Runner = RegisteredRunnerObject({
      programs,
      place: computer,
      settings: { batch: draw.batch },
      ledger: () => ({ namespace: { getByName: () => boundary }, name: "project" }),
    });
    return new Runner(storage(id).state, {});
  };
  const objects = new Map<string, ReturnType<typeof build>>();
  const lookups: string[] = [];
  const history: string[] = [];
  const current = (id: string) => {
    const object = objects.get(id) ?? build(id);
    objects.set(id, object);
    return object;
  };
  const runners = {
    getByName: (id: string) => {
      lookups.push(id);
      history.push("lookup:" + id);
      if (faults.dispatch) throw new Error("no object");
      const object = current(id);
      return {
        start: async (ref: Parameters<typeof object.start>[0]) => {
          const result = await object.start(ref);
          if (faults.lost) throw new Error("lost reply");
          return result;
        },
        woken: (call: unknown) => object.woken(call),
      };
    },
  };
  const writer = RemoteLedger.of({
    ...ledger,
    append: (s, key, entry, options) =>
      ledger.append(s, key, entry, options).pipe(
        Effect.tap(() => Effect.sync(() => history.push(entry.type + ":" + key))),
        Effect.flatMap((placed) =>
          faults.after === "starting" && entry.type === "starting"
            ? Effect.fail(new Unreachable({ cause: Redacted.make("lost claim") }))
            : Effect.succeed(placed),
        ),
      ),
  });
  const launch = (next = spec) =>
    startHosted({ place, runners }, next).pipe(Effect.provideService(RemoteLedger, writer));
  const waker = yield* Waker.Waker.pipe(
    Effect.provide(
      Waker.layer((reader, call) => Effect.tryPromise(() => runners.getByName(reader).woken(call))),
    ),
  );
  const hint = (s = inbox) =>
    Effect.suspend(() =>
      waker.wake({ reader: parked.get(s) ?? "missing", stream: s, revision: Revision.make(1) }),
    );
  const sleep = () => objects.clear();
  const alarm = (id: string) => Effect.promise(async () => current(id).alarm());
  const row = (id: string) =>
    Schema.decodeUnknownSync(Schema.JsonObject)(storage(id).state.storage.kv.get("hosted/" + name));
  return {
    name,
    place,
    room,
    version,
    installed,
    program,
    counter,
    spec,
    calls,
    steps,
    inbox,
    read,
    facts,
    outputs,
    fact,
    mail,
    parked,
    writes,
    boundary,
    faults,
    storage,
    build,
    lookups,
    history,
    runners,
    writer,
    launch,
    hint,
    sleep,
    alarm,
    row,
  };
});
