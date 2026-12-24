// The whole world in one real process: opens and migrates four files, saves, undoes, scans, ticks, and delivers.
// It kills itself with SIGKILL at the nth storage call, in whatever it is doing. Run again with 0, it finishes the job.
// Usage: node world.ts <dir> <n, 0 for never> <before|after>
import { Cause, Effect, Exit, Schema } from "effect";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";

import { Cell, Connection, Process } from "../../../contenders/sql/kernel.ts";
import { Brief } from "../../../contenders/sql/programs/brief.ts";
import { Found, Notes } from "../../../contenders/sql/programs/notes.ts";
import { Changed, Folder, Watch } from "../../../contenders/sql/programs/watch.ts";

const [dir, nth, when] = [process.argv[2]!, Number(process.argv[3]), process.argv[4]];
let calls = 0;
for (const [proto, method] of [[DatabaseSync.prototype, "exec"], [DatabaseSync.prototype, "prepare"], [StatementSync.prototype, "all"], [StatementSync.prototype, "run"], [StatementSync.prototype, "get"]] as const) {
  const original = (proto as any)[method];
  (proto as any)[method] = function (this: any, ...args: Array<unknown>) {
    const now = ++calls === nth;
    if (now && when === "before") process.kill(process.pid, "SIGKILL");
    const result = original.apply(this, args);
    if (now && when === "after") process.kill(process.pid, "SIGKILL");
    return result;
  };
}
const TheWatch = Watch({ folder: "src", every: "10 hours" });
const due = Cell.make("every/watch/tick", Schema.NullOr(Schema.Number), { initial: null });
const at = (name: string) => ({ filename: join(dir, `${name}.db`) });
const exit = await Effect.runPromiseExit(
  Effect.scoped(
    Effect.gen(function* () {
      const notes = yield* Process.open(Notes, at("notes"));
      const watch = yield* Process.open(TheWatch, at("watch"));
      const brief = yield* Process.open(Brief, at("brief"));
      while ((yield* watch.query(Cell.get(due))) === null) yield* Effect.sleep(1);
      yield* notes.send({ id: "1", input: "save", payload: { text: "fix src/a.ts" } });
      yield* notes.send({ id: "2", input: "save", payload: { text: "a mistake" } });
      yield* notes.send({ id: "3", input: "undo", payload: {} });
      yield* notes.send({ id: "4", input: "find", payload: { text: "" } });
      yield* watch.send({ id: "5", input: "scan", payload: {} });
      yield* watch.settled;
      yield* watch.sendEncoded({ id: "6", input: "watch/tick", payload: JSON.stringify({ due: yield* watch.query(Cell.get(due)) }) });
      yield* watch.settled;
      yield* Connection.deliver(Connection.make({ from: Notes, event: Found, to: Brief, input: "heard" }), notes, brief);
      yield* Connection.deliver(Connection.make({ from: TheWatch, event: Changed, to: Brief, input: "changed" }), watch, brief);
    }),
  ).pipe(
    Effect.provideService(Folder, {
      changes: () => Effect.sync(() => {
        appendFileSync(join(dir, "asked"), "x");
        return [{ path: "src/a.ts", change: "modified" }, { path: "src/z.ts", change: "added" }];
      }),
    }),
  ),
);
if (Exit.isFailure(exit)) {
  console.error(Cause.pretty(exit.cause));
  process.exit(1);
}
console.log(calls);
