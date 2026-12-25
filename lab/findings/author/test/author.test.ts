/**
 * The author's page, run. `../Notes.ts` is the page itself. Each test's name says what it pins.
 * SLIPS THROUGH marks an edit that compiles and is wrong.
 */
import { Effect, Schema, TxRef } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { describe, expect, it } from "vitest";

import { Program as Joined, State as JoinedState } from "../../../candidates/joined/kalfa/index.ts";
import { folder, one, rows, said } from "../../../candidates/joined/test/support.ts";
import { Program, State } from "../kalfa.ts";
import { Notes, NotesLive } from "../Notes.ts";
import * as T from "../transition.ts";
import * as Bad from "../types.ts";

const open = (dir: string, program: { readonly program: Joined.Any }, layer: unknown) =>
  one(dir, program.program, layer as never, { id: "p" });
const flat = (value: unknown) => JSON.stringify(value).replace(/\s+/g, " ");

describe("the page as it is written", () => {
  it("a save answers with the note and the output shows it. Undo takes it back, the id is not given again, and all of it is there after a reopen", async () => {
    const dir = folder();
    const p = await open(dir, Notes, NotesLive);
    expect(await p.tell("save", { text: "a" })).toEqual({ id: 1, text: "a", archived: false });
    expect(await p.tell("save", { text: "b" })).toEqual({ id: 2, text: "b", archived: false });
    expect(await p.tell("undo", {})).toBe(true);
    expect(await p.run(p.p.view("active" as never))).toEqual([
      { id: 1, text: "a", archived: false },
    ]);
    expect(await p.tell("save", { text: "c" })).toMatchObject({ id: 3 });
    await p.kill();
    const again = await open(dir, Notes, NotesLive);
    expect(
      ((await again.run(again.p.view("active" as never))) as ReadonlyArray<{ id: number }>).map(
        ({ id }) => id,
      ),
    ).toEqual([1, 3]);
    expect(await again.tell("undo", {})).toBe(true);
    expect(await again.tell("save", { text: "d" })).toMatchObject({ id: 4 });
    await again.kill();
  });

  it("a typed failure is the answer and says nothing to listeners. An archive sent again after undo gets its first answer, with no second event, and the output has the note back", async () => {
    const dir = folder();
    const p = await open(dir, Notes, NotesLive);
    await p.tell("save", { text: "a" });
    expect(flat(await p.exit("archive", { id: 9 }))).toContain(`"error":{"_tag":"Missing","id":9}`);
    expect(said(dir, "p")).toEqual([]);
    expect(await p.tell("archive", { id: 1 }, "m1")).toEqual({ id: 1, text: "a", archived: true });
    expect(await p.tell("undo", {})).toBe(true);
    expect(await p.tell("archive", { id: 1 }, "m1")).toEqual({ id: 1, text: "a", archived: true });
    expect(said(dir, "p")).toEqual([{ archived: { id: 1 } }]);
    expect(await p.run(p.p.view("active" as never))).toEqual([
      { id: 1, text: "a", archived: false },
    ]);
    await p.kill();
  });
});

describe("a failure after the id is taken", () => {
  class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}
  const Checked = Program.make("checked", {
    inputs: RpcGroup.make(
      Rpc.make("save", { payload: { text: Schema.String }, success: Schema.Int, error: Refused }),
    ),
    outputs: { next: Schema.Int },
  });
  const CheckedLive = Checked.toLayer(
    Effect.gen(function* () {
      const ids = yield* State.make("next-id", { schema: Schema.Int, defaultValue: () => 7 });
      const kept = yield* State.make("kept", {
        schema: Schema.Array(Schema.Int),
        defaultValue: () => [],
      });
      return {
        outputs: { next: State.get(ids) },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }: { text: string }) {
            const id = yield* State.modify(ids, (n) => [n, n + 1] as const);
            if (text === "no") return yield* new Refused();
            if (text === "die") return yield* Effect.die(new Error("injected"));
            yield* State.update(kept, (all) => [...all, id]);
            return id;
          }),
        },
      };
    }),
  );

  it("typed: both writes go back. The next save gets 7, also after a reopen", async () => {
    const dir = folder();
    const p = await open(dir, Checked, CheckedLive);
    expect(flat(await p.exit("save", { text: "no" }))).toContain(`"_tag":"Refused"`);
    expect(await p.run(p.p.view("next" as never))).toBe(7);
    await p.kill();
    const again = await open(dir, Checked, CheckedLive);
    expect(await again.tell("save", { text: "a" })).toBe(7);
    expect(await again.run(again.p.view("next" as never))).toBe(8);
    await again.kill();
  });

  it("not typed: nothing is kept either, and the process stops. The same message runs again at every open, so it stops again until the code is mended", async () => {
    const dir = folder();
    const p = await open(dir, Checked, CheckedLive);
    expect(flat(await p.exit("save", { text: "die" }))).toContain(`"_tag":"Stopped"`);
    await p.kill().catch(() => {});
    const again = await open(dir, Checked, CheckedLive);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(flat(await again.run(Effect.exit(again.p.view("next" as never))))).toContain(
      `"_tag":"Stopped"`,
    );
    expect(rows(dir, "steps/p").filter(({ type }) => type === "step")).toEqual([]);
    await again.kill().catch(() => {});
  });
});

describe("edits that compile and are wrong", () => {
  it("SLIPS THROUGH, the first: a reply of the right type and a wrong value. The answer cannot be saved, the process stops, and it stops again at every open", async () => {
    const dir = folder();
    const p = await open(dir, Bad.Pad, Bad.wrongValue);
    expect(flat(await p.exit("save", { text: "a" }))).toContain("Expected an integer");
    await p.kill().catch(() => {});
    const again = await open(dir, Bad.Pad, Bad.wrongValue);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(flat(await again.run(Effect.exit(again.p.view("active" as never))))).toContain(
      "Expected an integer",
    );
    await again.kill().catch(() => {});
  });

  it("a reply with a field more than was declared: the field is not in the answer and not on record", async () => {
    const dir = folder();
    const p = await open(dir, Bad.Pad, Bad.moreFields);
    expect(await p.tell("save", { text: "a" })).toEqual({ id: 1, text: "a", archived: false });
    expect(flat(rows(dir, "").map(({ body }) => body))).not.toContain("secret");
    await p.kill();
  });

  it("an undeclared handler or output that was not compiled is refused when the program opens, and nothing is served", async () => {
    const layer = Bad.Pad.toLayer(
      Effect.succeed({
        outputs: { active: Effect.succeed([]), all: Effect.succeed([]) },
        inputs: {},
      } as never),
    );
    await expect(open(folder(), Bad.Pad, layer)).rejects.toThrow();
  });
});

describe("returning the outputs, against registering them", () => {
  it("registering, the joined kernel's form: an output that is declared and never registered compiles, and is refused when the program opens", async () => {
    const Registered = Joined.make("registered", {
      inputs: { tick: {} },
      views: { active: Schema.Int },
    });
    const layer = Registered.toLayer(
      Effect.gen(function* () {
        const n = yield* JoinedState.make("n", { schema: Schema.Int, defaultValue: () => 0 });
        // The line that is missing: yield* Registered.view("active", JoinedState.get(n))
        return Registered.of({ tick: () => JoinedState.update(n, (n) => n + 1) });
      }),
    );
    await expect(one(folder(), Registered, layer as never, { id: "p" })).rejects.toThrow(
      `the view "active" is declared, and construction does not say how it is read`,
    );
  });
  // Returning: the same omission does not compile. It is case 1 of `../types.ts`.
});

describe("two private histories of one helper", () => {
  const History = Schema.Struct({
    current: Schema.Array(Schema.String),
    previous: Schema.NullOr(Schema.Array(Schema.String)),
  });
  const undoable = (name: string) =>
    Effect.gen(function* () {
      const history = yield* State.make(name, {
        schema: History,
        defaultValue: () => ({ current: [], previous: null }),
      });
      return {
        get: Effect.map(State.get(history), (h) => h.current),
        add: (text: string) =>
          State.update(history, (h) => ({ current: [...h.current, text], previous: h.current })),
      };
    });
  const Two = Program.make("two", {
    inputs: RpcGroup.make(
      Rpc.make("note", { payload: { text: Schema.String } }),
      Rpc.make("draft", { payload: { text: Schema.String } }),
    ),
    outputs: { notes: Schema.Array(Schema.String), drafts: Schema.Array(Schema.String) },
  });
  const layer = (reversed: boolean) =>
    Two.toLayer(
      Effect.gen(function* () {
        const [notes, drafts] = reversed
          ? (yield* Effect.all([undoable("drafts"), undoable("notes")])).toReversed()
          : yield* Effect.all([undoable("notes"), undoable("drafts")]);
        return {
          outputs: { notes: notes!.get, drafts: drafts!.get },
          inputs: {
            note: ({ text }: { text: string }) => notes!.add(text),
            draft: ({ text }: { text: string }) => drafts!.add(text),
          },
        };
      }),
    );

  it("made in the other order, each reopens with its own contents. The same key twice is refused when the program opens", async () => {
    const dir = folder();
    const p = await open(dir, Two, layer(false));
    await p.tell("note", { text: "tea" });
    await p.tell("draft", { text: "coffee" });
    await p.kill();
    const again = await open(dir, Two, layer(true));
    expect(await again.run(again.p.view("notes" as never))).toEqual(["tea"]);
    expect(await again.run(again.p.view("drafts" as never))).toEqual(["coffee"]);
    await again.kill();
    const twice = Two.toLayer(
      Effect.gen(function* () {
        const [notes, drafts] = yield* Effect.all([undoable("notes"), undoable("notes")]);
        return {
          outputs: { notes: notes.get, drafts: drafts.get },
          inputs: {
            note: ({ text }: { text: string }) => notes.add(text),
            draft: ({ text }: { text: string }) => drafts.add(text),
          },
        };
      }),
    );
    await expect(open(folder(), Two, twice)).rejects.toThrow();
  });
});

describe("one pure transition on a TxRef and on durable State", () => {
  class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}
  const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
  const BookSchema = Schema.Struct({
    notes: Schema.Array(Note),
    previous: Schema.NullOr(Schema.Array(Note)),
    next: Schema.Int,
  });
  const Book = Program.make("book", {
    inputs: RpcGroup.make(
      Rpc.make("save", { payload: { text: Schema.String }, success: Note, error: Refused }),
      Rpc.make("undo", { payload: {}, success: Schema.Boolean }),
    ),
    outputs: { book: BookSchema },
  });
  const BookLive = Book.toLayer(
    Effect.gen(function* () {
      const book = yield* State.make("book", { schema: BookSchema, defaultValue: () => T.empty });
      return {
        outputs: { book: State.get(book) },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }: { text: string }) {
            const note = yield* State.modify(book, (now) => T.save(now, text));
            // The failure comes after the write, so the id is taken when it fails.
            if (text === "no") return yield* new Refused();
            return note;
          }),
          undo: () => State.modify(book, T.undo),
        },
      };
    }),
  );
  const steps = ["a", "no", "b", "undo", "c"] as const;

  it("the same five inputs leave the same book in both, and the failed save keeps nothing in either", async () => {
    // In memory: the function is given to `TxRef.modify`, and `Effect.tx` is what takes a failed save back.
    const inMemory = await Effect.runPromise(
      Effect.gen(function* () {
        const ref = yield* TxRef.make(T.empty);
        const save = (text: string) =>
          Effect.tx(
            Effect.gen(function* () {
              const note = yield* TxRef.modify(ref, (now) => T.save(now, text));
              if (text === "no") return yield* new Refused();
              return note;
            }),
          );
        for (const step of steps)
          yield* Effect.exit(
            step === "undo"
              ? Effect.asVoid(Effect.tx(TxRef.modify(ref, T.undo)))
              : Effect.asVoid(save(step)),
          );
        return yield* Effect.tx(TxRef.get(ref));
      }),
    );
    // Durable: the function is given to `State.modify`, and the step is what takes a failed save back.
    const dir = folder();
    const p = await open(dir, Book, BookLive);
    for (const step of steps)
      await (step === "undo" ? p.exit("undo", {}) : p.exit("save", { text: step }));
    await p.kill();
    const again = await open(dir, Book, BookLive);
    const durable = await again.run(again.p.view("book" as never));
    await again.kill();
    expect(durable).toEqual(inMemory);
    expect(inMemory).toEqual({
      notes: [
        { id: 1, text: "a", archived: false },
        { id: 3, text: "c", archived: false },
      ],
      previous: [{ id: 1, text: "a", archived: false }],
      next: 4,
    });
  });
});
