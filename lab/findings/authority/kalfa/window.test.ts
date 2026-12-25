/**
 * How bad is the window between a step's answer (entry 4) and the engine's receipt (entry 6)? The same message, whose
 * step always dies from now on, is met in five places: with no stop at all, and after a stop before entry 3, 4, 5 or 6.
 *
 * Every one ends the process for good. So the window does not make a new kind of end. It lets a step that is already
 * done cause the end that a step in progress could cause anyway.
 */
import { Program, State } from "@kalfa/program";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import {
  folder,
  one,
  program,
  rows,
  saved,
  until,
} from "../../../contenders/today/test/support.ts";

const { Schema } = Program;
const Empty = Schema.Struct({});
const seen = State.make("seen", { schema: Schema.Array(Schema.String), defaultValue: () => [] });

/** `code` dies whatever happens. Else the step dies while `world.dies`, with the code unchanged. */
const run = async (
  stopBefore: number | undefined,
  why: "changed code" | "same code, changed world",
) => {
  const world = { dies: false, ran: 0 };
  const make = (code: boolean) =>
    program("p", { go: Empty, other: Empty }, {}, () => ({
      inputs: {
        go: () =>
          Effect.gen(function* () {
            world.ran += 1;
            if (code || world.dies) return yield* Effect.die(new Error("a bug"));
            yield* seen.update((all) => [...all, "go"]);
          }),
        other: () => seen.update((all) => [...all, "other"]),
      },
    }));
  const dir = folder();
  const first = await one(dir, make(false));
  if (stopBefore !== undefined) {
    first.disk.killAt(stopBefore + 1); // A send makes one empty transaction first.
    await first.tell("go", {}, "go-1").catch(() => undefined);
  }
  await first.kill();
  world.ran = 0;
  world.dies = why === "same code, changed world";
  const second = await one(dir, make(why === "changed code"));
  if (stopBefore === undefined) await second.post("go", {}, "go-1");
  const facts = () => rows(dir, "processes/p").map(({ type }) => type);
  await until(() => facts().at(-1) === "released");
  const next = await second.tell("other").then(() => "taken", String);
  await second.kill();
  const runs = world.ran;
  world.dies = false;
  const back = await one(dir, make(false));
  const later = await back.tell("other").then(() => "taken", String);
  return { runs, ended: facts().includes("ended"), next, later, state: saved(dir) };
};

describe.each(["changed code", "same code, changed world"] as const)("%s", (why) => {
  it.each([
    [undefined, {}],
    [3, {}],
    [4, {}],
    [5, { seen: ["go"] }],
    [6, { seen: ["go"] }],
  ])(
    "a stop before entry %s: four runs, the process ends, and the first code does not bring it back",
    async (at, state) => {
      const end = await run(at, why);
      expect(end).toEqual({
        runs: 4,
        ended: true,
        next: expect.stringContaining("NoProcess"),
        later: expect.stringContaining("NoProcess"),
        state,
      });
    },
  );
});
