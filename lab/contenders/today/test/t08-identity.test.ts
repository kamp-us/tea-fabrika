import { Program, State } from "@kalfa/program";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import * as Sequence from "../libs/sequence.ts";
import { folder, one, program, rows, saved, until } from "./support.ts";

const Empty = Schema.Struct({});
const Num = { schema: Schema.Int, defaultValue: () => 0 };
const died = (dir: string) => until(() => rows(dir, "processes/p").some((row) => row.type === "exited"));

describe("T8 identity", () => {
  it("holds: one library used twice, each use with its own name, shares no counter", async () => {
    const dir = folder();
    const notes = Sequence.make(State.make("ids/notes", Sequence.last));
    const tasks = Sequence.make(State.make("ids/tasks", Sequence.last));
    const p = await one(dir, program("p", { note: Empty, task: Empty }, {}, () => ({
      inputs: { note: () => Effect.asVoid(notes.next), task: () => Effect.asVoid(tasks.next) },
    })));
    await p.tell("note");
    await p.tell("note");
    await p.tell("task");
    expect(saved(dir)).toEqual({ "ids/notes": 2, "ids/tasks": 1 });
  });

  it("loud, and late: two libraries with one state name and one type start well, then the process dies at the second one's first touch", async () => {
    const dir = folder();
    const mine = State.make("count", Num);
    const theirs = State.make("count", Num);
    let rare = 0;
    const p = await one(dir, program("p", { often: Empty, rare: Empty }, {}, () => ({
      inputs: { often: () => mine.update((n) => n + 1), rare: () => (rare++, theirs.update((n) => n + 1)) },
    })));
    for (let i = 0; i < 5; i++) await p.tell("often");
    expect(saved(dir)).toEqual({ count: 5 });
    await p.post("rare");
    await died(dir);
    expect(saved(dir)).toEqual({ count: 5 }); // never mixed
  });

  // The check knows which declaration touched a name first in this life. A life that only runs the other one reads its value.
  it("BREAKS: two libraries with one state name share a value when each runs in its own life of the process", async () => {
    const dir = folder();
    const pair = (state: State.State<"count", number>) =>
      program("p", { mine: Empty, theirs: Empty }, {}, () => ({
        inputs: { mine: () => state.update((n) => n + 1), theirs: () => other.update((n) => n + 1) },
      }));
    const mine = State.make("count", Num);
    const other = State.make("count", Num);
    const first = await one(dir, pair(mine));
    await first.tell("mine");
    await first.kill();
    const again = await one(dir, pair(mine));
    expect(await again.tell("theirs")).toBe("done");
    expect(saved(dir)).toEqual({ count: 2 });
  });

  it("holds: declarations and lines in another order read the same values", async () => {
    const dir = folder();
    const make = (flip: boolean) => {
      const [a, b] = flip
        ? [State.make("b", Num), State.make("a", Num)].toReversed()
        : [State.make("a", Num), State.make("b", Num)];
      return program("p", { go: Empty }, {}, () => ({
        inputs: { go: () => Effect.gen(function* () {
          if (flip) { yield* b!.update((n) => n + 10); yield* a!.update((n) => n + 1); }
          else { yield* a!.update((n) => n + 1); yield* b!.update((n) => n + 10); }
        }) },
      }));
    };
    const first = await one(dir, make(false));
    await first.tell("go");
    await first.kill();
    const again = await one(dir, make(true));
    await again.tell("go");
    expect(saved(dir)).toEqual({ a: 2, b: 20 });
  });

  it("holds: a state used only inside a branch or a loop needs no rule", async () => {
    const dir = folder();
    const odd = State.make("odd", Num);
    const p = await one(dir, program("p", { go: Schema.Int }, {}, () => ({
      inputs: { go: (n) => Effect.gen(function* () { for (let i = 0; i < n; i++) if (i % 2) yield* odd.update((x) => x + 1); }) },
    })));
    await p.tell("go", 1);
    expect(saved(dir)).toEqual({});
    await p.tell("go", 6);
    expect(saved(dir)).toEqual({ odd: 3 });
  });

  describe("a state for each key, made in a loop", () => {
    const told = (path: string) => State.make(`told/${path}` as "told", { schema: Schema.String, defaultValue: () => "" });

    it("BREAKS as written: it needs a cast to compile, and the second step dies, since each call is another declaration", async () => {
      const dir = folder();
      const p = await one(dir, program("p", { go: Schema.String }, {}, () => ({ inputs: { go: (path) => told(path).set("x") } })));
      await p.tell("go", "a");
      await p.tell("go", "b");
      expect(saved(dir)).toEqual({ "told/a": "x", "told/b": "x" });
      await p.post("go", "a");
      await died(dir);
    });

    it("works with the same cast and a cache the library keeps by hand. No key can ever be deleted", async () => {
      const dir = folder();
      const made = new Map<string, ReturnType<typeof told>>();
      const at = (path: string) => made.get(path) ?? made.set(path, told(path)).get(path)!;
      const p = await one(dir, program("p", { go: Schema.String }, {}, () => ({ inputs: { go: (path) => at(path).update((v) => `${v}x`) } })));
      for (const path of ["a", "b", "a"]) await p.tell("go", path);
      expect(saved(dir)).toEqual({ "told/a": "xx", "told/b": "x" });
    });
  });
});
void Program;
