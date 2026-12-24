// Small helpers for the in-process probes: a world on a file, a raw look at the file, and the runtime's own log lines.
import { Effect, Layer, Logger } from "effect";
import type { ShardingConfig } from "effect/cluster";
import { mkdtempSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Connection, connections, layer } from "../../contenders/cluster/kernel.ts";

export const file = () => join(mkdtempSync(join(tmpdir(), "redteam-cluster-")), "kalfa.sqlite");

/** What the runtime logged at warning level or above, as text. A user of the app would have only this to go on. */
export const logs: Array<string> = [];
const capture = Logger.layer([
  Logger.make((o) => {
    if (["Warn", "Error", "Fatal"].includes(o.logLevel)) logs.push(`${o.logLevel} ${[o.message].flat().join(" ")} ${String(o.cause)}`);
  }),
]);

type Config = Partial<ShardingConfig.ShardingConfig["Service"]>;
/** The builder's own `layer`, with programs and wiring on top. */
export const world = (filename: string, programs: ReadonlyArray<Layer.Layer<never, never, any>>, options?: {
  readonly wires?: ReadonlyArray<Connection>;
  readonly config?: Config;
  readonly extra?: Layer.Layer<never, never, any>;
}) =>
  Layer.mergeAll(Layer.empty, ...programs, options?.extra ?? Layer.empty).pipe(
    Layer.provide(connections(...(options?.wires ?? []))),
    Layer.provideMerge(layer({ filename, shardingConfig: { entityMessagePollInterval: "50 millis", entityTerminationTimeout: "1 seconds", ...options?.config } })),
    Layer.provide(capture),
  ) as Layer.Layer<any>;

/** One life of the app: build, run, close. */
export const life = <A, E>(app: Layer.Layer<any>, body: Effect.Effect<A, E, any>): Effect.Effect<A, E> =>
  body.pipe(Effect.provide(app)) as Effect.Effect<A, E>;

export const rows = (filename: string, sql: string, ...args: Array<any>): Array<any> => {
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    return db.prepare(sql).all(...args);
  } finally {
    db.close();
  }
};
export const stored = (filename: string, key: string): any => {
  const row = rows(filename, "SELECT CAST(value AS TEXT) AS value FROM kalfa_state WHERE id = ?", key)[0];
  return row === undefined ? undefined : JSON.parse(row.value);
};
/** Every reply on disk: which input, and the text of its stored exit. */
export const replies = (filename: string): Array<{ readonly tag: string; readonly payload: string }> =>
  rows(filename, "SELECT m.tag, r.payload FROM cluster_replies r JOIN cluster_messages m ON m.id = r.request_id ORDER BY r.rowid");
export const wait = (ms: number) => Effect.sleep(ms);
