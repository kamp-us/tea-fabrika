// The test app: Notes, a Sink that keeps what it hears, and one connection between them.
import { Effect, Layer, Schema } from "effect";
import { ClusterSchema, Entity, type ShardingConfig } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { SqlClient } from "effect/sql";
import { connect, connections, inProcess, layer, state } from "../kernel.ts";
import { Note, Notes, NotesLive, saved } from "../programs/notes.ts";

const heard = state("heard", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const Heard = Rpc.make("heard", { payload: { key: Schema.String, ...Note.fields }, primaryKey: (p) => p.key });
export const Sink = Entity.make("Sink", [Heard])
  .annotateRpcs(ClusterSchema.Persisted, true)
  .annotateRpcs(ClusterSchema.WithTransaction, true);
export const SinkLive = Sink.toLayer(
  Sink.of({ heard: ({ payload }) => Effect.asVoid(heard.update((all) => [...all, payload.text])) }),
).pipe(inProcess);

export const savedToSink = connect({ from: [Notes, "mine"], event: saved, to: [Sink, "sink"], input: "heard" });
export const wiring = connections(savedToSink);

export const app = (filename: string, shardingConfig?: Partial<ShardingConfig.ShardingConfig["Service"]>) =>
  Layer.mergeAll(NotesLive, SinkLive).pipe(
    Layer.provide(wiring),
    Layer.provideMerge(layer({ filename, shardingConfig: { entityMessagePollInterval: "100 millis", ...shardingConfig } })),
  );

/** Reads a stored state straight from the table, without sending the process a message. */
export const peek = (key: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ value: string }>`SELECT CAST(value AS TEXT) AS value FROM kalfa_state WHERE id = ${key}`;
    return rows[0] === undefined ? undefined : JSON.parse(rows[0].value);
  }).pipe(Effect.orDie);
