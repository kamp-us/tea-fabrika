/** The other side of four splits, on the same kernel. */
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { Process, Program } from "../program/index.ts";
import { NotesImpl } from "../programs/Notes.ts";
import * as Construction from "../readings/Construction.ts";
import { NotesAsList } from "../readings/NotesAsList.ts";
import { NotesByConstruction } from "../readings/NotesByConstruction.ts";
import * as Saying from "../readings/Saying.ts";
import { State, Store } from "../state/index.ts";
import { life } from "./kit.ts";

it.effect("one list or one state for each note, and with no `uses`: 30 drawn runs say the same", () =>
  Effect.gen(function* () {
    for (let seed = 1; seed <= 30; seed++) {
      let r = seed * 7;
      const next = (n: number) => (r = (r * 48271) % 2147483647) % n;
      const inputs = Array.from({ length: 30 }, () => {
        const roll = next(10);
        if (roll < 4) return ["save", { text: `note ${next(5)}` }] as const;
        if (roll < 6) return ["archive", { id: next(8) }] as const;
        return [(["find", "undo", "undo", "redo"] as const)[next(4)]!, { text: "" }] as const;
      });
      const run = (impl: typeof NotesImpl | typeof NotesAsList | typeof NotesByConstruction) =>
        life(new Store.Disk(), Effect.gen(function* () {
          const process = yield* Process.make(impl as any as typeof NotesImpl, { id: "notes" });
          return yield* Effect.forEach(inputs, ([input, payload]) => process.send(input as "find", payload as { text: string }));
        }));
      expect([seed, yield* run(NotesImpl)]).toEqual([seed, yield* run(NotesAsList)]);
      expect([seed, yield* run(NotesByConstruction)]).toEqual([seed, yield* run(NotesAsList)]);
    }
  }));

it.effect("a handler that says its events, and says part of them before it fails", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    class Took extends Schema.TaggedClass<Took>()("took", { n: Schema.Int }) {}
    const Stock = Program.make("stock", { inputs: { take: { n: Schema.Int } }, events: [Took], error: Schema.Literal("empty") });
    const left = State.make("left", { schema: Schema.Int, defaultValue: () => 3 });
    const impl = Program.implement(Stock, {
      uses: [left],
      handlers: {
        take: Saying.handler(({ n }: { readonly n: number }, say: Saying.Say<Took>) =>
          Effect.gen(function* () {
            for (let i = 1; i <= n; i++) {
              if ((yield* State.get(left)) === 0) return yield* Effect.fail("empty" as const);
              yield* State.update(left, (all) => all - 1);
              yield* say(new Took({ n: i }));
            }
          }),
        ),
      },
    });
    const stock = yield* Process.make(impl, { id: "stock" });
    expect(yield* stock.send("take", { n: 2 })).toMatchObject([{ n: 1 }, { n: 2 }]);
    expect(yield* Effect.flip(stock.send("take", { n: 2 }))).toBe("empty");
    expect(yield* stock.query(State.get(left))).toBe(1);
  })));

it.effect("parts made in construction, with no list: a clash, a rename and a dropped field stop the start, and a state from outside dies at its first use", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const P = Program.make("p", { inputs: { go: {} } });
    const int = { schema: Schema.Int, defaultValue: () => 0 };
    const counting = (name: string, options?: { readonly renamed: { readonly [old: string]: string } }) =>
      Construction.implement(P, Effect.gen(function* () {
        const count = yield* Construction.has(State.make(name, int));
        return { go: () => Effect.as(State.update(count, (n) => n + 1), []) };
      }), options);
    const open = (impl: Program.Implementation<typeof P, string, unknown>) =>
      life(disk, Effect.flatMap(Process.make(impl as Program.Implementation<typeof P, string, never>, { id: "p" }), (p) => Effect.andThen(p.send("go", {}), Effect.sync(() => p.journal.head()))));
    expect(yield* open(counting("a"))).toBe(1);
    expect(yield* open(counting("a"))).toBe(2);
    expect(yield* Effect.flip(open(counting("b")))).toMatchObject({ _tag: "Refused", name: "a", reason: "unknown" });
    expect(yield* open(counting("b", { renamed: { a: "b" } }))).toBe(3);
    const wide = State.make("b", { schema: Schema.Struct({ n: Schema.Int }) });
    expect(yield* Effect.flip(open(Construction.implement(P, Effect.as(Construction.has(wide), { go: () => Effect.succeed([]) }))))).toMatchObject({ _tag: "Refused", name: "b" });
    expect(() => Construction.implement(P, Effect.gen(function* () {
      yield* Construction.has(State.make("same", int));
      yield* Construction.has(State.make("same", int));
      return { go: () => Effect.succeed([]) };
    }))).toThrow(/same/);
    const outside = State.make("outside", int);
    expect(String(yield* Effect.exit(open(Construction.implement(P, Effect.as(Construction.has(State.make("b", int)), { go: () => Effect.as(State.set(outside, 1), []) })))))).toMatch(/not listed/);
  }));
