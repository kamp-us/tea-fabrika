// T10: compile errors a newcomer would see. `npx tsc --noEmit -p contenders/cluster` is the test: each
// `@ts-expect-error` line must really be an error, or tsc fails.
import { Effect } from "effect";
import type { Entity } from "effect/cluster";
import { Schema } from "effect";
import { connect, type Reads, state } from "../kernel.ts";
import { Brief } from "../programs/brief.ts";
import { found, Missing, Notes, NotesLive, saved } from "../programs/notes.ts";

const count = state("count", { schema: Schema.Int, defaultValue: () => 0 });

// 1. A missing requirement does not compile: Notes with no runner, storage or state store under it.
const useNotes = Effect.gen(function* () {
  return yield* (yield* Notes.client)("mine").save({ key: "1", text: "x" });
});
// @ts-expect-error Sharding | Reads | Writes are still required
Effect.runPromise(useNotes.pipe(Effect.provide(NotesLive)));

// 2. Read-only code cannot write: the code says what it may use, a write asks for `Writes`.
// @ts-expect-error Writes is not in this effect's stated requirements (the error lands on the declaration)
export const readOnly: Effect.Effect<number, never, Reads | Entity.CurrentAddress> = Effect.gen(function* () {
  const n = yield* count.get;
  yield* count.set(n + 1);
  return n;
});

// 3. Errors are typed: `archive` can fail with Missing, and the compiler knows.
export const archive = Effect.gen(function* () {
  const notes = (yield* Notes.client)("mine");
  return yield* notes.archive({ key: "1", id: 1 }).pipe(Effect.catchTag("Missing", (e: Missing) => Effect.succeed(e.id)));
});

// 4. A connection to an input that does not exist, or whose payload does not fit the event, does not compile.
// @ts-expect-error Brief has no input "herd"
connect({ from: [Notes, "mine"], event: found, to: [Brief, "brief"], input: "herd" });
// @ts-expect-error `saved` carries a Note, `changed` wants a path and a change
connect({ from: [Notes, "mine"], event: saved, to: [Brief, "brief"], input: "changed" });

// 5. A wrong payload does not compile.
export const wrong = Effect.gen(function* () {
  const notes = (yield* Notes.client)("mine");
  // @ts-expect-error text is missing
  return yield* notes.save({ key: "1" });
});
