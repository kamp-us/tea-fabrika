import { readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Today's product writes the new state twice for each step: in `step_ok`, as the writes of the step (Kalfa's words), and
 * in the `applied` entry after it, as the whole state (the engine's words). Here one of the two alone is changed on disk.
 */
import { Program, State } from "@kalfa/program";
import { Effect } from "effect";
import { expect, it } from "vitest";

import {
  folder,
  one,
  program,
  rows,
  sleep,
  until,
} from "../../../contenders/today/test/support.ts";

const { Schema } = Program;
const Empty = Schema.Struct({});
const word = State.make("word", { schema: Schema.String, defaultValue: () => "none" });
const P = program(
  "p",
  { go: Empty, look: Empty },
  { did: Schema.String, sees: Schema.String },
  (d) => ({
    inputs: {
      go: () => Effect.andThen(word.set("true"), Program.emit(d, "did", "true" as never)),
      look: () =>
        Effect.gen(function* () {
          yield* Program.emit(d, "sees", (yield* word) as never);
        }),
    },
  }),
);

const after = async (which: "step_ok" | "applied") => {
  const dir = folder();
  const p = await one(dir, P);
  await p.tell("go", {}, "go-1");
  await until(() => rows(dir, "journal/p#").some(({ type }) => type === "confirmed"));
  await p.kill();
  let changed = 0;
  for (const name of readdirSync(dir)) {
    if (/-(wal|shm)$/.test(name)) continue;
    const db = new DatabaseSync(join(dir, name));
    const like =
      which === "step_ok"
        ? "type = 'message' AND body LIKE '%step_ok%'"
        : "type = 'applied' AND body LIKE '%\"word\":\"true\"%'";
    changed += Number(
      db
        .prepare(
          `UPDATE ledger_entries SET body = replace(body, '"true"', '"false"') WHERE stream LIKE 'journal/p#%' AND ${like}`,
        )
        .run().changes,
    );
    db.close();
  }
  expect(changed).toBe(1);
  const again = await one(dir, P);
  const told = await Promise.race([
    again.tell("look", {}, "look-1").then(() => "taken", String),
    sleep(3000).then(() => "no answer"),
  ]);
  if (told !== "taken")
    return [
      told,
      rows(dir, "")
        .slice(-6)
        .map(({ body, stream, type }) => `${stream} ${type} ${JSON.stringify(body).slice(0, 300)}`),
    ];
  const said = await again.said();
  await again.kill();
  return said;
};

it("the two disagree: the engine's saved state is what the program sees, the step's own answer is what it said", async () => {
  expect(await after("step_ok")).toEqual([{ did: "false" }, { sees: "true" }]);
  expect(await after("applied")).toEqual([{ did: "true" }, { sees: "false" }]);
});
