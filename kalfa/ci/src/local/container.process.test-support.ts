// A build host over real containers, in a process of its own that can be killed at any moment. Node runs this file directly, outside Vitest.
import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { Duration, Effect, Layer, Record, Schema } from "effect";

import * as Local from "./index.ts";
import { Commands } from "./Store.ts";

/** What the process is told, as one argument. */
export const Told = Schema.fromJsonString(
  Schema.Struct({
    builds: Schema.String,
    gitDirectory: Schema.String,
    tool: Schema.String,
    image: Schema.String,
    commands: Commands,
  }),
);

if (import.meta.main) {
  const { builds, commands, ...where } = Schema.decodeUnknownSync(Told)(process.argv[2]);
  const runner = Local.containerRunner({
    ...where,
    builds,
    size: "1G",
    cpus: 1,
    memory: "256M",
    processes: 1024,
    tmp: "16M",
    stopWait: Duration.seconds(10),
  });
  await Effect.runPromise(
    Local.serve({
      database: fromNodeSqlite(new DatabaseSync(builds, { timeout: 5_000 })),
      poll: Duration.millis(500),
      retry: Duration.seconds(1),
      commands: new Map(Record.toEntries(commands)),
      logBytes: 10_000,
      logWait: Duration.seconds(1),
    }).pipe(Effect.provide(runner.pipe(Layer.provide(NodeServices.layer)))),
  );
}
