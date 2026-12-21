// M2 and M3: a declaration that got past the types is refused when the model is declared, and a model is plain data. They run in memory on every pull
// request. The declarations are made through `Model.test-support.ts`, which hands a value the types refuse to the code with no cast.
import { expect, it } from "@effect/vitest";

import { MISTAKE_IDS, mistakes } from "./Declaration.test-support.ts";
import { MESSAGES, refusal } from "./Errors.test-support.ts";
import { SEED } from "./Generators.test-support.ts";
import {
  declare,
  declareAll,
  declareKeeping,
  modelFrom,
  NAME_CLASSES,
  nameClasses,
  spare,
  start,
  textures,
} from "./Model.test-support.ts";
import { memory } from "./Store.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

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

    expect(nameClasses(spec), "the generator reaches every shape of name the rule allows").toEqual(
      NAME_CLASSES,
    );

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
    expect(
      () => declare(left, holding(shared, onlyA)),
      "the branch sees what it declared",
    ).not.toThrow();
    expect(() => declare(right, holding(shared, onlyA)), "a sibling's type is not seen").toThrow(
      refusal(`model ${spec.name}: ${shared}.${held} names ${onlyA}, which is no declared type`),
    );
    expect(
      () => declare(earlier, holding(shared, onlyA)),
      "the earlier model did not gain it",
    ).toThrow(
      refusal(`model ${spec.name}: ${shared}.${held} names ${onlyA}, which is no declared type`),
    );

    // The same name may be declared in each branch, and in the earlier model, but never twice in one.
    expect(
      () => declare(right, { name: onlyA, ...none }),
      "a sibling declares the same name",
    ).not.toThrow();
    expect(
      () => declare(earlier, { name: onlyA, ...none }),
      "so does the earlier model",
    ).not.toThrow();
    expect(
      () => declare(left, { name: onlyA, ...none }),
      "the branch that has it does not",
    ).toThrow(refusal(`model ${spec.name}: type ${onlyA} is declared twice`));
    expect(() => declare(earlier, known), "the earlier model still has its own").toThrow(
      refusal(`model ${spec.name}: type ${known.name} is declared twice`),
    );

    // Two models begun apart share nothing.
    const apart = declareAll(start(spec.name), spec.types);

    expect(
      () => declare(apart, { name: onlyA, ...none }),
      "a model begun apart has none of it",
    ).not.toThrow();
    expect(
      () => declare(start(spec.name), known),
      "an empty model has no type of the others",
    ).not.toThrow();
  },
  check(100),
);

// M4. Plant: keep the caller's own subjects list in `declare.ts` (no copy): the pushed type is taken, red; keep the caller's relation object: the changed
// `holds` is read, red.
it.prop(
  "M4 kept apart: a change the caller makes to a relation it declared, after the declaration, reaches nothing the model checks against",
  { texture: textures },
  ({ texture }) => {
    const spec = modelFrom(texture);
    const [first, second, host, rel] = [
      spare(spec, 0),
      spare(spec, 1),
      spare(spec, 2),
      spare(spec, 3),
    ];
    const none = { relations: [], permissions: [] };
    const before = declareAll(start(spec.name), [
      ...spec.types,
      { name: first, ...none },
      { name: second, ...none },
    ]);

    const { model, relations } = declareKeeping(before, {
      name: host,
      relations: [{ name: rel, holds: "one", subjects: [first], change: undefined }],
      permissions: [],
    });

    const relation = relations.get(rel);

    expect(relation, "the caller holds the relation it made").toBeDefined();

    // The caller widens the subjects and makes the relation one many may hold, after the model took it.
    Reflect.apply(Array.prototype.push, relation?.subjects, [second]);
    Object.assign(relation ?? {}, { holds: "many" });

    const fact = (type: string, id: string) => ({
      subject: `${type}:${id}`,
      relation: rel,
      object: `${host}:o`,
    });

    expect(
      () => memory(model, [fact(second, "x")]),
      "a subject type pushed later is not listed",
    ).toThrow(refusal(MESSAGES.noSubject(host, rel, second)));
    expect(
      () => memory(model, [fact(first, "x"), fact(first, "y")]),
      "and the relation still holds one",
    ).toThrow(refusal(MESSAGES.twoHolders(`${host}:o`, rel, `${first}:x`, `${first}:y`)));
  },
  check(100),
);
