// R2, C2, C3, G3, F4 and D1: a permission class, its check and its guard, over generated models, relationships and checks. They run in memory on every pull
// request: the only store is the memory store, and the stand-ins are plain values. A draw's model, seed and checks are plain data (`Check.test-support.ts`),
// and every check is read against `oracle`, a second walk that shares no code with the package.
import { expect, it } from "@effect/vitest";
import { Array as Arr, Effect, Exit } from "effect";

import { CHECK_IDS, checkCase, checkTextures } from "./Check.test-support.ts";
import {
  defectMessage,
  denial,
  failureFrom,
  failures,
  MESSAGES,
  refusal,
  someFailure,
} from "./Errors.test-support.ts";
import { SEED } from "./Generators.test-support.ts";
import { Model, Relation } from "./index.ts";
import { classFor, classWith, oracle } from "./Permission.test-support.ts";
import { badReferences, goodReference, REFERENCE_IDS } from "./Reference.test-support.ts";
import { failingStore, memory } from "./Store.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

// R2. Plant: let an empty id through the reference check: (g) is red; let `:` through in an id: (h) is red; skip the declared-type check of the subject: (i)
// is red; skip the `on` check of the object: (j) is red; read the store before the references: the no-read line is red.
it.effect.prop(
  "R2 reference check: a reference past the types is a defect with its exact message, in the subject or the object, for a check and a guard, and no store is read and no step runs",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);
      const bad = badReferences(made);

      expect(
        Arr.dedupe(bad.map((each) => each.id)).toSorted(),
        "the generator reaches every class",
      ).toEqual(REFERENCE_IDS.toSorted());

      const reads = { count: 0 };
      const store = failingStore(someFailure(), reads);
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

// C2. Plant: walk one level only: (a) is red; drop the visited set: (b) hangs and is red under the test's time limit; key the index by the id alone: (c) is
// red; compare subject ids without their type: (d) is red; let any relation of the type count: (e) is red; count a twice-seeded fact as two holders: (f) is
// red.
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
            expect(holds, `${probe.id}: the draw's own answer and the walk by hand agree`).toBe(
              probe.expect,
            );
          }

          const exit = yield* classFor(made.model, probe.objectType, probe.permission)
            .check(probe.subject, probe.object)
            .pipe(Effect.exit);

          expect(
            Exit.isSuccess(exit),
            `${probe.id}: ${probe.subject} ${probe.permission} ${probe.object}`,
          ).toBe(holds);
        }
      }).pipe(Effect.provide(memory(made.model, made.facts)));
    }),
  check(500),
);

// X1. Plant: delete the walk's test that the relation lists the subject's type: the check of a subject the narrowed model's relation does not list passes,
// red.
it.effect.prop(
  "X1 subject type: a store seeded under another model cannot make a check pass for a subject whose type the checking model's relation does not list, and the plain walk agrees on every check",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);
      const other = made.narrowed;
      let unlisted = 0;

      yield* Effect.gen(function* () {
        for (const probe of made.probes) {
          const holds = oracle(other.types, made.facts, probe);

          // A check the store's own model passes and the narrowed one must not.
          unlisted += oracle(made.types, made.facts, probe) && !holds ? 1 : 0;

          const exit = yield* classFor(other.model, probe.objectType, probe.permission)
            .check(probe.subject, probe.object)
            .pipe(Effect.exit);

          expect(
            Exit.isSuccess(exit),
            `${probe.id}: ${probe.subject} ${probe.permission} ${probe.object}`,
          ).toBe(holds);
        }
      }).pipe(Effect.provide(memory(made.model, made.facts)));

      expect(
        unlisted,
        "every draw holds a check only the store's own model passes",
      ).toBeGreaterThan(0);
    }),
  check(300),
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
          expect(error?.message, "the message").toBe(
            MESSAGES.denied(probe.subject, probe.permission, probe.object),
          );
        }
      }).pipe(Effect.provide(memory(made.model, made.facts)));

      expect(denied, "every draw holds a denied check").toBeGreaterThan(0);
    }),
  check(200),
);

// G3. Plant: run the step before the check: a denied check's step ran, red; provide a proof made for another object: the object line is red.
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

          expect(
            Exit.isSuccess(exit),
            `${probe.id}: ${probe.subject} ${probe.permission} ${probe.object}`,
          ).toBe(holds);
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

// F4. Plant: delete the repeated-id check: the repeat line is red; delete the `on` check: the `on` line is red; read `recall` as an empty map without
// refusing: the model line is red; delete the permission check: the permission and relation lines are red; take the id before the checks: the line after a
// refused class is red.
it("F4 scenario: class declaration: an `on` that is no declared type, a permission none of `on`'s, a second class with a taken id and a model no Model.make made each throw their exact message, and a refused class takes no id", () => {
  // scenario: four casts of one made-up model; a drawn model adds nothing a class reads.
  const [first, second, third, fourth, fifth] = [
    "t2092/F4a",
    "t2092/F4b",
    "t2092/F4c",
    "t2092/F4d",
    "t2092/F4e",
  ];
  const forged = { name: "library", type: library.type };

  expect(
    () => classWith(first, { model: library, on: "shelf", permission: "edit" }),
    "(w) an `on` no type of the model",
  ).toThrow(refusal(MESSAGES.noType(first, "library", "shelf")));

  expect(
    () => classWith(second, { model: library, on: "book", permission: "nothing" }),
    "(x) a permission no permission has",
  ).toThrow(refusal(MESSAGES.noPermission(second, "book", "nothing")));

  expect(
    () => classWith(third, { model: library, on: "book", permission: "author" }),
    "(x) a relation is no permission",
  ).toThrow(refusal(MESSAGES.noPermission(third, "book", "author")));

  expect(
    () => classWith(fifth, { model: forged, on: "book", permission: "edit" }),
    "(z) a model no Model.make made",
  ).toThrow(refusal(MESSAGES.noModel(fifth)));

  expect(
    () => classWith(first, { model: library, on: "book", permission: "edit" }),
    "a refused class took no id",
  ).not.toThrow();
  expect(
    () => classWith(first, { model: library, on: "book", permission: "read" }),
    "(y) a second class with the id",
  ).toThrow(refusal(MESSAGES.takenId(first)));
  expect(
    () => classWith(fourth, { model: library, on: "book", permission: "read" }),
    "another id is free",
  ).not.toThrow();
});

/** One record an app writes for one decision: the three plain fields both answers carry, and how it went. */
interface DecisionRecord {
  readonly subject: string;
  readonly permission: string;
  readonly object: string;
  readonly result: "allowed" | "refused";
}

// D1. Plant: make `Proof.permission` the class id: the allowed records differ from the refused ones', red; let `provide` refuse a proof `check` made: the
// allowed lines are red.
it.effect.prop(
  "D1 recordable: an app's recorded guard (check, record, provide) writes one record per allowed and per refused check with the checked subject, permission and object, none for an unavailable store, and the step runs exactly for the allowed",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);
      const records: Array<DecisionRecord> = [];
      const reasons = new Set<string>();
      const record = (entry: DecisionRecord) => Effect.sync(() => records.push(entry));

      for (const [index, probe] of made.probes.entries()) {
        const klass = classFor(made.model, probe.objectType, probe.permission);
        const ran = { count: 0 };
        const step = Effect.sync(() => (ran.count += 1));
        // One probe in three reads from a store that cannot answer, with each of the Ledger's reasons in turn.
        const down = index % 3 === 2 ? failures("down")[Math.floor(index / 3) % 3] : undefined;
        const holds = oracle(made.types, made.facts, probe);
        const before = records.length;

        // The app's recorded guard, as the plan writes it: the package records nothing, the app records from the plain fields of both answers.
        const recorded = klass.check(probe.subject, probe.object).pipe(
          Effect.tap(({ subject, permission, object }) =>
            record({ subject, permission, object, result: "allowed" }),
          ),
          Effect.tapErrorTag("Denied", ({ subject, permission, object }) =>
            record({ subject, permission, object, result: "refused" }),
          ),
          Effect.flatMap((proof) => step.pipe(klass.provide(proof))),
        );

        const exit = yield* recorded.pipe(
          Effect.provide(
            down === undefined ? memory(made.model, made.facts) : failingStore(down.failure),
          ),
          Effect.exit,
        );

        const written = records.slice(before);
        const asked = {
          subject: probe.subject,
          permission: probe.permission,
          object: probe.object,
        };

        if (down !== undefined) {
          reasons.add(down.id);
          expect(written, `${down.id}: an unavailable store is no decision, so no record`).toEqual(
            [],
          );
          expect(ran.count, `${down.id}: and the step never ran`).toBe(0);
        } else {
          expect(written, `${probe.id}: one record with the checked fields`).toEqual([
            { ...asked, result: holds ? "allowed" : "refused" },
          ]);
          expect(Exit.isSuccess(exit), `${probe.id}: the guarded step ends as the check did`).toBe(
            holds,
          );
          expect(ran.count, `${probe.id}: the step ran exactly for the allowed`).toBe(
            holds ? 1 : 0,
          );
        }
      }

      expect(reasons.size, "every reason of the Ledger was met").toBe(3);
      expect(
        records.some((each) => each.result === "allowed"),
        "every draw records an allowed decision",
      ).toBe(true);
      expect(
        records.some((each) => each.result === "refused"),
        "and a refused one",
      ).toBe(true);
    }),
  check(300),
);
