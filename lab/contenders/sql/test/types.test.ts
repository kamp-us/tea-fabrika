// T10. What the compiler stops. Each `@ts-expect-error` is checked by `npx tsc --noEmit -p contenders/sql`:
// if the line below it stopped being an error, tsc would fail. The messages a newcomer sees are in REPORT.md.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { expect } from "vitest";
import { Cell, Connection, Process, Program } from "../kernel.ts";
import { Brief } from "../programs/brief.ts";
import { Notes, Saved } from "../programs/notes.ts";
import { Folder, Watch } from "../programs/watch.ts";
import { tempFile } from "./support.ts";

const count = Cell.make("count", Schema.Int, { initial: 0 });
const TheWatch = Watch({ folder: "src", every: "30 seconds" });

export const typeErrors = () => {
  // 1. A step may not need the host. The handler below asks for `Folder`.
  // @ts-expect-error
  Program.input(Schema.Struct({}), function* () {
    yield* Folder.use((host) => host.changes("src"));
  });

  // 2. A missing requirement: Watch needs `Folder`, and nothing provided it.
  // @ts-expect-error
  Effect.runPromise(Effect.scoped(Process.open(TheWatch, { filename: "x.db" })));

  const use = Effect.gen(function* () {
    const notes = yield* Process.open(Notes, { filename: "x.db" });

    // 3. Read-only code cannot write a cell: `Cell.set` needs `Step`, and `query` gives none.
    // @ts-expect-error
    yield* notes.query(Cell.set(count, 1));
    yield* notes.query(Cell.get(count)); // reading is fine

    // 4. An input that does not exist, and a payload of the wrong shape.
    // @ts-expect-error
    yield* notes.send({ id: "1", input: "sav", payload: { text: "x" } });
    // @ts-expect-error
    yield* notes.send({ id: "1", input: "save", payload: { text: 1 } });

    // 6. Errors are typed: the three ways `send` can fail are in its type, and each can be caught by tag.
    yield* notes.send({ id: "1", input: "save", payload: { text: "x" } }).pipe(
      Effect.catchTag("StepFailed", (error) => Effect.succeed(error.error)),
      Effect.catchTag("SqlError", (error) => Effect.succeed(error.reason._tag)),
      Effect.catchTag("SchemaError", (error) => Effect.succeed(error.message)),
    ) satisfies Effect.Effect<unknown, never>;
  });

  // 5. A connection whose event does not fit the input: `saved` carries { note }, `changed` wants { path, change }.
  // @ts-expect-error
  Connection.make({ from: Notes, event: Saved, to: Brief, input: "changed" });

  return use;
};

it.effect("T10 hole: the types cannot stop raw SQL from writing outside a step. Only the read-only connection can", () =>
  Effect.gen(function* () {
    const notes = yield* Process.open(Notes, { filename: tempFile("types") });
    // This compiles. `sql` is a plain SqlClient, and a write is a string.
    const sneaky = SqlClient.SqlClient.use((sql) => sql`DELETE FROM note`);
    expect((yield* Effect.flip(notes.query(sneaky)))._tag).toBe("SqlError"); // stopped at run time, by SQLite
  }).pipe(Effect.scoped),
);
