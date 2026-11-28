// F1 and F2: a proof names its one object in a plain public field, and a value no check made is never taken for one. They run in memory on every pull
// request. A draw's model, seed and checks are plain data (`Permissions.test-support.ts`); a forged proof is handed through `provide`, which takes any value.
import { expect, it } from "@effect/vitest";
import { Effect, Exit, type Layer } from "effect";
import type { RelationshipStore } from "./index.ts";
import * as PermissionsMemory from "./MemoryStore.ts";
import {
  checkCase,
  checkTextures,
  classFor,
  defectMessage,
  type Fact,
  type Loose,
  MESSAGES,
  oracle,
  SEED,
  type Seal,
} from "./Permissions.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** The memory store over a loosely typed seed, as a value past the types reaches it. */
const memory = (model: Loose, facts: ReadonlyArray<Fact>): Layer.Layer<RelationshipStore> =>
  Reflect.apply(PermissionsMemory.layer, undefined, [model, facts]);

// F1. Plant: rename `object` to `target`: the object line is red; hide it behind a getter on the proof: the keys line and the descriptor line are red.
it.effect.prop(
  "F1 proof field: a proof names its one object in a plain public field, and its own keys are the subject, the permission and the object",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);
      let proofs = 0;

      yield* Effect.gen(function* () {
        for (const probe of made.probes.filter((each) => oracle(made.types, made.facts, each))) {
          const proof = yield* classFor(made.model, probe.objectType, probe.permission).check(
            probe.subject,
            probe.object,
          );

          const descriptor = Object.getOwnPropertyDescriptor(proof, "object");

          proofs += 1;
          expect(proof.object, `${probe.id}: the checked reference`).toBe(probe.object);
          expect(proof.subject, "the checked subject").toBe(probe.subject);
          expect(proof.permission, "the checked permission").toBe(probe.permission);
          expect(Object.keys(proof).toSorted(), "its own keys").toEqual(["object", "permission", "subject"]);
          expect(
            descriptor !== undefined && "value" in descriptor && descriptor.enumerable,
            "`object` is a plain data field",
          ).toBe(true);
        }
      }).pipe(Effect.provide(memory(made.model, made.facts)));

      expect(proofs, "every draw holds a passed check").toBeGreaterThan(0);
    }),
  check(200),
);

const FORGED = [
  "l: an object literal cast to a proof",
  "m: a spread copy of a real proof",
  "n: a real proof of another class",
  "o: a write to a real proof",
] as const;

// F2. Plant: skip `sealed` in `provide`: (l) is red; seal by a symbol key on the value in place of the WeakMap: (m) is red; skip the key compare: (n) is red;
// drop the freeze: (o) is red.
it.effect.prop(
  "F2 forged proof: provide dies for a value no check of the class made, and the step never runs, and a real proof of the class is provided",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);
      const reached = new Set<string>();

      yield* Effect.gen(function* () {
        for (const probe of made.probes.filter((each) => oracle(made.types, made.facts, each)).slice(0, 4)) {
          const klass = classFor(made.model, probe.objectType, probe.permission);
          const other = classFor(made.model, probe.objectType, probe.permission);
          const real = yield* klass.check(probe.subject, probe.object);
          const another = yield* other.check(probe.subject, probe.object);

          const forgeries: ReadonlyArray<readonly [string, Seal]> = [
            [FORGED[0], { subject: probe.subject, permission: probe.permission, object: probe.object }],
            [FORGED[1], { ...real }],
            [FORGED[2], another],
          ];

          for (const [id, forged] of forgeries) {
            const ran = { count: 0 };

            const exit = yield* Effect.suspend(() =>
              Effect.gen(function* () {
                ran.count += 1;

                return yield* klass;
              }).pipe(klass.provide(forged)),
            ).pipe(Effect.exit);

            reached.add(id);
            expect(defectMessage(exit), `${id}: it dies`).toBe(MESSAGES.forged(klass.key));
            expect(ran.count, `${id}: the step never ran`).toBe(0);
          }

          // A write to a real proof throws, and the proof is still the one the check made. The same proof is read through a mutable type here, the one way a write reaches it.
          const open: { object: string } = real;

          reached.add(FORGED[3]);
          expect(() => {
            open.object = `${probe.object}x`;
          }, "a write to a proof is refused").toThrow();
          expect(real.object, "its object is unchanged").toBe(probe.object);

          const ran = { count: 0 };

          const taken = yield* Effect.gen(function* () {
            ran.count += 1;

            return yield* klass;
          }).pipe(klass.provide(real), Effect.exit);

          expect(Exit.isSuccess(taken), "a real proof of the class is provided").toBe(true);
          expect(Exit.isSuccess(taken) && taken.value === real, "the step reads that very proof").toBe(true);
          expect(ran.count, "and the step runs once").toBe(1);
        }
      }).pipe(Effect.provide(memory(made.model, made.facts)));

      expect([...reached].toSorted(), "every class of forged proof was reached").toEqual([...FORGED].toSorted());
    }),
  check(200),
);
