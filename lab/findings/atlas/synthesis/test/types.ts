/** Mistakes the types catch. Each line under `@ts-expect-error` does not compile. */
import { Effect, Schema } from "effect";
import { Process, Program, State } from "../kalfa/index.ts";
import { Brief } from "../programs/Brief.ts";
import { Archived, Found, Notes, notes } from "../programs/Notes.ts";
import * as Watch from "../programs/Watch.ts";

const loud = Effect.gen(function* () {
  yield* Program.say(new Found({ text: "", notes: [] }));
});
/** Fine: a helper says it, and the input lists it. */
export const listed = Program.input({ payload: {}, says: [Found] }, function* () {
  yield* loud;
});
// @ts-expect-error a helper says `found`, and the input does not list it
export const unlisted = Program.input({ payload: {}, says: [Archived] }, function* () {
  yield* loud;
});
// @ts-expect-error a query cannot write
export const written = (p: Process.Process<typeof Notes.inputs>) => p.query(State.set(notes, []));
// @ts-expect-error a misspelled event
export const wire = (a: Process.Process<typeof Notes.inputs>, b: Process.Process<typeof Brief.inputs>) => Process.connect(a, b, { fuond: "heard" });
// @ts-expect-error the wrong payload
export const sent = (p: Process.Process<typeof Notes.inputs>) => p.send.save({ txt: "tea" });
// @ts-expect-error Watch needs a Worktree from its host
export const bare: Effect.Effect<unknown, unknown, never> = Process.make(Watch.make({ folder: "a", every: undefined as any }), { id: "w" }).pipe(
  Effect.provide(undefined as never as import("effect").Layer.Layer<import("../kalfa/index.ts").Journal.Journal>),
);
export const size = State.make("size", { schema: Schema.Int, defaultValue: () => 0 });
