// Run in a child process, so that a kill is a real kill: memory is gone, the SQLite file stays.
//   node run.ts <db file> send <n>   warm up, then send save{m2} and exit(9) just before the n-th SQLite call
//   node run.ts <db file> resume     open the file, wait, look; then send m2 again as a client would, and look
import { Effect } from "effect";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { Notes } from "../../programs/notes.ts";
import { app, peek } from "../app.ts";

const [file, mode, at] = process.argv.slice(2) as [string, "send" | "resume", string | undefined];
let armed = false;
let calls = 0;
const log: Array<string> = [];
const patch = (proto: any, name: string, sqlOf: (self: any, args: Array<any>) => string) => {
  const original = proto[name];
  proto[name] = function (...args: Array<any>) {
    if (armed) {
      calls++;
      log.push(sqlOf(this, args).replace(/\s+/g, " ").trim().slice(0, 70));
      if (calls === Number(at)) process.exit(9);
    }
    return original.apply(this, args);
  };
};
patch(DatabaseSync.prototype, "exec", (_, args) => String(args[0]));
for (const name of ["run", "all", "get", "iterate"]) patch(StatementSync.prototype, name, (self) => self.sourceSQL);

const look = Effect.all({
  notes: peek("Notes/mine/notes"),
  lastId: peek("Notes/mine/sequence/noteIds"),
  heard: peek("Sink/sink/heard"),
});

const program = Effect.gen(function* () {
  const notes = (yield* Notes.client)("mine");
  if (mode === "send") {
    yield* notes.save({ key: "m1", text: "first" });
    yield* Effect.sleep("300 millis"); // let the sink take the first event
    armed = true;
    const note = yield* notes.save({ key: "m2", text: "second" });
    yield* Effect.sleep("300 millis");
    armed = false;
    console.log(JSON.stringify({ done: true, calls, note, log }));
    return;
  }
  yield* Effect.sleep("700 millis"); // nothing is sent: the runner must find the stored message itself
  const alone = yield* look;
  const note = yield* notes.save({ key: "m2", text: "second" }); // the client tries again under the same key
  yield* Effect.sleep("400 millis");
  console.log(JSON.stringify({ alone, note, after: yield* look }));
});

Effect.runPromise(program.pipe(Effect.provide(app(file)))).then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
