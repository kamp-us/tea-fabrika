// A test program whose steps are given by each test: `lab.run({ key, step })` runs `steps.get(step)` as one step.
import { Effect, Layer, Schema } from "effect";
import { ClusterSchema, Entity, type ShardingConfig } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { connect, connections, event, inProcess, layer, type Reads, state, type Writes } from "../kernel.ts";
import { Note, NotesLive } from "../programs/notes.ts";
import { savedToSink, Sink, SinkLive } from "./app.ts";

export type Step = Effect.Effect<unknown, string, Reads | Writes | Entity.CurrentAddress>;
export const steps = new Map<string, Step>();
export const wrote = event("wrote", Note);

const payload = { key: Schema.String, step: Schema.String };
const Run = Rpc.make("run", { payload, success: Schema.Unknown, error: Schema.String, primaryKey: (p) => p.key })
  .annotate(ClusterSchema.WithTransaction, true);
const RunFree = Rpc.make("runFree", { payload, success: Schema.Unknown, error: Schema.String, primaryKey: (p) => p.key });
const RunFirm = Rpc.make("runFirm", { payload, success: Schema.Unknown, error: Schema.String, primaryKey: (p) => p.key })
  .annotate(ClusterSchema.WithTransaction, true)
  .annotate(ClusterSchema.Uninterruptible, true);

export const Lab = Entity.make("Lab", [Run, RunFree, RunFirm]).annotateRpcs(ClusterSchema.Persisted, true);
export const builds: Array<Effect.Effect<void, never, Reads | Writes | Entity.CurrentAddress | import("effect/Scope").Scope | import("effect/sql").SqlClient.SqlClient>> = [];
const run = ({ payload }: { readonly payload: { readonly step: string } }) =>
  Effect.suspend(() => steps.get(payload.step) ?? Effect.fail(`no step ${payload.step}`)).pipe(Effect.map((v) => v ?? null));
export const LabLive = Lab.toLayer(
  Effect.gen(function* () {
    yield* Effect.forEach(builds, (b) => b, { discard: true }); // a library's own background fibers start here
    return Lab.of({ run, runFree: run, runFirm: run });
  }),
).pipe(inProcess);

export const labApp = (filename: string, shardingConfig?: Partial<ShardingConfig.ShardingConfig["Service"]>) =>
  Layer.mergeAll(NotesLive, SinkLive, LabLive).pipe(
    Layer.provide(
      // one `connections` per app: two of them merged would silently keep only one (seen in an early run of T6)
      connections(savedToSink, connect({ from: [Lab, "lab"], event: wrote, to: [Sink, "lab-sink"], input: "heard" })),
    ),
    Layer.provideMerge(layer({ filename, shardingConfig: { entityMessagePollInterval: "100 millis", ...shardingConfig } })),
  );
