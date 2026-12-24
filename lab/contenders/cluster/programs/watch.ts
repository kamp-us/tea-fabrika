import { Context, DateTime, Effect, PrimaryKey, Schema } from "effect";
import { ClusterSchema, DeliverAt, Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { event, inProcess, state } from "../kernel.ts";

export const Change = Schema.Struct({ path: Schema.String, change: Schema.String });
export const Scanned = Schema.Struct({ changes: Schema.Array(Change) });

/** What Watch needs from its host. The lab gives a test one. It is never the real Git. */
export class Host extends Context.Service<
  Host,
  { readonly changes: (folder: string) => Effect.Effect<ReadonlyArray<typeof Change.Type>> }
>()("lab/cluster/Host") {}

const told = state("told", { schema: Schema.Array(Change), defaultValue: () => [] });
const every = state("every", { schema: Schema.Int, defaultValue: () => 0 }); // milliseconds, 0 is "not running"

export const scanned = event("scanned", Scanned);
export const changed = event("changed", Change);

// The timer is a message to itself that upstream delivers at a time (`DeliverAt`). `n` is its key: one tick per n.
export class Tick extends Schema.Class<Tick>("Watch/Tick")({ n: Schema.Int, at: Schema.DateTimeUtc }) {
  [PrimaryKey.symbol]() {
    return String(this.n);
  }
  [DeliverAt.symbol]() {
    return this.at;
  }
}

const key = Schema.String;
export const Watch = Entity.make("Watch", [
  Rpc.make("scan", { payload: { key }, success: Scanned, primaryKey: (p) => p.key }),
  Rpc.make("start", { payload: { key, everyMillis: Schema.Int }, primaryKey: (p) => p.key }),
  Rpc.make("tick", { payload: Tick }),
])
  .annotateRpcs(ClusterSchema.Persisted, true)
  .annotateRpcs(ClusterSchema.WithTransaction, true);

export const WatchLive = Watch.toLayer(
  Effect.gen(function* () {
    const folder = (yield* Entity.CurrentAddress).entityId; // the process id is the folder it watches
    const self = (yield* Watch.client)(folder);
    const host = yield* Host;
    const next = Effect.fnUntraced(function* (n: number, millis: number) {
      const at = DateTime.add(yield* DateTime.now, { milliseconds: millis });
      yield* Effect.orDie(self.tick(new Tick({ n, at }), { discard: true }));
    });
    return Watch.of({
      scan: Effect.fnUntraced(function* () {
        const result = { changes: yield* host.changes(folder) };
        yield* scanned.say(result);
        return result;
      }),
      start: Effect.fnUntraced(function* ({ payload }) {
        if ((yield* every.get) === 0) yield* next(1, 0);
        yield* every.set(payload.everyMillis);
      }),
      tick: Effect.fnUntraced(function* ({ payload }) {
        const now = yield* host.changes(folder);
        const before = new Set((yield* told.get).map((c) => `${c.path}\n${c.change}`));
        yield* Effect.forEach(now.filter((c) => !before.has(`${c.path}\n${c.change}`)), changed.say, { discard: true });
        yield* told.set(now);
        yield* next(payload.n + 1, yield* every.get);
      }),
    });
  }),
).pipe(inProcess);
