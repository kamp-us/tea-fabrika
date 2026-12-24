// T9. Undo by retraction, and by compensating events.
import { it } from "@effect/vitest";
import { Context, Effect, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";

import { type Disk, disk, layerDisk } from "../../../contenders/eventlog/journals.ts";
import { emit, event, fold, program, read, Retracted, spawn, step } from "../../../contenders/eventlog/kernel.ts";
import * as UndoInverse from "../../../contenders/eventlog/lib/undo-inverse.ts";
import * as Undo from "../../../contenders/eventlog/lib/undo.ts";
import { active, Notes } from "../../../contenders/eventlog/programs/notes.ts";
import { Host, lastScan, run, told, Watch } from "../../../contenders/eventlog/programs/watch.ts";
import { broken } from "./law.ts";

const on = (d: Disk) => Effect.provide(layerDisk(d));
const Item = Schema.Struct({ id: Schema.String });
const Put = event("shelf/put", Item);
const Asked = event("shelf/asked", Item);
const shelf = fold("shelf", [] as ReadonlyArray<string>).on(Put, (s, { id }) => [...s, id]);

it.effect("U1 undo in a program with a timer stops the timer for good, and it spins", () =>
  Effect.gen(function* () {
    const d = disk();
    let asked = 0;
    const host = Layer.succeed(
      Host,
      Host.of({ changedFiles: () => Effect.sync(() => (asked++, [{ path: "a.md", change: "modified" }])) }),
    );
    // Watch opts in to Undo with the one line the README asks for.
    const undo = Undo.make();
    const UndoWatch = program("watch", { ...Watch.steps, ...undo.steps });
    const result = yield* Effect.gen(function* () {
      const watch = yield* spawn(UndoWatch, "w");
      yield* TestClock.setTime(1_000);
      yield* watch.send("scan", { folder: "docs" }, "scan-after:start");
      yield* TestClock.setTime(2_000);
      yield* watch.send("scan", { folder: "docs" }, "scan-after:1000");
      yield* watch.send("undo", {});
      // `lastScan` is 1000 again. The next id is "scan-after:1000", which is spent, so the send answers from the log.
      expect(yield* watch.query(read(lastScan))).toBe(1_000);
      const before = asked;
      let sends = 0;
      const counted = { ...watch, send: (...args: Parameters<typeof watch.send>) => (sends++, watch.send(...args)) };
      const timer = yield* Effect.forkChild(run(counted as any, "docs", 1_000));
      yield* TestClock.adjust(60_000); // a minute: about sixty scans are due
      for (let i = 0; i < 200; i++) yield* Effect.yieldNow;
      yield* Fiber.interrupt(timer);
      return { scans: asked - before, spins: sends > 200 };
    }).pipe(on(d), Effect.provide(host));
    // The lawful number: one overdue scan, then one each second.
    expect(result.scans).toBe(0);
    broken(result.spins, { law: false, observed: true });
  }),
);

it.effect("U2 undo of a scan makes Watch tell the same change twice", () =>
  Effect.gen(function* () {
    const host = Layer.succeed(
      Host,
      Host.of({ changedFiles: () => Effect.succeed([{ path: "a.md", change: "modified" }]) }),
    );
    const undo = Undo.make();
    const watch = yield* spawn(program("watch", { ...Watch.steps, ...undo.steps }), "w").pipe(on(disk()));
    const names: Array<string> = [];
    const scan = Effect.map(watch.send("scan", { folder: "docs" }), (es) => names.push(...es.map((e) => e.name)));
    yield* scan.pipe(Effect.provide(host));
    yield* watch.send("undo", {});
    expect(yield* watch.query(read(told))).toEqual({});
    yield* scan.pipe(Effect.provide(host));
    broken(names.filter((n) => n === "watch/changed").length, { law: 1, observed: 2 });
  }),
);

it.effect("U3 undo takes back a library's background commit, not what the person did, and that commit also kills redo", () =>
  Effect.gen(function* () {
    const Beat = event("heart/beat", Schema.Struct({})); // a stranger's library, as in the builder's own T4 test
    const undo = Undo.make();
    const Shelf = program("shelf", { put: step(Item, (i) => emit(Put(i))), ...undo.steps });
    const p = yield* spawn(Shelf, "s");
    yield* p.send("put", { id: "cup" });
    yield* p.transact(emit(Beat({})));
    yield* p.send("undo", {}); // the person wants the cup gone
    const afterUndo = yield* p.query(read(shelf));
    yield* p.send("undo", {});
    expect(yield* p.query(read(shelf))).toEqual([]);
    yield* p.transact(emit(Beat({}))); // the heart beats between the person's undo and redo
    yield* p.send("redo", {});
    const afterRedo = yield* p.query(read(shelf));
    broken({ afterUndo, afterRedo }, { law: { afterUndo: [], afterRedo: ["cup"] }, observed: { afterUndo: ["cup"], afterRedo: [] } });
  }).pipe(on(disk())),
);

it.effect("U4 editing `except` in a later version bends the undo history: a step can no longer be undone, redo restores another", () =>
  Effect.gen(function* () {
    const d = disk();
    const make = (undo: ReturnType<typeof Undo.make>) =>
      program("shelf", {
        put: step(Item, (i) => emit(Put(i))),
        ask: step(Item, (i) => emit(Asked(i))),
        ...undo.steps,
      });
    yield* Effect.gen(function* () {
      const v1 = yield* spawn(make(Undo.make()), "s");
      yield* v1.send("put", { id: "cup" }); // commit 0
      yield* v1.send("ask", { id: "?" }); // commit 1
      yield* v1.send("undo", {}); // takes back the question. The author sees it, and fixes the program:
    }).pipe(on(d));
    const after = yield* Effect.gen(function* () {
      const undo = Undo.make({ except: [Asked] });
      const v2 = yield* spawn(make(undo), "s");
      const said = (yield* v2.send("undo", {})).map((e) => e.name);
      return { said, shelf: yield* v2.query(read(shelf)) };
    }).pipe(on(d));
    // `Undid` pops the top of the stack without looking at the number it carries.
    broken(after, {
      law: { said: ["kalfa/retracted", "undo/undid"], shelf: [] },
      observed: { said: ["undo/nothing"], shelf: ["cup"] },
    });
  }),
);

it.effect("U5 two Undo libraries in one program share one stack in silence: the second one's `except` is ignored by history", () =>
  Effect.gen(function* () {
    // One Undo for each half of a program is a natural wish. `Undo.make` takes no name.
    const mine = Undo.make({ except: [Asked] });
    const yours = Undo.make({ except: [Put] });
    const Both = program("both", {
      put: step(Item, (i) => emit(Put(i))),
      ask: step(Item, (i) => emit(Asked(i))),
      undoPut: mine.steps.undo,
      undoAsk: yours.steps.undo,
    });
    const p = yield* spawn(Both, "b");
    yield* p.send("put", { id: "cup" });
    yield* p.send("ask", { id: "?" });
    yield* p.send("undoAsk", {});
    yield* p.send("undoPut", {}); // the cup was never undone, but `mine` already popped it
    broken(yield* p.query(read(shelf)), { law: [] as ReadonlyArray<string>, observed: ["cup"] });
  }).pipe(on(disk())),
);

it.effect("U6 any library can take back any commit: `Retracted` is a public event with no owner", () =>
  Effect.gen(function* () {
    const notes = yield* spawn(Notes, "n");
    yield* notes.send("save", { text: "mine" });
    // A stranger's library, called from any step, can write this. No type and no check says it may not.
    yield* notes.transact(emit(Retracted({ seq: 0 })));
    expect(yield* notes.query(read(active))).toEqual([]);
    yield* notes.send("undo", {}); // and Undo does not see it: the stranger's commit is on top of its stack
    broken((yield* notes.query(read(active))).length, { law: 1, observed: 0 });
  }).pipe(on(disk())),
);

it.effect("U7 a later step decided on what was undone: undo leaves a state no sequence of steps could reach", () =>
  Effect.gen(function* () {
    // Money comes in, then a background commit (an answer to the person, so it is in `except`) spends it.
    const In = event("purse/in", Schema.Struct({ n: Schema.Number }));
    const Out = event("purse/out", Schema.Struct({ n: Schema.Number }));
    const purse = fold("purse", 0).on(In, (s, { n }) => s + n).on(Out, (s, { n }) => s - n);
    const undo = Undo.make({ except: [Out] }); // money that left cannot be undone, so the author excepts it
    const Purse = program("purse", {
      add: step(In.schema, (i) => emit(In(i))),
      pay: step(Out.schema, ({ n }) =>
        Effect.gen(function* () {
          if ((yield* read(purse)) < n) return yield* Effect.fail("not enough" as const);
          yield* emit(Out({ n }));
        }),
      ),
      ...undo.steps,
    });
    const p = yield* spawn(Purse, "p");
    yield* p.send("add", { n: 10 });
    yield* p.send("pay", { n: 10 });
    yield* p.send("undo", {});
    // `pay` never lets the purse go below zero, and no code ran that could say no.
    broken((yield* p.query(read(purse))) >= 0, { law: true, observed: false });
  }).pipe(on(disk())),
);

it.effect("U8 compensating Undo: an event whose shape changed between the step and its undo kills undo for good, as a defect", () =>
  Effect.gen(function* () {
    const d = disk();
    // Version 1: archived { id }. The author has no Undo yet.
    const Archived1 = event("n/archived", Item);
    yield* Effect.gen(function* () {
      const p = yield* spawn(program("n", { archive: step(Item, (i) => emit(Archived1(i))) }), "n");
      yield* p.send("archive", { id: "n1" });
    }).pipe(on(d));
    // Version 2 opts in to Undo. `archived` must now carry the whole note (the builder's own test says so).
    const Note = Schema.Struct({ id: Schema.String, text: Schema.String });
    const Archived2 = event("n/archived", Note);
    const Unarchived = event("n/unarchived", Note);
    const undo = UndoInverse.make([UndoInverse.inverse(Archived2, (note) => [Unarchived(note)])]);
    const exit = yield* Effect.gen(function* () {
      const p = yield* spawn(program("n", { ...undo.steps }), "n");
      return yield* Effect.exit(p.send("undo", {}));
    }).pipe(on(d));
    const outcome =
      exit._tag === "Success" ? "undone" : exit.cause.reasons.some((r) => r._tag === "Die") ? "defect" : "typed error";
    broken(outcome, { law: "typed error", observed: "defect" });
    void Context;
  }),
);

it.effect("U8b the retract road does not care about the shape: the same change of shape is undone by number (this HOLDS)", () =>
  Effect.gen(function* () {
    const d = disk();
    yield* Effect.gen(function* () {
      const p = yield* spawn(program("n", { put: step(Item, (i) => emit(Put(i))) }), "n");
      yield* p.send("put", { id: "x" });
    }).pipe(on(d));
    const Put2 = event("shelf/put", Schema.Struct({ id: Schema.Number, label: Schema.String }));
    const shelf2 = fold("shelf2", 0).on(Put2, (n) => n + 1);
    const undo = Undo.make();
    yield* Effect.gen(function* () {
      const p = yield* spawn(program("n", { ...undo.steps }), "n");
      expect((yield* Effect.flip(p.query(read(shelf2))))._tag).toBe("FoldFailed");
      yield* p.send("undo", {});
      expect(yield* p.query(read(shelf2))).toBe(0); // retracting even heals a commit the new code cannot read
    }).pipe(on(d));
  }),
);
