// The laws of the memory store, the `/memory` entry point: it passes every shared law of a secret store (M1a to M1f, run by `StoreTest.suite`), it
// is the store `memory` in the place `memory`, it counts versions for each item from 1, its seed is what a person had already put, and its
// recorder keeps every fact it is given, in order. All of it runs in memory on every pull request.
import { describe, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";

import * as MemoryStore from "./MemoryStore.ts";
import * as Name from "./Name.ts";
import * as PublicKeys from "./PublicKeys.ts";
import * as Recorder from "./Recorder.ts";
import {
  acceptedNames,
  acceptedStoreIds,
  acceptedVersions,
  between,
  findable,
  found,
  holder,
  nameTexture,
  outcome,
  pick,
  reading,
  SEED,
  valueClasses,
  valueTexture,
} from "./Secrets.test-support.ts";
import * as Signature from "./Signature.ts";
import { realKey, standIn } from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";
import * as Store from "./Store.ts";
import * as StoreTest from "./StoreTest.ts";

const memorySubject: StoreTest.Subject<string, MemoryStore.Contents | Signer.Signer> = {
  store: MemoryStore.store,
  empty: Layer.merge(MemoryStore.layer(), Signer.layer),
  put: (item, value) => MemoryStore.Contents.use((contents) => contents.put(item, value)),
  remove: (item) => MemoryStore.Contents.use((contents) => contents.remove(item)),
  items: ["app-key", "turn-key", "client-7f3a"],
  versions: "each item",
};

StoreTest.suite("memory", memorySubject, { runs: 200, timeout: 60_000 });

// M2, the store laws of `signs`, on the memory store (its keys are put already read) and on `signingFromHeld` over it (its keys are held as text).
const memoryStand = standIn();

StoreTest.signsSuite(
  "memory",
  {
    store: MemoryStore.store,
    empty: Layer.merge(MemoryStore.layer(), memoryStand.layer),
    putKey: (item, algorithm, seed) =>
      MemoryStore.Contents.use((contents) =>
        contents.putKey(item, memoryStand.key(algorithm, seed)),
      ),
    putText: (item, text) => MemoryStore.Contents.use((contents) => contents.put(item, text)),
    verify: (key, signature, bytes) =>
      Signer.Signer.use((signer) => signer.verify(key, signature, bytes)).pipe(
        Effect.provide(memoryStand.layer),
      ),
    items: memorySubject.items,
  },
  { runs: 200, timeout: 60_000 },
);

const heldStand = standIn();

StoreTest.signsSuite(
  "signingFromHeld over memory",
  {
    store: Store.signingFromHeld(MemoryStore.store),
    empty: Layer.merge(MemoryStore.layer(), heldStand.layer),
    putKey: (item, algorithm, seed) =>
      MemoryStore.Contents.use((contents) =>
        contents.put(item, heldStand.text(algorithm, seed, "pkcs8")),
      ),
    putText: (item, text) => MemoryStore.Contents.use((contents) => contents.put(item, text)),
    verify: (key, signature, bytes) =>
      Signer.Signer.use((signer) => signer.verify(key, signature, bytes)),
    items: memorySubject.items,
  },
  { runs: 200, timeout: 60_000 },
);

// M3, the store laws of `generates`, on the memory store: on the stand-in `Signer` with many runs, and on the real one, whose RSA keys take long to make,
// with a few. A key put by hand on the real one is a pooled key read by the real `Signer`, so both runs put keys as a person does.
const madeStand = standIn();

const generatesRunner = (signer: Layer.Layer<Signer.Signer>) => ({
  store: MemoryStore.store,
  empty: Layer.merge(MemoryStore.layer(), signer),
  putText: (item: string, text: string) =>
    MemoryStore.Contents.use((contents) => contents.put(item, text)),
  remove: (item: string) => MemoryStore.Contents.use((contents) => contents.remove(item)),
  verify: (key: typeof PublicKeys.PublicKey.Type, signature: Uint8Array, bytes: Uint8Array) =>
    Signer.Signer.use((each) => each.verify(key, signature, bytes)),
  items: memorySubject.items,
});

StoreTest.generatesSuite(
  "memory",
  {
    ...generatesRunner(madeStand.layer),
    putKey: (item, algorithm, seed) =>
      MemoryStore.Contents.use((contents) => contents.putKey(item, madeStand.key(algorithm, seed))),
  },
  { runs: 100, timeout: 60_000 },
);

StoreTest.generatesSuite(
  "memory on the real Signer",
  {
    ...generatesRunner(Signer.layer),
    putKey: (item, algorithm, seed) =>
      Signer.Signer.use((signer) =>
        signer.read(
          algorithm,
          Redacted.make(realKey(algorithm, seed.length % 2 === 0 ? 0 : 1).pkcs8),
        ),
      ).pipe(
        Effect.orDie,
        Effect.flatMap((key) => MemoryStore.Contents.use((contents) => contents.putKey(item, key))),
      ),
  },
  { runs: 3, timeout: 300_000 },
);

/** The name the reads below ask for. */
const NAME = Schema.decodeUnknownSync(Name.SecretName)("transport/turn-key");

/** The memory store's id, as a kept key names the store it came from. */
const memoryId = Schema.decodeUnknownSync(Name.StoreId)(MemoryStore.store.id);

/** A read of the memory store, which needs the `Signer` its generates port asks for, though a read never makes a key. */
const memoryRead = (item: string) =>
  holder(MemoryStore.store).read(item, NAME).pipe(Effect.provide(Signer.layer));

/** The version a read of `item` gives, or `absent` when it gave none. */
const versionRead = (item: string) =>
  memoryRead(item).pipe(
    Effect.map((held) =>
      Option.getOrElse(
        Option.map(found(held), (each) => each.version),
        () => "absent",
      ),
    ),
  );

describe("the memory store", () => {
  // M4. Plant: name the store `mem`; give it the place `store`; leave its `holds` port out; take the empty text as an item.
  it.effect.prop(
    "M4 identity: the store is `memory`, in the place `memory`, holds values, and takes any non-empty text as an item and refuses the empty text",
    { texture: valueTexture },
    ({ texture }) =>
      Effect.sync(() => {
        const store = MemoryStore.store;

        expect(store.id).toBe("memory");
        expect(store.place).toBe("memory");
        expect(store.holds, "it holds values").toBeDefined();

        for (const value of findable(valueClasses(texture))) {
          expect(
            Schema.decodeUnknownSync(store.item)(value.text),
            `${value.id}: an item is its text`,
          ).toBe(value.text);
        }

        expect(
          () => Schema.decodeUnknownSync(store.item)(""),
          "the empty text is no item",
        ).toThrow();
        expect(Schema.is(Name.StoreId)(store.id), "its id is a store id").toBe(true);
      }),
    { arbitrary: { runs: 100, seed: SEED } },
  );

  const puts = Arbitrary.all({
    texture: valueTexture,
    items: Arbitrary.array(between(0, 2), { minLength: 1, maxLength: 12 }),
  });

  // M5. Plant: count versions for the whole store and not for each item; start at 0; count from the item's first read; give every put the
  // same version.
  it.effect.prop(
    "M5 versions: each put makes the next version of its own item, counted from 1, and a read gives the version of the last put",
    { drawn: puts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const values = findable(valueClasses(drawn.texture));
        const items = ["app-key", "turn-key", "client-7f3a"];
        const counts = [0, 0, 0];

        yield* Effect.gen(function* () {
          const contents = yield* MemoryStore.Contents;

          for (const [step, index] of drawn.items.entries()) {
            const item = items[index] ?? "";
            const value = values[step % values.length];

            counts[index] = (counts[index] ?? 0) + 1;

            yield* contents.put(item, value?.text ?? "");

            expect(yield* versionRead(item), `put ${step} into ${item}`).toBe(
              String(counts[index]),
            );
          }

          for (const [index, item] of items.entries()) {
            if ((counts[index] ?? 0) > 0) {
              expect(yield* versionRead(item), `${item}: the last put's version stays`).toBe(
                String(counts[index]),
              );
            } else {
              expect(yield* versionRead(item), `${item}: never put`).toBe("absent");
            }
          }
        }).pipe(Effect.provide(MemoryStore.layer()));
      }),
    { arbitrary: { runs: 200, seed: SEED } },
  );

  // M6. Plant: ignore the seed; give a seeded item version 0; share the contents of two builds of one layer; leave a seeded empty text as a value.
  it.effect.prop(
    "M6 seed: a layer's seed is what a person had already put, as version 1, an empty text in it is nothing, and two builds of one layer share nothing",
    { texture: valueTexture },
    ({ texture }) =>
      Effect.gen(function* () {
        const values = findable(valueClasses(texture));
        const items = ["app-key", "turn-key", "client-7f3a"];

        const seed = Object.fromEntries([
          ...values.map((value, index) => [items[index] ?? "", value.text]),
          ["blank", ""],
        ]);

        const seeded = MemoryStore.layer({ values: seed });
        const store = {
          read: (item: string, name: typeof Name.SecretName.Type) =>
            holder(MemoryStore.store).read(item, name).pipe(Effect.provide(Signer.layer)),
        };

        const first = yield* Effect.gen(function* () {
          yield* MemoryStore.Contents.use((contents) => contents.put("later", "x"));

          return {
            seeded: yield* Effect.forEach(items, (item) => store.read(item, NAME), {
              concurrency: 1,
            }),
            blank: yield* store.read("blank", NAME),
            put: yield* versionRead("later"),
          };
        }).pipe(Effect.provide(seeded));

        const second = yield* versionRead("later").pipe(Effect.provide(seeded));

        expect(
          first.seeded.map((held, index) => reading(held, values[index]?.text ?? "")),
          "each seeded value, from version 1",
        ).toEqual(values.map(() => ({ hidden: true, exact: true, version: "1" })));
        expect(outcome(first.blank), "a seeded empty text is nothing").toBe("missing absent");
        expect(first.put, "a put into a free item is its version 1").toBe("1");
        expect(second, "another build of the layer has nothing the first one was given").toBe(
          "absent",
        );
      }),
    { arbitrary: { runs: 100, seed: SEED } },
  );

  const facts = Arbitrary.all({ texture: nameTexture, count: between(0, 8) });

  // M7. Plant: keep only the last fact; put a new fact first; share the facts of two builds; drop a fact that was recorded twice.
  it.effect.prop(
    "M7 recorder: the memory recorder keeps every fact it is given, in the order given, starting with none, and two builds share nothing",
    { drawn: facts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const names = acceptedNames(drawn.texture).map((each) =>
          Schema.decodeUnknownSync(Name.SecretName)(each.text),
        );
        const stores = acceptedStoreIds(drawn.texture).map((each) =>
          Schema.decodeUnknownSync(Name.StoreId)(each),
        );
        const versions = acceptedVersions(drawn.texture).map((each) =>
          Schema.decodeUnknownSync(Name.Version)(each),
        );

        const given = Array.from(
          { length: drawn.count },
          (_, index) =>
            new Recorder.Fetched({
              name: Arr.getUnsafe(names, index % names.length),
              store: Arr.getUnsafe(stores, index % stores.length),
              version: Arr.getUnsafe(versions, (index + 1) % versions.length),
            }),
        );

        const build = MemoryStore.recorder;

        const program = Effect.gen(function* () {
          const recorder = yield* Recorder.Recorder;
          const recorded = yield* MemoryStore.Recorded;

          const before = yield* recorded.facts;

          for (const fact of given) {
            yield* recorder.record(fact);
          }

          // The same fact twice is two facts: a ledger does not take one for the other.
          if (given[0] !== undefined) {
            yield* recorder.record(given[0]);
          }

          return { before, after: yield* recorded.facts };
        });

        const first = yield* program.pipe(Effect.provide(build));
        const second = yield* MemoryStore.Recorded.use((recorded) => recorded.facts).pipe(
          Effect.provide(build),
        );

        expect(first.before, "none at first").toEqual([]);
        expect(first.after, "every fact, in order, the first one twice").toEqual([
          ...given,
          ...given.slice(0, 1),
        ]);
        expect(second, "another build has none").toEqual([]);
      }),
    { arbitrary: { runs: 200, seed: SEED } },
  );

  const keeps = Arbitrary.all({
    texture: nameTexture,
    calls: Arbitrary.array(
      Arbitrary.all({
        name: between(0, 3),
        version: between(1, 4),
        algorithm: between(0, 1),
        spki: Arbitrary.array(between(0, 255), { minLength: 1, maxLength: 6 }),
      }),
      { minLength: 1, maxLength: 16 },
    ),
  });

  // M8. Plant: keep a public key whatever was kept (a kept version is listed twice); replace a kept version's key with the new one; keep one list for all names;
  // give the new key the first place.
  it.effect.prop(
    "M8 public keys slot: a version's public key is kept the first time and keeping it again changes nothing, whatever key comes with it, each name has a list of its own, in the order kept, and two builds share nothing",
    { drawn: keeps },
    ({ drawn }) =>
      Effect.gen(function* () {
        const names = acceptedNames(drawn.texture).map((each) =>
          Schema.decodeUnknownSync(Name.SecretName)(each.text),
        );

        const key = (version: number, algorithm: number, spki: ReadonlyArray<number>) => ({
          version: Name.Version.make(`${version}`),
          algorithm: (Signature.all[algorithm] ?? Signature.rsaPkcs1v15Sha256).name,
          spki: new Uint8Array(spki),
        });

        expect(names.length, "the generator reaches each class of name").toBe(4);

        const first = yield* Effect.gen(function* () {
          const slot = yield* PublicKeys.PublicKeys;
          const model = new Map<string, Array<typeof PublicKeys.PublicKey.Type>>();
          let again = 0;

          for (const call of drawn.calls) {
            const name = Arr.getUnsafe(names, call.name);
            const given = key(call.version, call.algorithm, call.spki);
            const known = model.get(name) ?? [];
            const before = yield* slot.read(name);

            yield* slot.keep(name, memoryId, given);

            const after = yield* slot.read(name);

            if (known.some((each) => each.version === given.version)) {
              again += 1;
              expect(after, `${name} ${given.version}: kept again, the list is the same`).toEqual(
                before,
              );
            }

            model.set(
              name,
              known.some((each) => each.version === given.version) ? known : [...known, given],
            );
            expect(
              after,
              `${name}: the versions kept, each once, in the order they were first kept`,
            ).toEqual(model.get(name));
          }

          // Every kept version once more, with another key under it: the first key stays, whatever the second says.
          for (const [name, kept] of model) {
            for (const each of kept) {
              again += 1;
              yield* slot.keep(
                Schema.decodeUnknownSync(Name.SecretName)(name),
                memoryId,
                key(
                  Number(each.version),
                  1 - Signature.all.findIndex((one) => one.name === each.algorithm),
                  [...each.spki, 1],
                ),
              );
            }

            expect(
              yield* slot.read(Schema.decodeUnknownSync(Name.SecretName)(name)),
              `${name}: the first keys stay`,
            ).toEqual(kept);
          }

          expect(again, "keeping again is reached in every run").toBeGreaterThan(0);

          return [...model].map(([name, kept]) => ({ name, kept }));
        }).pipe(Effect.provide(MemoryStore.publicKeys));

        const second = yield* PublicKeys.PublicKeys.use((slot) =>
          Effect.forEach(names, (name) => slot.read(name), { concurrency: 1 }),
        ).pipe(Effect.provide(MemoryStore.publicKeys));

        expect(first.length, "something was kept").toBeGreaterThan(0);
        expect(second, "another build has kept nothing").toEqual(names.map(() => []));
      }),
    { arbitrary: { runs: 200, seed: SEED } },
  );
});

/** A gate a generate waits at: each generate says it entered, then waits until the law opens the gate. */
interface Gate {
  readonly entered: Deferred.Deferred<void>;
  readonly open: Deferred.Deferred<void>;
}

/** A `Signer` whose generate waits at the gate before it makes its key, as a real one does while WebCrypto works. */
const gatedSigner = (gate: Gate): Layer.Layer<Signer.Signer> =>
  Layer.effect(
    Signer.Signer,
    Effect.map(Effect.service(Signer.Signer), (inner) =>
      Signer.Signer.of({
        ...inner,
        generate: (algorithm) =>
          Deferred.succeed(gate.entered, undefined).pipe(
            Effect.andThen(Deferred.await(gate.open)),
            Effect.andThen(inner.generate(algorithm)),
          ),
      }),
    ),
  ).pipe(Layer.provide(standIn().layer));

const waiting = Arbitrary.all({
  algorithm: pick(Signature.all),
  value: valueTexture,
  seed: between(0, 1000),
});

// M9. Plant: shelve the made key without checking the item again (two generates both answer Found; a put during a generate or a rotate is overwritten).
it.effect.prop(
  "M9 a slow generate: while the Signer makes a key, two generates of one item give one Found and one Taken, a value put meanwhile stays and the generate is Taken, and a key put by hand meanwhile stays and the rotate is Missing kind",
  { drawn: waiting },
  ({ drawn }) =>
    Effect.gen(function* () {
      const item = "client-key";
      const name = NAME;
      const algorithm = drawn.algorithm;
      const text = findable(valueClasses(drawn.value))[0]?.text ?? "a value";
      const hand = standIn().key(algorithm, `hand-${drawn.seed}`);
      const gate = (): Effect.Effect<Gate> =>
        Effect.all({ entered: Deferred.make<void>(), open: Deferred.make<void>() });

      // Two generates at once.
      const both = yield* gate();
      const twice = yield* Effect.gen(function* () {
        const contents = yield* MemoryStore.Contents;
        const first = yield* Effect.forkChild(contents.generate(item, name, algorithm));
        const second = yield* Effect.forkChild(contents.generate(item, name, algorithm));

        yield* Deferred.await(both.entered);
        yield* Effect.repeat(Effect.yieldNow, { times: 20 });
        yield* Deferred.succeed(both.open, undefined);

        return [yield* Fiber.join(first), yield* Fiber.join(second)]
          .map((answer) => answer._tag)
          .toSorted();
      }).pipe(Effect.provide(Layer.merge(MemoryStore.layer(), gatedSigner(both))));

      expect(twice, "two generates at once: one makes the key, the other finds it taken").toEqual([
        "Found",
        "Taken",
      ]);

      // A value put while a generate waits.
      const putting = yield* gate();
      const generated = yield* Effect.gen(function* () {
        const contents = yield* MemoryStore.Contents;
        const running = yield* Effect.forkChild(contents.generate(item, name, algorithm));

        yield* Deferred.await(putting.entered);
        yield* contents.put(item, text);
        yield* Deferred.succeed(putting.open, undefined);

        return {
          answer: (yield* Fiber.join(running))._tag,
          read: outcome(yield* contents.read(item, name)),
        };
      }).pipe(Effect.provide(Layer.merge(MemoryStore.layer(), gatedSigner(putting))));

      expect(generated, "a value put during a generate stays, and the generate is Taken").toEqual({
        answer: "Taken",
        read: "found",
      });

      // A key put by hand while a rotate waits.
      const rotating = yield* gate();
      const rotated = yield* Effect.gen(function* () {
        const contents = yield* MemoryStore.Contents;

        // The first generate passes the gate at once; the rotate's waits.
        const made = yield* Effect.forkChild(contents.generate(item, name, algorithm));

        yield* Deferred.await(rotating.entered);
        yield* Deferred.succeed(rotating.open, undefined);
        yield* Fiber.join(made);

        const held = yield* gate();
        const running = yield* Effect.forkChild(
          contents.rotate(item, name, algorithm).pipe(Effect.provide(gatedSigner(held))),
        );

        yield* Deferred.await(held.entered);
        yield* contents.putKey(item, hand);

        const current = yield* contents.current(item, name, algorithm);

        yield* Deferred.succeed(held.open, undefined);

        const answer = yield* Fiber.join(running);

        return {
          answer: answer instanceof Store.Missing ? `missing ${answer.reason}` : answer._tag,
          before: current,
          after: yield* contents.current(item, name, algorithm),
        };
      }).pipe(Effect.provide(Layer.merge(MemoryStore.layer(), gatedSigner(rotating))));

      expect(rotated.answer, "a key put by hand during a rotate: the rotate is Missing kind").toBe(
        "missing kind",
      );
      expect(rotated.after, "and the hand-put key stays current").toEqual(rotated.before);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);
