// R2, K4, F4, C2, C3 and G3: a permission class, its check and its guard, over generated models, relationships and checks. They run in memory on every pull
// request: the only store is the memory store, and the stand-ins are plain values. A draw's model, seed and checks are plain data (`Permissions.test-support.ts`),
// and every check is read against `oracle`, a second walk that shares no code with the package.
import { expect, it } from "@effect/vitest";
import { Array as Arr, Cause, Effect, Exit, type Layer } from "effect";
import { Model, Permission, Relation, type RelationshipStore } from "./index.ts";
import * as PermissionsMemory from "./MemoryStore.ts";
import {
  badReferences,
  CHECK_IDS,
  checkCase,
  checkTextures,
  classFor,
  classWith,
  defectMessage,
  type Fact,
  failingStore,
  denial,
  failureFrom,
  failures,
  goodReference,
  listedFacts,
  type Loose,
  MESSAGES,
  oracle,
  REFERENCE_IDS,
  refusal,
  SEED,
  unlistedCase,
} from "./Permissions.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** The memory store over a loosely typed seed, as a value past the types reaches it. */
const memory = (model: Loose, facts: ReadonlyArray<Fact>): Layer.Layer<RelationshipStore> =>
  Reflect.apply(PermissionsMemory.layer, undefined, [model, facts]);

// R2. Plant: let an empty id through the reference check: (g) is red; let `#` through: (h) is red; skip the declared-type check: (i) is red; skip the `on`
// check of the object: (j) is red; split on `:` and take an empty or missing type as declared: (k) is red; read the store before the references: the no-read
// line is red.
it.effect.prop(
  "R2 reference check: a reference past the types is a defect with its exact message, in the subject or the object, for a check and a guard, and no store is read and no step runs",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);
      const bad = badReferences(made);

      expect(Arr.dedupe(bad.map((each) => each.id)).toSorted(), "the generator reaches every class").toEqual(
        REFERENCE_IDS.toSorted(),
      );

      const reads = { count: 0 };
      const store = failingStore(failures("x")[0]!.failure, reads);
      const klass = classFor(made.model, made.names.host, made.names.leaf);

      for (const each of bad) {
        const subject = each.slot === "subject" ? each.text : goodReference(made, "subject");
        const object = each.slot === "object" ? each.text : goodReference(made, "object");
        const message = MESSAGES.noReference(made.name, each.text);
        const ran = { count: 0 };

        const checked = yield* Effect.suspend(() => klass.check(subject, object)).pipe(
          Effect.provide(store),
          Effect.exit,
        );

        const guarded = yield* Effect.suspend(() =>
          Effect.sync(() => {
            ran.count += 1;
          }).pipe(klass.guard(subject, object)),
        ).pipe(Effect.provide(store), Effect.exit);

        expect(defectMessage(checked), `${each.id}, ${each.slot}: check`).toBe(message);
        expect(defectMessage(guarded), `${each.id}, ${each.slot}: guard`).toBe(message);
        expect(ran.count, `${each.id}, ${each.slot}: the step never ran`).toBe(0);
      }

      expect(reads.count, "no store was read").toBe(0);
    }),
  check(200),
);

const library = Model.make("library")
  .type("reader", {})
  .type("book", {
    relations: {
      author: Relation.one(["reader"], { change: "retitle" }),
      editor: Relation.many(["reader"], { change: "retitle" }),
    },
    permissions: {
      retitle: (r) => r.union("author"),
      edit: (r) => r.union("author", "editor"),
      read: (r) => r.union("edit"),
    },
  });

class Reading extends Permission<Reading>()("t2092/Reading", { model: library, on: "book", permission: "read" }) {}

// The known hole: a class that names another class as its `Self` compiles. Its guard removes the other class from the step's needs, and provides its own key.
class Hole extends Permission<Reading>()("t2092/Hole", { model: library, on: "book", permission: "edit" }) {}

// K4. Plant: provide the proof under every class's key in `guard`: the step runs, and the exit is a success.
it.effect(
  "K4 scenario: wrong class: a class that names another as its Self compiles, and its guard on a step that needs the other dies and never runs the step",
  () =>
    Effect.gen(function* () {
      // scenario: one made-up model and two classes; no generated input says which class a class names as its own.
      const ran = { count: 0 };

      const step = Effect.gen(function* () {
        const proof = yield* Reading;
        ran.count += 1;

        return proof.object;
      });

      const exit = yield* step.pipe(
        Hole.guard("reader:ann", "book:dune"),
        Effect.provide(
          PermissionsMemory.layer(library, [{ subject: "reader:ann", relation: "editor", object: "book:dune" }]),
        ),
        Effect.exit,
      );

      expect(Exit.isFailure(exit), "the step did not give a value").toBe(true);
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause), "it is a defect").toBe(true);
      expect(Exit.isFailure(exit) && Cause.hasFails(exit.cause), "and no typed failure").toBe(false);
      expect(ran.count, "the step never ran").toBe(0);
    }),
);

// F4. Plant: delete the taken-id check: the repeat line is red; delete the `on` check: the `on` line is red; delete the permission check: the permission line
// and the relation line are red; register the id before the checks: the line after a refused class is red.
it("F4 scenario: class declaration: an `on` that is no declared type, a permission none of `on`'s and a second class with a taken id each throw their exact message, and a refused class takes no id", () => {
  // scenario: three casts and one repeat on one made-up model; no generated input says which declaration a class refuses.
  const [first, second, third, fourth] = ["t2092/F4a", "t2092/F4b", "t2092/F4c", "t2092/F4d"] as const;

  expect(
    () => classWith(first, { model: library, on: "shelf", permission: "edit" }),
    "an `on` no type of the model",
  ).toThrow(refusal(MESSAGES.noType(first, "library", "shelf")));

  expect(
    () => classWith(second, { model: library, on: "book", permission: "nothing" }),
    "a permission no permission has",
  ).toThrow(refusal(MESSAGES.noPermission(second, "book", "nothing")));

  expect(
    () => classWith(third, { model: library, on: "book", permission: "author" }),
    "a relation is no permission",
  ).toThrow(refusal(MESSAGES.noPermission(third, "book", "author")));

  expect(
    () => classWith(first, { model: library, on: "book", permission: "edit" }),
    "a refused class took no id",
  ).not.toThrow();
  expect(
    () => classWith(first, { model: library, on: "book", permission: "read" }),
    "a second class with the id",
  ).toThrow(refusal(MESSAGES.takenId(first)));
  expect(
    () => classWith(fourth, { model: library, on: "book", permission: "read" }),
    "another id is free",
  ).not.toThrow();
});

// C2. Plant: walk one level only: (a) is red; drop the visited set: (b) hangs and is red under the test's timeout; key the index by the id alone: (c) is red;
// compare subject ids without their type: (d) is red; let any relation of the type count: (e) is red; count a twice-seeded fact as two holders: (f) is red.
it.effect.prop(
  "C2 agreement: a check over the memory store passes exactly when a plain walk by hand says the subject holds the permission, for every class of check",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);

      expect(
        Arr.dedupe(made.probes.map((each) => each.id).filter((id) => id !== "random")).toSorted(),
        "the generator reaches every class of check",
      ).toEqual(CHECK_IDS.toSorted());

      yield* Effect.gen(function* () {
        for (const probe of made.probes) {
          const holds = oracle(made.types, made.facts, probe);

          if (probe.expect !== undefined) {
            expect(holds, `${probe.id}: the draw's own answer and the walk by hand agree`).toBe(probe.expect);
          }

          const exit = yield* classFor(made.model, probe.objectType, probe.permission)
            .check(probe.subject, probe.object)
            .pipe(Effect.exit);

          expect(Exit.isSuccess(exit), `${probe.id}: ${probe.subject} ${probe.permission} ${probe.object}`).toBe(holds);
        }
      }).pipe(Effect.provide(memory(made.model, made.facts)));
    }),
  check(500),
);

// C3. Plant: put the class's id in `permission`: the permission line is red; swap the subject and the object in the message: the message line is red.
it.effect.prop(
  "C3 denial: a denied check fails Denied with the subject, the permission's name and the object, and the message says so",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);
      let denied = 0;

      yield* Effect.gen(function* () {
        for (const probe of made.probes.filter((each) => !oracle(made.types, made.facts, each))) {
          const exit = yield* classFor(made.model, probe.objectType, probe.permission)
            .check(probe.subject, probe.object)
            .pipe(Effect.exit);

          const error = denial(exit);

          denied += 1;
          expect(error?._tag, `${probe.id}: it is Denied`).toBe("Denied");
          expect(error?.subject, "the subject").toBe(probe.subject);
          expect(error?.permission, "the permission's name").toBe(probe.permission);
          expect(error?.object, "the object").toBe(probe.object);
          expect(error?.message, "the message").toBe(MESSAGES.denied(probe.subject, probe.permission, probe.object));
        }
      }).pipe(Effect.provide(memory(made.model, made.facts)));

      expect(denied, "every draw holds a denied check").toBeGreaterThan(0);
    }),
  check(200),
);

// G3. Plant: run the step before the check: a denied check's step ran, red; provide a proof minted for another object: the object line is red.
it.effect.prop(
  "G3 guard runs: a denied guard never runs its step, and a passed one runs it once with the proof of the checked subject, permission and object",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);

      yield* Effect.gen(function* () {
        for (const probe of made.probes) {
          const klass = classFor(made.model, probe.objectType, probe.permission);
          const holds = oracle(made.types, made.facts, probe);
          const ran = { count: 0 };

          const step = Effect.gen(function* () {
            ran.count += 1;

            return yield* klass;
          });

          const exit = yield* step.pipe(klass.guard(probe.subject, probe.object), Effect.exit);

          expect(Exit.isSuccess(exit), `${probe.id}: ${probe.subject} ${probe.permission} ${probe.object}`).toBe(holds);
          expect(ran.count, `${probe.id}: the step ran once, or never`).toBe(holds ? 1 : 0);

          if (Exit.isSuccess(exit)) {
            expect(exit.value.subject, "the proof's subject").toBe(probe.subject);
            expect(exit.value.permission, "the proof's permission").toBe(probe.permission);
            expect(exit.value.object, "the proof's object").toBe(probe.object);
          } else {
            expect(failureFrom(exit)?._tag, "a denied guard fails Denied").toBe("Denied");
          }
        }
      }).pipe(Effect.provide(memory(made.model, made.facts)));
    }),
  check(300),
);

// X1. Plant: leave the subject-type test out of the walk's relation branch: the check of a subject whose type the relation does not list passes, red; test it only for a
// relation that holds many, and the `unlisted` line of a relation that holds one is red.
it.effect.prop(
  "X1 foreign store: a store seeded under another model cannot make a check pass for a subject whose type the relation does not list, for any relation of any type",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);
      const other = made.foreign;
      // One fact for every type of subject that any relation lists after its first, so the store holds a subject of every type the other model leaves out.
      const extra = unlistedCase(made);
      let refused = 0;
      let unlisted = 0;

      yield* Effect.gen(function* () {
        for (const probe of [...made.probes, ...extra.probes]) {
          const facts = [...made.facts, ...extra.facts];
          const holds = oracle(other.types, listedFacts(other.types, facts), probe);

          // A check the store's own model passes and this one must not: the plain walk over the facts as they stand, kept apart from the model's lists.
          refused += oracle(other.types, facts, probe) && !holds ? 1 : 0;

          const exit = yield* classFor(other.model, probe.objectType, probe.permission)
            .check(probe.subject, probe.object)
            .pipe(Effect.exit);

          expect(Exit.isSuccess(exit), `${probe.id}: ${probe.subject} ${probe.permission} ${probe.object}`).toBe(holds);

          if (probe.id === "unlisted") {
            // Every one of these is a subject the other model leaves out, so each is refused.
            unlisted += holds ? 0 : 1;
          }
        }
      }).pipe(Effect.provide(memory(made.model, [...made.facts, ...extra.facts])));

      expect(refused, "every draw holds a check that only the store's own model passes").toBeGreaterThan(0);
      expect(extra.probes.length, "every draw lists a second type of subject somewhere").toBeGreaterThan(0);
      expect(unlisted, "each type of subject a relation lists after its first is refused").toBe(extra.probes.length);
    }),
  check(300),
);
