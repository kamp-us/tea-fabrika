/** The public surface, used in ways that compile. */
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";

import { Process, Program, State, Step, Store } from "../../contenders/service/kernel/index.ts";
import * as Undo from "../../contenders/service/lib/Undo.ts";
import * as Every from "../../contenders/service/lib/Every.ts";
import { notes, NotesLive } from "../../contenders/service/programs/notes.ts";
import { WatchLive, Worktree } from "../../contenders/service/programs/watch.ts";
import { life, log, names, settle, why } from "./kit.ts";

const Empty = Schema.Struct({});
const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
const add = count.update((n) => n + 1);
const Go = Program.make("go", { inputs: { go: Empty, other: Empty }, events: {}, error: Schema.String });
const go = (handler: Effect.Effect<void, string, any>, options: { around?: Program.Around; background?: Effect.Effect<unknown, unknown, any> } = {}) =>
  Program.implement(Go, { inputs: { go: () => handler, other: () => add }, ...options }) as Program.Implementation<typeof Go, never>;

it.effect("BREAKS: a read from outside with another shape claims the name, and the program's own next step dies", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    const asText = State.make("notes", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(NotesLive, "n");
        expect(yield* process.read(asText)).toEqual([]); // a page with a wrong or an old declaration. It only reads
        const exit = yield* Effect.exit(process.call("save", { text: "one" }));
        expect(why(exit)).toMatchObject({ _tag: "Down", cause: { _tag: "Duplicate", state: "notes" } });
      }),
    );
  }),
);

it.effect("BREAKS: `process.read(x)` is not lazy. Run twice, it answers with the states of the moment it was built", () =>
  Effect.gen(function* () {
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Process.make(NotesLive, "n");
        const view = Effect.map(process.read(notes), (all) => all.length);
        expect(yield* view).toBe(0);
        yield* process.call("save", { text: "one" });
        expect(yield* view).toBe(0); // one note is saved
        expect(yield* process.read(notes)).toHaveLength(1);
      }),
    );
  }),
);

it.effect("BREAKS T10: a value the types allow and the schema does not is a defect for the caller, not a typed error", () =>
  Effect.gen(function* () {
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Process.make(NotesLive, "n");
        const exit = yield* Effect.exit(process.call("save", { text: "" })); // a person pressed Enter on an empty line
        expect(exit._tag === "Failure" && exit.cause.reasons.map((reason) => reason._tag)).toEqual(["Die"]);
      }),
    );
  }),
);

it.effect("BREAKS T10: a state used in `background` with no `Self.run` compiles, and the fiber dies with no word", () =>
  Effect.gen(function* () {
    const live = Program.implement(Go, { inputs: { go: () => Effect.void, other: () => add }, background: Effect.andThen(add, Effect.never) });
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Process.make(live, "p"); // needs nothing more: the state and the right to write were taken out
        yield* settle;
        yield* process.call("other", {});
        expect(yield* process.read(count)).toBe(1);
      }),
    );
  }),
);

it.effect("BREAKS T10: `Process.Self` in a handler compiles, and the step dies for good", () =>
  Effect.gen(function* () {
    const live = Program.implement(Go, {
      inputs: { go: () => Effect.asVoid(Effect.orDie(Process.Self.use((self) => self.run(add)))), other: () => add },
    });
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Process.make(live, "p");
        const exit = yield* Effect.exit(process.call("go", {}));
        expect(String(why(exit).cause)).toContain("Service not found");
      }),
    );
  }),
);

it.effect("BREAKS T12: one defect in the host ends Watch's polling for good, and the process looks well", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(1_000_000);
    let asked = 0;
    const host = Worktree.of({
      changes: () => Effect.suspend(() => (++asked === 2 ? Effect.die(new Error("a hiccup")) : Effect.succeed([{ path: "a", change: `c${asked}` }]))),
    });
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Effect.provideService(Process.make(WatchLive("src", "30 seconds"), "w"), Worktree, host);
        yield* settle;
        for (let n = 0; n < 10; n++) {
          yield* TestClock.adjust("30 seconds");
          yield* settle;
        }
        expect(asked).toBe(2);
        expect(names(yield* process.events)).toEqual(["changed"]);
        expect(names(yield* process.call("scan", {}))).toEqual(["scanned"]); // it still answers, so nobody notices
      }),
    );
  }),
);

it.effect("BREAKS T1 in a wrapper: a step that a wrapper tries again keeps the failed try's writes", () =>
  Effect.gen(function* () {
    let tries = 0;
    const flaky = Effect.andThen(add, Effect.suspend(() => (++tries < 3 ? Effect.fail("not yet") : Effect.void)));
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Process.make(go(flaky, { around: (step) => Effect.retry(step, { times: 5 }) }), "p");
        yield* process.call("go", {});
        expect(yield* process.read(count)).toBe(3);
      }),
    );
  }),
);

it.effect("CONFIRMED T1: a typed failure beside an interrupted sibling is typed, and a step that interrupts itself stops the process", () =>
  Effect.gen(function* () {
    const tell = (body: Effect.Effect<void, string>) =>
      life(
        Store.makeDisk(),
        Effect.gen(function* () {
          const process = yield* Process.make(go(body), "p");
          return String(why(yield* Effect.exit(process.call("go", {}))));
        }),
      );
    const beside = Effect.all([Effect.never, Effect.andThen(Effect.yieldNow, Effect.fail("typed"))], { concurrency: "unbounded", discard: true });
    expect(yield* tell(beside)).toBe("typed");
    expect(yield* tell(Effect.interrupt)).toBe("Down");
  }),
);

it.effect("BREAKS law 1, past the types: an open JSON state changed in place is right in memory and old on disk", () =>
  Effect.gen(function* () {
    const doc = State.make("doc", { schema: Schema.Json, defaultValue: () => ({}) });
    const set = State.make("doc", { schema: Schema.Json, defaultValue: () => ({}) });
    const P = Program.make("p", { inputs: { init: Empty, change: Empty }, events: {} });
    const live = Program.implement(P, {
      inputs: {
        init: () => set.set({ n: 1 }),
        change: () =>
          Effect.flatMap(doc, (value) => {
            (value as { n: number }).n++;
            return doc.set(value);
          }),
      },
    });
    const disk = Store.makeDisk();
    const live1 = yield* life(disk, Effect.gen(function* () {
      const process = yield* Process.make(live, "p");
      yield* process.call("init", {});
      yield* process.call("change", {});
      return yield* process.read(doc);
    }));
    const live2 = yield* life(disk, Effect.flatMap(Process.make(live, "p"), (process) => process.read(doc)));
    expect(live1).toEqual({ n: 2 });
    expect(live2).toEqual({ n: 1 }); // the change looked like no change, since before and after were one object
  }),
);

it.effect("BREAKS Step.once: one key used twice in a step gives the first answer to both", () =>
  Effect.gen(function* () {
    const seen = State.make("seen", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
    const body = Effect.gen(function* () {
      for (const path of ["a", "b"]) {
        const text = yield* Step.once("read", Schema.String, Effect.succeed(`content of ${path}`));
        yield* seen.update((all) => [...all, text]);
      }
    });
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Process.make(go(body), "p");
        yield* process.call("go", {});
        expect(yield* process.read(seen)).toEqual(["content of a", "content of a"]);
      }),
    );
  }),
);

it.effect("Step.once in a background step records nothing", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    let asked = 0;
    yield* life(disk, Effect.gen(function* () {
      const process = yield* Process.make(go(Effect.void), "p");
      const body = Effect.flatMap(Step.once("k", Schema.Int, Effect.sync(() => ++asked)), (n) => count.set(n));
      yield* process.run(body);
      yield* process.run(body);
    }));
    expect(asked).toBe(2);
    expect(log(disk, "p").filter((record) => record._tag === "answer")).toEqual([]);
  }),
);

it.effect("BREAKS: a library that writes by name can brick a process: Step.restore checks nothing", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    const live = go(Step.restore("count", { version: 1, value: "not a number" }));
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(live, "p");
        yield* process.call("go", {}); // answered as well
        expect(why(yield* Effect.exit(process.call("other", {})))).toMatchObject({ _tag: "Down", cause: { _tag: "Unreadable" } });
      }),
    );
    // And after every restart, since the input waits at the front of the line.
    yield* life(disk, Effect.gen(function* () {
      const process = yield* Process.make(live, "p");
      expect(why(yield* Effect.exit(process.down))).toMatchObject({ _tag: "Down" });
    }));
  }),
);

it.effect("BREAKS T9 with T12: undo takes a tick back, so a change is told twice", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(1_000_000);
    const told = State.make("told", { schema: Schema.String, defaultValue: () => "" });
    const undo = Undo.make("undo");
    const W = Program.make("w", { inputs: { undo: Empty }, events: { changed: Schema.String, ...Undo.events } });
    const tick = Effect.gen(function* () {
      if ((yield* told) === "c1") return;
      yield* told.set("c1");
      yield* W.say("changed", "c1");
    });
    const live = Program.implement(W, {
      around: undo.track,
      background: Every.make("every", "30 seconds", tick).fiber,
      inputs: { undo: () => Effect.flatMap(undo.undo, (out) => (out ? W.say("undone", out) : W.say("nothing", {}))) },
    });
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Process.make(live, "w");
        yield* settle;
        yield* process.call("undo", {});
        yield* TestClock.adjust("30 seconds");
        yield* settle;
        expect(names(yield* process.events)).toEqual(["changed", "undone", "changed"]);
      }),
    );
  }),
);

it.effect("BREAKS T9: two Undos in one program: the outer one undoes the inner one's book-keeping, and neither takes its own state back", () =>
  Effect.gen(function* () {
    const a = State.make("a", { schema: Schema.Int, defaultValue: () => 0 });
    const b = State.make("b", { schema: Schema.Int, defaultValue: () => 0 });
    const undoA = Undo.make("undo/a", { except: [b] });
    const undoB = Undo.make("undo/b", { except: [a] });
    const P = Program.make("p", { inputs: { a: Empty, b: Empty, undoA: Empty, undoB: Empty }, events: {} });
    const live = (order: "ab" | "ba") =>
      Program.implement(P, {
        around: (step) => (order === "ab" ? undoA.track(undoB.track(step)) : undoB.track(undoA.track(step))),
        inputs: {
          a: () => a.update((n) => n + 1),
          b: () => b.update((n) => n + 1),
          undoA: () => Effect.asVoid(undoA.undo),
          undoB: () => Effect.asVoid(undoB.undo),
        },
      });
    const seen: Record<string, unknown> = {};
    for (const order of ["ab", "ba"] as const)
      yield* life(
        Store.makeDisk(),
        Effect.gen(function* () {
          const process = yield* Process.make(live(order), "p");
          yield* process.call("a", {});
          yield* process.call("b", {});
          yield* process.call("undoA", {});
          const afterA = yield* process.read(Effect.all([a, b]));
          yield* process.call("undoB", {});
          seen[order] = [afterA, yield* process.read(Effect.all([a, b]))];
        }),
      );
    // One `a`, one `b`, undo a, undo b should leave [0, 0]. Which half fails depends on the order of the wrappers.
    expect(seen).toEqual({ ab: [[1, 1], [1, 1]], ba: [[0, 1], [0, 1]] });
  }),
);

it.effect("WEAKER T1: a background step that dies is told to its caller, one that writes a bad value stops the whole process", () =>
  Effect.gen(function* () {
    const small = State.make("small", { schema: Schema.String.check(Schema.isMaxLength(3)), defaultValue: () => "" });
    const bad = go(Effect.void);
    yield* life(Store.makeDisk(), Effect.gen(function* () {
      const process = yield* Process.make(bad, "p");
      const exit = yield* Effect.exit(process.run(small.set("too long")));
      expect(why(exit)._tag).toBe("Down");
      expect(why(yield* Effect.exit(process.call("other", {})))._tag).toBe("Down");
      }));
    yield* life(Store.makeDisk(), Effect.gen(function* () {
      const process = yield* Process.make(bad, "p");
      const exit = yield* Effect.exit(process.run(Effect.die("boom")));
      expect(why(exit)).toBe("boom");
      expect((yield* Effect.exit(process.call("other", {})))._tag).toBe("Success");
    }));
  }),
);

it.effect("CONFIRMED T4: concurrent updates inside one step lose nothing", () =>
  Effect.gen(function* () {
    const lost: Array<number> = [];
    for (const size of [10, 1000, 5000]) {
      const body = Effect.forEach(Array.from({ length: size }), () => Effect.andThen(Effect.yieldNow, add), { concurrency: "unbounded", discard: true });
      yield* life(Store.makeDisk(), Effect.gen(function* () {
        const process = yield* Process.make(go(body), "p");
        yield* process.call("go", {});
        lost.push(size - (yield* process.read(count)));
      }));
    }
    expect(lost).toEqual([0, 0, 0]);
  }),
);
