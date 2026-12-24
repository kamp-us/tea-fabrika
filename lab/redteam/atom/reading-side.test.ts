import { DatabaseSync } from "node:sqlite";
import { Schema } from "effect";
import { Atom } from "effect/reactivity";
import { expect, it } from "vitest";
import { atom, openEngine, reader, type State } from "./reading-side.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const notes: State<ReadonlyArray<typeof Note.Type>> = { key: "notes", schema: Schema.Array(Note), initial: [] };
const next: State<number> = { key: "next", schema: Schema.Int, initial: 1 };
const seen = (path: string): State<number> => ({ key: `seen/${path}`, schema: Schema.Int, initial: 0 });

const active = Atom.make((get) => get(notesAtom).filter((note) => !note.archived));
const notesAtom = atom(notes);
const seenAtom = Atom.family((path: string) => atom(seen(path)));
const both = Atom.make((get) => [get(notesAtom).length, get(atomNext)] as const);
const atomNext = atom(next);

const save = (engine: ReturnType<typeof openEngine>, text: string) =>
  engine.step((tx) => {
    const id = tx.get(next);
    tx.set(notes, [...tx.get(notes), { id, text, archived: false }]);
    tx.set(next, id + 1);
  });

it("HOLDS the reading side on a SQLite step: views, a family, a registry per process, one value per step", () => {
  const db = new DatabaseSync(":memory:");
  const [one, two] = [openEngine(db, "one"), openEngine(db, "two")];
  const [readOne, readTwo] = [reader(one), reader(two)];
  const heard: Array<unknown> = [];
  readOne.subscribe(both, (value) => heard.push(value), { immediate: true });
  save(one, "tea");
  save(one, "milk");
  save(two, "yours");
  one.step((tx) => tx.set(seen("a.md"), 3));
  expect(readOne.get(active).map((note) => note.text)).toEqual(["tea", "milk"]);
  expect(readTwo.get(active).map((note) => note.text)).toEqual(["yours"]);
  expect([readOne.get(seenAtom("a.md")), readOne.get(seenAtom("b.md")), readTwo.get(seenAtom("a.md"))]).toEqual([3, 0, 0]);
  expect(heard).toEqual([[0, 1], [1, 2], [2, 3]]); // never [1, 1]: no half a step
});

it("HOLDS the four upstream defaults do no harm to a state here (only the engine's own atom needs `keepAlive`)", async () => {
  const db = new DatabaseSync(":memory:");
  const engine = openEngine(db, "p");
  const registry = reader(engine);
  save(engine, "tea");
  expect(registry.get(active).length).toBe(1);
  await new Promise((resolve) => setTimeout(resolve, 5)); // 1. the registry forgets unobserved atoms
  expect(registry.get(active).length).toBe(1);
  db.exec(`UPDATE states SET value = '"new shape"' WHERE key = 'notes'`); // 2. data from another version
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(() => registry.get(active)).toThrow();
  expect(() => save(engine, "milk")).toThrow();
  // 3. a mapped atom is not writable, because its source is not
  // @ts-expect-error not assignable to Writable
  const mapped: Atom.Writable<number, unknown> = Atom.map(notesAtom, (all) => all.length);
  expect(Atom.isWritable(mapped)).toBe(false);
  // 4. a value the schema refuses fails the whole step
  expect(() => engine.step((tx) => (tx.set(seen("a.md"), 1), tx.set(next, 0.5)))).toThrow();
  expect(engine.read(seen("a.md"))).toBe(0);
});

it("HOLDS a view that throws does not reach the writer", () => {
  const engine = openEngine(new DatabaseSync(":memory:"), "p");
  const registry = reader(engine);
  const buggy = Atom.make((get) => {
    if (get(notesAtom).length > 1) throw new Error("a page's bug");
    return get(notesAtom).length;
  });
  registry.mount(buggy);
  save(engine, "one");
  save(engine, "two");
  expect(engine.read(notes).length).toBe(2);
  expect(() => registry.get(buggy)).toThrow("a page's bug");
});
