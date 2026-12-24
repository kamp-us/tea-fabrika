// Usage: node child.ts <file> <local|remote> <n, 0 for never> <before|after>
import * as SqliteLedger from "@kalfa/ledger/sqlite";
import { Effect } from "effect";
import { DatabaseSync, StatementSync } from "node:sqlite";

import { local, remote } from "./kernel.ts";
import { handlers } from "./notes.ts";

const [filename, how, nth] = [process.argv[2]!, process.argv[3]!, Number(process.argv[4])];
const when = process.argv[5];
let armed = false;
let calls = 0;
for (const [proto, method] of [[DatabaseSync.prototype, "exec"], [DatabaseSync.prototype, "prepare"], [StatementSync.prototype, "all"], [StatementSync.prototype, "run"], [StatementSync.prototype, "get"]] as const) {
  const original = (proto as any)[method];
  (proto as any)[method] = function (this: any, ...args: Array<unknown>) {
    const now = armed && ++calls === nth;
    if (now && when === "before") process.kill(process.pid, "SIGKILL");
    const result = original.apply(this, args);
    if (now && when === "after") process.kill(process.pid, "SIGKILL");
    return result;
  };
}
const db = new DatabaseSync(filename);
await Effect.runPromise(
  Effect.gen(function* () {
    const p = yield* how === "local" ? local("p", handlers) : remote("p", handlers);
    yield* p.send("setup", "save", { text: "first" });
    armed = true;
    yield* p.send("crash-me", "save", { text: "second" });
    armed = false;
  }).pipe(Effect.provide(SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db)))) as Effect.Effect<void, unknown>,
);
console.log(calls);
