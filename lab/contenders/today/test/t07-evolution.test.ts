/**
 * T7. Two hosts can load a changed program. A host that gives no versions (or the same one) lets the new code open the
 * old process under its name: that is the library's own behavior, tests (a) to (e). The product's host gives each build a
 * version: then an old process waits for its old code, or is moved by a checked change, tests (f).
 */
import { Process, Program, State } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Schema, SchemaTransformation } from "effect";
import { describe, expect, it } from "vitest";

import * as App from "../host/app.ts";
import * as Notes from "../programs/notes.fab.ts";
import * as Notes2 from "../programs/notes2.fab.ts";
import { folder, one, program, rows, saved, until } from "./support.ts";

const V1 = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const old = [
  { id: 1, text: "one", archived: false },
  { id: 2, text: "two", archived: true },
];
/** Notes with another way to keep them: `state` is what changes, `list` and `add` are how the code reads and writes it. */
const notesWith = <A>(
  state: State.State<any, A>,
  list: (value: A) => ReadonlyArray<any>,
  add: (value: A, note: { id: number; text: string; archived: boolean }) => A,
  before: Effect.Effect<void, never, any> = Effect.void,
) =>
  program("notes", { save: Schema.Struct({ text: Schema.String }), all: Schema.Struct({}) }, { notes: Schema.Array(Schema.Json) }, (d) => ({
    inputs: {
      save: ({ text }) =>
        Effect.gen(function* () {
          yield* before;
          const id = Math.max(0, ...list(yield* state).map((note) => note.id)) + 1;
          yield* state.update((value) => add(value, { id, text, archived: false }));
        }),
      all: () =>
        Effect.gen(function* () {
          yield* before;
          yield* Program.emit(d, "notes", list(yield* state) as never);
        }),
    },
  }));
const listOf = <S extends Schema.Codec<any, any, never, never>>(schema: S) =>
  State.make("notes", { schema: Schema.Array(schema), defaultValue: () => [] });
const push = (all: ReadonlyArray<any>, note: any) => [...all, note];
const v1 = () => notesWith(listOf(V1), (all) => all, push);

/** A folder where version 1 has saved notes 1 and 2, the second archived. */
const seeded = async () => {
  const dir = folder();
  const p = await one(dir, Notes);
  await p.tell("save", { text: "one" });
  await p.tell("save", { text: "two" });
  await p.tell("archive", { id: 2 });
  await p.kill();
  expect(saved(dir).notes).toEqual(old);
  return dir;
};
/** Every restart was used, and the last death is still owed one: the program is not to blame, so the job is not over. */
const parked = (dir: string) => {
  const facts = rows(dir, "processes/p").map((row) => row.type);
  return facts.filter((type) => type === "exited").length === 4 && facts.at(-1) === "owed";
};
const all = async (p: Awaited<ReturnType<typeof one>>) => {
  await p.tell("all");
  return (await p.said()).at(-1)!.notes as ReadonlyArray<any>;
};

const Tagged = Schema.Struct({ ...V1.fields, tag: Schema.String });
const TaggedOrNone = Schema.Struct({
  ...V1.fields,
  tag: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("none"))),
});
const pushTagged = (list: ReadonlyArray<any>, note: any) => [...list, { ...note, tag: "new" }];
const strict = () => notesWith(listOf(Tagged), (list) => list, pushTagged);
const lenient = () => notesWith(listOf(TaggedOrNone), (list) => list, pushTagged);

describe("(a) Note gains a field", () => {
  it("holds when the schema says what an old note has: no copy, no new name", async () => {
    const dir = await seeded();
    const p = await one(dir, lenient());
    await p.tell("save", { text: "three" });
    expect((await all(p)).map(({ id, tag }) => [id, tag])).toEqual([[1, "none"], [2, "none"], [3, "new"]]);
  });

  it("a required field is loud at the first read, not at the start, and the saved value stays as it was", async () => {
    const dir = await seeded();
    const p = await one(dir, strict());
    await p.post("all");
    await until(() => parked(dir));
    expect(saved(dir).notes).toEqual(old);
    expect(rows(dir, "processes/p").find((row) => row.type === "exited")!.body.reason).toEqual({
      _tag: "defect",
      class: "SchemaError",
    });
  });

  it("holds: that mistake can be taken back. The first code opens the job again, and answers the input the new one choked on", async () => {
    const dir = await seeded();
    const bad = await one(dir, strict());
    await bad.post("all", {}, "asked");
    await until(() => parked(dir));
    await bad.kill();
    const back = await one(dir, v1());
    await back.tell("all", {}, "asked");
    expect((await back.said()).at(-1)!.notes).toEqual(old);
  });
});

describe("(b) a state gets a new name", () => {
  const renamed = State.make("all-notes", { schema: Schema.Array(V1), defaultValue: () => [] });

  it("BREAKS: the new name reads its first value. Nothing warns, and the old value stays under the old name", async () => {
    const dir = await seeded();
    const p = await one(dir, notesWith(renamed, (list) => list, push));
    await p.tell("save", { text: "three" });
    expect(await all(p)).toEqual([{ id: 1, text: "three", archived: false }]); // id 1 is given a second time
    expect(saved(dir).notes).toEqual(old);
  });

  it("holds by hand: the first step of the new code moves the value, and every handler must remember to ask", async () => {
    const dir = await seeded();
    const from = listOf(V1);
    const moved = State.make("all-notes/moved", { schema: Schema.Boolean, defaultValue: () => false });
    const move = Effect.gen(function* () {
      if (yield* moved) return;
      yield* renamed.set(yield* from);
      yield* moved.set(true);
    });
    const p = await one(dir, notesWith(renamed, (list) => list, push, move));
    await p.tell("save", { text: "three" });
    expect((await all(p)).map((note) => note.id)).toEqual([1, 2, 3]);
    expect(Object.keys(saved(dir)).toSorted()).toEqual(["all-notes", "all-notes/moved", "notes"]); // no delete
  });
});

/** Reads a list or a map, and writes a map. */
const ById = Schema.Record(Schema.String, V1);
const ListOrMap = Schema.Union([Schema.Array(V1), ById]).pipe(
  Schema.decodeTo(
    ById,
    SchemaTransformation.transform({
      decode: (held): typeof ById.Encoded =>
        Array.isArray(held) ? Object.fromEntries(held.map((note) => [String(note.id), note])) : (held as typeof ById.Encoded),
      encode: (map) => map,
    }),
  ),
);
const mapped = () =>
  notesWith(
    State.make("notes", { schema: ListOrMap, defaultValue: () => ({}) }),
    (map) => Object.values(map),
    (map, note) => ({ ...map, [note.id]: note }),
  );

describe("(c) notes changes from a list to a map by id", () => {
  it("holds with a codec that reads both shapes: no copy, no new name, and the first write saves the new shape", async () => {
    const dir = await seeded();
    const p = await one(dir, mapped());
    expect((await all(p)).map((note) => note.id)).toEqual([1, 2]);
    expect(Array.isArray(saved(dir).notes)).toBe(true); // a read changes nothing
    await p.tell("save", { text: "three" });
    expect(Object.keys(saved(dir).notes)).toEqual(["1", "2", "3"]);
  });
});

describe("(d) a state is removed", () => {
  it("nothing breaks, and the value stays in every later record for good: a state has no delete", async () => {
    const dir = await seeded();
    const other = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
    const p = await one(
      dir,
      program("notes", { bump: Schema.Struct({}) }, {}, () => ({ inputs: { bump: () => other.update((n) => n + 1) } })),
    );
    await p.tell("bump");
    expect(saved(dir)).toEqual({ notes: old, count: 1 });
  });
});

describe("(e) old code meets new data", () => {
  it("BREAKS: a field the old code does not know is dropped at its next write, without a word", async () => {
    const dir = await seeded();
    const next = await one(dir, lenient());
    await next.tell("save", { text: "three" });
    expect(saved(dir).notes.at(-1).tag).toBe("new");
    await next.kill();
    const back = await one(dir, v1());
    await back.tell("save", { text: "four" });
    expect(saved(dir).notes.map((note: any) => note.tag)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("another shape is loud: the old code dies at its first read and changes nothing", async () => {
    const dir = await seeded();
    const next = await one(dir, mapped());
    await next.tell("save", { text: "three" });
    await next.kill();
    const back = await one(dir, v1());
    await back.post("save", { text: "four" });
    await until(() => parked(dir));
    expect(Object.keys(saved(dir).notes)).toEqual(["1", "2", "3"]);
  });
});

describe("(f) Notes becomes a new version with no hand-made copy step", () => {
  it("a host that names versions does not open an old process with new code: the whole open fails", async () => {
    const dir = await seeded();
    await expect(one(dir, lenient(), { version: "2" })).rejects.toThrow(/missing program|registration|version/i);
    expect(saved(dir).notes).toEqual(old);
    const p = await one(dir, Notes); // The old code is still there, so nothing is lost.
    expect(await p.tell("find", { text: "" })).toBe("done");
  });

  /** Asks a running process to move from version 1 to 2 between two messages, as the product's host does. */
  const move = async (from: ReturnType<typeof v1>, to: ReturnType<typeof v1>, states: Record<string, Schema.Top>, job = false) => {
    const dir = folder();
    const load = ({ declaration, implementation }: any) =>
      Program.supervise((Program.bind({ declaration, implementation }) as any).success, {
        restart: ProcessLedger.restartAfter([]),
      }) as any;
    const [first, next] = [load(from), load(to)];
    const p = await one(dir, first, {
      ...(job ? {} : { role: "root" as const }),
      extra: {
        programs: [first, next],
        versions: new Map([[first, "1"], [next, "2"]]),
        installation: {
          waiting: new Set(),
          resolve: (start: any) => (start.version === "2" ? next : first),
          accepts: () => true,
          build: (made: any) => (made === next ? "2" : "1"),
        },
      } as never,
    });
    await p.tell("save", { text: "one" });
    await until(() => rows(dir, "journal/p#").at(-1)!.type === "confirmed");
    let fits: boolean | undefined;
    const offered = await p.run(
      p.service.change({
        name: Process.Name.make("p"),
        id: p.idOf.get("p"),
        from: "1",
        to: "2",
        program: next,
        decide: (check: any) =>
          check.fits([], 0, (name: string) => states[name]).pipe(
            Effect.map((found: boolean) => ((fits = found), found ? "selected" : "refused")),
          ),
      }) as Effect.Effect<boolean>,
    );
    expect(offered).toBe(!job);
    if (fits) await p.tell("save", { text: "two" });
    return { fits, saved: saved(dir) };
  };
  const optional = Schema.Struct({ ...V1.fields, tag: Schema.optionalKey(Schema.String) });

  it("holds for an optional field: the live process moves to the new code and goes on with its data", async () => {
    const to = notesWith(listOf(optional), (list) => list, pushTagged);
    const { fits, saved } = await move(v1(), to, { notes: Schema.Array(optional) });
    expect(fits).toBe(true);
    expect(saved.notes).toEqual([
      { id: 1, text: "one", archived: false },
      { id: 2, text: "two", archived: false, tag: "new" },
    ]);
  });

  it("BREAKS for an ordinary job, whatever changed: only a shared service of the host is ever asked", async () => {
    const to = notesWith(listOf(optional), (list) => list, pushTagged);
    expect((await move(v1(), to, { notes: Schema.Array(optional) }, true)).fits).toBe(undefined);
  });

  it("BREAKS for a field with a default, and for a list that becomes a map: the check wants the same JSON back", async () => {
    expect((await move(v1(), lenient(), { notes: Schema.Array(TaggedOrNone) })).fits).toBe(false);
    expect((await move(v1(), mapped(), { notes: ListOrMap })).fits).toBe(false);
  });

  it("BREAKS for a renamed or removed state: a saved name with no schema refuses the move", async () => {
    const renamed = State.make("all-notes", { schema: Schema.Array(V1), defaultValue: () => [] });
    const to = notesWith(renamed, (list) => list, push);
    expect((await move(v1(), to, { "all-notes": Schema.Array(V1) })).fits).toBe(false);
  });
});

describe("what the hand-made copy step costs, with the example programs exactly as they are", () => {
  const copied = async () => {
    const dir = folder();
    const [before, after] = [App.load(Notes), App.load(Notes2)];
    const from = await one(dir, before, { names: ["mine"], request: "a" });
    for (const [i, text] of ["one", "two", "three"].entries())
      await from.send("mine", `s${i}`, { _tag: "save", data: { text } });
    await from.send("mine", "a3", { _tag: "archive", data: { id: 3 } });
    await from.send("mine", "f", { _tag: "find", data: { text: "" } });
    const found = (await from.events("mine")).at(-1)!.data.notes;
    // `@mine: found -> @better.take { notes: notes }`
    const to = await one(folder(), after, { names: ["better"] });
    await to.send("better", "take", { _tag: "take", data: { notes: found } });
    return { from, to };
  };

  it("BREAKS: the archived notes are lost, and the id of one of them is given to another note", async () => {
    const { from, to } = await copied();
    await to.send("better", "s", { _tag: "save", data: { text: "four" } });
    await to.send("better", "all", { _tag: "find", data: { text: "" } });
    const now = (await to.events("better")).at(-1)!.data.notes;
    expect(now.map((note: any) => [note.id, note.text])).toEqual([[1, "one"], [2, "two"], [3, "four"]]);
    const then = (await from.events("mine")).filter((event) => event.name === "archived");
    expect(then[0]!.data).toMatchObject({ id: 3, text: "three" }); // note 3 was another note
  });

  it("the old job goes on: a note saved there after the copy is in the old one only", async () => {
    const { from, to } = await copied();
    expect(await from.send("mine", "late", { _tag: "save", data: { text: "late" } })).toBe("done");
    await to.send("better", "all", { _tag: "find", data: { text: "late" } });
    expect((await to.events("better")).at(-1)!.data.notes).toEqual([]);
  });
});
