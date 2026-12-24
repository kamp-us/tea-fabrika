import { Program, State } from "@kalfa/program";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import * as Sequence from "../libs/sequence.ts";
import * as Undo from "../libs/undo.ts";
import * as Notes from "../programs/notes-undo.fab.ts";
import { folder, one, program, rows, saved, until } from "./support.ts";

const Empty = Schema.Struct({});
const Num = { schema: Schema.Int, defaultValue: () => 0 };
const texts = (dir: string) => saved(dir).notes.map((note: any) => note.text);

/** Two libraries that keep state of their own, and a program that uses both in one step. */
const count = State.make("counter/count", Num);
const log = State.make("log/lines", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const hidden = State.make("secret/n", Num);
const two = (keep?: number) => {
  const past = Undo.make(State.make("p/undo", Undo.history), { states: [count, log], ...(keep ? { keep } : {}) });
  return program("p", { go: Schema.String, fail: Empty, undo: Empty, redo: Empty }, { did: Schema.String }, (d) => ({
    inputs: {
      go: (line) =>
        past.step(
          Effect.gen(function* () {
            yield* count.update((n) => n + 1);
            yield* log.update((lines) => [...lines, line]);
            yield* hidden.update((n) => n + 1);
            yield* Program.emit(d, "did", line as never);
          }),
        ),
      fail: () => past.step(Effect.andThen(count.set(99), Effect.fail("no"))),
      undo: () => past.undo,
      redo: () => past.redo,
    },
  }));
};
const both = (dir: string) => [saved(dir)["counter/count"], saved(dir)["log/lines"]];

describe("T9 undo, as a stranger can write it today", () => {
  it("holds: a step that changed two states of two libraries is taken back whole, and put back whole", async () => {
    const dir = folder();
    const p = await one(dir, two());
    await p.tell("go", "a");
    await p.tell("go", "b");
    await p.tell("undo");
    expect(both(dir)).toEqual([1, ["a"]]);
    await p.tell("redo");
    expect(both(dir)).toEqual([2, ["a", "b"]]);
  });

  it("holds: undo and redo after a restart, undo twice, and undo with nothing to take back", async () => {
    const dir = folder();
    let p = await one(dir, two());
    for (const line of ["a", "b"]) await p.tell("go", line);
    await p.kill();
    p = await one(dir, two());
    await p.tell("undo");
    await p.tell("undo");
    await p.tell("undo");
    expect(both(dir)).toEqual([0, []]);
    await p.kill();
    p = await one(dir, two());
    await p.tell("redo");
    expect(both(dir)).toEqual([1, ["a"]]);
  });

  it("holds: a step that fails leaves nothing to undo, and the steps before it still can be", async () => {
    const dir = folder();
    const p = await one(dir, two());
    await p.tell("go", "a");
    expect(await p.tell("fail")).toBe("dropped");
    await p.tell("undo");
    expect(both(dir)).toEqual([0, []]);
  });

  it("the events of an undone step stay said: they are the record of what happened. A wired receiver keeps what it did", async () => {
    const dir = folder();
    const p = await one(dir, two());
    await p.tell("go", "a");
    await p.tell("undo");
    expect(await p.said()).toEqual([{ did: "a" }]);
  });

  it("the sequence is left out on purpose: an undone note's id is never given again", async () => {
    const dir = folder();
    const p = await one(dir, Notes);
    await p.tell("save", { text: "a" });
    await p.tell("undo");
    await p.tell("save", { text: "b" });
    expect(saved(dir).notes).toEqual([{ id: 2, text: "b", archived: false }]);
  });

  it("holds: an undo cut at each committed write is one undo", async () => {
    for (let at = 1; at <= 7; at++) {
      const dir = folder();
      let p = await one(dir, Notes);
      for (const text of ["a", "b", "c"]) await p.tell("save", { text });
      p.disk.killAt(at);
      await p.tell("undo", {}, "u1").catch(() => undefined);
      await p.kill();
      p = await one(dir, Notes);
      await p.tell("undo", {}, "u1");
      expect(texts(dir)).toEqual(["a", "b"]);
    }
  });
});

describe("where today's surface stops a stranger", () => {
  it("BREAKS: a state that was not listed is not undone, and nothing says so", async () => {
    const dir = folder();
    const p = await one(dir, two());
    await p.tell("go", "a");
    await p.tell("undo");
    expect(both(dir)).toEqual([0, []]);
    expect(saved(dir)["secret/n"]).toBe(1);
  });

  it("BREAKS: taking a state out of the list while the history holds it ends the process at the next undo", async () => {
    const dir = folder();
    const first = await one(dir, two());
    await first.tell("go", "a");
    await first.kill();
    const past = Undo.make(State.make("p/undo", Undo.history), { states: [count] });
    const next = await one(dir, program("p", { undo: Empty }, {}, () => ({ inputs: { undo: () => past.undo } })));
    await next.post("undo");
    await until(() => rows(dir, "processes/p").some((row) => row.type === "exited"));
  });
});
void Sequence;
