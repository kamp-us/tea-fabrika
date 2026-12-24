/** How far the saved record goes. One ledger entry holds at most 2,000,000 bytes, and one step's record holds all states about twice. */
import { State } from "@kalfa/program";
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";

import * as Notes from "../programs/notes.fab.ts";
import { folder, one, program, rows, saved, until } from "./support.ts";

it("BREAKS: a state that outgrows half an entry ends the job for good. Nothing warns before, and a later copy cannot bring it back", async () => {
  const dir = folder();
  const bytes = 10_000; // Two hundred times less than the product's limit, so that the test is quick.
  const p = await one(dir, Notes, { bytes });
  const ended = until(() => rows(dir, "processes/p").some((row) => row.type === "ended"), 15_000).then(() => "ended");
  let kept = 0;
  while ((await Promise.race([p.tell("save", { text: `note ${kept}` }), ended])) === "done") kept++;
  expect(saved(dir).notes.length).toBe(kept); // Everything before it is kept.
  const share = JSON.stringify(saved(dir)).length / bytes;
  expect(share).toBeGreaterThan(0.4);
  expect(share).toBeLessThan(0.52);
  await p.kill();
  const again = await one(dir, Notes); // With the usual limit now, two hundred times more.
  await expect(again.post("find", { text: "" })).rejects.toMatchObject({ _tag: "NoProcess" });
});

it("every step writes every state, touched or not: a small step beside a large state costs five copies of the large one", async () => {
  const dir = folder();
  const large = State.make("large", { schema: Schema.String, defaultValue: () => "" });
  const small = State.make("small", { schema: Schema.Int, defaultValue: () => 0 });
  const p = await one(dir, program("p", { fill: Schema.Struct({}), tick: Schema.Struct({}) }, {}, () => ({
    inputs: { fill: () => large.set("x".repeat(100_000)), tick: () => Effect.asVoid(small.update((n) => n + 1)) },
  })));
  await p.tell("fill");
  await until(() => rows(dir, "journal/p").at(-1)!.type === "confirmed");
  const size = () => rows(dir, "journal/p").reduce((sum, row) => sum + row.size, 0);
  const before = size();
  await p.tell("tick");
  await until(() => rows(dir, "journal/p").at(-1)!.type === "confirmed");
  const copies = (size() - before) / 100_000;
  expect(Math.round(copies)).toBe(4);
});
