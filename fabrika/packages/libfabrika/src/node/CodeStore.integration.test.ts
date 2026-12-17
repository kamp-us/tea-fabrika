// P15 slice 1, fabrika/. Runs runtime's CodeStore laws on a real SQLite file (0062). Each walk gets a
// fresh temporary folder; each open is a new connection to the same file, closed with its scope.
import { NodeServices } from "@effect/platform-node";
import * as TestDatabase from "@kampus/vitest/TestDatabase";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";

import { nodeSql } from "../ledger/NodeSqlite.ts";
import * as CodeStoreTest from "../runtime/CodeStoreTest.ts";
import type { Sql } from "../Sql.ts";

/** One connection to a database file, closed with its scope. */
const connection = (file: string): Effect.Effect<Sql, never, Scope.Scope> =>
  TestDatabase.make(file).pipe(Effect.map(nodeSql));

/** A fresh folder; each run of the result opens its database again. */
const database = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "p15-code-" });

  return path.join(folder, "code.sqlite");
}).pipe(Effect.map(connection), Effect.provide(NodeServices.layer), Effect.orDie);

CodeStoreTest.suite(database);
