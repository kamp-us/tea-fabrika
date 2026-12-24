// One whole world in one child process, driven over IPC, so that every kill in this folder is a real SIGKILL.
// It uses the prototype's public surface only: `connect`, `connections`, `layer`, `state`, `inProcess`.
import { Cause, Effect, Exit, Layer, ManagedRuntime, Schema } from "effect";
import { ClusterSchema, Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { DateTime } from "effect";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { join } from "node:path";
import { connect, connections, inProcess, layer, state } from "../../../contenders/cluster/kernel.ts";
import * as builderBrief from "../../../contenders/cluster/programs/brief.ts";
import { archived, found, Found, Note, Notes, NotesLive, saved } from "../../../contenders/cluster/programs/notes.ts";
import * as builderWatch from "../../../contenders/cluster/programs/watch.ts";
import { Change, changed, Host, scanned, Scanned, Tick } from "../../../contenders/cluster/programs/watch.ts";
import * as mine from "../programs.ts";

// ---- every call of node:sqlite is a storage call, BEGIN and COMMIT included
let armed = Number.POSITIVE_INFINITY;
let calls = 0;
const all = StatementSync.prototype.all;
const patch = (proto: any, name: string) => {
  const original = proto[name];
  proto[name] = function (...args: Array<any>) {
    calls++;
    if (--armed <= 0) process.kill(process.pid, "SIGKILL");
    return original.apply(this, args);
  };
};
patch(DatabaseSync.prototype, "exec");
for (const name of ["run", "all", "get", "iterate"]) patch(StatementSync.prototype, name);

// ---- the record of what was said: every event of a process is connected to a Log entity of the same id
const key = Schema.String;
const lines = state("lines", { schema: Schema.Array(Schema.Struct({ tag: Schema.String, data: Schema.Any })), defaultValue: () => [] });
const logged = <const T extends string, F extends Schema.Struct.Fields>(tag: T, fields: F) =>
  Rpc.make(tag, { payload: { key, ...fields }, primaryKey: (p: any) => p.key });
const Path = { ...Change.fields };
const Log = Entity.make("Log", [
  logged("saved", Note.fields), logged("found", Found.fields), logged("archived", Note.fields),
  logged("missing", { id: Schema.Int }), logged("scanned", Scanned.fields), logged("changed", Path),
  logged("matched", builderBrief.Matched.fields), logged("unmatched", Path), logged("repeated", Path),
])
  .annotateRpcs(ClusterSchema.Persisted, true)
  .annotateRpcs(ClusterSchema.WithTransaction, true);
const keep = (tag: string) => ({ payload }: { readonly payload: any }) => {
  const { key: _, ...data } = payload;
  return Effect.asVoid(lines.update((l) => [...l, { tag, data }]));
};
const LogLive = Log.toLayer(
  Log.of({
    saved: keep("saved"), found: keep("found"), archived: keep("archived"), missing: keep("missing"),
    scanned: keep("scanned"), changed: keep("changed"), matched: keep("matched"), unmatched: keep("unmatched"),
    repeated: keep("repeated"),
  } as any),
).pipe(inProcess) as Layer.Layer<never, never, any>;

// ---- the host is asked over IPC
let asked = 0;
const waiting = new Map<number, (changes: ReadonlyArray<typeof Change.Type>) => void>();
const HostLive = Layer.succeed(Host, {
  changes: () => Effect.promise(() => new Promise<ReadonlyArray<typeof Change.Type>>((resolve) => {
    waiting.set(++asked, resolve);
    process.send!({ host: asked });
  })),
});

let runtime: ManagedRuntime.ManagedRuntime<any, any>;
let look: DatabaseSync;
let programs: { readonly Watch: typeof mine.Watch; readonly Brief: typeof mine.Brief };

const start = async (dir: string, which: "builder" | "suite") => {
  const { Watch, WatchLive } = which === "builder" ? (builderWatch as any as typeof mine) : mine;
  const { Brief, BriefLive } = which === "builder" ? (builderBrief as any as typeof mine) : mine;
  programs = { Watch, Brief };
  const log = (from: any, id: string, events: ReadonlyArray<any>) =>
    events.map((e) => connect({ from: [from, id], event: e, to: [Log as any, id], input: e.name } as any));
  const wiring = connections(
    connect({ from: [Notes, "notes-a"], event: found, to: [Brief, "brief"], input: "heard" }),
    connect({ from: [Watch, "watch"], event: changed, to: [Brief, "brief"], input: "changed" }),
    ...log(Notes, "notes-a", [saved, found, archived]),
    ...log(Notes, "notes-b", [saved, found, archived]),
    ...log(Watch, "watch", [scanned, changed]),
    ...log(Brief, "brief", [builderBrief.matched, builderBrief.unmatched, builderBrief.repeated]),
  );
  const filename = join(dir, "kalfa.sqlite");
  runtime = ManagedRuntime.make(
    Layer.mergeAll(NotesLive, WatchLive, BriefLive, LogLive).pipe(
      Layer.provide(wiring),
      Layer.provide(HostLive),
      Layer.provideMerge(layer({ filename, shardingConfig: { entityMessagePollInterval: "50 millis" } })),
    ) as unknown as Layer.Layer<any, any>,
  );
  // One round of "every so often" is a tick. `start` sets a period no test reaches, so that only `poll` ticks.
  await runtime.runPromise(Effect.gen(function* () {
    yield* (yield* Watch.client)("watch").start({ key: "start", everyMillis: 1_000_000_000 });
  }) as Effect.Effect<void>);
  look = new DatabaseSync(filename, { readOnly: true });
  look.exec("PRAGMA busy_timeout = 2000");
};

const read = (sql: string, ...args: Array<any>): Array<any> => all.apply(look.prepare(sql), args as any);

const send = (to: string, input: { id: string; tag: string; data: any }) =>
  Effect.gen(function* () {
    const { id: k, tag, data } = input;
    if (to === "watch") {
      const watch = (yield* programs.Watch.client)("watch");
      if (tag === "scan") yield* watch.scan({ key: k });
      // Each poll gets a number of its own, far from the numbers the program's own next ticks take.
      else yield* watch.tick(new Tick({ n: 1000 * (Number(k.replace(/\D/g, "")) + 1), at: DateTime.makeUnsafe(0) }));
    } else if (to === "brief") {
      yield* ((yield* programs.Brief.client)("brief") as any)[tag]({ key: k, ...data });
    } else {
      const notes = (yield* Notes.client)(to) as any;
      const exit = yield* Effect.exit(notes[tag]({ key: k, ...data }) as Effect.Effect<unknown, { _tag: string }>);
      if (Exit.isFailure(exit)) {
        const error = Cause.squash(exit.cause) as { _tag?: string };
        // `missing` is a typed failure here and never an event, so nothing can be connected to it. The adapter
        // writes it to the log itself, in a second step, under the input's id.
        if (error._tag === "Missing") yield* ((yield* Log.client)(to) as any).missing({ key: k, id: data.id });
        else if (error._tag !== "NothingToUndo" && error._tag !== "NothingToRedo") return yield* Effect.failCause(exit.cause);
      }
    }
  });

const settle = async () => {
  for (;;) {
    const [{ n }] = read(
      "SELECT count(*) AS n FROM cluster_messages WHERE kind = 0 AND processed = 0 AND (deliver_at IS NULL OR deliver_at <= ?)",
      Date.now(),
    ) as [{ n: number }];
    if (n === 0) return;
    await new Promise((r) => setTimeout(r, 3));
  }
};

const handle = async (m: any): Promise<unknown> => {
  switch (m.do) {
    case "start": return start(m.dir, m.programs);
    case "send": return runtime.runPromise(send(m.to, m.input) as Effect.Effect<void>);
    case "settle": return settle();
    case "said": {
      // The runner's own polling also makes storage calls. Once the suite has seen this copy alive the kill is off,
      // or it could fire between that look and the suite's own disarm.
      armed = Number.POSITIVE_INFINITY;
      const row = read("SELECT CAST(value AS TEXT) AS value FROM kalfa_state WHERE id = ?", `Log/${m.of}/lines`)[0];
      return row === undefined ? [] : JSON.parse(row.value);
    }
    case "arm": armed = m.n ?? Number.POSITIVE_INFINITY; return calls;
  }
};
process.on("message", (m: any) => {
  if (m.answer !== undefined) {
    waiting.get(m.answer)?.(m.changes);
    waiting.delete(m.answer);
    return;
  }
  handle(m).then(
    (ok) => process.send!({ id: m.id, ok: ok ?? null }),
    (error) => process.send!({ id: m.id, error: String(error?.stack ?? error) }),
  );
});
process.on("disconnect", () => process.exit(0));

