/** Undo, alone and in company: a timer, a limit, a second undo, a connection, outside work and an audit trail. */
import { it } from "@effect/vitest";
import { Effect, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect } from "vitest";
import * as Audit from "../lib/Audit.ts";
import * as RateLimit from "../lib/RateLimit.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";
import { Command, Process, Program } from "../program/index.ts";
import { State, Store } from "../state/index.ts";
import { life, quiet } from "./kit.ts";

class Added extends Schema.TaggedClass<Added>()("added", { id: Schema.Int }) {}
class Listed extends Schema.TaggedClass<Listed>()("listed", { all: Schema.Array(Schema.String) }) {}

/** A list with everything beside it: an id sequence, a second one, a limit on reading, an untracked import, outside work. */
const List = Program.make("list", {
  inputs: { add: { text: Schema.String }, list: {}, import: { text: Schema.String }, drop: { text: Schema.String }, fetch: {}, link: {} },
  events: [Added, Listed],
  error: RateLimit.RateLimited,
}).pipe(Program.include(Undo.Protocol));

const items = State.make("items", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const busy = State.make("busy", { schema: Schema.Boolean, defaultValue: () => false });
const total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });
const [ids, links] = [Sequence.make("ids"), Sequence.make("links")]; // nobody tells Undo about either of them
const reads = RateLimit.make("reads", { limit: 2, window: "1 minute" });
const undo = Undo.make("list");
const fetch = Command.make("fetch", {
  payload: {},
  success: Schema.String,
  run: () => Effect.succeed("fetched"),
  onSuccess: (text) => Effect.as(Effect.andThen(State.set(busy, false), State.update(items, (all) => [...all, text])), []),
});
const ListImpl = Program.implement(List, {
  uses: [items, busy, total, ids, links, reads, undo, fetch],
  handlers: {
    add: Effect.fnUntraced(function* ({ text }) {
      const id = yield* Sequence.next(ids);
      yield* State.update(items, (all) => [...all, text]);
      yield* State.update(total, (n) => n + 1);
      return new Added({ id });
    }),
    list: RateLimit.guard(reads, () => Effect.map(State.get(items), (all) => new Listed({ all }))),
    import: ({ text }) => Effect.as(State.update(items, (all) => [...all, text]), []),
    drop: ({ text }) => Effect.as(State.update(items, (all) => all.filter((each) => each !== text)), []),
    fetch: () => Effect.as(Effect.andThen(State.set(busy, true), Command.request(fetch, {})), []),
    link: () => Effect.map(Sequence.next(links), (id) => new Added({ id })),
    ...undo.handlers,
  },
});
type P = Process.Process<typeof List, any>;
const open = Process.make(ListImpl, { id: "list" });
const now = (process: P) => process.query(Effect.all([State.get(items), State.get(total)]));

it.effect("T9: undo takes back every state of a step, over libraries, but no id; redo; twice; over a restart", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    yield* life(disk, Effect.gen(function* () {
      const list = yield* open;
      yield* list.send("add", { text: "one" });
      yield* list.send("add", { text: "two" });
      yield* list.send("undo", {});
      expect(yield* now(list)).toEqual([["one"], 1]);
    }));
    yield* life(disk, Effect.gen(function* () {
      const list = yield* open;
      yield* list.send("undo", {});
      expect(yield* now(list)).toEqual([[], 0]);
      expect(yield* list.send("undo", {})).toMatchObject([{ _tag: "nothing-to-undo" }]);
      yield* list.send("redo", {});
      yield* list.send("redo", {});
      expect(yield* now(list)).toEqual([["one", "two"], 2]);
      yield* list.send("undo", {});
      expect(yield* list.send("add", { text: "three" })).toMatchObject([{ id: 3 }]);
      // What the undone step said stays said.
      expect((yield* Stream.runCollect(list.events())).map(({ event }) => event._tag).slice(0, 3)).toEqual(["added", "added", "undone"]);
    }));
  }));

describe("in company", () => {
  it.effect("U-a, U-b, U-c, tx: a limit and a second sequence that nobody told Undo of are left alone", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const list = yield* open;
      yield* list.send("add", { text: "a mistake" });
      yield* list.send("list", {});
      yield* list.send("list", {});
      expect(yield* list.send("link", {})).toMatchObject([{ id: 1 }]);
      expect(yield* list.send("undo", {})).toMatchObject([{ _tag: "undone", input: "add" }]);
      expect(yield* now(list)).toEqual([[], 0]);
      expect(yield* Effect.flip(list.send("list", {}))).toMatchObject({ _tag: "RateLimited" });
      expect(yield* list.send("link", {})).toMatchObject([{ id: 2 }]);
      yield* TestClock.adjust("1 minute");
      expect(yield* list.send("list", {})).toMatchObject([{ all: [] }]);
    })));

  it.effect("sql, workflow: an input that asked the host is two steps, and one undo takes back both", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const list = yield* open;
      yield* list.send("add", { text: "one" });
      yield* list.ask("fetch", {});
      expect(yield* list.query(Effect.all([State.get(items), State.get(busy)]))).toEqual([["one", "fetched"], false]);
      expect(yield* list.send("undo", {})).toMatchObject([{ _tag: "undone", input: "fetch" }]);
      expect(yield* list.query(Effect.all([State.get(items), State.get(busy)]))).toEqual([["one"], false]);
      yield* list.send("undo", {});
      expect((yield* now(list))[0]).toEqual([]);
      yield* list.send("redo", {});
      yield* list.send("redo", {});
      expect((yield* now(list))[0]).toEqual(["one", "fetched"]);
    })));

  it.effect("OPEN: undo between a request and its answer: the answer still lands, and is a change of its own to undo", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const list = yield* open;
      yield* list.send("fetch", {});
      yield* list.send("undo", {});
      yield* quiet;
      expect((yield* now(list))[0]).toEqual(["fetched"]);
    })));

  it.effect("tx, workflow, cluster: undo never wipes what an unrelated writer changed since: it refuses, and says which state", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const kept = Undo.make("other", { except: [total] });
      const Other = Program.make("other", { inputs: { type: {} } }).pipe(Program.include(Undo.Protocol));
      const sync = Command.make("sync", {
        payload: {}, success: Schema.String, run: () => Effect.succeed("synced"),
        onSuccess: (text) => Effect.as(State.update(items, (all) => [...all, text]), []),
      });
      const impl = Program.implement(Other, {
        uses: [items, total, kept, sync],
        handlers: { type: () => Effect.as(State.update(items, (all) => [...all, "typed"]), []), ...kept.handlers },
      });
      const process = yield* Process.make(impl, { id: "other" });
      yield* process.send("type", {});
      // A library's own background step: it has no input behind it, so it is nobody's to undo.
      yield* process.journal.commit(Effect.map(State.update(items, (all) => [...all, "synced"]), () => ({ value: undefined })), {});
      expect(yield* process.send("undo", {})).toMatchObject([{ _tag: "cannot-undo", state: "items", reason: "overtaken" }]);
      expect(yield* process.query(State.get(items))).toEqual(["typed", "synced"]);
      // It is passed over, so that an older input is not stuck behind it.
      expect(yield* process.send("undo", {})).toMatchObject([{ _tag: "nothing-to-undo" }]);
    })));

  it.effect("an undo that can take back one state and not the other takes back neither", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const list = yield* open;
      yield* list.send("add", { text: "one" });
      yield* list.journal.commit(Effect.map(State.update(items, (all) => [...all, "synced"]), () => ({ value: undefined })), {});
      expect(yield* list.send("undo", {})).toMatchObject([{ _tag: "cannot-undo", state: "items" }]);
      expect(yield* now(list)).toEqual([["one", "synced"], 1]);
    })));

  it.effect("service, U5: two undos in one program, each over its own states, do not see each other", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const a = State.make("a", { schema: Schema.Int, defaultValue: () => 0 });
      const b = State.make("b", { schema: Schema.Int, defaultValue: () => 0 });
      const undoA = Undo.make("a", { except: [b] });
      const undoB = Undo.make("b", { except: [a] });
      const Two = Program.make("two", { inputs: { a: {}, b: {}, undoA: {}, undoB: {} }, events: Undo.Protocol.events });
      const process = yield* Process.make(Program.implement(Two, {
        uses: [a, b, undoA, undoB],
        handlers: {
          a: () => Effect.as(State.update(a, (n) => n + 1), []),
          b: () => Effect.as(State.update(b, (n) => n + 1), []),
          undoA: undoA.handlers.undo,
          undoB: undoB.handlers.undo,
        },
      }), { id: "two" });
      for (const input of ["a", "b", "undoA", "undoB"] as const) yield* process.send(input, {});
      expect(yield* process.query(Effect.all([State.get(a), State.get(b)]))).toEqual([0, 0]);
    })));

  it.effect("tx, service, sql: the audit trail needs no place in the program, no order, and undo cannot erase it", () =>
    life(new Store.Disk(), Effect.gen(function* () {
      const list = yield* open;
      yield* list.send("add", { text: "one" }, { id: "m1" });
      yield* list.ask("fetch", {});
      yield* list.send("undo", {});
      const lines = (yield* Stream.runCollect(Audit.trail(list))).map(({ changed, name, root, said }) => [name, root, changed, said]);
      expect(lines).toEqual([
        ["add", 1, ["Sequence/ids", "items", "total"], ["added"]],
        ["fetch", 2, ["busy"], []],
        ["fetch", 2, ["busy", "items"], []],
        ["undo", 4, ["items", "busy", "Undo/list"], ["undone"]],
      ]);
    })));
});

it.effect("U-e, U-f: a write taken back out of turn is refused as a typed error, never put on another value", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const { Journal, Step } = yield* Effect.promise(() => import("../state/index.ts"));
    const journal = yield* Journal.open("j", { states: [items] });
    for (const text of ["one", "two", "three"]) yield* journal.step(State.update(items, (all) => [...all, text]));
    yield* journal.step(State.update(items, (all) => all.map((each) => (each === "two" ? "TWO" : each)))); // step 4
    yield* journal.step(State.update(items, (all) => all.slice(1))); // every item moves up by one
    const takeBack = Effect.flatMap(Step.history, (past) => Step.revert(past[3]!.writes[0]!));
    expect(yield* Effect.flip(journal.step(takeBack))).toMatchObject({ _tag: "CannotMove", state: "items", reason: "overtaken" });
    expect(yield* journal.query(State.get(items))).toEqual(["TWO", "three"]);
  })));

it.effect("60 drawn histories of changes, undo, redo, limits and restarts agree with a plain list, with a snapshot every few steps", () =>
  Effect.gen(function* () {
    for (let seed = 1; seed <= 60; seed++) {
      let r = seed * 31;
      const next = (n: number) => (r = (r * 48271) % 2147483647) % n;
      const disk = new Store.Disk();
      // The first is "never written". Writing the default over it is a change: what was set stays when the default changes.
      let states: Array<ReadonlyArray<string> | undefined> = [undefined];
      let at = 0;
      let steps = 40;
      while (steps > 0)
        yield* life(disk, Effect.gen(function* () {
          const list = yield* Process.make(ListImpl, { id: "list", snapshotEvery: 5 });
          for (let n = next(9) + 1; n > 0 && steps > 0; n--, steps--) {
            const roll = next(10);
            const change = (to: ReadonlyArray<string>) => {
              if (JSON.stringify(to) === JSON.stringify(states[at])) return;
              states = [...states.slice(0, at + 1), to];
              at++;
            };
            if (roll < 4) {
              yield* list.send("add", { text: `${steps}` });
              change([...(states[at] ?? []), `${steps}`]);
            } else if (roll < 5) {
              const text = states[at]?.[0] ?? "none";
              yield* list.send("drop", { text });
              change((states[at] ?? []).filter((each) => each !== text));
            } else if (roll < 8) {
              yield* list.send("undo", {});
              if (at > 0) at--;
            } else if (roll < 9) {
              yield* list.send("redo", {});
              if (at < states.length - 1) at++;
            } else yield* Effect.exit(list.send("list", {}));
            expect([seed, steps, (yield* now(list))[0]]).toEqual([seed, steps, states[at] ?? []]);
          }
        }));
    }
  }));

it.effect("undo reaches back only as far as the history is remembered, and then says there is nothing", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const list = yield* Process.make(ListImpl, { id: "list", remember: 3 });
    for (const text of ["1", "2", "3", "4", "5"]) yield* list.send("add", { text });
    const said = yield* Effect.forEach([1, 2, 3, 4], () => Effect.map(list.send("undo", {}), ([event]) => event!._tag));
    expect(said).toEqual(["undone", "undone", "nothing-to-undo", "nothing-to-undo"]);
  })));
