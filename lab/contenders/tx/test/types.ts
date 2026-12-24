/**
 * T10. This file is checked by `tsc`, not run. Each `@ts-expect-error` is a line that must NOT compile.
 * REPORT.md quotes the errors a newcomer sees.
 */
import { Effect, Layer, Schema } from "effect";
import { type KeyValueStoreError, layerMemory } from "effect/persistence/KeyValueStore";
import { Cell, Process } from "../kernel/index.ts";
import { Notes } from "../programs/Notes.ts";
import { Folder, Watch } from "../programs/Watch.ts";

const count = Cell.make("count", { schema: Schema.Int, initial: 0 });

// 1. A cell is only reachable inside a step: outside, the requirement `Process.Current` is missing.
// @ts-expect-error Type 'Current' is not assignable to type 'never'
Effect.runPromise(Cell.get(count));

// 2. A program that needs a host capability does not open without it.
export const opened = Effect.scoped(Process.open(Watch, "w")).pipe(Effect.provide(layerMemory));
// @ts-expect-error Type 'Folder' is not assignable to type 'never'
Effect.runPromise(opened);
Effect.runPromise(opened.pipe(Effect.provide(Layer.succeed(Folder)({ changes: Effect.succeed([]) }))));

// 3. Read-only code cannot write.
const view = Cell.readonly(count);
export const reads: Effect.Effect<number, never, Process.Current> = Cell.get(view);
// @ts-expect-error Argument of type 'ReadOnly<number>' is not assignable to parameter of type 'Cell<number>'
Cell.set(view, 1);

// 4. A cell's value is typed by its schema.
// @ts-expect-error Argument of type 'string' is not assignable to parameter of type 'number'
Cell.set(count, "one");

// 5. Inputs and payloads are typed by the program.
declare const notes: Process.Process<typeof Notes>;
// @ts-expect-error Argument of type '"sav"' is not assignable
notes.send("sav", { text: "a" });
// @ts-expect-error Type 'number' is not assignable to type 'string'
notes.send("save", { text: 1 });

// 6. An event is typed by its schema.
const Done = Schema.TaggedStruct("done", { n: Schema.Int });
// @ts-expect-error Type 'string' is not assignable to type 'number'
Process.say(Done, { n: "1" });

// 7. Errors are typed: the step's own error and the store's error, nothing else.
class TooLong extends Schema.TaggedError<TooLong>()("TooLong", { max: Schema.Int }) {}
declare const anyProcess: Process.Process;
export const typed: Effect.Effect<void, TooLong | KeyValueStoreError> = anyProcess.transact(
  Effect.andThen(Cell.set(count, 1), Effect.fail(new TooLong({ max: 3 }))),
);
