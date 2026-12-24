// The whole first pack wired together, with a test host and a log that keeps what Brief says.
import { Effect, Layer, Schema } from "effect";
import { ClusterSchema, Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { connect, connections, inProcess, layer, state } from "../kernel.ts";
import { Brief, BriefLive, matched, Matched, repeated, unmatched } from "../programs/brief.ts";
import { found, Notes, NotesLive } from "../programs/notes.ts";
import { Change, changed, Host, Watch, WatchLive } from "../programs/watch.ts";

const lines = state("lines", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const add = (line: string) => Effect.asVoid(lines.update((all) => [...all, line]));
const key = Schema.String;
export const Log = Entity.make("Log", [
  Rpc.make("matched", { payload: { key, ...Matched.fields }, primaryKey: (p) => p.key }),
  Rpc.make("unmatched", { payload: { key, ...Change.fields }, primaryKey: (p) => p.key }),
  Rpc.make("repeated", { payload: { key, ...Change.fields }, primaryKey: (p) => p.key }),
])
  .annotateRpcs(ClusterSchema.Persisted, true)
  .annotateRpcs(ClusterSchema.WithTransaction, true);
const LogLive = Log.toLayer(
  Log.of({
    matched: ({ payload: p }) => add(`matched ${p.path} ${p.change} [${p.notes.map((n) => n.id).join()}]`),
    unmatched: ({ payload: p }) => add(`unmatched ${p.path} ${p.change}`),
    repeated: ({ payload: p }) => add(`repeated ${p.path} ${p.change}`),
  }),
).pipe(inProcess);

/** The test host: tests set `changes`, and read `asked` (one time stamp per call). */
export const host = { changes: [] as Array<typeof Change.Type>, asked: [] as Array<number>, slow: Effect.void as Effect.Effect<void> };
const HostTest = Layer.succeed(Host, {
  changes: () => Effect.suspend(() => {
    host.asked.push(Date.now());
    const now = [...host.changes];
    return Effect.as(host.slow, now);
  }),
});

// The connections, as a person would write them. `input` only accepts an input whose payload fits the event.
export const wiring = connections(
  connect({ from: [Notes, "mine"], event: found, to: [Brief, "brief"], input: "heard" }),
  connect({ from: [Watch, "repo"], event: changed, to: [Brief, "brief"], input: "changed" }),
  connect({ from: [Brief, "brief"], event: matched, to: [Log, "log"], input: "matched" }),
  connect({ from: [Brief, "brief"], event: unmatched, to: [Log, "log"], input: "unmatched" }),
  connect({ from: [Brief, "brief"], event: repeated, to: [Log, "log"], input: "repeated" }),
);

export const pack = (filename: string, options?: { readonly withoutBrief?: boolean }) =>
  Layer.mergeAll(NotesLive, WatchLive, LogLive, options?.withoutBrief ? Layer.empty : BriefLive).pipe(
    Layer.provide(wiring),
    Layer.provide(HostTest),
    Layer.provideMerge(layer({ filename, shardingConfig: { entityMessagePollInterval: "100 millis" } })),
  );
