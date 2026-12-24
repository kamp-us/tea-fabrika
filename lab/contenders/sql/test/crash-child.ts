// A real process that kills itself with SIGKILL at the Nth storage call of one step.
// Usage: node crash-child.ts <file> <N> <before|after>. Exit code 0 means the step ran with no kill (N was past the end).
import { Effect } from "effect";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { Process } from "../kernel.ts";
import { Notes } from "../programs/notes.ts";

const [filename, nth, when] = [process.argv[2]!, Number(process.argv[3]), process.argv[4]];
let armed = false;
let calls = 0;
const log: Array<string> = [];
const die = () => process.kill(process.pid, "SIGKILL");
const wrap = (proto: any, method: string) => {
  const original = proto[method];
  proto[method] = function (this: any, ...args: Array<unknown>) {
    if (!armed) return original.apply(this, args);
    calls++;
    log.push(String(this.sourceSQL ?? args[0]).replace(/\s+/g, " ").slice(0, 60));
    if (calls === nth && when === "before") die();
    const result = original.apply(this, args);
    if (calls === nth && when === "after") die();
    return result;
  };
};
wrap(StatementSync.prototype, "all");
wrap(StatementSync.prototype, "run");
wrap(StatementSync.prototype, "get");
wrap(DatabaseSync.prototype, "exec");

await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const notes = yield* Process.open(Notes, { filename });
      yield* notes.send({ id: "setup", input: "save", payload: { text: "first" } });
      armed = true;
      yield* notes.send({ id: "crash-me", input: "save", payload: { text: "second" } });
      armed = false;
    }),
  ),
);
console.log(JSON.stringify({ calls, log }));
