// Does a library the builder never saw compose? The audit trail with Notes, Sequence and Undo, over the public surface only.
import { Effect, Schema } from "effect";
import * as Kalfa from "../../contenders/atom/kernel.ts";
import * as Undo from "../../contenders/atom/lib/undo.ts";
import { ids, Notes, notes, save } from "../../contenders/atom/programs/notes.ts";
import * as Audit from "./audit.ts";
import { breaks, holds, life, makeDisk } from "./claim.ts";

const text = Schema.Struct({ text: Schema.String });
const empty = Schema.Struct({});
const audit = Audit.make("audit", { keep: 3 });
const events = Schema.Union([...Notes.events.members, Undo.Undone, Undo.Redone, Undo.NothingToUndo]);
const what = (lines: ReadonlyArray<{ readonly what: string }>): ReadonlyArray<string> => lines.map((line) => line.what);

holds("a stranger's audit trail: atomic with the step, bounded, there after a restart, and it names the states of other libraries", {
  law: { lines: ["save b", "save c", "save d"] as ReadonlyArray<string>, firstKeys: ["notes/ids/next", "notes"] as ReadonlyArray<string> },
  body: () => {
    const disk = makeDisk();
    const program = Kalfa.make("n", {
      events,
      inputs: { save: Kalfa.input(text, (input) => audit.record("me", `save ${input.text}`, save(input))) },
    });
    return Effect.gen(function* () {
      const firstKeys = yield* life(
        disk,
        Effect.gen(function* () {
          const p = yield* Kalfa.open(program, "a");
          yield* p.send("save", { text: "a" });
          const keys = p.get(audit.lines)[0]!.keys;
          for (const each of ["b", "c", "d"]) yield* p.send("save", { text: each });
          yield* Effect.exit(p.step(Effect.andThen(audit.record("me", "lost", save({ text: "x" })), Effect.fail("boom"))));
          return keys;
        }),
      );
      return { lines: what(yield* life(disk, Effect.map(Kalfa.open(program, "a"), (p) => p.get(audit.lines)))), firstKeys };
    });
  },
});

const together = (order: "undo outside" | "audit outside", except: boolean) => {
  const undo = Undo.make("undo", { except: except ? [ids.state, audit.lines] : [ids.state] });
  const wrapped = (input: typeof text.Type) =>
    order === "undo outside"
      ? undo.track(audit.record("me", `save ${input.text}`, save(input)))
      : audit.record("me", `save ${input.text}`, undo.track(save(input)));
  const program = Kalfa.make("n", {
    events,
    inputs: { save: Kalfa.input(text, wrapped), undo: Kalfa.input(empty, () => undo.undo(Kalfa.say)) },
  });
  return life(
    makeDisk(),
    Effect.gen(function* () {
      const p = yield* Kalfa.open(program, "a");
      yield* p.send("save", { text: "a" });
      yield* p.send("undo", {});
      return { notes: p.get(notes).length, audit: what(p.get(audit.lines)) };
    }),
  );
};

breaks("audit inside undo.track: undo erases the audit line, unless the author knows to list the audit's state", {
  law: { notes: 0, audit: ["save a"] as ReadonlyArray<string> },
  observed: { notes: 0, audit: [] },
  body: () => together("undo outside", false),
});
holds("audit inside undo.track, with the audit's state left out by name", {
  law: { notes: 0, audit: ["save a"] as ReadonlyArray<string> },
  body: () => together("undo outside", true),
});
holds("audit outside undo.track", {
  law: { notes: 0, audit: ["save a"] as ReadonlyArray<string> },
  body: () => together("audit outside", false),
});

breaks("cost: twice as many saves under Undo take twice the storage (measured: about eight times)", {
  law: "2x",
  observed: "7x or more",
  body: () => {
    const undo = Undo.make("undo", { except: [ids.state] });
    const program = Kalfa.make("n", { events, inputs: { save: Kalfa.input(text, (input) => undo.track(save(input))) } });
    const bytes = (count: number) => {
      const disk = makeDisk();
      return Effect.map(
        life(disk, Effect.flatMap(Kalfa.open(program, "a"), (p) => Effect.repeat(p.send("save", { text: "buy tea and oats" }), { times: count - 1 }))),
        () => [...disk.bytes.values()].reduce((sum, value) => sum + value.length, 0),
      );
    };
    return Effect.gen(function* () {
      const [small, large] = [yield* bytes(100), yield* bytes(200)];
      console.log(`undo storage: 100 saves ${(small / 1e6).toFixed(1)} MB, 200 saves ${(large / 1e6).toFixed(1)} MB, ${(large / small).toFixed(1)}x`);
      return large / small >= 7 ? "7x or more" : "2x";
    });
  },
});
