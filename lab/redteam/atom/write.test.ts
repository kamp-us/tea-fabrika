// The write side: what a step really saves.
import { Effect, Exit, Fiber, Schema, Stream } from "effect";
import { Atom } from "effect/reactivity";
import * as Kalfa from "../../contenders/atom/kernel.ts";
import { Brief, notes as heardNotes } from "../../contenders/atom/programs/brief.ts";
import { Notes, notes } from "../../contenders/atom/programs/notes.ts";
import { breaks, holds, life, makeDisk, rest } from "./claim.ts";

const empty = Schema.Struct({});
const Done = Schema.TaggedStruct("done", {});
const done = Kalfa.say(Done.make({}));

// ---- the fourth default ----------------------------------------------------------------------------------------------

const title = Atom.make("old").pipe(Atom.serializable({ key: "title", schema: Schema.String }));
const count = Atom.make(1).pipe(Atom.serializable({ key: "count", schema: Schema.Int }));

breaks("T1: a step that writes a value its schema refuses still commits, without that value", {
  law: { step: "failed", events: 0, saved: { title: "old", count: 1 } },
  observed: { step: "succeeded", events: 1, saved: { title: "new", count: 1 } },
  body: () => {
    const disk = makeDisk();
    const program = Kalfa.make("p", {
      events: Done,
      inputs: {
        halve: Kalfa.input(empty, () =>
          Effect.gen(function* () {
            yield* Atom.set(title, "new");
            yield* Atom.update(count, (n) => n / 2); // 0.5 is not an Int. `number` hides it from tsc.
            yield* done;
          }),
        ),
      },
    });
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(life(disk, Effect.flatMap(Kalfa.open(program, "a"), (p) => p.send("halve", {}))));
      const saved = yield* life(disk, Effect.map(Kalfa.open(program, "a"), (p) => ({ title: p.get(title), count: p.get(count) })));
      return { step: Exit.isSuccess(exit) ? "succeeded" : "failed", events: Exit.isSuccess(exit) ? exit.value.events.length : 0, saved };
    });
  },
});

breaks("T1 with the builder's own programs: a misfit message is marked as handled and its content is dropped", {
  law: { records: 0, notes: [] as ReadonlyArray<unknown>, cursorMoved: false },
  observed: { records: 1, notes: [], cursorMoved: true },
  body: () => {
    const disk = makeDisk();
    return life(
      disk,
      Effect.gen(function* () {
        const from = yield* Kalfa.open(Notes, "n");
        const brief = yield* Kalfa.open(Brief, "b");
        yield* Kalfa.connect(from, "archived", brief, "heard"); // compiles: the builder's own `misfit`
        yield* from.send("save", { text: "x" });
        yield* from.send("archive", { id: 1 });
        yield* rest();
        const record = JSON.parse(disk.bytes.get("brief/b/step/1") ?? "null");
        return {
          records: brief.seq(),
          notes: [...brief.get(heardNotes)] as ReadonlyArray<unknown>,
          cursorMoved: record !== null && record.changes.some(([key]: [string]) => key.startsWith("~connect/")),
        };
      }),
    );
  },
});

// ---- a writable atom's `write` is not a setter -------------------------------------------------------------------------

// Upstream's documented shape: what you write (an item) is not what you read (the list).
const journal: Atom.Writable<ReadonlyArray<string>, string> & Atom.Serializable<any> = Atom.writable(
  (): ReadonlyArray<string> => [],
  (ctx, line: string) => ctx.setSelf([...ctx.get(journal), line]),
).pipe(Atom.serializable({ key: "journal", schema: Schema.Array(Schema.String) }));

breaks("Law 1: an atom with its own `write` is written twice, so memory and a restart disagree", {
  law: { live: ["one", "two"] as ReadonlyArray<unknown>, afterRestart: ["one", "two"] as ReadonlyArray<unknown> },
  observed: { live: ["one", ["one", "two"]], afterRestart: ["one", "two"] },
  body: () => {
    const disk = makeDisk();
    const program = Kalfa.make("p", {
      events: Done,
      inputs: { add: Kalfa.input(Schema.Struct({ line: Schema.String }), ({ line }) => Atom.set(journal, line)) },
    });
    return Effect.gen(function* () {
      const live = yield* life(
        disk,
        Effect.gen(function* () {
          const p = yield* Kalfa.open(program, "a");
          yield* p.send("add", { line: "one" });
          p.get(journal); // a page looks at it once
          yield* p.send("add", { line: "two" });
          return p.get(journal);
        }),
      );
      const afterRestart = yield* life(disk, Effect.map(Kalfa.open(program, "a"), (p) => p.get(journal)));
      return { live, afterRestart };
    });
  },
});

// ---- a keyed view --------------------------------------------------------------------------------------------------------

const total = Atom.make((get) => get(notes).length).pipe(Atom.serializable({ key: "total", schema: Schema.Int }));

breaks("a derived atom that somebody gives a key is saved, and never moves again", {
  law: [1, 2, 3],
  observed: [1, 1, 1],
  body: () => {
    const disk = makeDisk();
    const seen: Array<number> = [];
    const program = Kalfa.make("p", {
      events: Notes.events,
      inputs: {
        save: Kalfa.input(Schema.Struct({ text: Schema.String }), (input) =>
          Effect.gen(function* () {
            yield* Notes.inputs.save.handler(input);
            seen.push(yield* Atom.get(total));
          }),
        ),
      },
    });
    return life(
      disk,
      Effect.gen(function* () {
        const p = yield* Kalfa.open(program, "a");
        for (const text of ["a", "b", "c"]) yield* p.send("save", { text });
        return seen;
      }),
    );
  },
});

// ---- values shared by reference ------------------------------------------------------------------------------------------

const settings = Atom.make<any>({ tries: 0 }).pipe(Atom.serializable({ key: "settings", schema: Schema.Json }));

breaks("T1: a `Schema.Json` state changed in place leaks out of a failed step, and is never saved by a good one", {
  law: { afterFailure: 1, live: 3, afterRestart: 3 },
  observed: { afterFailure: 2, live: 3, afterRestart: 1 },
  body: () => {
    const disk = makeDisk();
    const program = Kalfa.make("p", { events: Done, inputs: {} });
    const bump = Atom.update(settings, (held: any) => {
      held.tries++;
      return held;
    });
    return Effect.gen(function* () {
      const [afterFailure, live] = yield* life(
        disk,
        Effect.gen(function* () {
          const p = yield* Kalfa.open(program, "a");
          yield* p.step(Atom.set(settings, { tries: 1 }));
          yield* Effect.exit(p.step(Effect.andThen(bump, Effect.fail("boom"))));
          let inStep = 0;
          yield* p.step(Effect.map(Atom.get(settings), (held: any) => void (inStep = held.tries)));
          yield* p.step(Effect.andThen(bump, done)); // succeeds
          return [inStep, (p.get(settings) as any).tries] as const;
        }),
      );
      const afterRestart = yield* life(disk, Effect.map(Kalfa.open(program, "a"), (p) => (p.get(settings) as any).tries));
      return { afterFailure, live, afterRestart };
    });
  },
});

// ---- a reader that breaks a writer -----------------------------------------------------------------------------------------

breaks("T1: a page whose view throws makes the writer's step die, though the step is saved", {
  law: { step: "succeeded", saved: 2 },
  observed: { step: "died", saved: 2 },
  body: () => {
    const disk = makeDisk();
    const view = Atom.make((get) => {
      if (get(notes).length > 1) throw new Error("a bug in a page's view");
      return get(notes).length;
    });
    return life(
      disk,
      Effect.gen(function* () {
        const p = yield* Kalfa.open(Notes, "a");
        yield* p.send("save", { text: "one" });
        yield* Effect.forkScoped(Stream.runDrain(p.changes(view)));
        yield* rest();
        const exit = yield* Effect.exit(p.send("save", { text: "two" }));
        return { step: Exit.isSuccess(exit) ? "succeeded" : "died", saved: disk.bytes.size };
      }),
    );
  },
});

// ---- work that outlives its step, and a step inside a step ---------------------------------------------------------------------

breaks("T4: a fiber a handler leaves behind writes into a dropped draft. The write dies and nobody is told", {
  law: { step: "succeeded", count: 2 },
  observed: { step: "succeeded", count: 1 },
  body: () => {
    const program = Kalfa.make("p", {
      events: Done,
      inputs: {
        go: Kalfa.input(empty, () =>
          Effect.andThen(Effect.forkDetach(Effect.andThen(Effect.sleep(5), Atom.set(count, 2))), done),
        ),
      },
    });
    return life(
      makeDisk(),
      Effect.gen(function* () {
        const p = yield* Kalfa.open(program, "a");
        const exit = yield* Effect.exit(p.send("go", {}));
        yield* rest(30);
        return { step: Exit.isSuccess(exit) ? "succeeded" : "failed", count: p.get(count) };
      }),
    );
  },
});

breaks("T4: a step taken inside a step of the same process waits for itself for ever, with no error", {
  law: { inner: "answered", nextInput: "answered" },
  observed: { inner: "still waiting", nextInput: "still waiting" },
  body: () =>
    life(
      makeDisk(),
      Effect.gen(function* () {
        const p = yield* Kalfa.open(Notes, "a");
        const inner = yield* Effect.forkChild(p.step(Effect.asVoid(p.send("save", { text: "x" })) as Effect.Effect<void>));
        yield* rest(30);
        const next = yield* Effect.forkChild(p.send("save", { text: "y" }));
        yield* rest(30);
        const say = (fiber: Fiber.Fiber<any, any>) => (fiber.pollUnsafe() === undefined ? "still waiting" : "answered");
        const result = { inner: say(inner), nextInput: say(next) };
        yield* Fiber.interrupt(inner);
        return result;
      }),
    ),
});

breaks("an atom with no key, set in a step, is forgotten as soon as the step waits (the `hold` workaround covers keyed atoms only)", {
  law: 5,
  observed: 0,
  body: () => {
    const scratch = Atom.make(0);
    let after = -1;
    return life(
      makeDisk(),
      Effect.gen(function* () {
        const p = yield* Kalfa.open(Kalfa.make("p", { events: Done, inputs: {} }), "a");
        yield* p.step(
          Effect.gen(function* () {
            yield* Atom.set(scratch, 5);
            yield* rest(5); // the step asks its host
            after = yield* Atom.get(scratch);
          }),
        );
        return after;
      }),
    );
  },
});

// ---- what we tried and could not break ---------------------------------------------------------------------------------------------

for (const where of ["before the write lands", "after it landed"] as const) {
  holds(`T3: an interrupt while the storage write is suspended, ${where}: memory and disk agree`, {
    law: { onDisk: 1, inMemory: 1, nextId: 2 },
    body: () => {
      const disk = makeDisk();
      const slow = () => Effect.sleep(20);
      if (where === "after it landed") disk.after = slow;
      else disk.before = slow;
      return life(
        disk,
        Effect.gen(function* () {
          const p = yield* Kalfa.open(Notes, "a");
          const fiber = yield* Effect.forkChild(p.send("save", { text: "x" }));
          yield* rest(5); // the write is under way
          yield* Fiber.interrupt(fiber);
          const again = yield* p.send("save", { text: "y" });
          return { onDisk: disk.bytes.size - 1, inMemory: p.get(notes).length - 1, nextId: (again.events[0] as any).note.id };
        }),
      );
    },
  });
}
