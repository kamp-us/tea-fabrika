// Invalid declarations made from a valid model.
import { at } from "./Generators.test-support.ts";
import { type Declaration, type ModelSpec, spare, type Texture } from "./Model.test-support.ts";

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
  "rule: a reserved kind",
  "rule: a drawn word as its kind",
  "rule: an unknown kind that names nothing",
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

  const made = (id: string, declaration: Declaration, message: string): Mistake => ({
    id,
    declaration,
    message,
  });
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
      {
        ...valid,
        relations: [{ name: rel, holds: "many", subjects, change: undefined }],
        permissions: [],
      },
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
    made(
      "twice: with another body",
      { ...valid, name: repeated.name },
      `type ${repeated.name} is declared twice`,
    ),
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
      {
        ...valid,
        relations: [{ name: rel, holds: "one", subjects: [], change: undefined }],
        permissions: [],
      },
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
    union(
      "union: a relation of another type",
      [rel, at(firstType.relations, 0).name],
      at(firstType.relations, 0).name,
    ),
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
    subject(
      "subject: a permission spelled type#permission",
      [permissionSpelling],
      permissionSpelling,
    ),
    subject(
      "subject: a permission name",
      [at(firstType.permissions, 0).name],
      at(firstType.permissions, 0).name,
    ),
    ...(
      [
        ["rule: a reserved kind", "exclusion", [rel]],
        ["rule: a drawn word as its kind", `${texture.word}_kind`, [rel]],
        // The kind is refused before the names are read: a rule of an unknown kind is refused for its kind whatever it names.
        ["rule: an unknown kind that names nothing", "exclusion", []],
      ] as const
    ).map(([id, kind, named]) =>
      made(
        id,
        { ...valid, permissions: [{ name: permission, names: named, kind }] },
        `${fresh}.${permission} has a rule of kind "${kind}", which is no kind of rule`,
      ),
    ),
  ];
};
