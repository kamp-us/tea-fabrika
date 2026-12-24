import { Effect, Schema } from "effect";
import { ClusterSchema, Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { event, inProcess, state } from "../kernel.ts";
import { Found, Note } from "./notes.ts";
import { Change } from "./watch.ts";

const notes = state("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
const Told = Schema.Struct({ change: Schema.String, noteIds: Schema.Array(Schema.Int) });
const told = state("told", { schema: Schema.Record(Schema.String, Told), defaultValue: () => ({}) });

export const Matched = Schema.Struct({ ...Change.fields, notes: Schema.Array(Note) });
export const matched = event("matched", Matched);
export const unmatched = event("unmatched", Change);
export const repeated = event("repeated", Change);

const key = Schema.String;
export const Brief = Entity.make("Brief", [
  Rpc.make("heard", { payload: { key, ...Found.fields }, primaryKey: (p) => p.key }),
  Rpc.make("changed", { payload: { key, ...Change.fields }, success: Schema.String, primaryKey: (p) => p.key }),
])
  .annotateRpcs(ClusterSchema.Persisted, true)
  .annotateRpcs(ClusterSchema.WithTransaction, true);

export const BriefLive = Brief.toLayer(
  Brief.of({
    heard: ({ payload }) => notes.set(payload.notes),
    changed: Effect.fnUntraced(function* ({ payload }) {
      const change = { path: payload.path, change: payload.change };
      const about = (yield* notes.get).filter((n) => n.text.includes(payload.path));
      const noteIds = about.map((n) => n.id);
      const all = yield* told.get;
      const last = all[payload.path];
      if (last !== undefined && last.change === payload.change && last.noteIds.join() === noteIds.join()) {
        yield* repeated.say(change);
        return "repeated";
      }
      yield* told.set({ ...all, [payload.path]: { change: payload.change, noteIds } });
      if (about.length === 0) {
        yield* unmatched.say(change);
        return "unmatched";
      }
      yield* matched.say({ ...change, notes: about });
      return "matched";
    }),
  }),
).pipe(inProcess);
