// T10: this file is checked by `npx tsc --noEmit -p contenders/atom`. Each `@ts-expect-error` is a compile error
// a newcomer would see. If one of them stops being an error, tsc fails. The messages are quoted in REPORT.md.
import { Effect, Schema } from "effect";
import type { KeyValueStore } from "effect/persistence";
import { Atom } from "effect/reactivity";
import * as Process from "../kernel.ts";
import { active, Notes, notes } from "../programs/notes.ts";
import * as Watch from "../programs/watch.ts";

declare const notesProcess: Process.Process<typeof Notes.events, typeof Notes.inputs>;
const watch = Watch.make("docs", 1000);
declare const watchProcess: Process.Process<typeof watch.events, typeof watch.inputs>;

// 1. A missing requirement does not compile: Watch's scan needs the Host.
// @ts-expect-error Type 'Host' is not assignable to type 'never'
export const needsHost: Effect.Effect<unknown, unknown, never> = watchProcess.send("scan", {});
// With the requirement named, it compiles.
export const hasHost: Effect.Effect<unknown, unknown, Watch.Host> = watchProcess.send("scan", {});
// Opening a process needs a store and a scope, and says so.
export const opened: Effect.Effect<unknown, unknown, KeyValueStore.KeyValueStore | import("effect").Scope.Scope> = Process.open(Notes, "a");

// 2. Read-only code cannot write: a view has no `write`.
// @ts-expect-error Argument of type 'Atom<...>' is not assignable to parameter of type 'Writable<...>'
export const writeView = Atom.set(active, []);
export const writeState = Atom.set(notes, []);

// 3. Errors are typed: a handler's error shows in the step's error type, next to the kernel's own three.
class TooLong extends Schema.TaggedError<TooLong>()("TooLong", { max: Schema.Int }) {}
const strict = Process.make("strict", {
  events: Notes.events,
  inputs: {
    save: Process.input(Schema.Struct({ text: Schema.String }), ({ text }) =>
      text.length > 3 ? Effect.fail(new TooLong({ max: 3 })) : Notes.inputs.save.handler({ text }),
    ),
  },
});
declare const strictProcess: Process.Process<typeof strict.events, typeof strict.inputs>;
export const handled: Effect.Effect<unknown, Process.StepError> = strictProcess
  .send("save", { text: "long" })
  .pipe(Effect.catchTag("TooLong", (error) => Effect.succeed(error.max)));
// @ts-expect-error Type 'TooLong' is not assignable to type 'StepError'
export const unhandled: Effect.Effect<unknown, Process.StepError> = strictProcess.send("save", { text: "long" });

// 4. An input that does not exist, and a payload of the wrong shape.
// @ts-expect-error Argument of type '"sav"' is not assignable
export const wrongInput = notesProcess.send("sav", { text: "x" });
// @ts-expect-error Type 'number' is not assignable to type 'string'
export const wrongPayload = notesProcess.send("save", { text: 1 });

// 5. A connection names an event the sender has and an input the receiver has.
declare const briefProcess: Process.Process<typeof import("../programs/brief.ts").Brief.events, typeof import("../programs/brief.ts").Brief.inputs>;
export const good = Process.connect(notesProcess, "found", briefProcess, "heard");
// @ts-expect-error Argument of type '"lost"' is not assignable
export const noSuchEvent = Process.connect(notesProcess, "lost", briefProcess, "heard");

// 6. NOT caught: `say` takes any tagged value. An event the program did not declare fails when the step commits.
export const undeclared = Process.say({ _tag: "nobody-declared-this" });
// 7. NOT caught: a connection whose event shape does not fit the input. `archived` has no `notes`.
export const misfit = Process.connect(notesProcess, "archived", briefProcess, "heard");
