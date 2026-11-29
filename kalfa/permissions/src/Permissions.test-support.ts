// What the laws of `@kalfa/permissions` share: the generators of a made-up model, the mistakes a declaration can hold, and the loose calls that let a
// declaration the types refuse reach the run-time checks. The package names no app's words, so every name here is drawn.
//
// A declaration made of drawn data cannot be typed by literals, so it is made through `Reflect.apply`, which takes any function and any arguments:
// that is the way a value "past the types" reaches the code in a test, with no cast. Each law applies, to the one value it draws, every class the
// plan names, so every class is reached in every run and no run can pass on less.
import { BadRow, type Failure, StorageFailed, Unreachable } from "@kalfa/ledger";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
  Tracer,
} from "effect";
import { expect } from "vitest";
import { type Denied, Model, Permission, PermissionsUnavailable, Relation, RelationshipStore } from "./index.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 209201;

// ---- the small tools the generators are built from

/** A whole number from `minimum` to `maximum`. */
const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];

const INSIDE = [...LOWER, ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];

/** A word: a lowercase letter, then up to six letters and digits, and no `_`. The model's own name and the texts a bad name is made from are words. */
const word: Arbitrary.Arbitrary<string> = Arbitrary.all({
  head: pick(LOWER),
  rest: Arbitrary.array(pick(INSIDE), { maxLength: 6 }),
}).pipe(Arbitrary.map(({ head, rest }) => `${head}${rest.join("")}`));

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
interface Texture {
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
interface Declaration {
  readonly name: string;
  readonly relations: ReadonlyArray<RelationSpec>;
  readonly permissions: ReadonlyArray<PermissionSpec>;
}

interface ModelSpec {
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
  permissions: Arbitrary.array(Arbitrary.array(between(0, 50), { minLength: 1, maxLength: 3 }), { maxLength: 3 }),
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

const at = <A>(items: ReadonlyArray<A>, index: number): A => Arr.getUnsafe(items, index % items.length);

/** The names a model takes its types, relations and permissions from, each used once: the forced shapes first, then the draws, then made-up fillers. */
const namePool = (texture: Texture): ReadonlyArray<string> => {
  const letters = [0, 1, 2, 3, 4, 5].map((each) => at(LOWER, texture.letter + each));
  const forced = [`${texture.word}Z9`, `${texture.word}__`, `${texture.word}_${texture.word}`, `${texture.word}_`];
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

/** What a rule's body is handed: the name `union` only, taking names as plain texts. */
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
  const relations = Object.fromEntries(declaration.relations.map((each) => [each.name, relationFrom(each)]));

  const permissions = Object.fromEntries(
    declaration.permissions.map((each) => [
      each.name,
      (rules: Rules) => (each.kind === undefined ? rules.union(...each.names) : { kind: each.kind, names: each.names }),
    ]),
  );

  return Reflect.apply(model.type, model, [declaration.name, { relations, permissions }]);
};

/** The model a list of declarations makes, in order. */
export const declareAll = (model: Loose, declarations: ReadonlyArray<Declaration>): Loose =>
  declarations.reduce(declare, model);

/** What a throw must be: its message is this text, whatever kind of throw it is. */
export const refusal = (message: string) => expect.objectContaining({ message });

// ---- the mistakes a declaration can hold

const NAME_RULE = "a name starts with a lowercase letter and holds only letters, digits and _";

const BAD_CHARACTERS = ["#", ":", " ", "-", ".", "é"];

/** Texts that are no name, each made from one word. */
const badNames = (text: string): ReadonlyArray<{ readonly id: string; readonly text: string }> => [
  { id: "empty", text: "" },
  ...BAD_CHARACTERS.flatMap((character) => [
    { id: `${character} inside`, text: `${text}${character}${text}` },
    { id: `${character} first`, text: `${character}${text}` },
    { id: `${character} last`, text: `${text}${character}` },
  ]),
  { id: "uppercase first", text: `${text.slice(0, 1).toUpperCase()}${text.slice(1)}` },
  { id: "digit first", text: `7${text}` },
  { id: "underscore first", text: `_${text}` },
];

interface Mistake {
  readonly id: string;
  /** The model's declarations before the mistaken one, which are valid. */
  readonly declaration: Declaration;
  /** What `.type` throws, after `model <name>: `. */
  readonly message: string;
}

/** The ids of the name mistakes, in the order they are made. */
const NAME_IDS: ReadonlyArray<string> = badNames("a").map((each) => each.id);

const POSITIONS = ["type", "relation", "permission"] as const;

/** Every class of mistake, in order, by id. A law checks the list it was handed against this one, so a class that was never made fails it. */
export const MISTAKE_IDS: ReadonlyArray<string> = [
  ...NAME_IDS.flatMap((id) => POSITIONS.map((position) => `name: ${position}, ${id}`)),
  "twice: as first declared",
  "twice: with another body",
  "change: a permission no type has",
  "change: a relation of the type",
  "change: a permission of another type",
  "shared: a relation and a permission",
  "empty: a subject list",
  "empty: a union",
  "union: a name no type has",
  "union: first of two",
  "union: last of two",
  "union: two undeclared, the first is named",
  "union: a relation of another type",
  "union: a permission of another type",
  "union: a relation spelled type#relation",
  "union: a type name",
  "union: its own type's name",
  "subject: a type declared nowhere",
  "subject: first of two",
  "subject: last of two",
  "subject: a relation spelled type#relation",
  "subject: a permission spelled type#permission",
  "subject: a permission name",
  "rule: an intersection",
  "rule: an exclusion",
  "rule: an arrow",
  "rule: an empty kind",
  "rule: a union written in capitals",
  "rule: a union with a letter more",
  "rule: a union with a letter less",
  "rule: a union with a space after it",
  "rule: a union with a space before it",
  "rule: a union with a line break after it",
  "rule: a drawn word",
  "rule: an unknown kind that names nothing",
  "rule: an unknown kind that names a missing name",
];

/**
 * Every mistake `.type` must refuse, made from one valid model. Each is one declaration after the model's own, so the last call is the only one that
 * throws, and each carries the exact message its throw must have.
 */
export const mistakes = (spec: ModelSpec, texture: Texture): ReadonlyArray<Mistake> => {
  const [fresh, rel, other] = [spare(spec, 0), spare(spec, 1), spare(spec, 2)] as const;
  const [permission, ghost, nope] = [spare(spec, 3), spare(spec, 4), spare(spec, 5)] as const;
  const firstType = spec.first;
  const firstRelation = at(firstType.relations, 0);
  const base = firstType.name;

  const valid: Declaration = {
    name: fresh,
    relations: [{ name: rel, holds: "one", subjects: [base], change: undefined }],
    permissions: [{ name: permission, names: [rel] }],
  };

  const made = (id: string, declaration: Declaration, message: string): Mistake => ({ id, declaration, message });
  const refused = (text: string) => `"${text}" is no name: ${NAME_RULE}`;

  const names = badNames(texture.word).flatMap((each) => [
    made(`name: type, ${each.id}`, { ...valid, name: each.text }, refused(each.text)),
    made(
      `name: relation, ${each.id}`,
      {
        ...valid,
        relations: [{ name: each.text, holds: "many", subjects: [base], change: undefined }],
        permissions: [],
      },
      refused(each.text),
    ),
    made(
      `name: permission, ${each.id}`,
      { ...valid, permissions: [{ name: each.text, names: [rel] }] },
      refused(each.text),
    ),
  ]);

  const repeated = at(spec.types, texture.pick);

  const subject = (id: string, subjects: ReadonlyArray<string>, bad: string): Mistake =>
    made(
      id,
      { ...valid, relations: [{ name: rel, holds: "many", subjects, change: undefined }], permissions: [] },
      `${fresh}.${rel} names ${bad}, which is no declared type`,
    );

  const union = (id: string, names: ReadonlyArray<string>, bad: string): Mistake =>
    made(
      id,
      { ...valid, permissions: [{ name: permission, names }] },
      `${fresh}.${permission} names ${bad}, which is no relation or permission of ${fresh}`,
    );

  const change = (id: string, name: string): Mistake =>
    made(
      id,
      { ...valid, relations: [{ name: rel, holds: "one", subjects: [base], change: name }] },
      `${fresh}.${rel} changes by ${name}, which is no permission of ${fresh}`,
    );

  const setSpelling = `${firstType.name}#${firstRelation.name}`;
  const permissionSpelling = `${firstType.name}#${at(firstType.permissions, 0).name}`;

  return [
    ...names,
    made("twice: as first declared", repeated, `type ${repeated.name} is declared twice`),
    made("twice: with another body", { ...valid, name: repeated.name }, `type ${repeated.name} is declared twice`),
    change("change: a permission no type has", nope),
    change("change: a relation of the type", rel),
    change("change: a permission of another type", at(firstType.permissions, 0).name),
    made(
      "shared: a relation and a permission",
      {
        ...valid,
        relations: [
          { name: rel, holds: "one", subjects: [base], change: undefined },
          { name: other, holds: "many", subjects: [base], change: undefined },
        ],
        permissions: [{ name: texture.pick % 2 === 0 ? rel : other, names: [rel] }],
      },
      `${fresh}.${texture.pick % 2 === 0 ? rel : other} is both a relation and a permission`,
    ),
    made(
      "empty: a subject list",
      { ...valid, relations: [{ name: rel, holds: "one", subjects: [], change: undefined }], permissions: [] },
      `${fresh}.${rel} names nothing`,
    ),
    made(
      "empty: a union",
      { ...valid, permissions: [{ name: permission, names: [] }] },
      `${fresh}.${permission} names nothing`,
    ),
    union("union: a name no type has", [ghost], ghost),
    union("union: first of two", [ghost, rel], ghost),
    union("union: last of two", [rel, ghost], ghost),
    union("union: two undeclared, the first is named", [ghost, nope], ghost),
    union("union: a relation of another type", [rel, at(firstType.relations, 0).name], at(firstType.relations, 0).name),
    union(
      "union: a permission of another type",
      [at(firstType.permissions, 0).name],
      at(firstType.permissions, 0).name,
    ),
    union("union: a relation spelled type#relation", [rel, setSpelling], setSpelling),
    union("union: a type name", [base], base),
    union("union: its own type's name", [rel, fresh], fresh),
    subject("subject: a type declared nowhere", [ghost], ghost),
    subject("subject: first of two", [ghost, base], ghost),
    subject("subject: last of two", [base, ghost], ghost),
    subject("subject: a relation spelled type#relation", [base, setSpelling], setSpelling),
    subject("subject: a permission spelled type#permission", [permissionSpelling], permissionSpelling),
    subject("subject: a permission name", [at(firstType.permissions, 0).name], at(firstType.permissions, 0).name),
    ...(
      [
        ["rule: an intersection", "intersection"],
        ["rule: an exclusion", "exclusion"],
        ["rule: an arrow", "arrow"],
        ["rule: an empty kind", ""],
        ["rule: a union written in capitals", "Union"],
        ["rule: a union with a letter more", "unions"],
        ["rule: a union with a letter less", "unio"],
        ["rule: a union with a space after it", "union "],
        ["rule: a union with a space before it", " union"],
        ["rule: a union with a line break after it", "union\n"],
        ["rule: a drawn word", `${texture.word}_kind`],
      ] as const
    ).map(([id, kind]) =>
      made(
        id,
        { ...valid, permissions: [{ name: permission, names: [rel], kind }] },
        `${fresh}.${permission} has a rule of kind "${kind}", which is no kind of rule`,
      ),
    ),
    // The kind is refused before the names are read: a rule of an unknown kind is refused for its kind whatever it names.
    ...(
      [
        ["rule: an unknown kind that names nothing", []],
        ["rule: an unknown kind that names a missing name", [`${rel}_missing`]],
      ] as const
    ).map(([id, named]) =>
      made(
        id,
        { ...valid, permissions: [{ name: permission, names: named, kind: "intersection" }] },
        `${fresh}.${permission} has a rule of kind "intersection", which is no kind of rule`,
      ),
    ),
  ];
};

// ---- slice 2: a check, a guard and a proof, over generated models and relationships
//
// A model, a seed and the checks asked of it are drawn as numbers and made into plain data, so one value says what a draw holds. The made-up model of a
// draw is the drawn types of the first slice, and then three types of its own that hold the shapes the plan's classes need: a type of subject, another
// type of subject that may share its ids, and a host with the relations and permissions a check walks. Each draw holds one probe of each class, so no run can
// pass on less, and every probe is also read against `oracle`, a second walk over the same plain data that the package never sees.

/** The messages a class's declaration and a memory seed are refused with, written once so each law reads the same text. */
export const MESSAGES = {
  noType: (id: string, model: string, on: string) => `permission ${id}: ${on} is no declared type of model ${model}`,
  noPermission: (id: string, on: string, permission: string) =>
    `permission ${id}: ${permission} is no permission of ${on}`,
  takenId: (id: string) => `permission ${id}: another permission class already has this id`,
  noReference: (model: string, text: string) => `"${text}" is no reference of model ${model}`,
  noRelation: (type: string, relation: string) => `memory store: ${type} has no relation ${relation}`,
  noSubject: (type: string, relation: string, subject: string) =>
    `memory store: ${relation} of ${type} takes no subject of type ${subject}`,
  twoHolders: (object: string, relation: string, first: string, second: string) =>
    `memory store: ${object} has two holders of ${relation}, ${first} and ${second}`,
  badReference: (model: string, text: string) => `memory store: "${text}" is no reference of model ${model}`,
  denied: (subject: string, permission: string, object: string) => `${subject} lacks ${permission} on ${object}`,
  unavailable: (tag: string) => `permissions could not be read: ${tag}`,
  forged: (id: string) => `${id} was handed a proof no check of it made`,
} as const;

/** One kept relationship, as plain text. */
export interface Fact {
  readonly subject: string;
  readonly relation: string;
  readonly object: string;
}

/** What a passed check gives back that a law reads: the three public fields of a proof. */
export interface Seal {
  readonly subject: string;
  readonly permission: string;
  readonly object: string;
}

/**
 * A permission class made from drawn data, typed as loosely as a value past the types is: the class itself is the proof's key, so it is an Effect of the
 * proof, and `provide` takes any value, since a forged proof is what some laws hand it.
 */
interface Klass extends Effect.Effect<Seal> {
  readonly key: string;
  readonly check: (
    subject: string,
    object: string,
  ) => Effect.Effect<Seal, Denied | PermissionsUnavailable, RelationshipStore>;
  readonly guard: (
    subject: string,
    object: string,
  ) => <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | Denied | PermissionsUnavailable, R | RelationshipStore>;
  readonly provide: (proof: Seal) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

let classCount = 0;

/** A permission class's id that no other class of the process has. A class's id is its slot, and two classes with one id would share it. */
const freshId = (): string => `kalfa-test/Made${classCount++}`;

/** A permission class made from drawn data, through the loose door: `on` and `permission` are plain texts, as the types would refuse them. */
export const classFor = (model: Loose, on: string, permission: string, id: string = freshId()): Klass =>
  Reflect.apply(Permission(), undefined, [id, { model, on, permission }]);

/** A permission class made from a config that the types refuse, so the load check is the only thing that can say no. */
export const classWith = (id: string, config: object): object => Reflect.apply(Permission(), undefined, [id, config]);

// ---- the checks of a draw

/** One check asked of a draw, as plain text, and what a walk by hand says it gives when the draw knows. */
interface Probe {
  readonly id: string;
  readonly subject: string;
  readonly permission: string;
  readonly object: string;
  readonly objectType: string;
  /** What the class says, when the draw builds the probe so that the answer is known by its construction. */
  readonly expect: boolean | undefined;
}

/** The classes of probe every draw holds one of at least, in order: the plan's (a) to (f) for checks. */
export const CHECK_IDS: ReadonlyArray<string> = [
  "a: a permission reached only through another",
  "b: a loop of permissions with a relation that holds",
  "b: a loop of permissions with none",
  "c: the relation held on another object of the type",
  "d: the same id of another type",
  "e: a relation the union does not name",
  "f: the same fact seeded twice",
];

interface FactDraw {
  readonly type: number;
  readonly relation: number;
  readonly holder: number;
  readonly subject: number;
  readonly object: number;
}

interface ProbeDraw {
  readonly type: number;
  readonly permission: number;
  readonly subjectType: number;
  readonly subject: number;
  readonly object: number;
}

const factDraw: Arbitrary.Arbitrary<FactDraw> = Arbitrary.all({
  type: between(0, 50),
  relation: between(0, 50),
  holder: between(0, 50),
  subject: between(0, 50),
  object: between(0, 50),
});

const probeDraw: Arbitrary.Arbitrary<ProbeDraw> = Arbitrary.all({
  type: between(0, 50),
  permission: between(0, 50),
  subjectType: between(0, 50),
  subject: between(0, 50),
  object: between(0, 50),
});

/** One drawn value, from which a model, a seed for it and the checks asked of it are made. */
interface CheckTexture {
  readonly texture: Texture;
  /** The ids the random relationships and checks draw from, few so that they meet. */
  readonly ids: ReadonlyArray<string>;
  readonly facts: ReadonlyArray<FactDraw>;
  readonly probes: ReadonlyArray<ProbeDraw>;
}

export const checkTextures: Arbitrary.Arbitrary<CheckTexture> = Arbitrary.all({
  texture: textures,
  ids: Arbitrary.array(word, { minLength: 2, maxLength: 4 }),
  facts: Arbitrary.array(factDraw, { maxLength: 24 }),
  probes: Arbitrary.array(probeDraw, { minLength: 4, maxLength: 10 }),
});

/** What a draw makes. */
export interface CheckCase {
  readonly name: string;
  readonly model: Loose;
  readonly types: ReadonlyArray<Declaration>;
  readonly facts: ReadonlyArray<Fact>;
  readonly probes: ReadonlyArray<Probe>;
  /** The names the draw's own types and relations take, so a law can aim at them. */
  readonly names: {
    readonly subject: string;
    readonly other: string;
    readonly host: string;
    readonly ghost: string;
    readonly solo: string;
    readonly pair: string;
    readonly crew: string;
    readonly aside: string;
    readonly leaf: string;
  };
  /** The permission that holds exactly one relation, by the type and the relation's name. */
  readonly mirror: (type: string, relation: string) => string;
  /** Every declared type's name. */
  readonly typeNames: ReadonlyArray<string>;
  /**
   * Another model of the same types and permissions, in which every relation of every type lists its first type of subject only. A store seeded under the first model
   * holds facts the other does not let a relation have.
   */
  readonly foreign: { readonly model: Loose; readonly types: ReadonlyArray<Declaration> };
}

/** The text of a reference. */
export const ref = (type: string, id: string): string => `${type}:${id}`;

/** The type of a reference's text. */
export const typeName = (text: string): string => text.slice(0, text.indexOf(":"));

/** The types with a permission added to each relation, named for it and holding it alone, so a check can ask whether one relation is held. */
const withMirrors = (types: ReadonlyArray<Declaration>) => {
  const names = new Map<string, string>();

  const mirrored = types.map((type) => {
    const taken = new Set([type.name, ...type.relations.map((r) => r.name), ...type.permissions.map((p) => p.name)]);

    return {
      ...type,
      permissions: [
        ...type.permissions,
        ...type.relations.map((relation) => {
          let name = `see_${relation.name}`;

          while (taken.has(name)) {
            name = `${name}_`;
          }

          taken.add(name);
          names.set(`${type.name}|${relation.name}`, name);

          return { name, names: [relation.name] };
        }),
      ],
    };
  });

  return {
    types: mirrored,
    mirror: (type: string, relation: string): string => names.get(`${type}|${relation}`) ?? "",
  };
};

/** The model, the seed and the checks of a draw. */
export const checkCase = (draw: CheckTexture): CheckCase => {
  const spec = modelFrom(draw.texture);
  const [subject, other, host, ghost] = [spare(spec, 0), spare(spec, 1), spare(spec, 2), spare(spec, 12)];
  const [solo, crew, aside, pair] = [spare(spec, 3), spare(spec, 4), spare(spec, 5), spare(spec, 6)];

  const [leaf, chain, ping, pong, spin] = [
    spare(spec, 7),
    spare(spec, 8),
    spare(spec, 9),
    spare(spec, 10),
    spare(spec, 11),
  ];

  const typeA: Declaration = { name: subject, relations: [], permissions: [] };
  const typeB: Declaration = { name: other, relations: [], permissions: [] };

  const typeH: Declaration = {
    name: host,
    relations: [
      { name: solo, holds: "one", subjects: [subject], change: undefined },
      { name: pair, holds: "one", subjects: [subject, other], change: undefined },
      { name: crew, holds: "many", subjects: [subject, other], change: undefined },
      { name: aside, holds: "many", subjects: [subject, other], change: undefined },
    ],
    permissions: [
      { name: leaf, names: [solo, crew] },
      { name: chain, names: [leaf] },
      { name: ping, names: [pong] },
      { name: pong, names: [ping, solo] },
      { name: spin, names: [spin] },
    ],
  };

  const { types, mirror } = withMirrors([...spec.types, typeA, typeB, typeH]);

  // The same model with every relation of every type listing its first type of subject only.
  const narrowed = types.map((each) => ({
    ...each,
    relations: each.relations.map((relation) => ({ ...relation, subjects: relation.subjects.slice(0, 1) })),
  }));

  // The ids the draw's own facts use hold a `_`, which no drawn id does, so they never meet a random relationship.
  const [A, B, H] = [
    (id: string) => ref(subject, `_${id}`),
    (id: string) => ref(other, `_${id}`),
    (id: string) => ref(host, `_${id}`),
  ];

  const own: ReadonlyArray<Fact> = [
    { subject: A("s1"), relation: solo, object: H("o1") },
    { subject: A("s2"), relation: solo, object: H("o2") },
    { subject: A("s4"), relation: crew, object: H("o3") },
    { subject: A("s5"), relation: crew, object: H("o6") },
    { subject: B("s6"), relation: crew, object: H("o7") },
    { subject: A("s7"), relation: aside, object: H("o8") },
    { subject: A("s8"), relation: solo, object: H("o9") },
    { subject: A("s8"), relation: solo, object: H("o9") },
    { subject: A("s8"), relation: crew, object: H("o9") },
    { subject: A("s8"), relation: crew, object: H("o9") },
  ];

  const tail: Fact = { subject: B("tail"), relation: crew, object: H("tail") };

  const probe = (id: string, subjectText: string, permission: string, object: string, expectation: boolean): Probe => ({
    id,
    subject: subjectText,
    permission,
    object,
    objectType: host,
    expect: expectation,
  });

  const [a, looped, unlooped, c, d, e, f] = CHECK_IDS;

  const fixed: ReadonlyArray<Probe> = [
    probe(a ?? "", A("s1"), chain, H("o1"), true),
    probe(a ?? "", A("s1"), leaf, H("o1"), true),
    probe(looped ?? "", A("s2"), ping, H("o2"), true),
    probe(looped ?? "", A("s2"), pong, H("o2"), true),
    probe(unlooped ?? "", A("s3"), ping, H("o2"), false),
    probe(unlooped ?? "", A("s2"), spin, H("o2"), false),
    probe(unlooped ?? "", A("s3"), pong, H("o1"), false),
    probe(c ?? "", A("s4"), leaf, H("o3"), true),
    probe(c ?? "", A("s4"), leaf, H("o2"), false),
    probe(d ?? "", A("s5"), leaf, H("o6"), true),
    probe(d ?? "", B("s5"), leaf, H("o6"), false),
    probe(d ?? "", B("s6"), leaf, H("o7"), true),
    probe(d ?? "", A("s6"), leaf, H("o7"), false),
    probe(e ?? "", A("s7"), leaf, H("o8"), false),
    probe(e ?? "", A("s7"), mirror(host, aside), H("o8"), true),
    probe(f ?? "", A("s8"), leaf, H("o9"), true),
    probe(f ?? "", A("s8"), chain, H("o9"), true),
    probe(a ?? "", B("tail"), leaf, H("tail"), true),
  ];

  const pool = Arr.dedupe([...draw.ids, "i1", "i2", "i3"]);
  const typed = spec.types;
  const related = typed.filter((each) => each.relations.length > 0);
  const permitted = typed.filter((each) => each.permissions.length > 0);
  const every = types.map((each) => each.name);

  // The random relationships: the type's own relation, a subject of a type the relation lists, and never a second holder of a one-relation.
  const holders = new Map<string, string>();
  const random: Array<Fact> = [];

  for (const each of draw.facts) {
    const type = at(related, each.type);
    const relation = at(type.relations, each.relation);
    const object = ref(type.name, at(pool, each.object));
    const holder = ref(at(relation.subjects, each.subject), at(pool, each.holder));
    const key = `${object}|${relation.name}`;

    if (relation.holds === "one" && holders.get(key) !== undefined && holders.get(key) !== holder) {
      continue;
    }

    holders.set(key, holder);
    random.push({ subject: holder, relation: relation.name, object });
  }

  const drawn: ReadonlyArray<Probe> = draw.probes.map((each) => {
    const type = at(permitted, each.type);
    const permission = at(type.permissions, each.permission).name;

    return {
      id: "random",
      subject: ref(at(every, each.subjectType), at(pool, each.subject)),
      permission,
      object: ref(type.name, at(pool, each.object)),
      objectType: type.name,
      expect: undefined,
    };
  });

  return {
    name: spec.name,
    model: declareAll(start(spec.name), types),
    types,
    facts: [...random, ...own, tail],
    probes: [...fixed, ...drawn],
    names: { subject, other, host, ghost, solo, pair, crew, aside, leaf },
    mirror,
    typeNames: every,
    foreign: { model: declareAll(start(spec.name), narrowed), types: narrowed },
  };
};

/**
 * Whether `subject` holds `permission` on `object`, by a plain fixpoint: the relations the facts say the subject holds on the object, then each permission of the
 * object's type whose union names one that is held, until none is added. It is a second walk over the same data, and it shares no code with the package.
 */
export const oracle = (
  types: ReadonlyArray<Declaration>,
  facts: ReadonlyArray<Fact>,
  probe: { readonly subject: string; readonly permission: string; readonly object: string },
): boolean => {
  const type = types.find((each) => each.name === typeName(probe.object));

  const held = new Set(
    facts.filter((fact) => fact.subject === probe.subject && fact.object === probe.object).map((fact) => fact.relation),
  );

  let grew = true;

  while (grew) {
    grew = false;

    for (const rule of type?.permissions ?? []) {
      if (!held.has(rule.name) && rule.names.some((name) => held.has(name))) {
        held.add(rule.name);
        grew = true;
      }
    }
  }

  return held.has(probe.permission);
};

/**
 * For every relation of every type, and for every type of subject it lists after the first, one fact on an object of its own, with the probe that asks the permission mirroring
 * that relation. Under a model that lists the first type of subject only, each probe is a check that must fail, and under the draw's own model each passes.
 */
export const unlistedCase = (
  made: CheckCase,
): { readonly facts: ReadonlyArray<Fact>; readonly probes: ReadonlyArray<Probe> } => {
  const pairs = made.types.flatMap((type) =>
    type.relations.flatMap((relation) =>
      Arr.dedupe(relation.subjects.slice(1)).flatMap((subject) =>
        subject === relation.subjects[0] ? [] : [{ type: type.name, relation: relation.name, subject }],
      ),
    ),
  );

  const facts = pairs.map((each, index): Fact => ({
    subject: ref(each.subject, `_u${index}`),
    relation: each.relation,
    object: ref(each.type, `_u${index}`),
  }));

  const probes = pairs.map((each, index): Probe => ({
    id: "unlisted",
    subject: ref(each.subject, `_u${index}`),
    permission: made.mirror(each.type, each.relation),
    object: ref(each.type, `_u${index}`),
    objectType: each.type,
    expect: true,
  }));

  return { facts, probes };
};

/** The facts a model lets stand: those whose relation the object's type declares and lists the subject's type for. */
export const listedFacts = (types: ReadonlyArray<Declaration>, facts: ReadonlyArray<Fact>): ReadonlyArray<Fact> =>
  facts.filter(
    (fact) =>
      types
        .find((type) => type.name === typeName(fact.object))
        ?.relations.some(
          (relation) => relation.name === fact.relation && relation.subjects.includes(typeName(fact.subject)),
        ) ?? false,
  );

// ---- references past the types

/** The classes of text that is no reference, in order: the plan's (g) to (k). */
export const REFERENCE_IDS: ReadonlyArray<string> = [
  "g: an empty id",
  "h: an id with whitespace or #",
  "i: an undeclared type",
  "j: another declared type than on",
  "k: no colon",
];

/**
 * Every character a regular expression's `\s` matches under the `u` flag, found by asking it of each code unit: \t, \n, \v, \f, \r, the space, NBSP, U+1680, U+2000 to U+200A, U+2028, U+2029,
 * U+202F, U+205F, U+3000 and U+FEFF. An id holds none of them.
 */
const SPACES: ReadonlyArray<string> = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter(
  (character) => /\s/u.test(character),
);

/** One text that is no reference: its class, the slot it is put in and the text. */
interface BadReference {
  readonly id: string;
  readonly slot: "subject" | "object";
  readonly text: string;
}

/** Every text that is no reference, for the subject (any declared type) and for the object (`on`, the host). Each class is made for both slots but (j), which is a good subject. */
export const badReferences = (made: CheckCase): ReadonlyArray<BadReference> => {
  const { subject, other, host, ghost } = made.names;
  const [g, h, i, j, k] = REFERENCE_IDS;

  return (["subject", "object"] as const).flatMap((slot) => {
    const type = slot === "subject" ? subject : host;

    const texts: ReadonlyArray<readonly [string, string]> = [
      [g ?? "", `${type}:`],
      [h ?? "", `${type}:a#b`],
      [h ?? "", `${type}:#`],
      ...SPACES.flatMap((space): ReadonlyArray<readonly [string, string]> => [
        [h ?? "", `${type}:a${space}b`],
        [h ?? "", `${type}:${space}`],
      ]),
      [i ?? "", `${ghost}:a`],
      [i ?? "", `:a`],
      [i ?? "", `${type.toUpperCase()}:a`],
      [k ?? "", type],
      [k ?? "", `${type} a`],
      [k ?? "", ""],
      ...(slot === "object"
        ? ([
            [j ?? "", `${subject}:a`],
            [j ?? "", `${other}:a`],
          ] as const)
        : []),
    ];

    return texts.map(([id, text]) => ({ id: id, slot, text }));
  });
};

/** A text that is a reference of the slot's type, for the slot a bad text is not in. */
export const goodReference = (made: CheckCase, slot: "subject" | "object"): string =>
  slot === "subject" ? ref(made.names.subject, "_good") : ref(made.names.host, "_good");

// ---- stores that stand in for the real one

/** A count a stand-in store keeps of its reads. */
export interface Reads {
  count: number;
}

/** A store whose every read fails `PermissionsUnavailable` with `reason`, counting the reads. */
export const failingStore = (reason: Failure, reads: Reads = { count: 0 }): Layer.Layer<RelationshipStore> =>
  Layer.succeed(RelationshipStore, {
    read: Effect.suspend(() => {
      reads.count += 1;

      return Effect.fail(new PermissionsUnavailable({ reason }));
    }),
  });

/** The classes of failure the Ledger gives, in order: the plan's (p), (q) and (r). */
export const FAILURE_IDS: ReadonlyArray<string> = ["p: Unreachable", "q: StorageFailed", "r: BadRow"];

/** One of each failure, each with a cause that is made from a drawn text and never shown. */
export const failures = (
  text: string,
): ReadonlyArray<{ readonly id: string; readonly tag: string; readonly failure: Failure }> => [
  { id: FAILURE_IDS[0] ?? "", tag: "Unreachable", failure: new Unreachable({ cause: Redacted.make(new Error(text)) }) },
  {
    id: FAILURE_IDS[1] ?? "",
    tag: "StorageFailed",
    failure: new StorageFailed({ cause: Redacted.make(new Error(text)) }),
  },
  { id: FAILURE_IDS[2] ?? "", tag: "BadRow", failure: new BadRow({ cause: Redacted.make(new Error(text)) }) },
];

/** A drawn text for a failure's cause. */
export const causeTexts: Arbitrary.Arbitrary<string> = word;

// ---- what an exit says

/** The message of the one defect an exit failed with, or undefined when it did not fail with a defect alone. */
export const defectMessage = <E>(exit: Exit.Exit<unknown, E>): string | undefined => {
  if (Exit.isSuccess(exit) || Cause.hasFails(exit.cause)) {
    return undefined;
  }

  const found = Cause.findDefect(exit.cause);

  return Result.isSuccess(found) &&
    Predicate.hasProperty(found.success, "message") &&
    Predicate.isString(found.success.message)
    ? found.success.message
    : undefined;
};

/** What an exit says when it is printed: the pretty cause of a failure, and the empty text for a success. */
export const shown = <E>(exit: Exit.Exit<unknown, E>): string => (Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "");

/** The denial an exit failed with, or undefined. */
export const denial = (exit: Exit.Exit<unknown, Denied | PermissionsUnavailable>): Denied | undefined => {
  const found = failureFrom(exit);

  return Predicate.isTagged(found, "Denied") ? found : undefined;
};

/** The unavailability an exit failed with, or undefined. */
export const unavailability = (
  exit: Exit.Exit<unknown, Denied | PermissionsUnavailable>,
): PermissionsUnavailable | undefined => {
  const found = failureFrom(exit);

  return Predicate.isTagged(found, "PermissionsUnavailable") ? found : undefined;
};

/** The typed failure of an exit, or undefined. */
export const failureFrom = <E>(exit: Exit.Exit<unknown, E>): E | undefined =>
  Exit.isFailure(exit) ? Result.getOrUndefined(Cause.findError(exit.cause)) : undefined;

// ---- watching the spans of a program

/** What one run did: how it ended and every span it made, in the order they started. */
interface Traced<A, E> {
  readonly exit: Exit.Exit<A, E>;
  readonly spans: ReadonlyArray<Tracer.Span>;
}

/** Runs `program` under a tracer that keeps every span, whatever its name. */
export const traced = <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<Traced<A, E>, never, R> =>
  Effect.gen(function* () {
    const delegate = yield* Tracer.Tracer;
    const spans: Array<Tracer.Span> = [];

    const tracer = Tracer.make({
      span(options) {
        const span = delegate.span(options);
        spans.push(span);

        return span;
      },
    });

    const exit = yield* program.pipe(Effect.withTracer(tracer), Effect.exit);

    return { exit, spans };
  });

/** Whether a span ended, and how: a failure, a success, or not ended. */
export const endedAs = (span: Tracer.Span): "failure" | "success" | "open" =>
  Predicate.isTagged(span.status, "Ended") ? (Exit.isFailure(span.status.exit) ? "failure" : "success") : "open";

/** The id of the span a span began under, or undefined. */
export const parentId = (span: Tracer.Span): string | undefined => Option.getOrUndefined(span.parent)?.spanId;

// ---- looking for a value inside another
//
// A value of the package's inside, handed out under a name of its own, is still the same value: `export { mint as seal }` gives a different key and the same function. So the
// root's values are searched for the inside's own values by identity, and a value is looked into whatever holds it: a field, a symbol key, a hidden property, a getter's
// result (a class's getter read on the object itself), a static of a function, an item, a map's value, a set's member, a prototype.
//
// No search by identity sees a value that only a function can reach: a wrapper (`export const seal = (...a) => mint(...a)`) closes over `mint` and holds no property of it, and
// a `WeakMap` keyed by an exported object cannot be listed. Those are out of this search's reach, so it is not a full seal of the inside.

/** Any value at all: what a module exports, and what one value holds of another. */
export type Anything = object | string | number | boolean | bigint | symbol | null | undefined;

/** How many holders deep the search goes: the forms of a re-export are shallow, and a value that makes a new object on each read would never end. */
const DEPTH = 6;

/** The prototypes every object has, which hold nothing of ours and are not looked into. */
const PLAIN_PROTOTYPES: ReadonlyArray<unknown> = [
  Object.prototype,
  Function.prototype,
  Array.prototype,
  Map.prototype,
  Set.prototype,
];

/** What a value holds, each with the path that reaches it. */
const holdings = (path: string, value: object): ReadonlyArray<readonly [string, unknown]> => {
  const found: Array<readonly [string, unknown]> = [];

  // A getter is read on `value` itself, wherever on its chain it lives: a class's getter sits on the prototype and reads the object it is called on, so read with the
  // prototype as `this` it gives nothing, or throws on a private field. A getter that throws holds nothing to find.
  const read = (at: string, getter: () => Anything): void => {
    const result = Result.try(() => Reflect.apply(getter, value, []));

    if (Result.isSuccess(result)) {
      found.push([`${at}()`, result.success]);
    }
  };

  for (const key of Reflect.ownKeys(value)) {
    const at = `${path}.${String(key)}`;
    const property = Reflect.getOwnPropertyDescriptor(value, key);

    if (property !== undefined && "value" in property) {
      found.push([at, property.value]);
    } else if (property?.get !== undefined) {
      read(at, property.get);
    }
  }

  for (
    let above = Reflect.getPrototypeOf(value);
    above !== null && !PLAIN_PROTOTYPES.includes(above);
    above = Reflect.getPrototypeOf(above)
  ) {
    for (const key of Reflect.ownKeys(above)) {
      const getter = Reflect.getOwnPropertyDescriptor(above, key)?.get;

      if (getter !== undefined) {
        read(`${path}.${String(key)}`, getter);
      }
    }
  }

  const prototype = Reflect.getPrototypeOf(value);

  if (prototype !== null && !PLAIN_PROTOTYPES.includes(prototype)) {
    found.push([`${path}.[[Prototype]]`, prototype]);
  }

  if (Predicate.isMap(value)) {
    for (const [key, entry] of value) {
      found.push([`${path}.[key]`, key], [`${path}.[value]`, entry]);
    }
  }

  if (Predicate.isSet(value)) {
    for (const member of value) {
      found.push([`${path}.[member]`, member]);
    }
  }

  return found;
};

/** Every path from `start` to one of the `targets`, by identity, as `<path> is <the target's name>`. A target found once under two paths is named under both. */
export const reached = (
  start: string,
  value: Anything,
  targets: ReadonlyMap<unknown, string>,
): ReadonlyArray<string> => {
  const hits: Array<string> = [];
  const seen = new Set<unknown>();
  let level: ReadonlyArray<readonly [string, unknown]> = [[start, value]];

  for (let depth = 0; depth <= DEPTH; depth += 1) {
    const next: Array<readonly [string, unknown]> = [];

    for (const [path, each] of level) {
      const target = targets.get(each);

      if (target !== undefined) {
        hits.push(`${path} is ${target}`);
      }

      if (Predicate.isObjectKeyword(each) && !seen.has(each)) {
        seen.add(each);
        next.push(...holdings(path, each));
      }
    }

    level = next;
  }

  return hits;
};

/** The ways a value holds another that a re-export may take. */
export const HOLDERS = [
  "field",
  "item",
  "static",
  "symbol",
  "hidden",
  "getter",
  "map",
  "set",
  "prototype",
  "accessor",
  "private",
] as const;

type Holder = (typeof HOLDERS)[number];

/** `inner`, held in the way `form` says. */
export const heldIn = (form: Holder, inner: Anything): Anything =>
  ({
    field: () => ({ seal: inner }),
    item: () => [inner],
    static: () => Object.assign(() => 0, { seal: inner }),
    symbol: () => ({ [Symbol.for("seal")]: inner }),
    hidden: () => Object.defineProperty({}, "seal", { value: inner, enumerable: false }),
    getter: () => Object.defineProperty({}, "seal", { get: () => inner, enumerable: true }),
    map: () => new Map([["seal", inner]]),
    set: () => new Set([inner]),
    prototype: () => Object.create({ seal: inner }),
    // A class's getter lives on its prototype and reads the object it is called on: here a plain field says which value to give, and the field holds no value of ours.
    accessor: () => {
      class Keyed {
        readonly key = "seal";

        get seal(): Anything {
          return this.key === "seal" ? inner : undefined;
        }
      }

      return new Keyed();
    },
    // The same with a private field, which only a getter called on the object itself can read.
    private: () => {
      class Sealed {
        readonly #held = inner;

        get seal(): Anything {
          return this.#held;
        }
      }

      return new Sealed();
    },
  })[form]();

/** A line of holders, one to four deep, each of the forms a re-export may take. */
export const holders: Arbitrary.Arbitrary<ReadonlyArray<Holder>> = Arbitrary.array(pick(HOLDERS), {
  minLength: 1,
  maxLength: 4,
});

// ---- a declaration the caller keeps hold of
//
// The objects a caller passes to `.type` are its own: a relation it made, and a rule its body returned. After the declaration it may change them. A model that kept them
// would change with them, so these are made and kept in a list the law can reach, and `tamper` changes every one in the way `mode` says. Every change goes through `Reflect`, which takes a
// read-only value as it takes any, so a model that kept the caller's object, or its list of subjects or names, shows it.

/** A rule as a body of a declaration returns it, kept by the caller. */
interface Kept {
  kind: string;
  names: Array<string>;
}

/** The two ways to change what a caller holds: widen what a model grants, or narrow it and spoil the rule's kind. */
export const TAMPERS = ["widen", "narrow"] as const;

type Tamper = (typeof TAMPERS)[number];

/** A model declared from `declarations`, and the objects its caller still holds. */
interface Holding {
  readonly model: Loose;
  /** How many objects the caller holds: each relation, and each rule. */
  readonly count: number;
  /** Changes every held object. It gives how many of them show the change to the caller, which is all of them unless the model took hold of one. */
  readonly tamper: (mode: Tamper) => number;
}

/** `declarations` declared on `model` in order, with the relation values and the rule objects kept by the caller. */
export const declareHolding = (model: Loose, declarations: ReadonlyArray<Declaration>): Holding => {
  const relations: Array<{
    readonly relation: ReturnType<typeof Relation.one>;
    readonly everything: ReadonlyArray<string>;
  }> = [];

  const rules: Array<{ readonly rule: Kept; readonly everything: ReadonlyArray<string> }> = [];
  const everyType = declarations.map((each) => each.name);

  const made = declarations.reduce((before, declaration): Loose => {
    const own = [
      ...declaration.relations.map((each) => each.name),
      ...declaration.permissions.map((each) => each.name),
    ];

    const given = Object.fromEntries(
      declaration.relations.map((each) => {
        const relation = relationFrom(each);

        relations.push({ relation, everything: everyType });

        return [each.name, relation];
      }),
    );

    const permissions = Object.fromEntries(
      declaration.permissions.map((each) => [
        each.name,
        () => {
          const rule: Kept = { kind: "union", names: [...each.names] };

          rules.push({ rule, everything: own });

          return rule;
        },
      ]),
    );

    return Reflect.apply(before.type, before, [declaration.name, { relations: given, permissions }]);
  }, model);

  const tamper = (mode: Tamper): number => {
    let shown = 0;

    for (const { relation, everything } of relations) {
      const subjects = relation.subjects;
      const next = mode === "widen" ? [...everything] : [];

      if (mode === "widen") {
        Reflect.apply(Array.prototype.push, subjects, everything);
      } else {
        Reflect.apply(Array.prototype.splice, subjects, [0, subjects.length]);
      }

      Object.assign(relation, {
        subjects: next,
        holds: mode === "widen" ? "many" : "one",
        change: mode === "widen" ? undefined : "ghost",
      });

      shown += relation.subjects === next && relation.holds === (mode === "widen" ? "many" : "one") ? 1 : 0;
    }

    for (const { rule, everything } of rules) {
      const names = rule.names;
      const next = mode === "widen" ? [...everything] : [];

      if (mode === "widen") {
        names.push(...everything);
      } else {
        names.splice(0, names.length);
        rule.kind = "intersection";
      }

      rule.names = next;

      shown += rule.names === next && (mode === "widen" || rule.kind === "intersection") ? 1 : 0;
    }

    return shown;
  };

  return { model: made, count: relations.length + rules.length, tamper };
};
