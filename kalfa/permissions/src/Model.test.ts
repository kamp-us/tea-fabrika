// M2, M3 and M4: a declaration that got past the types is refused when the model is declared, a model is plain data, and a model keeps its own copy of what it was
// declared from. They run in memory on every pull request. The declarations are made through `Permissions.test-support.ts`, which hands a value the types refuse to the code with no cast.
import { expect, it } from "@effect/vitest";
import { Effect, Exit, type Layer } from "effect";
import type { RelationshipStore } from "./index.ts";
import * as PermissionsMemory from "./MemoryStore.ts";
import {
  checkCase,
  checkTextures,
  classFor,
  declare,
  declareAll,
  declareHolding,
  defectMessage,
  denial,
  type Fact,
  type Loose,
  MESSAGES,
  MISTAKE_IDS,
  mistakes,
  modelFrom,
  NAME_CLASSES,
  nameClasses,
  oracle,
  ref,
  refusal,
  SEED,
  spare,
  start,
  TAMPERS,
  textures,
} from "./Permissions.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** The memory store over a loosely typed seed, as a value past the types reaches it. */
const memory = (model: Loose, facts: ReadonlyArray<Fact>): Layer.Layer<RelationshipStore> =>
  Reflect.apply(PermissionsMemory.layer, undefined, [model, facts]);

// M2. Plant: make the name rule need two letters (`*` to `+`), and the one-letter names of the valid model are refused, so every run is red; make it
// need an `_`, and the names with none are refused, red the same way; delete the name rule, and every `name:` class is red; delete the twice check, and `twice:` is red; delete the `change` check, and
// `change:` is red; delete the shared-name check, and `shared:` is red; delete the empty-list check, and `empty: a subject list` is red, and the
// empty-union check, and `empty: a union`; accept a subject written `type#relation` as declared, and the two spelled classes are red; stop
// checking a subject against the declared types, and `subject:` is red; delete the check of a union's names, and every `union:` class is red; check them against
// every type's names and not the type's own, and the two `another type` classes are red; check them against the permissions declared so far only, and the
// valid model, whose first permission names a later one, is refused.
it.prop(
  "M2 declaration: a declaration that gets past the types throws, at once, with its exact message, and a valid one, whatever name the name rule allows, throws nothing",
  { texture: textures },
  ({ texture }) => {
    const spec = modelFrom(texture);
    const made = mistakes(spec, texture);

    expect(
      made.map((each) => each.id),
      "the generator reaches every class of mistake",
    ).toEqual(MISTAKE_IDS);

    expect(nameClasses(spec), "the generator reaches every shape of name the rule allows").toEqual(NAME_CLASSES);

    const model = declareAll(start(spec.name), spec.types);

    expect(model.name, "the declared model keeps its name").toBe(spec.name);

    for (const mistake of made) {
      const before = declareAll(start(spec.name), spec.types);

      expect(() => declare(before, mistake.declaration), mistake.id).toThrow(
        refusal(`model ${spec.name}: ${mistake.message}`),
      );
    }
  },
  check(200),
);

// M3. Plant: make `.type` add its declaration to the model it was called on and return that one, and a branch sees the other's type, a
// sibling's repeat is refused, and `declare` returns the same model.
it.prop(
  "M3 plain data: declaring a type makes a new model and leaves the earlier one as it was, and two models made from one start share nothing",
  { texture: textures },
  ({ texture }) => {
    const spec = modelFrom(texture);
    const [shared, onlyA, onlyB] = [spare(spec, 0), spare(spec, 1), spare(spec, 2)];
    const known = spec.first;

    const holding = (name: string, subject: string) => ({
      name,
      relations: [{ name: held, holds: "many" as const, subjects: [subject], change: undefined }],
      permissions: [],
    });

    const none = { relations: [], permissions: [] };
    const held = spare(spec, 3);

    const earlier = declareAll(start(spec.name), spec.types);
    const left = declare(earlier, { name: onlyA, ...none });
    const right = declare(earlier, { name: onlyB, ...none });

    // The call gives a new model, and each branch is a model of its own name.
    expect(left, "a new model").not.toBe(earlier);
    expect(right, "and another new one").not.toBe(left);
    expect(left.name, "with the name it began with").toBe(spec.name);

    // A type one branch declared is no type of the other, and no type of the earlier model.
    expect(() => declare(left, holding(shared, onlyA)), "the branch sees what it declared").not.toThrow();
    expect(() => declare(right, holding(shared, onlyA)), "a sibling's type is not seen").toThrow(
      refusal(`model ${spec.name}: ${shared}.${held} names ${onlyA}, which is no declared type`),
    );
    expect(() => declare(earlier, holding(shared, onlyA)), "the earlier model did not gain it").toThrow(
      refusal(`model ${spec.name}: ${shared}.${held} names ${onlyA}, which is no declared type`),
    );

    // The same name may be declared in each branch, and in the earlier model, but never twice in one.
    expect(() => declare(right, { name: onlyA, ...none }), "a sibling declares the same name").not.toThrow();
    expect(() => declare(earlier, { name: onlyA, ...none }), "so does the earlier model").not.toThrow();
    expect(() => declare(left, { name: onlyA, ...none }), "the branch that has it does not").toThrow(
      refusal(`model ${spec.name}: type ${onlyA} is declared twice`),
    );
    expect(() => declare(earlier, known), "the earlier model still has its own").toThrow(
      refusal(`model ${spec.name}: type ${known.name} is declared twice`),
    );

    // Two models begun apart share nothing.
    const apart = declareAll(start(spec.name), spec.types);

    expect(() => declare(apart, { name: onlyA, ...none }), "a model begun apart has none of it").not.toThrow();
    expect(() => declare(start(spec.name), known), "an empty model has no type of the others").not.toThrow();
  },
  check(100),
);

// M4. Plant: keep the caller's rule object in `declareType` (`unions.set(each, rule)` as it stands in the head before this round) and the narrow line is red, since the walk dies at the spoiled kind; copy the rule
// and keep its `names` array: the widen line is red; keep the relation's `subjects` array: the widen line is red for a seed with a subject the relation does not list, and the narrow line is red for the valid seed; keep the relation
// itself and read its `holds`: the second holder of a one-relation is let through.
it.effect.prop(
  "M4 own copy: once a model is declared, a change to the relations and rules its caller passed in changes nothing the model says, for a check, a guard's proof or a seed",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);
      const { subject, other, host, solo } = made.names;

      for (const mode of TAMPERS) {
        const held = declareHolding(start(made.name), made.types);
        const classes = made.probes.map((probe) => classFor(held.model, probe.objectType, probe.permission));

        expect(held.count, "the caller holds a relation and a rule at least").toBeGreaterThan(0);
        expect(held.tamper(mode), `${mode}: every object the caller holds shows the change`).toBe(held.count);

        // A seed the draw's own model holds is still held, and a check says what it said.
        yield* Effect.gen(function* () {
          for (const [index, probe] of made.probes.entries()) {
            const exit = yield* classes[index]!.check(probe.subject, probe.object).pipe(Effect.exit);
            const holds = oracle(made.types, made.facts, probe);

            expect(
              Exit.isSuccess(exit),
              `${mode}: ${probe.id}: ${probe.subject} ${probe.permission} ${probe.object}`,
            ).toBe(holds);

            if (!holds) {
              expect(denial(exit)?._tag, `${mode}: ${probe.id}: a check that fails is a denial, never a defect`).toBe(
                "Denied",
              );
            }
          }
        }).pipe(Effect.provide(memory(held.model, made.facts)));

        // A seed the draw's own model refuses is still refused: a subject of a type the relation does not list, and a second holder of a one-relation.
        const unlisted: Fact = { subject: ref(other, "_m4"), relation: solo, object: ref(host, "_m4") };

        const second: ReadonlyArray<Fact> = [
          { subject: ref(subject, "_m4a"), relation: solo, object: ref(host, "_m4b") },
          { subject: ref(subject, "_m4b"), relation: solo, object: ref(host, "_m4b") },
        ];

        const refused = yield* Effect.provide(Effect.void, memory(held.model, [...made.facts, unlisted])).pipe(
          Effect.exit,
        );

        expect(defectMessage(refused), `${mode}: an unlisted subject is refused`).toBe(
          MESSAGES.noSubject(host, solo, other),
        );

        const twice = yield* Effect.provide(Effect.void, memory(held.model, [...made.facts, ...second])).pipe(
          Effect.exit,
        );

        expect(defectMessage(twice), `${mode}: a second holder is refused`).toBe(
          MESSAGES.twoHolders(ref(host, "_m4b"), solo, ref(subject, "_m4a"), ref(subject, "_m4b")),
        );
      }
    }),
  check(100),
);
