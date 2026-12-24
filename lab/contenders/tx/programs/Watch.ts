import { Clock, Context, Duration, Effect, Schema } from "effect";
import { Cell, Process, Program } from "../kernel/index.ts";

export const Change = Schema.Struct({ path: Schema.String, change: Schema.String });
export const Scanned = Schema.TaggedStruct("scanned", { changes: Schema.Array(Change) });
export const Changed = Schema.TaggedStruct("changed", Change.fields);

/** The host capability Watch needs. Tests give it a folder that is never the real Git. */
export class Folder extends Context.Service<Folder, {
  readonly changes: Effect.Effect<ReadonlyArray<typeof Change.Type>>;
}>()("lab/tx/Watch/Folder") {}

export const every = Duration.minutes(5);

// One cell per watched path, made by key: the change last told for that path.
const told = Cell.make("watch/told", { schema: Schema.String, initial: "" });
const nextScan = Cell.make("watch/nextScan", { schema: Schema.Number, initial: 0 });

/** One step: tell each change that was not told yet, and book the next scan. No host call in here. */
const tell = (changes: ReadonlyArray<typeof Change.Type>) =>
  Effect.gen(function* () {
    for (const { path, change } of changes) {
      const cell = Cell.at(told, path);
      if ((yield* Cell.get(cell)) === change) continue;
      yield* Cell.set(cell, change);
      yield* Process.say(Changed, { path, change });
    }
    yield* Cell.set(nextScan, (yield* Clock.currentTimeMillis) + Duration.toMillis(every));
  });

export const Watch = Program.make("watch", {
  inputs: {
    // Asks the host inside the step. Simple, and the process takes no other input until the host answers.
    scan: Program.input(Schema.Struct({}), () =>
      Effect.gen(function* () {
        const changes = yield* (yield* Folder).changes;
        yield* Process.say(Scanned, { changes });
      }),
    ),
  },
  // Runs by itself: wait for the booked time, ask the host between steps, then tell in one step.
  background: (process) =>
    Effect.gen(function* () {
      const folder = yield* Folder;
      const due = yield* process.transact(Cell.get(nextScan));
      yield* Effect.sleep(Duration.millis(Math.max(0, due - (yield* Clock.currentTimeMillis))));
      const changes = yield* folder.changes;
      yield* process.transact(tell(changes));
    }).pipe(Effect.forever, Effect.orDie),
});
