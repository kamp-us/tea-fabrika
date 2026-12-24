// A stranger's test: two small libraries the builder did not write, on the public surface only.
import { it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";

import { type Disk, disk, layerDisk } from "../../../contenders/eventlog/journals.ts";
import { program, read, spawn, step } from "../../../contenders/eventlog/kernel.ts";
import * as Undo from "../../../contenders/eventlog/lib/undo.ts";
import { active, Found, Missing, Notes } from "../../../contenders/eventlog/programs/notes.ts";
import { broken } from "../breaks/law.ts";
import * as Audit from "./audit.ts";
import * as RateLimit from "./rate-limit.ts";

const on = (d: Disk) => Effect.provide(layerDisk(d));

const limited = () => {
  const limit = RateLimit.make("saves", { max: 10, every: 60_000 });
  const save = Notes.steps.save;
  return program("notes", {
    ...Notes.steps,
    save: step(save.input, (input) => Effect.andThen(limit.take, save.decide(input, undefined))),
  });
};

it.effect("L1 HOLDS: a rate limit composes with Notes, Sequence and Undo: exact at 100 at once, over a restart and an undo", () =>
  Effect.gen(function* () {
    const d = disk();
    yield* Effect.gen(function* () {
      const notes = yield* spawn(limited(), "n");
      const exits = yield* Effect.forEach(
        Array.from({ length: 100 }, (_, i) => i),
        (i) => Effect.exit(notes.send("save", { text: `${i}` }, `m${i}`)),
        { concurrency: "unbounded" },
      );
      expect(exits.filter(Exit.isSuccess).length).toBe(10);
      expect((yield* notes.query(read(active))).map((n) => n.id).at(-1)).toBe("n10"); // a refused save spent no id
    }).pipe(on(d));
    yield* Effect.gen(function* () {
      const notes = yield* spawn(limited(), "n");
      yield* notes.send("undo", {});
      const error = yield* Effect.flip(notes.send("save", { text: "x" }, "m50"));
      expect(error).toMatchObject({ _tag: "RateLimited", retryAfter: 60_000 }); // typed, with no work by the program
      yield* TestClock.adjust(60_000);
      yield* notes.send("save", { text: "x" }, "m50"); // the refused input was not spent, so the same id works now
      expect((yield* notes.query(read(active))).length).toBe(10);
    }).pipe(on(d));
  }),
);

it.effect("L2 HOLDS: an audit trail wraps every step from outside and sees undone steps too", () =>
  Effect.gen(function* () {
    const undo = Undo.make({ except: [Found, Missing, Audit.Asked] });
    const p = yield* spawn(program("notes", Audit.wrap({ ...Notes.steps, ...undo.steps })), "n");
    yield* p.send("save", { text: "tea" });
    yield* p.send("find", { text: "" });
    yield* p.send("undo", {});
    expect((yield* p.query(Audit.trail)).map((line) => [line.step, line.stands])).toEqual([
      ["save", false],
      ["find", true],
      ["undo", true],
    ]);
  }).pipe(on(disk())),
);

it.effect("L3 but it breaks Undo for a program that does not tell Undo about it: a question becomes a step to undo", () =>
  Effect.gen(function* () {
    // Notes as its builder wrote it, with the audit around it. Notes' own `except` list can not know `audit/asked`.
    const p = yield* spawn(program("notes", Audit.wrap(Notes.steps)), "n");
    yield* p.send("save", { text: "tea" });
    yield* p.send("find", { text: "" });
    yield* p.send("undo", {}); // takes back the find
    broken((yield* p.query(read(active))).length, { law: 0, observed: 1 });
  }).pipe(on(disk())),
);

it.effect("L4 and a refused or failed input leaves no line: the trail can not show what was asked and denied", () =>
  Effect.gen(function* () {
    const p = yield* spawn(program("notes", Audit.wrap(limited().steps)), "n");
    for (let i = 0; i < 12; i++) yield* Effect.exit(p.send("save", { text: `${i}` }));
    broken((yield* p.query(Audit.trail)).length, { law: 12, observed: 10 });
  }).pipe(on(disk())),
);
