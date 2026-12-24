import { Schema } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it } from "vitest";

it("FINDING: Atom.map over a writable atom gives a WRITABLE atom. A write to the 'view' goes to the state", () => {
  const state = Atom.make<ReadonlyArray<number>>([1, 2, 3]).pipe(Atom.serializable({ key: "probe/state", schema: Schema.Array(Schema.Int) }));
  const evens = Atom.map(state, (all) => all.filter((n) => n % 2 === 0));
  const registry = AtomRegistry.make();
  expect(Atom.isWritable(evens)).toBe(true);
  registry.set(evens, [9]); // compiles, and replaces the state
  expect(registry.get(state)).toEqual([9]);
  // A view that cannot be written is spelled with a read function.
  const readOnly = Atom.make((get) => get(state).filter((n) => n % 2 === 0));
  expect(Atom.isWritable(readOnly)).toBe(false);
});

it("FINDING: Atom.batch is not a transaction. What ran before a throw stays written", () => {
  const left = Atom.make(0);
  const right = Atom.make(0);
  const registry = AtomRegistry.make();
  const heard: Array<number> = [];
  registry.subscribe(left, (value) => heard.push(value));
  expect(() =>
    Atom.batch(() => {
      registry.set(left, 1);
      throw new Error("the step failed between two writes");
      registry.set(right, 1);
    }),
  ).toThrow();
  expect([registry.get(left), registry.get(right)]).toEqual([1, 0]); // half a step, and the listener heard it
  expect(heard).toEqual([1]);
});
