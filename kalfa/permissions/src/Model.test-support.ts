// Generated models and the calls that exercise declaration checks with values past the types.
import { Arbitrary, Array as Arr } from "effect";

import { at, between, INSIDE, LOWER, pick, word } from "./Generators.test-support.ts";
import { Model, Relation } from "./index.ts";

/** A name from the whole name rule: a lowercase letter, then any number of letters, digits and `_`, so it may be one letter and may hold no `_`. */
const name: Arbitrary.Arbitrary<string> = Arbitrary.all({
  head: pick(LOWER),
  rest: Arbitrary.array(pick([...INSIDE, "_"]), { maxLength: 7 }),
}).pipe(Arbitrary.map(({ head, rest }) => `${head}${rest.join("")}`));

/** How many names the pool holds, drawn and made up, however the draws repeat: a model of four types and a mistake's own names are far under it. */
const POOL = 60;

// ---- the model: what a draw says, and the data it makes

/** What a relation's draw says: a whole number picks each part, and the data below says which one it picked. */
interface RelationDraw {
  readonly holds: number;
  readonly subjects: ReadonlyArray<number>;
  readonly change: number;
}

interface TypeDraw {
  readonly relations: ReadonlyArray<RelationDraw>;
  readonly permissions: ReadonlyArray<ReadonlyArray<number>>;
}

/** One drawn value, from which a valid model and every mistake a declaration can hold are made. */
export interface Texture {
  /** The model's own name. */
  readonly model: string;
  /** The word the mistaken declaration is made from. */
  readonly word: string;
  /** Where the one-letter names start in the alphabet. */
  readonly letter: number;
  /** Names drawn from the whole name rule, from which the types, relations and permissions take theirs. */
  readonly pool: ReadonlyArray<string>;
  readonly extras: ReadonlyArray<TypeDraw>;
  readonly pick: number;
}

interface RelationSpec {
  readonly name: string;
  readonly holds: "one" | "many";
  readonly subjects: ReadonlyArray<string>;
  readonly change: string | undefined;
}

interface PermissionSpec {
  readonly name: string;
  readonly names: ReadonlyArray<string>;
  /** A rule of a kind the package does not know, for the mistake that declares one. A rule with no kind is a union. */
  readonly kind?: string;
}

/** One `.type` call, as plain data: the same data holds a valid declaration and one with a mistake in it. */
export interface Declaration {
  readonly name: string;
  readonly relations: ReadonlyArray<RelationSpec>;
  readonly permissions: ReadonlyArray<PermissionSpec>;
}

export interface ModelSpec {
  readonly name: string;
  /** The first type, the one that holds every shape. */
  readonly first: Declaration;
  readonly types: ReadonlyArray<Declaration>;
  /** Names no declaration of the model uses, for the mistakes and the branches to make their own from. */
  readonly spare: ReadonlyArray<string>;
}

const relationDraw: Arbitrary.Arbitrary<RelationDraw> = Arbitrary.all({
  holds: between(0, 1),
  subjects: Arbitrary.array(between(0, 50), { minLength: 1, maxLength: 3 }),
  change: between(0, 50),
});

const typeDraw: Arbitrary.Arbitrary<TypeDraw> = Arbitrary.all({
  relations: Arbitrary.array(relationDraw, { maxLength: 3 }),
  permissions: Arbitrary.array(Arbitrary.array(between(0, 50), { minLength: 1, maxLength: 3 }), {
    maxLength: 3,
  }),
});

/** Models of two to four types: the first holds every shape the plan names, and the others are drawn, each naming the types before it. */
export const textures: Arbitrary.Arbitrary<Texture> = Arbitrary.all({
  model: word,
  word,
  letter: between(0, 25),
  pool: Arbitrary.array(name, { minLength: POOL, maxLength: POOL }),
  extras: Arbitrary.array(typeDraw, { minLength: 1, maxLength: 3 }),
  pick: between(0, 50),
});

/** The names a model takes its types, relations and permissions from, each used once: the forced shapes first, then the draws, then made-up fillers. */
const namePool = (texture: Texture): ReadonlyArray<string> => {
  const letters = [0, 1, 2, 3, 4, 5].map((each) => at(LOWER, texture.letter + each));
  const forced = [
    `${texture.word}Z9`,
    `${texture.word}__`,
    `${texture.word}_${texture.word}`,
    `${texture.word}_`,
  ];
  const all = Arr.dedupe([...letters, ...forced, ...texture.pool]);
  const filler = Array.from({ length: Math.max(0, POOL - all.length) }, (_, each) => `fill${each}`);

  return Arr.dedupe([...all, ...filler]);
};

/**
 * The first type: a relation one holder holds, one many hold, and one with no `change`; a type that names itself as a subject; a permission of
 * relations, one that names another permission, one that names a permission written after it, and one that loops on itself. Its names are the
 * ones the plan's name rule allows at its edges: a one-letter type, relation and permission, a name with no `_`, one with `_` inside and one
 * ending in it, and one with a capital and a digit.
 */
const skeleton = (names: ReadonlyArray<string>, word: string): Declaration => {
  const [name, r0, p0] = [at(names, 0), at(names, 1), at(names, 2)];
  const [r1, r2, p1, p2] = [`${word}Z9`, `${word}__`, `${word}_${word}`, `${word}_`];

  return {
    name,
    relations: [
      { name: r0, holds: "one", subjects: [name], change: p0 },
      { name: r1, holds: "many", subjects: [name], change: p1 },
      { name: r2, holds: "one", subjects: [name], change: undefined },
    ],
    permissions: [
      { name: p0, names: [r0, r1, p2] },
      { name: p1, names: [p0, r2] },
      { name: p2, names: [p2, p1] },
    ],
  };
};

/** A drawn type: its names are the next ones unused, each taken once. */
const drawn = (draw: TypeDraw, free: Array<string>, before: ReadonlyArray<string>): Declaration => {
  const take = (): string => free.shift() ?? "";
  const name = take();
  const subjects = [...before, name];
  const relations = draw.relations.map(take);
  const permissions = draw.permissions.map(take);

  return {
    name,
    relations: draw.relations.map((each, index) => ({
      name: at(relations, index),
      holds: each.holds === 0 ? "one" : "many",
      subjects: Arr.dedupe(each.subjects.map((choice) => at(subjects, choice))),
      change:
        permissions.length === 0 || each.change % (permissions.length + 1) === 0
          ? undefined
          : at(permissions, each.change - 1),
    })),
    permissions: draw.permissions.map((picks, index) => ({
      name: at(permissions, index),
      names: Arr.dedupe(picks.map((choice) => at([...relations, ...permissions], choice))),
    })),
  };
};

/** The valid model a texture makes. */
export const modelFrom = (texture: Texture): ModelSpec => {
  const names = namePool(texture);
  const first = skeleton(names, texture.word);

  const taken = new Set([
    ...first.relations.map((each) => each.name),
    ...first.permissions.map((each) => each.name),
    first.name,
  ]);

  const free = names.filter((each) => !taken.has(each));
  const types = [first];

  for (const draw of texture.extras) {
    types.push(
      drawn(
        draw,
        free,
        types.map((each) => each.name),
      ),
    );
  }

  return { name: texture.model, first, types, spare: free };
};

/** A name of the spare ones: no declaration of the model uses it, and each index is another name. */
export const spare = (spec: ModelSpec, index: number): string => at(spec.spare, index);

/** The shapes of name the whole name rule allows, which the valid model of every draw holds at least once. */
export const NAME_CLASSES: ReadonlyArray<string> = [
  "type: one letter",
  "relation: one letter",
  "permission: one letter",
  "no underscore, more than a letter",
  "underscore inside",
  "underscore last",
  "capital and digit",
];

/** The classes of name a model's own names reach, in the order of `NAME_CLASSES`. */
export const nameClasses = (spec: ModelSpec): ReadonlyArray<string> => {
  const [types, relations, permissions] = [
    spec.types.map((each) => each.name),
    spec.types.flatMap((each) => each.relations.map((relation) => relation.name)),
    spec.types.flatMap((each) => each.permissions.map((permission) => permission.name)),
  ];

  const all = [...types, ...relations, ...permissions];
  const letter = (each: string) => /^[a-z]$/u.test(each);

  const reached = [
    types.some(letter),
    relations.some(letter),
    permissions.some(letter),
    all.some((each) => /^[a-z][A-Za-z0-9]+$/u.test(each)),
    all.some((each) => /_[A-Za-z0-9]/u.test(each)),
    all.some((each) => each.endsWith("_")),
    all.some((each) => /[A-Z]/u.test(each) && /[0-9]/u.test(each)),
  ];

  return NAME_CLASSES.filter((_, index) => reached[index]);
};

// ---- a declaration through the loose door

/** What a rule's body is handed: only the part used here, `union`, taking names as plain texts. */
interface Rules {
  readonly union: (...names: ReadonlyArray<string>) => object;
}

/** A model, as the root makes it with nothing declared. */
export type Loose = ReturnType<typeof Model.make>;

const relationFrom = (relation: RelationSpec): ReturnType<typeof Relation.one> =>
  Reflect.apply(relation.holds === "one" ? Relation.one : Relation.many, undefined, [
    relation.subjects,
    relation.change === undefined ? undefined : { change: relation.change },
  ]);

/** A new model, with nothing declared. */
export const start = (name: string): Loose => Model.make(name);

/** `model` with the declaration made, as the types would let a value past them through: a new model, or a throw at the first mistake. */
export const declare = (model: Loose, declaration: Declaration): Loose => {
  const relations = Object.fromEntries(
    declaration.relations.map((each) => [each.name, relationFrom(each)]),
  );

  const permissions = Object.fromEntries(
    declaration.permissions.map((each) => [
      each.name,
      (rules: Rules) =>
        each.kind === undefined
          ? rules.union(...each.names)
          : { _tag: each.kind, parts: [...each.names] },
    ]),
  );

  return Reflect.apply(model.type, model, [declaration.name, { relations, permissions }]);
};

/** `model` with the declaration made, and the relation values the caller made for it, kept by name so a law can change them after. */
export const declareKeeping = (
  model: Loose,
  declaration: Declaration,
): {
  readonly model: Loose;
  readonly relations: ReadonlyMap<string, ReturnType<typeof Relation.one>>;
} => {
  const relations = new Map(declaration.relations.map((each) => [each.name, relationFrom(each)]));

  const permissions = Object.fromEntries(
    declaration.permissions.map((each) => [
      each.name,
      (rules: Rules) => rules.union(...each.names),
    ]),
  );

  return {
    model: Reflect.apply(model.type, model, [
      declaration.name,
      { relations: Object.fromEntries(relations), permissions },
    ]),
    relations,
  };
};

/** The model a list of declarations makes, in order. */
export const declareAll = (model: Loose, declarations: ReadonlyArray<Declaration>): Loose =>
  declarations.reduce(declare, model);
