// Question 6: TxRef identity, and what a userland DurableRef runs into.
import { it } from "@effect/vitest";
import { Effect, HashMap, Schema, TxHashMap, TxRef } from "effect";
import { expect } from "vitest";
import { durableRecord, isDurableRef, makeDisk, open, writeSet } from "./durable.ts";
import { outside } from "./helpers.ts";

it.effect("6.1 a structural subtype of TxRef works with every TxRef function", () =>
  Effect.gen(function* () {
    const ref = open(makeDisk(), "count", Schema.Number, 0);
    expect(TxRef.isTxRef(ref)).toBe(true);
    yield* TxRef.update(ref, (n) => n + 1);
    const record = yield* Effect.tx(Effect.andThen(TxRef.set(ref, 5), durableRecord));
    expect(record).toEqual({ count: "5" });
    expect(Object.keys(TxRef.makeUnsafe(0)).sort()).toEqual(["pending", "pipe", "value", "version", "~effect/TxRef"]);
  }),
);

it.effect("6.2 identity is the object: two refs opened under one key are two refs, and both commit", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const one = open(disk, "count", Schema.Number, 0);
    const two = open(disk, "count", Schema.Number, 0);
    const [size, record] = yield* Effect.tx(
      Effect.gen(function* () {
        yield* TxRef.set(one, 1);
        yield* TxRef.set(two, 2);
        return [(yield* Effect.Transaction).journal.size, yield* durableRecord] as const;
      }),
    );
    expect(size).toBe(2);
    expect([one.value, two.value]).toEqual([1, 2]); // split brain in memory
    expect(record).toEqual({ count: "2" }); // and the disk keeps whichever came last in the journal
  }),
);

it.effect("6.3 a value changed in place skips the journal: no rollback, no write set, no version", () =>
  Effect.gen(function* () {
    const ref = open(makeDisk(), "bag", Schema.Struct({ items: Schema.Array(Schema.String) }), { items: [] as Array<string> });
    const exit = yield* Effect.exit(
      Effect.tx(
        Effect.gen(function* () {
          const bag = yield* TxRef.get(ref);
          (bag.items as Array<string>).push("leaked");
          expect(yield* writeSet).toEqual([]);
          return yield* Effect.fail("rolled back?");
        }),
      ),
    );
    expect(exit._tag).toBe("Failure");
    expect(ref.value.items).toEqual(["leaked"]);
    expect(ref.version).toBe(0);
  }),
);

it.effect("6.4 loading a value by assigning ref.value is invisible to a running transaction", () =>
  Effect.gen(function* () {
    const run = (load: (ref: TxRef.TxRef<number>) => void) =>
      Effect.gen(function* () {
        const ref = yield* TxRef.make(1);
        const double = yield* TxRef.make(0);
        let attempts = 0;
        yield* Effect.tx(
          Effect.gen(function* () {
            attempts++;
            const v = yield* TxRef.get(ref);
            if (attempts === 1) load(ref); // a reload from disk lands mid-transaction
            yield* TxRef.set(double, v * 2);
          }),
        );
        return [ref.value, double.value, attempts];
      });
    // plain assignment: the transaction commits a value derived from the old state
    expect(yield* run((ref) => void (ref.value = 10))).toEqual([10, 2, 1]);
    // a loader has to bump the version by hand, as commitTransaction does
    expect(yield* run((ref) => void ((ref.value = 10), ref.version++))).toEqual([10, 20, 2]);
  }),
);

it.effect("6.5 a TxHashMap is one TxRef holding the whole map: the write set has the map, not the change", () =>
  Effect.gen(function* () {
    const map = yield* TxHashMap.make(["a", 1], ["b", 2]);
    const writes = yield* Effect.tx(Effect.andThen(TxHashMap.set(map, "c", 3), writeSet));
    expect(writes.length).toBe(1);
    expect(writes[0]!.ref).toBe(map.ref);
    expect(HashMap.size(writes[0]!.before as HashMap.HashMap<string, number>)).toBe(2);
    expect(HashMap.size(writes[0]!.after as HashMap.HashMap<string, number>)).toBe(3);
    expect(isDurableRef(map.ref)).toBe(false); // and there is no way to give the inner ref a key
  }),
);

it.effect("6.6 a ref made inside the body is in nobody's journal until first use; a rerun makes a new one", () =>
  Effect.gen(function* () {
    const trigger = yield* TxRef.make(0);
    const made: Array<TxRef.TxRef<number>> = [];
    yield* Effect.tx(
      Effect.gen(function* () {
        yield* TxRef.get(trigger);
        const fresh = yield* TxRef.make(0);
        made.push(fresh);
        expect((yield* Effect.Transaction).journal.has(fresh)).toBe(false);
        if (made.length === 1) yield* outside(TxRef.set(trigger, 1));
      }),
    );
    expect(made.length).toBe(2);
    expect(made[0]).not.toBe(made[1]);
  }),
);
