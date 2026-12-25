/**
 * Mistakes that must not compile. `tsc` checks this file: each `@ts-expect-error` is an error of its own when the line
 * below it compiles. What the compiler says is in `types.txt`, made by `types.sh`.
 */
import { Context, Effect, Schema } from "effect";
import * as Every from "../lib/Every.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";
import { Command, Connection, Process, Program } from "../program/index.ts";
import { Brief } from "../programs/Brief.ts";
import { Notes } from "../programs/Notes.ts";
import type { Watch } from "../programs/Watch.ts";
import { State, type Journal } from "../state/index.ts";

class Done extends Schema.TaggedClass<Done>()("done", { n: Schema.Int }) {}
class Other extends Schema.TaggedClass<Other>()("other", {}) {}
class Mailer extends Context.Service<Mailer, { readonly send: (to: string) => Effect.Effect<string> }>()("Mailer") {}
const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
const title = State.make("title", { schema: Schema.String, defaultValue: () => "" });
const mail = Command.make("mail", { payload: { to: Schema.String }, success: Schema.String, run: ({ to }) => Mailer.use((mailer) => mailer.send(to)), onSuccess: () => Effect.succeed([]) });
const One = Program.make("one", { inputs: { go: { n: Schema.Int } }, events: [Done] });
declare const process: Process.Process<typeof One, "count">;
declare const notes: Process.Process<typeof Notes>;
declare const watch: Process.Process<typeof Watch>;
declare const brief: Process.Process<typeof Brief>;
declare const journal: Journal.Journal<"count">;

// 1. A state that `uses` does not list.
// @ts-expect-error
export const unlisted = Program.implement(One, { uses: [count], handlers: { go: ({ n }) => Effect.as(State.set(title, "x"), new Done({ n })) } });
// 2. A host service in a handler. It belongs in a command.
// @ts-expect-error
export const hostInStep = Program.implement(One, { uses: [count], handlers: { go: ({ n }) => Effect.as(Mailer.use((mailer) => mailer.send("a")), new Done({ n })) } });
// 3. A command that `uses` does not list.
// @ts-expect-error
export const unlistedCommand = Program.implement(One, { uses: [count], handlers: { go: ({ n }) => Effect.as(Command.request(mail, { to: "a" }), new Done({ n })) } });
// 4. An event that the program does not declare.
// @ts-expect-error
export const unsaid = Program.implement(One, { uses: [], handlers: { go: () => Effect.succeed(new Other()) } });
// 5. A handler that forgets to return its event.
// @ts-expect-error
export const forgotten = Program.implement(One, { uses: [], handlers: { go: Effect.fnUntraced(function* () { new Done({ n: 1 }); }) } });
// 6. An input with no handler.
// @ts-expect-error
export const missing = Program.implement(One, { uses: [], handlers: {} });
// 7. An error that the program does not declare.
// @ts-expect-error
export const undeclaredError = Program.implement(One, { uses: [], handlers: { go: () => Effect.fail("no" as const) } });
// 8. A write in a query.
// @ts-expect-error
export const writeInQuery = process.query(State.set(count, 1));
// 9. A state read outside any step.
// @ts-expect-error
export const outside: Effect.Effect<number> = State.get(count);
// 10. A wrong payload, and an input that is not there.
// @ts-expect-error
export const wrongPayload = process.send("go", { n: "1" });
// @ts-expect-error
export const wrongInput = process.send("og", { n: 1 });
// 11. A wire to an input that cannot take the event, from an event that is not said, and one that is right.
// @ts-expect-error
export const wrongWire = Connection.make(notes, brief, { found: "changed" });
// @ts-expect-error
export const noSuchEvent = Connection.make(notes, brief, { fuond: "heard" });
export const rightWire = [Connection.make(notes, brief, { found: "heard" }), Connection.make(watch, brief, { changed: "changed" })];
// 12. Two libraries with one input name.
// @ts-expect-error
export const twice = Program.make("p", { inputs: { undo: {} } }).pipe(Program.include(Undo.Protocol));
// 13. A command or a library that says an event the program does not declare.
const says = Command.make("says", { payload: {}, success: Schema.Void, run: () => Effect.void, onSuccess: () => Effect.succeed(new Other()) });
// @ts-expect-error
export const commandSays = Program.implement(One, { uses: [says], handlers: { go: ({ n }) => Effect.succeed(new Done({ n })) } });
// 14. A timer whose step touches a state that is not listed.
// @ts-expect-error
export const timerTouches = Program.implement(One, { uses: [Every.make("tick", "1 second", Effect.as(State.set(count, 1), []))], handlers: { go: ({ n }) => Effect.succeed(new Done({ n })) } });
// 15. The need of a command's work is not provided.
const Mailing = Program.implement(One, { uses: [mail], handlers: { go: ({ n }) => Effect.as(Command.request(mail, { to: "a" }), new Done({ n })) } });
// @ts-expect-error
export const noMailer: Effect.Effect<unknown, unknown, import("../state/Store.ts").Store | import("effect").Scope.Scope> = Process.make(Mailing, { id: "m" });
// 16. A wrong payload of a command, and of a state.
// @ts-expect-error
export const wrongRequest = Command.request(mail, { ot: "a" });
// @ts-expect-error
export const wrongValue = State.set(count, "1");
// 17. A command that can fail, with nobody to take the failure.
// @ts-expect-error
export const noOnFailure = Command.make("c", { payload: {}, success: Schema.Void, error: Schema.String, run: () => Effect.fail("no"), onSuccess: () => Effect.succeed([]) });
// 18. A journal's step that writes a state the journal does not hold, and a sequence of another name.
// @ts-expect-error
export const otherState = journal.step(State.set(title, "x"));
// @ts-expect-error
export const otherSequence = journal.step(Sequence.next(Sequence.make("orders")));

// 19. A misspelled option of a state. It would be passed over in silence.
// @ts-expect-error
export const misspelled = State.make("misspelled", { schema: Schema.Int, defaultvalue: () => 0 });

/** Mistakes that do compile. Each says what happens instead. */
export const compiles = {
  // A promise in a step: refused when it runs, as `StepWaited`.
  promise: Program.implement(One, { uses: [], handlers: { go: ({ n }) => Effect.as(Effect.promise(() => fetch("http://localhost")), new Done({ n })) } }),
  // A side effect that is over at once: nothing sees it. It may happen twice.
  sync: Program.implement(One, { uses: [], handlers: { go: ({ n }) => Effect.as(Effect.sync(() => console.log(n)), new Done({ n })) } }),
  // One name for two states: throws when the module loads.
  clash: () => Program.implement(One, { uses: [count, State.make("count", { schema: Schema.String })], handlers: { go: ({ n }) => Effect.succeed(new Done({ n })) } }),
  // A value the type allows and the schema refuses, 0.5 for an `Int`: the step dies and nothing is kept.
  half: State.set(count, 0.5),
};
