// Probe: effect/reactivity in plain Node. No UI, no DOM.
import { NodeFileSystem, NodePath } from "@effect/platform-node";
import { it } from "@effect/vitest";
import { Effect, Layer, Queue, Schema } from "effect";
import { KeyValueStore } from "effect/persistence";
import { AsyncResult, Atom, AtomRegistry, Reactivity } from "effect/reactivity";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (f: () => boolean) => {
  for (let i = 0; i < 200 && !f(); i++) await tick(5);
  expect(f()).toBe(true);
};

it("atom: a writable atom and a derived atom work with a bare AtomRegistry", () => {
  const count = Atom.make(1).pipe(Atom.keepAlive);
  const double = Atom.make((get) => get(count) * 2);
  const r = AtomRegistry.make();
  const seen: Array<number> = [];
  const stop = r.subscribe(double, (n) => seen.push(n), { immediate: true });
  r.set(count, 2);
  r.update(count, (n) => n + 1);
  expect(r.get(double)).toBe(6);
  expect(seen).toEqual([2, 4, 6]);
  stop();
  r.dispose();
});

it("atom: the value lives in the registry, not in the atom; two registries do not share it", () => {
  const count = Atom.make(1).pipe(Atom.keepAlive);
  const a = AtomRegistry.make();
  const b = AtomRegistry.make();
  a.set(count, 5);
  expect(a.get(count)).toBe(5);
  expect(b.get(count)).toBe(1);
});

it("atom: with no listener and no keepAlive, a written value is dropped on the next task", async () => {
  const plain = Atom.make(0);
  const kept = Atom.make(0).pipe(Atom.keepAlive);
  const ttl = Atom.make(0).pipe(Atom.setIdleTTL("1 minute"));
  const r = AtomRegistry.make();
  r.set(plain, 10);
  r.set(kept, 10);
  r.set(ttl, 10);
  expect(r.get(plain)).toBe(10);
  await tick(20);
  expect(r.get(plain)).toBe(0); // node removed, the atom reads its initial value again
  expect(r.get(kept)).toBe(10);
  expect(r.get(ttl)).toBe(10); // kept until it has been idle for the TTL
  r.dispose();
});

it("atom.family: one atom per key; the key is compared by Equal, the cache holds atoms weakly", () => {
  const counter = Atom.family((key: string) => Atom.make(0).pipe(Atom.keepAlive));
  const r = AtomRegistry.make();
  expect(counter("a")).toBe(counter("a"));
  expect(counter("a")).not.toBe(counter("b"));
  r.set(counter("a"), 2);
  r.set(counter("b"), 7);
  expect(r.get(counter("a"))).toBe(2);
  expect(r.get(counter("b"))).toBe(7);
  // A second family with the same function is a different set of atoms: the name is the function object.
  const other = Atom.family((key: string) => Atom.make(0).pipe(Atom.keepAlive));
  expect(r.get(other("a"))).toBe(0);
  // Structural keys: two equal plain objects name the same atom.
  const byPair = Atom.family((key: { readonly a: string; readonly n: number }) => Atom.make(key.n));
  console.log("family: equal plain objects give the same atom:", byPair({ a: "x", n: 1 }) === byPair({ a: "x", n: 1 }));
  r.dispose();
});

const kvsLayer = (directory: string) =>
  KeyValueStore.layerFileSystem(directory).pipe(Layer.provide([NodeFileSystem.layer, NodePath.layer]), Layer.orDie);

// A new runtime atom and a new kvs atom each call: nothing in memory is shared between "runs".
const savedCount = (directory: string) =>
  Atom.kvs({
    runtime: Atom.runtime(kvsLayer(directory)),
    key: "count",
    schema: Schema.Struct({ n: Schema.Int }),
    defaultValue: () => ({ n: 0 }),
  });

it("atom.kvs: a value written to a file store is read back by a new registry and a new layer", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "durable-atom-")), "kvs");
  const file = join(dir, "count");

  const r1 = AtomRegistry.make();
  const a1 = savedCount(dir);
  const stop1 = r1.mount(a1);
  expect(r1.get(a1)).toEqual({ n: 0 }); // sync mode: the default is shown while the store loads
  await until(() => existsSync(file)); // the default is written back when the key is missing
  r1.set(a1, { n: 41 });
  expect(r1.get(a1)).toEqual({ n: 41 }); // the atom shows the new value at once...
  console.log("kvs: file right after set:", readFileSync(file, "utf8")); // ...before the store has it
  await until(() => readFileSync(file, "utf8") === '{"n":41}');
  expect(readdirSync(dir)).toEqual(["count"]);
  stop1();
  r1.dispose();

  const r2 = AtomRegistry.make();
  const a2 = savedCount(dir);
  const stop2 = r2.mount(a2);
  expect(r2.get(a2)).toEqual({ n: 0 }); // first read is still the default: the load is async
  await until(() => r2.get(a2).n === 41);
  stop2();
  r2.dispose();
});

it("atom.kvs: async mode shows the load as an AsyncResult instead of a default", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "durable-atom-")), "kvs");
  const r = AtomRegistry.make();
  const atom = Atom.kvs({
    runtime: Atom.runtime(kvsLayer(dir)),
    key: "count",
    schema: Schema.Int,
    defaultValue: () => 3,
    mode: "async",
  });
  const stop = r.mount(atom);
  expect(AsyncResult.isInitial(r.get(atom))).toBe(true);
  await until(() => AsyncResult.isSuccess(r.get(atom)));
  expect(AsyncResult.getOrThrow(r.get(atom))).toBe(3);
  stop();
  r.dispose();
});

it("atom.kvs: a stored value that no longer decodes is silently shown as the default, and stays on disk", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "durable-atom-")), "kvs");
  const file = join(dir, "count");
  const r1 = AtomRegistry.make();
  const a1 = savedCount(dir);
  const stop1 = r1.mount(a1);
  r1.get(a1);
  await until(() => existsSync(file));
  stop1();
  r1.dispose();
  writeFileSync(file, '{"n":"not a number"}');

  const r2 = AtomRegistry.make();
  const a2 = savedCount(dir);
  const stop2 = r2.mount(a2);
  expect(r2.get(a2)).toEqual({ n: 0 });
  await tick(100);
  expect(r2.get(a2)).toEqual({ n: 0 }); // no error reaches the reader in sync mode
  expect(readFileSync(file, "utf8")).toBe('{"n":"not a number"}'); // the bad value is not overwritten
  stop2();
  r2.dispose();
});

it.live("reactivity: a query runs again when a mutation invalidates its key", () =>
  Effect.gen(function* () {
    const store = new Map<string, number>([["a", 1]]);
    let runs = 0;
    const results = yield* Effect.sync(() => {
      runs++;
      return store.get("a");
    }).pipe(Reactivity.query({ totals: ["a"] }));
    expect(yield* Queue.take(results)).toBe(1);

    yield* Effect.sync(() => store.set("a", 2)).pipe(Reactivity.mutation({ totals: ["a"] }));
    expect(yield* Queue.take(results)).toBe(2);

    // A failed mutation invalidates nothing.
    yield* Effect.fail("no").pipe(Reactivity.mutation({ totals: ["a"] }), Effect.ignore);
    // A mutation of another key does not rerun the query.
    yield* Effect.void.pipe(Reactivity.mutation({ other: ["a"] }));
    yield* Effect.sleep("20 millis");
    expect(runs).toBe(2);

    // Ids are not a fine filter: both sides also register the bare key, so id "b" reruns the query for id "a".
    yield* Effect.void.pipe(Reactivity.mutation({ totals: ["b"] }));
    yield* Queue.take(results);
    expect(runs).toBe(3);

    // Inside a batch, invalidations wait until the batch ends and run once.
    yield* Effect.gen(function* () {
      yield* Reactivity.invalidate({ totals: ["a"] });
      yield* Reactivity.invalidate({ totals: ["a"] });
      yield* Effect.sleep("20 millis");
      expect(runs).toBe(3);
    }).pipe((yield* Reactivity.Reactivity).withBatch);
    yield* Queue.take(results);
    expect(runs).toBe(4);
  }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)),
);

it("reactivity + atom: an effect atom refreshes when a function atom's reactivityKeys fire", async () => {
  const store = { n: 10 };
  const runtime = Atom.runtime(Layer.empty);
  const count = runtime.atom(Effect.sync(() => store.n)).pipe(Atom.withReactivity(["counter"]));
  const inc = runtime.fn(() => Effect.sync(() => void store.n++), { reactivityKeys: ["counter"] });
  const r = AtomRegistry.make();
  const stop = r.mount(count);
  expect(r.get(count)).toEqual(AsyncResult.success(10));
  r.set(inc, undefined);
  await until(() => AsyncResult.isSuccess(r.get(count)) && AsyncResult.getOrThrow(r.get(count)) === 11);
  stop();
  r.dispose();
});

it.live("atom from Effect code: Atom.get/set/update with the AtomRegistry layer", () =>
  Effect.gen(function* () {
    const count = Atom.make(1).pipe(Atom.keepAlive);
    yield* Atom.set(count, 4);
    yield* Atom.update(count, (n) => n + 1);
    expect(yield* Atom.get(count)).toBe(5);
  }).pipe(Effect.provide(AtomRegistry.layer)),
);
