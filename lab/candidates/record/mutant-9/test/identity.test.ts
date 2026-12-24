/** Names. The codes are the checkers' own: I is redteam/ideal, tx is redteam/tx, and so on. */
import { it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import { expect } from "vitest";
import * as Sequence from "../lib/Sequence.ts";
import { BriefImpl } from "../programs/Brief.ts";
import { NotesImpl } from "../programs/Notes.ts";
import { Process, Program } from "../program/index.ts";
import { Journal, State, Store } from "../state/index.ts";
import { life } from "./kit.ts";

class Got extends Schema.TaggedClass<Got>()("got", { n: Schema.Int }) {}
const Two = Program.make("two", { inputs: { mine: {}, theirs: {} }, events: [Got] });
const count = (name: string, defaultValue: number) => State.make(name, { schema: Schema.Int, defaultValue: () => defaultValue });

it("T8, I-a, I-c: two states with one name are refused when the program is made, with no process and no message", () => {
  const [mine, theirs] = [count("count", 0), count("count", 100)];
  const bump = (state: typeof mine) => () => Effect.map(State.modify(state, (n) => [n, n + 1]), (n) => new Got({ n }));
  expect(() => Program.implement(Two, { uses: [mine, theirs], handlers: { mine: bump(mine), theirs: bump(theirs) } })).toThrow(/another state is named "count"/);
});

it("T8, I-b, P8: two sequences given one name by copy and paste are refused", () => {
  const [a, b] = [Sequence.make("ids"), Sequence.make("ids")];
  const next = (ids: typeof a) => () => Effect.map(Sequence.next(ids), (n) => new Got({ n }));
  expect(() => Program.implement(Two, { uses: [a, b], handlers: { mine: next(a), theirs: next(b) } })).toThrow(/another state is named "Sequence\/ids"/);
});

it.effect("T8: a clash that hides behind a cast is a defect at the first touch, never a shared value", () =>
  Effect.gen(function* () {
    const journal = yield* Journal.open("j", { states: [count("count", 0)] });
    const exit = yield* Effect.exit(journal.step(State.set(count("count", 100), 5)));
    expect(String(Exit.isFailure(exit) && exit.cause)).toContain("Declare a state once and share it");
  }).pipe(Effect.provide(Store.layerMemory)));

it.effect("T8, tx `words/next`, I-d: a key is never joined to a name, so families and libraries cannot meet", () =>
  Effect.gen(function* () {
    const words = State.family("words", { schema: Schema.Int, defaultValue: () => 0 });
    const wordsNext = State.family("words/next", { schema: Schema.Int, defaultValue: () => 0 });
    const ids = Sequence.make("words");
    const journal = yield* Journal.open("j", { states: [words, wordsNext, ids] });
    yield* journal.step(Effect.all([State.set(words("next/a"), 1), State.set(wordsNext("a"), 2), State.set(words("next"), 3)]));
    expect(yield* journal.step(Sequence.next(ids))).toBe(1);
    expect(yield* journal.query(Effect.all([State.get(words("next/a")), State.get(wordsNext("a")), State.get(words("next"))]))).toEqual([1, 2, 3]);
  }).pipe(Effect.provide(Store.layerMemory)));

it.effect("T8: a state for each key made in a loop, a state used only in a branch, and declarations in another order", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const told = State.family("told", { schema: Schema.String });
    const rare = count("rare", 0);
    yield* life(disk, Effect.gen(function* () {
      const journal = yield* Journal.open("j", { states: [told, rare] });
      yield* journal.step(Effect.forEach(["a", "b"], (path) => State.set(told(path), `of ${path}`)));
    }));
    yield* life(disk, Effect.gen(function* () {
      const journal = yield* Journal.open("j", { states: [rare, told] });
      yield* journal.step(Effect.gen(function* () {
        if ((yield* State.get(told("a"))) === "of a") yield* State.update(rare, (n) => n + 1);
      }));
      expect(yield* journal.query(Effect.all([State.get(rare), State.entries(told)]))).toEqual([1, [["a", "of a"], ["b", "of b"]]]);
    }));
  }));

it("I-e, sql T8: two libraries that bring one input do not compile, and throw", () => {
  const a = Program.make("a", { inputs: { reset: {} } });
  const b = Program.make("b", { inputs: { reset: {} } });
  // @ts-expect-error both programs have an input "reset"
  expect(() => a.pipe(Program.include(b))).toThrow(/both have an input "reset"/);
});

it.effect("I-f, E6: another program started by mistake on Notes' journal is refused, and Notes goes on", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    yield* life(disk, Effect.flatMap(Process.make(NotesImpl, { id: "n" }), (notes) => notes.send("save", { text: "tea" })));
    const error = yield* Effect.flip(life(disk, Process.make(BriefImpl, { id: "n" })));
    expect(error).toMatchObject({ _tag: "Refused", reason: "unknown" });
    yield* life(disk, Effect.flatMap(Process.make(NotesImpl, { id: "n" }), (notes) => notes.send("save", { text: "milk" })));
  }));

it.effect("atom, cluster, workflow: process `a/b` and message `c` never meet process `a` and message `b/c`", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    yield* life(disk, Effect.gen(function* () {
      const one = yield* Process.make(NotesImpl, { id: "team/ada" });
      const two = yield* Process.make(NotesImpl, { id: "team" });
      yield* one.send("save", { text: "x" }, { id: "1" });
      yield* two.send("save", { text: "y" }, { id: "ada/1" });
      expect(yield* two.send("find", { text: "" })).toMatchObject([{ notes: [{ text: "y" }] }]);
    }));
  }));

it.effect("I-g, sql T6: one message id with two messages is refused by name, and a sender cannot take the kernel's ids", () =>
  Effect.gen(function* () {
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const notes = yield* Process.make(NotesImpl, { id: "n" });
      yield* notes.send("save", { text: "from Ann" }, { id: "1" });
      expect(yield* Effect.flip(notes.send("save", { text: "from Bob" }, { id: "1" }))).toMatchObject({ _tag: "IdReused", id: "1" });
      expect(yield* notes.send("save", { text: "from Ann" }, { id: "1" })).toMatchObject([{ note: { id: 1 } }]);
    }));
  }));
