// Watch and Brief again, with the one line each that the shared suite reads differently from the builder. Everything
// else is the builder's text. `conformance` runs the builder's own programs first, and these second, so that a
// difference of reading does not hide a defect of the model.
import { DateTime, Effect, Schema } from "effect";
import { ClusterSchema, Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { inProcess, state } from "../../contenders/cluster/kernel.ts";
import { matched, repeated, unmatched } from "../../contenders/cluster/programs/brief.ts";
import { Found, Note } from "../../contenders/cluster/programs/notes.ts";
import { Change, changed, Host, Scanned, scanned, Tick } from "../../contenders/cluster/programs/watch.ts";

const key = Schema.String;

const told = state("told", { schema: Schema.Record(Schema.String, Schema.String), defaultValue: () => ({}) });
const every = state("every", { schema: Schema.Int, defaultValue: () => 0 });
export const Watch = Entity.make("Watch", [
  Rpc.make("scan", { payload: { key }, success: Scanned, primaryKey: (p) => p.key }),
  Rpc.make("start", { payload: { key, everyMillis: Schema.Int }, primaryKey: (p) => p.key }),
  Rpc.make("tick", { payload: Tick }),
])
  .annotateRpcs(ClusterSchema.Persisted, true)
  .annotateRpcs(ClusterSchema.WithTransaction, true);
export const WatchLive = Watch.toLayer(
  Effect.gen(function* () {
    const folder = (yield* Entity.CurrentAddress).entityId;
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
        const before = yield* told.get;
        yield* Effect.forEach(now.filter((c) => before[c.path] !== c.change), changed.say, { discard: true });
        // The builder keeps only the last scan. This keeps the last change told for every path ever told.
        yield* told.set({ ...before, ...Object.fromEntries(now.map((c) => [c.path, c.change])) });
        yield* next(payload.n + 1, yield* every.get);
      }),
    });
  }),
).pipe(inProcess);

const notes = state("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
const last = state("told", {
  schema: Schema.Record(Schema.String, Schema.Struct({ change: Schema.String, noteIds: Schema.Array(Schema.Int) })),
  defaultValue: () => ({}),
});
export const Brief = Entity.make("Brief", [
  Rpc.make("heard", { payload: { key, ...Found.fields }, primaryKey: (p) => p.key }),
  Rpc.make("changed", { payload: { key, ...Change.fields }, success: Schema.String, primaryKey: (p) => p.key }),
])
  .annotateRpcs(ClusterSchema.Persisted, true)
  .annotateRpcs(ClusterSchema.WithTransaction, true);
export const BriefLive = Brief.toLayer(
  Brief.of({
    // The builder keeps whatever `found` it hears, a search's short list too. A connection has no place for a filter.
    heard: ({ payload }) => (payload.text === "" ? notes.set(payload.notes) : Effect.void),
    changed: Effect.fnUntraced(function* ({ payload }) {
      const change = { path: payload.path, change: payload.change };
      const about = (yield* notes.get).filter((n) => n.text.includes(payload.path));
      const noteIds = about.map((n) => n.id);
      const all = yield* last.get;
      const old = all[payload.path];
      if (old !== undefined && old.change === payload.change && old.noteIds.join() === noteIds.join()) {
        yield* repeated.say(change);
        return "repeated";
      }
      yield* last.set({ ...all, [payload.path]: { change: payload.change, noteIds } });
      if (about.length === 0) {
        yield* unmatched.say(change);
        return "unmatched";
      }
      yield* matched.say({ ...change, notes: about });
      return "matched";
    }),
  }),
).pipe(inProcess);
