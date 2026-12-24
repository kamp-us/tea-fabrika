/**
 * T10. Each `@ts-expect-error` below is a mistake a newcomer would make. `npx tsc --noEmit -p contenders/service`
 * fails if any of them starts to compile. REPORT.md quotes the errors.
 */
import { it } from "@effect/vitest";
import { Effect, Schema, type Scope } from "effect";
import { expect, expectTypeOf } from "vitest";

import { Connection, Process, Program, State, type Store } from "../kernel/index.ts";
import { Brief } from "../programs/brief.ts";
import { Notes, notes, NotesLive } from "../programs/notes.ts";
import { Watch, WatchLive } from "../programs/watch.ts";
import { type Nope, PairLive } from "./programs.ts";

type Open<A> = Effect.Effect<A, unknown, Store.Store | Scope.Scope>;

export const mistakes = Effect.gen(function* () {
  // 1. A missing requirement: Watch needs its host, and nothing provided it.
  // @ts-expect-error Worktree is still required
  const unprovided: Open<unknown> = Process.make(WatchLive("src", "30 seconds"), "watch-1");

  const process = yield* Process.make(NotesLive, "notes-1");
  // 2. Read-only code cannot write.
  // @ts-expect-error State.Write is not a state
  yield* process.read(notes.set([]));
  yield* process.read(notes); // reading is fine

  // 3. A state cannot be used outside a step or a read: the requirement is left over.
  // @ts-expect-error the state itself is still required
  const outside: Effect.Effect<unknown, never, never> = notes.update((all) => all);

  // 4. An input that does not exist, and a payload of the wrong shape.
  // @ts-expect-error no such input
  yield* process.send("sav", { text: "x" });
  // @ts-expect-error text must be a string
  yield* process.send("save", { text: 1 });

  // 5. An event that does not exist, and a payload of the wrong shape.
  // @ts-expect-error no such event
  Notes.say("save", { id: 1 });
  // @ts-expect-error a note has a text
  Notes.say("saved", { id: 1, archived: false });

  // 6. A handler may fail only with the program's declared error.
  Program.implement(Notes, {
    inputs: {
      ...NotesLive.inputs,
      // @ts-expect-error Notes declares no error
      find: () => Effect.fail("no"),
    },
  });

  // 7. A connection whose event does not fit the input.
  yield* Connection.make({
    from: { program: Watch, process: "watch-1" },
    event: "scanned",
    to: { program: Brief, process: "brief-1" },
    // @ts-expect-error `scanned` is not what `changed` takes
    input: "changed",
  });

  // 8. A state's value has its schema's type.
  // @ts-expect-error a note list, not a number
  notes.set(1);
  return [unprovided, outside];
});

it("T10 types: errors are typed", () => {
  type Call = ReturnType<Effect.Success<ReturnType<typeof Process.make<typeof PairLive.program, never>>>["call"]>;
  expectTypeOf<Effect.Error<Call>>().toEqualTypeOf<Nope | Process.Refused | Process.Down | Store.StoreError>();
  expectTypeOf(notes).toExtend<Effect.Effect<ReadonlyArray<{ readonly id: number }>, never, typeof notes>>();
  expectTypeOf(State.make("n", { schema: Schema.Int, defaultValue: () => 0 }).set(1)).toExtend<
    Effect.Effect<void, never, State.Write | State.State<"n", number>>
  >();
  expect(true).toBe(true);
});
