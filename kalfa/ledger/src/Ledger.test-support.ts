// What the laws of `@kalfa/ledger` share: the generators, the forms a secret is written in elsewhere, and the one wrapper a package above makes.
// Each law applies, to each value it draws, one made from it for every class the plan names, so every class is reached in every run and no
// run can pass on less. The package may not import another kalfa package, so the helpers here are this package's own copy of the shape
// `@kalfa/secrets`'s test support has (the plan's finding 2).
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Context,
  Effect,
  Exit,
  Inspectable,
  Layer,
  Logger,
  Option,
  Predicate,
  Redacted,
  References,
  Result,
  Schema,
  Stream,
  Tracer,
} from "effect";
import { Base64, Base64Url } from "effect/encoding";

import * as Entry from "./Entry.ts";
import * as EntryId from "./EntryId.ts";
import * as Errors from "./Errors.ts";
import type * as Ledger from "./Ledger.ts";
import * as LedgerMiddleware from "./LedgerMiddleware.ts";
import type * as Settings from "./Settings.ts";
import { walked } from "./Walk.test-support.ts";

// ---- the small tools the generators are built from

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

/** What an arbitrary draws. */
type Drawn<A> = A extends Arbitrary.Arbitrary<infer B> ? B : never;

/** `length` characters, each one of `chars`. */
const text = (chars: ReadonlyArray<string>, length: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(chars), { minLength: length, maxLength: length }).pipe(
    Arbitrary.map((drawn) => drawn.join("")),
  );

/** Between `minLength` and `maxLength` characters, each one of `chars`. */
export const textBetween = (
  chars: ReadonlyArray<string>,
  minLength: number,
  maxLength: number,
): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(chars), { minLength, maxLength }).pipe(
    Arbitrary.map((drawn) => drawn.join("")),
  );

const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];

const UPPER = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

const DIGITS = [..."0123456789"];

/** The characters of an entry name: letters, digits, `-` and `_`. */
export const NAME_CHARS: ReadonlyArray<string> = [...LOWER, ...UPPER, ...DIGITS, "-", "_"];

/** The characters of an entry id: a name's, and `.` and `:` as well. */
const ID_CHARS: ReadonlyArray<string> = [...NAME_CHARS, ".", ":"];

/** The longest entry id, and the longest entry name (255 less the `.h:` and the 43 characters of a hash). */
const ID_LIMIT = 255;

export const NAME_LIMIT = 209;

/** The marker's alphabet: letters of both cases and digits. */
const ALNUM_ANY_CASE = [...LOWER, ...DIGITS, ...UPPER];

/** A value a test must not be able to hide from a search: a text a drawn value cannot hold by chance. */
const marker: Arbitrary.Arbitrary<string> = Arbitrary.array(pick(ALNUM_ANY_CASE), {
  minLength: 8,
  maxLength: 12,
}).pipe(Arbitrary.map((chars) => `qz9${chars.join("")}`));

// ---- ids and names: the plan's classes (f) and (w), made from one drawn texture

/** A text and the class it is of: `id` says which class, so a failure names it. */
interface Case {
  readonly id: string;
  readonly text: string;
}

/** What every id law draws once: texts of the allowed characters, and a place and a length to put a bad character at. */
export const idTexture = Arbitrary.all({
  id: text(ID_CHARS, ID_LIMIT),
  name: text(NAME_CHARS, NAME_LIMIT),
  length: between(1, ID_LIMIT - 1),
  nameLength: between(1, NAME_LIMIT - 1),
  place: between(0, ID_LIMIT - 1),
  mixed: Arbitrary.array(
    pick([
      ...ID_CHARS,
      " ",
      "/",
      "\\",
      "é",
      "设",
      "😀",
      "\u0000",
      "\n",
      "\r",
      "\t",
      "\ud800",
      "５",
      "%",
      "+",
      "#",
    ]),
    { maxLength: 300 },
  ).pipe(Arbitrary.map((drawn) => drawn.join(""))),
});

type IdTexture = Drawn<typeof idTexture>;

/** The characters an id and a name refuse, one for each way a character can be wrong: each with the name a failure gives it. */
const BAD_CHARS: ReadonlyArray<readonly [string, string]> = [
  ["a space", " "],
  ["a slash", "/"],
  ["a backslash", "\\"],
  ["a letter past ASCII", "é"],
  ["a letter of another script", "设"],
  ["a full-width digit", "５"],
  ["an emoji", "😀"],
  ["a lone surrogate", "\ud800"],
  ["a NUL", "\u0000"],
  ["a newline", "\n"],
  ["a tab", "\t"],
  ["a percent sign", "%"],
];

/** The id classes the plan's (f) lists that a Schema must take. */
export const ACCEPTED_ID_CLASSES = [
  "one character",
  "255 characters",
  "a length between",
  "every kind of character",
] as const;

/** Ids an id Schema must take: one made for each class. */
export const acceptedIds = (texture: IdTexture): ReadonlyArray<Case> => [
  { id: "one character", text: texture.id.slice(0, 1) },
  { id: "255 characters", text: texture.id },
  { id: "a length between", text: texture.id.slice(0, texture.length) },
  { id: "every kind of character", text: ID_CHARS.join("") },
];

/** Ids an id Schema must refuse: the empty text, 256 characters, and a bad character of each kind in each of three places. */
export const refusedIds = (texture: IdTexture): ReadonlyArray<Case> => [
  { id: "empty", text: "" },
  { id: "256 characters", text: `${texture.id}${texture.id.slice(0, 1)}` },
  { id: "256 characters of one kind", text: "a".repeat(ID_LIMIT + 1) },
  ...BAD_CHARS.flatMap(([id, bad]) => [
    {
      id: `${id} in the middle`,
      text: `${texture.id.slice(0, texture.place)}${bad}${texture.id.slice(texture.place + 1)}`,
    },
    { id: `${id} at the start`, text: `${bad}${texture.id.slice(0, texture.length)}` },
    { id: `${id} at the end`, text: `${texture.id.slice(0, texture.length)}${bad}` },
  ]),
];

/** The name classes a name Schema must take. */
export const ACCEPTED_NAME_CLASSES = [
  "one character",
  "209 characters",
  "a length between",
  "every kind of character",
] as const;

/** Names a name Schema must take. */
export const acceptedNames = (texture: IdTexture): ReadonlyArray<Case> => [
  { id: "one character", text: texture.name.slice(0, 1) },
  { id: "209 characters", text: texture.name },
  { id: "a length between", text: texture.name.slice(0, texture.nameLength) },
  { id: "every kind of character", text: NAME_CHARS.join("") },
];

/** Names a name Schema must refuse: an id's own dot and colon, 210 characters, the empty text, and a bad character of each kind. */
export const refusedNames = (texture: IdTexture): ReadonlyArray<Case> => [
  { id: "empty", text: "" },
  { id: "210 characters", text: `${texture.name}${texture.name.slice(0, 1)}` },
  {
    id: "a dot in the middle",
    text: `${texture.name.slice(0, texture.nameLength)}.${texture.name.slice(0, 3)}`,
  },
  { id: "a dot at the end", text: `${texture.name.slice(0, texture.nameLength)}.` },
  {
    id: "a colon in the middle",
    text: `${texture.name.slice(0, texture.nameLength)}:${texture.name.slice(0, 3)}`,
  },
  { id: "a colon at the end", text: `${texture.name.slice(0, texture.nameLength)}:` },
  { id: "a name and a hash", text: `${texture.name.slice(0, 10)}.h:${"a".repeat(43)}` },
  ...BAD_CHARS.flatMap(([id, bad]) => [
    {
      id: `${id} in the middle`,
      text: `${texture.name.slice(0, texture.nameLength)}${bad}${texture.name.slice(0, 3)}`,
    },
    { id: `${id} at the end`, text: `${texture.name.slice(0, texture.nameLength)}${bad}` },
  ]),
];

/** The characters a text is made of: whether an id, or a name, may hold each one. The test's own oracle, written with no pattern. */
const allowed = (chars: ReadonlyArray<string>): ReadonlySet<string> => new Set(chars);

const ID_SET = allowed(ID_CHARS);

const NAME_SET = allowed(NAME_CHARS);

/** Whether a text is an id by the plan's rule: 1 to 255 characters, each an allowed one. Looks at each character, never through a pattern. */
export const isIdText = (candidate: string): boolean =>
  candidate.length >= 1 &&
  candidate.length <= ID_LIMIT &&
  [...candidate].every((each) => ID_SET.has(each));

/** Whether a text is a name by the plan's rule: 1 to 209 characters, each an allowed one. */
export const isNameText = (candidate: string): boolean =>
  candidate.length >= 1 &&
  candidate.length <= NAME_LIMIT &&
  [...candidate].every((each) => NAME_SET.has(each));

// ---- child ids: the plan's classes (t) to (w), made from one drawn texture

/** What every child law draws once: a name of drawn length, one of 209 characters, a parent of 255 characters, a second name and a character to change. */
export const childTexture = Arbitrary.all({
  name: textBetween(NAME_CHARS, 1, NAME_LIMIT),
  long: text(NAME_CHARS, NAME_LIMIT),
  other: textBetween(NAME_CHARS, 1, NAME_LIMIT),
  pool: text(ID_CHARS, ID_LIMIT),
  flip: pick(ID_CHARS),
  place: between(0, 3),
});

type ChildTexture = Drawn<typeof childTexture>;

/** A name and a parent, and the class of the pair. The names are made by `Schema`, so the pair is typed. */
interface Pair {
  readonly id: string;
  readonly name: EntryId.EntryName;
  readonly parent: EntryId.EntryId;
}

const entryName = Schema.decodeUnknownSync(EntryId.EntryName);

const entryId = Schema.decodeUnknownSync(EntryId.EntryId);

/** A character that is not `char`, among the id characters. */
const otherThan = (char: string, flip: string): string =>
  flip === char ? (char === "a" ? "b" : "a") : flip;

/** A name that is not `name`: another of the same shape, with its first character changed when the drawn one happens to be the same. */
const differentName = (name: string, other: string): string =>
  other === name ? `${name.slice(0, -1)}${name.endsWith("a") ? "b" : "a"}` : other;

/** The pair classes the plan's (t) to (w) list, in the order `pairs` gives them. */
export const PAIR_CLASSES = [
  "joined 254",
  "joined 255",
  "joined 256",
  "a parent of 255",
  "a name of 209 joined to 255",
  "a name of 209 and a parent of 255",
  "a name of 1 joined to 255",
  "a name of 1 and a parent of 255",
  "a parent with a colon",
  "a parent that starts with a colon",
  "a parent with a dot",
  "a parent that is a plain child",
  "a parent that is a hashed child",
  "a short parent",
  "a second name, plain",
  "a second name, hashed",
  "a parent changed in its last character, plain",
  "a parent changed in its last character, hashed",
  "a parent changed in its first character, hashed",
] as const;

/**
 * The pairs of a name and a parent a child law reads: one made for each class of (t), (u), (v) and (w). Each pair is a way two parts can meet, and the
 * pairs of one drawn texture are read together, so a law can look for a collision between them.
 */
export const pairs = (texture: ChildTexture): ReadonlyArray<Pair> => {
  const { name, long, pool } = texture;

  const make = (id: string, n: string, parent: string): Pair => ({
    id,
    name: entryName(n),
    parent: entryId(parent),
  });

  // The parent that makes `<name>:<parent>` exactly `joined` characters long.
  const fitting = (n: string, joined: number): string => pool.slice(0, joined - n.length - 1);

  const second = differentName(name, texture.other);

  const lastChanged = (parent: string): string =>
    `${parent.slice(0, -1)}${otherThan(parent.at(-1) ?? "a", texture.flip)}`;

  const firstChanged = (parent: string): string =>
    `${otherThan(parent.at(0) ?? "a", texture.flip)}${parent.slice(1)}`;

  const shortParent = pool.slice(0, 20);

  const colon = texture.place + 2;

  return [
    make("joined 254", name, fitting(name, 254)),
    make("joined 255", name, fitting(name, 255)),
    make("joined 256", name, fitting(name, 256)),
    make("a parent of 255", name, pool),
    make("a name of 209 joined to 255", long, fitting(long, 255)),
    make("a name of 209 and a parent of 255", long, pool),
    make("a name of 1 joined to 255", "a", fitting("a", 255)),
    make("a name of 1 and a parent of 255", "a", pool),
    make(
      "a parent with a colon",
      name,
      `${shortParent.slice(0, colon)}:${shortParent.slice(colon)}`,
    ),
    make("a parent that starts with a colon", name, `:${shortParent}`),
    make("a parent with a dot", name, `${shortParent.slice(0, colon)}.${shortParent.slice(colon)}`),
    make("a parent that is a plain child", name, `${second}:${shortParent}`),
    make("a parent that is a hashed child", name, `${second}.h:${pool.slice(0, 43)}`),
    make("a short parent", name, shortParent),
    make("a second name, plain", second, shortParent),
    make("a second name, hashed", second, pool),
    make("a parent changed in its last character, plain", name, lastChanged(shortParent)),
    make("a parent changed in its last character, hashed", name, lastChanged(pool)),
    make("a parent changed in its first character, hashed", name, firstChanged(pool)),
  ];
};

// ---- revisions and positions: the numbers a stream counts with

/** What the number law draws once: whole numbers from 0 up and from below 0, and the numbers no count is. */
export const numberTexture = Arbitrary.all({
  above: Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  ),
  below: Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: -Number.MAX_SAFE_INTEGER, maximum: -1 })),
  ),
  fraction: between(1, 999).pipe(Arbitrary.map((tenth) => tenth / 1000 + 1)),
});

type NumberTexture = Drawn<typeof numberTexture>;

/** A candidate for a revision or a position, with the class it is of and whether it is a count. */
interface Count {
  readonly id: string;
  readonly candidate: unknown;
  readonly counts: boolean;
}

/** The number classes, in the order `counts` gives them. */
export const COUNT_CLASSES = [
  "zero",
  "a whole number from 0 up",
  "the largest safe whole number",
  "minus one",
  "a whole number below 0",
  "a fraction",
  "not a number",
  "infinity",
  "minus infinity",
  "the text of a count",
  "nothing",
] as const;

/** One candidate for each class: the whole numbers from 0 up are counts, and nothing else is. */
export const counts = (texture: NumberTexture): ReadonlyArray<Count> => [
  { id: COUNT_CLASSES[0], candidate: 0, counts: true },
  { id: COUNT_CLASSES[1], candidate: texture.above, counts: true },
  { id: COUNT_CLASSES[2], candidate: Number.MAX_SAFE_INTEGER, counts: true },
  { id: COUNT_CLASSES[3], candidate: -1, counts: false },
  { id: COUNT_CLASSES[4], candidate: texture.below, counts: false },
  { id: COUNT_CLASSES[5], candidate: texture.fraction, counts: false },
  { id: COUNT_CLASSES[6], candidate: Number.NaN, counts: false },
  { id: COUNT_CLASSES[7], candidate: Number.POSITIVE_INFINITY, counts: false },
  { id: COUNT_CLASSES[8], candidate: Number.NEGATIVE_INFINITY, counts: false },
  { id: COUNT_CLASSES[9], candidate: String(texture.above), counts: false },
  { id: COUNT_CLASSES[10], candidate: undefined, counts: false },
];

// ---- child on what no type lets in: a name or a parent that breaks its own type

/** The characters a name refuses and an id takes: a dot and a colon, each with the name a failure gives it. */
const NAME_ONLY_BAD_CHARS: ReadonlyArray<readonly [string, string]> = [
  ["a dot", "."],
  ["a colon", ":"],
];

/** What the misfit law draws once: a short name and parent, a parent of 255 characters, a character no id holds and one no name holds, and a place to put it. */
export const misfitTexture = Arbitrary.all({
  name: textBetween(NAME_CHARS, 1, 20),
  parent: textBetween(ID_CHARS, 1, 40),
  long: text(ID_CHARS, ID_LIMIT),
  bad: pick(BAD_CHARS.map(([, char]) => char)),
  badName: pick([...BAD_CHARS, ...NAME_ONLY_BAD_CHARS].map(([, char]) => char)),
  dotted: pick(NAME_ONLY_BAD_CHARS.map(([, char]) => char)),
  place: between(0, 100),
});

type MisfitTexture = Drawn<typeof misfitTexture>;

/** A name and a parent as plain text, as an untyped caller can send them. `child` must refuse each: none is an `EntryName` and an `EntryId`. */
interface Misfit {
  readonly id: string;
  readonly name: string;
  readonly parent: string;
}

/** The misfit classes, in the order `misfits` gives them. */
export const MISFIT_CLASSES = [
  "a bad character in a name, joined short",
  "a bad character in a name, joined long",
  "a bad character in a parent, joined short",
  "a bad character in a parent, joined long",
  "a bad character in both, joined short",
  "a dot or a colon in a name, joined short",
  "a dot or a colon in a name, joined long",
  "a name ending in .h, given the hash another name's hashed id holds",
  "a dot or a colon at the end of a name, joined short",
  "an empty parent",
  "an empty name",
] as const;

/** The text with `bad` put in at `place`, or at the end when `place` is past it. */
const withBad = (candidate: string, bad: string, place: number): string =>
  `${candidate.slice(0, place % (candidate.length + 1))}${bad}${candidate.slice(place % (candidate.length + 1))}`;

/**
 * Pairs that break a type, one for each class: a name or a parent that is no `EntryName` or no `EntryId`, where the joined text is short enough to stay plain
 * and where it is long enough to be hashed. A parent is no more read as bytes when it is hashed: a bad character in it is refused as well. A name with a dot or
 * a colon is a name no `EntryName` takes, though every id takes both: `child("a.b", "p")` would be the id `a.b:p`, and `child("x.h", <the hash of a parent>)` would
 * be the very id `child("x", <that parent>)` gives, so the one id would come from two pairs.
 */
export const misfits = (texture: MisfitTexture): ReadonlyArray<Misfit> => {
  const { name, parent, long, bad, badName, dotted, place } = texture;

  // The id of a valid pair that is hashed, and the 43 characters of its hash: what a name ending in `.h` would join to the same id.
  const hashed = EntryId.child(entryName(name), entryId(long));
  const hash = hashed.slice(`${name}.h:`.length);

  return [
    { id: MISFIT_CLASSES[0], name: withBad(name, badName, place), parent },
    { id: MISFIT_CLASSES[1], name: withBad(name, badName, place), parent: long },
    { id: MISFIT_CLASSES[2], name, parent: withBad(parent, bad, place) },
    { id: MISFIT_CLASSES[3], name, parent: withBad(long.slice(1), bad, place) },
    { id: MISFIT_CLASSES[4], name: withBad(name, bad, place), parent: withBad(parent, bad, place) },
    { id: MISFIT_CLASSES[5], name: `${name}${dotted}${name}`, parent },
    { id: MISFIT_CLASSES[6], name: `${name}${dotted}${name}`, parent: long },
    { id: MISFIT_CLASSES[7], name: `${name}.h`, parent: hash },
    { id: MISFIT_CLASSES[8], name: `${name}${dotted}`, parent },
    // Empty texts are no name and no id; the joined text `a:` or `:p` would still read as an id, so only the check on each argument refuses them.
    { id: MISFIT_CLASSES[9], name, parent: "" },
    { id: MISFIT_CLASSES[10], name: "", parent },
  ];
};

// ---- errors: one of each of the nine, made from one drawn texture

const generated = Arbitrary.schema;

/**
 * What every error law draws once: a value for each field of each of the nine errors. The numbers and the texts come from Effect's own schemas, never
 * from the error's field, so a field the build types wrongly is a field a law catches. A revision is a whole number from 0 up, written here and not read
 * from `Revision`, so a `Revision` that takes more or less is no revision the laws agree with. Only `part` is read from its field, since the field is its list.
 */
export const errorTexture = Arbitrary.all({
  part: generated(Errors.BadEntry.fields.part),
  bytes: generated(Schema.Int),
  limit: generated(Schema.Int),
  admission: generated(Schema.String),
  reason: generated(Schema.String),
  expected: generated(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  ),
  actual: generated(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  ),
  cause: generated(Schema.Json),
});

type ErrorTexture = Drawn<typeof errorTexture>;

/** The nine errors a package may answer with, as a union a test can list. */
export type AnyError = Errors.Refusal | Errors.EmptyTypes | Errors.Failure;

/** The tags of the five refusals, of the one error a read has of its own, and of the three failures, in the order `eachError` gives them. */
export const REFUSAL_TAGS = [
  "BadEntry",
  "IdReused",
  "TooBig",
  "AdmissionRefused",
  "RevisionConflict",
] as const;

export const READ_TAGS = ["EmptyTypes"] as const;

export const FAILURE_TAGS = ["Unreachable", "BadRow", "StorageFailed"] as const;

/** An error, and the fields it was made from: the test's own record of what the error must hold. */
interface Made {
  readonly error: AnyError;
  readonly fields: Readonly<Record<string, unknown>>;
}

const revision = Schema.decodeUnknownSync(Entry.Revision);

/** One of each of the nine errors, made from the texture's fields, each beside the fields it was given (a failure's cause is the one hidden value). */
export const eachError = (texture: ErrorTexture): ReadonlyArray<Made> => {
  const bad = { part: texture.part };
  const big = { bytes: texture.bytes, limit: texture.limit };
  const refused = { admission: texture.admission, reason: texture.reason };
  const conflict = { expected: revision(texture.expected), actual: revision(texture.actual) };
  const cause = Redacted.make(texture.cause);

  return [
    { error: new Errors.BadEntry(bad), fields: bad },
    { error: new Errors.IdReused({}), fields: {} },
    { error: new Errors.TooBig(big), fields: big },
    { error: new Errors.AdmissionRefused(refused), fields: refused },
    { error: new Errors.RevisionConflict(conflict), fields: conflict },
    { error: new Errors.EmptyTypes({}), fields: {} },
    { error: new Errors.Unreachable({ cause }), fields: { cause } },
    { error: new Errors.BadRow({ cause }), fields: { cause } },
    { error: new Errors.StorageFailed({ cause }), fields: { cause } },
  ];
};

/**
 * An error as plain data: every property it owns by name, the hidden `cause` of a failure included whether it is listed or not, and the `stack`
 * left out, which is a place and not a field. A hidden cause stays hidden, and two errors that mean the same make data that `Equal.equals` calls equal,
 * since a hidden value is equal to another by what it holds.
 */
export const shape = (error: AnyError): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(Object.getOwnPropertyDescriptors(error))
      .filter(([name]) => name !== "stack")
      .map(([name, described]) => [name, described.value]),
  );

// ---- the wrapper a package above makes

/**
 * What the pattern says a package above writes: its own error that holds a Ledger failure as its reason, and the same failure as its cause.
 *
 * @category wrappers
 */
export class ChatUnavailable extends Schema.TaggedError<
  ChatUnavailable,
  { readonly brand: unique symbol }
>()("ChatUnavailable", { reason: Errors.Failure }) {
  override readonly cause = this.reason;
}

/**
 * Its refusal twin: a package above holds a Ledger refusal as its reason.
 *
 * @category wrappers
 */
export class ChatRefused extends Schema.TaggedError<
  ChatRefused,
  { readonly brand: unique symbol }
>()("ChatRefused", {
  reason: Errors.Refusal,
}) {
  override readonly cause = this.reason;
}

// ---- secrets: the plan's (y), a value and the forms it is written in elsewhere

/** Pieces a secret may hold: quotes, backslashes, CR and LF, control characters, letters past ASCII and an emoji. */
const PIECES = [
  '"',
  "'",
  "\\",
  "\r",
  "\n",
  "\r\n",
  "\t",
  "\u0000",
  "\u0001",
  "\u001f",
  " ",
  "é",
  "设",
  "😀",
  "&",
  "=",
  "%",
  "+",
  "/",
  "?",
  "#",
  "<",
] as const;

/** The three shapes of a cause a client's own error can have: an error that quotes a value, a text, and a record. */
const CAUSE_FORMS = ["error", "text", "record"] as const;

/** What every secret law draws once: a marker, the pieces around it, and the shape of the cause that quotes it. */
export const secretTexture = Arbitrary.all({
  core: marker,
  tail: Arbitrary.array(pick(PIECES), { minLength: 1, maxLength: 8 }),
  form: pick(CAUSE_FORMS),
});

type SecretTexture = Drawn<typeof secretTexture>;

/** The whole secret of a texture. */
const secretText = (texture: SecretTexture): string => `${texture.core}${texture.tail.join("")}`;

/** What a driver's error can be: an error that quotes a value, a text, or a record. */
type Quoted =
  | Error
  | string
  | { readonly reason: string; readonly nested: { readonly reason: string } };

/**
 * The cause a driver's error holds when it quotes the secret: the secret in its message, in the error under it, and under that; or as a text, or in a
 * record.
 */
export const quoting = (texture: SecretTexture): Quoted => {
  const secret = secretText(texture);

  return {
    error: new Error(`bad value ${secret}`, {
      cause: new Error(`nested ${secret}`, { cause: secret }),
    }),
    text: secret,
    record: { reason: secret, nested: { reason: secret } },
  }[texture.form];
};

/** The forms a text is written in elsewhere: as it is, as JSON text holds it, in base64, in base64url, and percent-encoded. */
const forms = (value: string): ReadonlyArray<string> => [
  value,
  JSON.stringify(value).slice(1, -1),
  Base64.encode(value),
  Base64Url.encode(value),
  encodeURIComponent(value),
];

/**
 * The base64 text a marker makes inside a longer text, at each of the three alignments a base64 writer meets it: the first and last groups are cut
 * off, since they mix the marker with what is around it, and what stays is the same wherever the marker sits.
 */
const inside = (core: string, encode: (input: string) => string): ReadonlyArray<string> =>
  [0, 1, 2].map((offset) => encode(`${"A".repeat(offset)}${core}`).slice(offset > 0 ? 4 : 0, -4));

/** Every text that shows a secret: its forms, its marker's forms, the marker's base64 inside a longer text, and the first eight characters of the marker. */
export const needles = (texture: SecretTexture): ReadonlyArray<string> =>
  [
    ...forms(secretText(texture)),
    ...forms(texture.core),
    ...inside(texture.core, Base64.encode),
    ...inside(texture.core, Base64Url.encode),
    texture.core.slice(0, 8),
  ].filter((each) => each !== "");

/** The needles that some text holds, each cut to its first 24 characters so a failure names it. */
export const showsAny = (
  texts: ReadonlyArray<string>,
  found: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  found
    .filter((needle) => texts.some((each) => each.includes(needle)))
    .map((needle) => needle.slice(0, 24));

/** The most objects a search reaches: a getter that makes a new object each time it is read has no end. */
const REACH_LIMIT = 500;

/** An object and every prototype above it, up to the plain ones: the places a property can be found by its name. */
const lineage = (start: object): ReadonlyArray<object> => {
  const found: Array<object> = [];
  let at: object | null = start;

  while (
    at !== null &&
    at !== Object.prototype &&
    at !== Error.prototype &&
    at !== Function.prototype &&
    at !== Array.prototype
  ) {
    found.push(at);
    at = Object.getPrototypeOf(at);
  }

  return found;
};

/**
 * Every text a value's properties reach, names and symbols' descriptions included, inherited getters read, cause chains and nested objects too.
 * A getter on a class is a property of every instance, so a leak through one is found.
 */
export const reachable = (root: object): ReadonlyArray<string> => {
  const seen = new Set<object>();
  const found: Array<string> = [];
  const pending: Array<object> = [root];

  while (pending.length > 0) {
    const next = pending.pop();

    if (next === undefined || seen.has(next) || seen.size >= REACH_LIMIT) {
      continue;
    }

    seen.add(next);

    for (const level of lineage(next)) {
      for (const key of Reflect.ownKeys(level)) {
        found.push(String(key));

        const described = Object.getOwnPropertyDescriptor(level, key);

        const read = described?.get;
        const value =
          read === undefined
            ? described?.value
            : Result.getOrUndefined(Result.try(() => read.call(next)));

        if (Predicate.isString(value)) {
          found.push(value);
        } else if (Predicate.isObjectOrArray(value) && !Predicate.isFunction(value)) {
          pending.push(value);
        }
      }
    }
  }

  return found;
};

// ---- the calls, sent past the types: what a caller from JavaScript can write, and what the laws read. A call that needs no step takes the RemoteLedger.
export type Service = Ledger.Ledger["Service"];
type Remote = Ledger.RemoteLedger["Service"];

/** A JSON value: what a body and a slot hold. */
export type Json = typeof Schema.Json.Type;

/** An entry's metadata. */
type Metadata = typeof Entry.Metadata.Type;

/** The Ledger's settings. */
export type Setting = Settings.Settings;

/** The settings for a limit of `bytes`. */
export const settingsWithLimit = (bytes: number): Setting => ({ limits: { bytes } });

/** A revision, made as the schema makes it: a number that is none fails the test loudly. */
export const asRevision = Schema.decodeUnknownSync(Entry.Revision);

/** An entry id, made as the schema makes it. */
export const asId = Schema.decodeUnknownSync(EntryId.EntryId);

/** A call of `append` as a caller from JavaScript may write it: any value in any place, whatever the types say. */
interface RawAppend {
  readonly stream: unknown;
  readonly id: unknown;
  readonly entry: unknown;
  readonly options?: unknown;
}

/**
 * An append sent as written, past the types: the laws send what the types refuse, as a caller from JavaScript can. A throw before the Effect exists is a
 * defect of the Effect, so a ledger that throws on a bad value is caught here and never crashes the law.
 */
export const sendRaw = (
  ledger: Remote,
  call: RawAppend,
): Effect.Effect<Entry.Placed, Errors.Refusal | Errors.Failure> =>
  Effect.suspend((): Effect.Effect<Entry.Placed, Errors.Refusal | Errors.Failure> =>
    Reflect.apply(
      ledger.append,
      ledger,
      call.options === undefined
        ? [call.stream, call.id, call.entry]
        : [call.stream, call.id, call.entry, call.options],
    ),
  );

/** An entry as a law writes it: a type, a body, and slots when it has some. */
export interface SentEntry {
  readonly type: string;
  readonly body: Json;
  readonly metadata?: Metadata;
}

/** The option of an append a law writes. */
interface SentOptions {
  readonly expectedRevision: number;
}

/** An append whose parts are what the laws mean to write, as plain text and JSON; the ledger types the id and the revision, which a law has no reason to brand. */
export const send = (
  ledger: Remote,
  stream: string,
  id: string,
  entry: SentEntry,
  options?: SentOptions,
): Effect.Effect<Entry.Placed, Errors.Refusal | Errors.Failure> =>
  sendRaw(ledger, { stream, id, entry, options });

/** A call of `read` as a caller from JavaScript may write it. */
interface RawRead {
  readonly stream: unknown;
  readonly after: unknown;
  readonly options?: unknown;
}

/** A read run to its end, sent as written past the types: the entries it gave, oldest first. */
export const takeRaw = (
  ledger: Remote,
  call: RawRead,
): Effect.Effect<ReadonlyArray<Entry.Entry>, Errors.EmptyTypes | Errors.Failure> =>
  Stream.runCollect(
    Stream.unwrap(
      Effect.sync((): Stream.Stream<Entry.Entry, Errors.EmptyTypes | Errors.Failure> =>
        Reflect.apply(
          ledger.read,
          ledger,
          call.options === undefined
            ? [call.stream, call.after]
            : [call.stream, call.after, call.options],
        ),
      ),
    ),
  );

/** The option of a read a law writes: the types to keep, which may be an empty list a caller sent past the type that forbids it. */
interface SentTypes {
  readonly types: ReadonlyArray<string>;
}

/** A read run to its end: the entries it gave, oldest first. */
export const take = (
  ledger: Remote,
  stream: string,
  after: number,
  options?: SentTypes,
): Effect.Effect<ReadonlyArray<Entry.Entry>, Errors.EmptyTypes | Errors.Failure> =>
  takeRaw(ledger, { stream, after, options });

const fromText = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const fromTextRecord = Schema.decodeUnknownSync(Schema.fromJsonString(Entry.Metadata));

/** A value as JSON text writes it and reads it back: what a ledger must give of a body it was sent. The test's own oracle, written with no code of the ledger. */
export const viaText = (value: Json): Json => fromText(JSON.stringify(value));

/** The same for a record of slots. */
export const viaRecord = (value: Metadata): Metadata => fromTextRecord(JSON.stringify(value));

const encoder = new TextEncoder();

/** The bytes one entry counts, by the plan's step 8: its stream, id, type, body and metadata (`{}` when there is none), as UTF-8 text. */
export const countBytes = (
  stream: string,
  id: string,
  type: string,
  body: Json,
  metadata: Metadata | undefined,
): number =>
  encoder.encode(`${stream}${id}${type}${JSON.stringify(body)}${JSON.stringify(metadata ?? {})}`)
    .length;

/** An error as the text the laws compare: its tag and fields in sorted order, a hidden cause as a fixed word. */
const described = (error: AnyError): string =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(shape(error))
        .map(([name, value]): [string, unknown] => [
          name,
          Redacted.isRedacted(value) ? "<redacted>" : value,
        ])
        .toSorted(([left], [right]) => left.localeCompare(right)),
    ),
  );

/** What an answer was: a placement as `placed <revision> <position>`, a refusal or a failure as its tag and fields in sorted order, a defect as `defect`. */
export const answered = (exit: Exit.Exit<Entry.Placed, AnyError>): string => {
  if (Exit.isSuccess(exit)) {
    return `placed ${exit.value.revision} ${exit.value.position}`;
  }

  const error = Cause.findErrorOption(exit.cause);

  return Option.isSome(error) ? described(error.value) : "defect";
};

/** What an answer's kind was: `placed`, the tag of the error it failed with, `defect` for a defect, `ok` for any other success. */
export const answerKind = (exit: Exit.Exit<unknown, unknown>): string => {
  if (Exit.isSuccess(exit)) {
    return Predicate.isTagged(exit.value, "Placed") ? "placed" : "ok";
  }

  const error = Cause.findErrorOption(exit.cause);

  return Option.isSome(error) && Predicate.hasProperty(error.value, "_tag")
    ? String(error.value._tag)
    : "defect";
};

/** The outcomes the laws expect, written as `answered` writes them: each from the error itself, so no tag is written by hand. */
export const said = {
  placed: (revision: number, position: number): string => `placed ${revision} ${position}`,
  badEntry: (part: Errors.BadEntry["part"]): string => described(new Errors.BadEntry({ part })),
  idReused: described(new Errors.IdReused({})),
  tooBig: (bytes: number, limit: number): string => described(new Errors.TooBig({ bytes, limit })),
  conflict: (expected: number, actual: number): string =>
    described(
      new Errors.RevisionConflict({ expected: asRevision(expected), actual: asRevision(actual) }),
    ),
} as const;

/** The text of a defect an exit died with, or nothing when it did not die. */
export const defectText = (exit: Exit.Exit<unknown, unknown>): string | undefined => {
  if (Exit.isSuccess(exit) || !Cause.hasDies(exit.cause)) {
    return undefined;
  }

  const found = Cause.findDefect(exit.cause);

  if (Result.isFailure(found)) {
    return undefined;
  }

  return found.success instanceof Error
    ? `${found.success.name} ${found.success.message}`
    : String(found.success);
};

/** The eight keys an entry read back has, sorted. */
export const ENTRY_KEYS = [
  "arrivedAt",
  "body",
  "id",
  "metadata",
  "position",
  "revision",
  "stream",
  "type",
] as const;

/** An entry read back, without the clock's reading, which a law compares apart. */
export const unclocked = (entry: Entry.Entry): Omit<Entry.Entry, "arrivedAt"> => {
  const { arrivedAt: _, ...rest } = entry;

  return rest;
};

// ---- what a run saw: a tracer and a logger that keep what they were handed (this package's copy of the shape `@kalfa/transport`'s test support has)

/** Every span a tracer made, under a tracer that delegates to the one the test runs under. */
export const watching = Effect.gen(function* () {
  const delegate = yield* Tracer.Tracer;
  const spans: Array<Tracer.Span> = [];

  const tracer = Tracer.make({
    span(options) {
      const span = delegate.span(options);
      spans.push(span);

      return span;
    },
  });

  return { spans, tracer };
});

/** Every line a logger was handed, at every level, with its message, its cause and its annotations. */
export const recording = () => {
  const lines: Array<string> = [];

  const logger = Logger.make((options) => {
    lines.push(
      [
        options.logLevel,
        ...Arr.ensure(options.message).map((part) => Inspectable.toStringUnknown(part)),
        Inspectable.toStringUnknown(options.cause),
        Inspectable.toStringUnknown(options.fiber.getRef(References.CurrentLogAnnotations)),
      ].join(" "),
    );
  });

  return { lines, layer: Logger.layer([logger]) };
};

/** The text a span holds: its name, its attributes, its events, and how it ended (a failed span's cause with its stack, and each error's own message). */
export const spanText = (span: Tracer.Span): string => {
  const { status } = span;

  const ended =
    Predicate.isTagged(status, "Ended") && Exit.isFailure(status.exit)
      ? [
          Cause.pretty(status.exit.cause),
          ...Cause.prettyErrors(status.exit.cause).map(
            (error) => `${error.message}\n${error.stack ?? ""}`,
          ),
        ]
      : [];

  return [
    span.name,
    ...[...span.attributes].map(([key, value]) => `${key}=${Inspectable.toStringUnknown(value)}`),
    Inspectable.toStringUnknown(Predicate.hasProperty(span, "events") ? span.events : []),
    ...ended,
  ].join("\n");
};

/** The attributes of a span that the Ledger's own naming owns: `kalfa.ledger.*`, `messaging.*` and `error.type`. */
export const ledgerAttributes = (span: Tracer.Span): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    [...span.attributes].filter(
      ([key]) =>
        key.startsWith("kalfa.ledger.") || key.startsWith("messaging.") || key === "error.type",
    ),
  );

const isAnyError = Schema.is(
  Schema.Union([...Errors.Refusal.members, Errors.EmptyTypes, ...Errors.Failure.members]),
);

/** The error a span ended with, when it failed with one of the Ledger's. */
export const failedWith = (span: Tracer.Span): Option.Option<AnyError> =>
  Predicate.isTagged(span.status, "Ended") && Exit.isFailure(span.status.exit)
    ? Option.filter(Cause.findErrorOption(span.status.exit.cause), isAnyError)
    : Option.none();

// ---- bodies and slots: the plan's classes (a) to (d), made from one drawn texture

/** A value and the class it is of. */
export interface Sample<A> {
  readonly id: string;
  readonly value: A;
}

/** The numbers at the edges of what JSON writes. */
const EDGE_NUMBERS: ReadonlyArray<number> = [
  0,
  -0,
  1,
  -1,
  0.1,
  1e21,
  1e-7,
  123456789.12345679,
  Number.MAX_SAFE_INTEGER,
  Number.MIN_SAFE_INTEGER,
  Number.MAX_VALUE,
  Number.MIN_VALUE,
  -1e300,
];

/** The texts that trip a writer of JSON: quotes, backslashes, control characters, U+2028, a lone surrogate, an emoji, and names an object may hold. */
const EDGE_STRINGS: ReadonlyArray<string> = [
  "",
  '"',
  "\\",
  `a"b\\c'd`,
  "\n\r\t\b\f",
  "\u0000\u0001\u001f\u007f",
  "  ",
  "\ud800",
  "x\udc00y",
  "😀",
  "é设😀",
  "</script>",
  "\\u0041",
  "__proto__",
  "constructor",
];

/** A level of nesting: an array around `inner` at even levels, an object around it at odd ones. */
const wrapped = (levels: number, inner: Json): Json =>
  Arr.range(1, levels).reduce<Json>(
    (held, level) => (level % 2 === 0 ? { k: held } : [held]),
    inner,
  );

/** An array inside an array, `levels` times over. */
const deepArray = (levels: number): Json => Arr.range(1, levels).reduce<Json>((held) => [held], []);

/** What every body law draws once: random JSON, a whole number, a fraction, a text, a depth and a place. */
export const bodyTexture = Arbitrary.all({
  json: Arbitrary.schema(Schema.Json),
  other: Arbitrary.schema(Schema.Json),
  whole: Arbitrary.schema(Schema.Int),
  fraction: Arbitrary.schema(Schema.Finite),
  words: Arbitrary.schema(Schema.String),
  depth: between(1, 64),
});

type BodyTexture = Drawn<typeof bodyTexture>;

/** The body classes of (a), in the order `bodies` gives them. */
export const BODY_CLASSES = [
  "null",
  "true",
  "false",
  "a whole number",
  "a fraction",
  "zero",
  "minus zero",
  "numbers at their edges",
  "texts that trip a writer",
  "names that trip an object",
  "random JSON",
  "another random JSON",
  "a drawn text",
  "an empty array",
  "an empty object",
  "nested up to 64 levels",
  "an array 2000 levels deep",
] as const;

/** Bodies of every kind: one made for each class of (a). */
export const bodies = (texture: BodyTexture): ReadonlyArray<Sample<Json>> => {
  const values: ReadonlyArray<Json> = [
    null,
    true,
    false,
    texture.whole,
    texture.fraction,
    0,
    -0,
    [...EDGE_NUMBERS],
    [...EDGE_STRINGS],
    Object.fromEntries(EDGE_STRINGS.map((each, at) => [each, at])),
    texture.json,
    texture.other,
    texture.words,
    [],
    {},
    wrapped(texture.depth, texture.other),
    deepArray(2000),
  ];

  return values.map((value, at) => ({ id: BODY_CLASSES[at] ?? `class ${at}`, value }));
};

/** Metadata of every kind: slots of random JSON, the empty record, and a slot with each edge text for its name. */
export const slots = (texture: BodyTexture): ReadonlyArray<Sample<Metadata>> => [
  { id: "no slot", value: {} },
  { id: "one slot", value: { chat: texture.json } },
  {
    id: "slots with edge names",
    value: Object.fromEntries(EDGE_STRINGS.map((each) => [each, texture.other])),
  },
  { id: "a slot of each edge number", value: { numbers: [...EDGE_NUMBERS], text: texture.words } },
];

/** A record of JSON: an object that is no array. */
const isRecord = (value: Json | undefined): value is { readonly [key: string]: Json } =>
  Predicate.isObject(value) && !Array.isArray(value);

/** What a JSON-equal rewrite does to a body: the order of keys, `-0` for `0`, and objects with no prototype. */
interface Rewrite {
  readonly reverse: boolean;
  readonly negativeZero: boolean;
  readonly bare: boolean;
}

const rewritten = (value: Json, style: Rewrite): Json => {
  if (Array.isArray(value)) {
    return value.map((each) => rewritten(each, style));
  }

  if (Predicate.isNumber(value)) {
    return style.negativeZero && Object.is(value, 0) ? -0 : value;
  }

  if (isRecord(value)) {
    const entries = Object.entries(value).map(([key, each]): [string, Json] => [
      key,
      rewritten(each, style),
    ]);

    if (style.reverse) {
      entries.reverse();
    }

    const made: Record<string, Json> = style.bare ? Object.create(null) : {};

    for (const [key, each] of entries) {
      Object.defineProperty(made, key, {
        value: each,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }

    return made;
  }

  return value;
};

/**
 * A body that holds an own `__proto__` key, zeros, nested objects and a leaf that can change: built from JSON text, so `__proto__` is an own key as a
 * parsed body holds it. Two leaves make two different bodies.
 */
export const reusable = (json: Json, leaf: number): Json =>
  fromText(
    `{"__proto__":1,${JSON.stringify({ zero: 0, drawn: json, deep: { list: [0, { leaf }, { zero: 0, more: 0 }] }, tail: "t" }).slice(1)}`,
  );

/** The classes of (b), in the order `equalVariants` gives them. */
const VARIANT_CLASSES = ["keys in reverse order", "-0 for 0", "no prototype", "all three"] as const;

/** Bodies that are the same JSON as `body` and are not the same object, nor the same text: one made for each class of (b). */
export const equalVariants = (body: Json): ReadonlyArray<Sample<Json>> => [
  {
    id: VARIANT_CLASSES[0],
    value: rewritten(body, { reverse: true, negativeZero: false, bare: false }),
  },
  {
    id: VARIANT_CLASSES[1],
    value: rewritten(body, { reverse: false, negativeZero: true, bare: false }),
  },
  {
    id: VARIANT_CLASSES[2],
    value: rewritten(body, { reverse: false, negativeZero: false, bare: true }),
  },
  {
    id: VARIANT_CLASSES[3],
    value: rewritten(body, { reverse: true, negativeZero: true, bare: true }),
  },
];

class Counter {
  readonly count = 1;
}

/** The classes of (c), in the order `refusedBodies` gives them. */
const REFUSED_BODY_CLASSES = [
  "NaN",
  "Infinity",
  "minus Infinity",
  "a BigInt",
  "undefined",
  "undefined in an array",
  "a sparse array",
  "a Date",
  "an object with toJSON",
  "a class instance",
  "a Map",
  "a function",
  "an undefined member",
  "a NaN deep inside",
] as const;

/** Bodies `Schema.Json` refuses: one made for each class of (c). */
const refusedBodies = (): ReadonlyArray<Sample<unknown>> => {
  const sparse: Array<number> = [];
  sparse[2] = 1;

  const values: ReadonlyArray<unknown> = [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    1n,
    undefined,
    [1, undefined, 3],
    sparse,
    new Date(0),
    { toJSON: () => "json" },
    new Counter(),
    new Map(),
    () => 1,
    { member: undefined },
    { ok: [1, { deep: Number.NaN }] },
  ];

  return values.map((value, at) => ({ id: REFUSED_BODY_CLASSES[at] ?? `class ${at}`, value }));
};

/** The classes of (i), in the order `refusedMetadata` gives them. */
const REFUSED_METADATA_CLASSES = [
  "null",
  "an array",
  "a text",
  "a number",
  "a NaN slot",
  "a BigInt slot",
  "an undefined slot",
  "a Date slot",
  "a function slot",
  "an undefined deep inside a slot",
] as const;

/** Metadata that is no record of JSON: one made for each class of (i). */
const refusedMetadata = (): ReadonlyArray<Sample<unknown>> => {
  const values: ReadonlyArray<unknown> = [
    null,
    [1],
    "text",
    5,
    { slot: Number.NaN },
    { slot: 1n },
    { slot: undefined },
    { slot: new Date(0) },
    { slot: () => 1 },
    { ok: { deep: [undefined] } },
  ];

  return values.map((value, at) => ({ id: REFUSED_METADATA_CLASSES[at] ?? `class ${at}`, value }));
};

/** Changes a value the way a careless caller does, in place and all the way down: adds, removes and overwrites members of every array and object in it. */
export const scribble = (value: Json | undefined): void => {
  if (Array.isArray(value)) {
    for (const each of value) {
      scribble(each);
    }

    Reflect.apply(Array.prototype.push, value, ["scribbled"]);
    Reflect.defineProperty(value, 0, {
      value: "scribbled",
      enumerable: true,
      writable: true,
      configurable: true,
    });

    return;
  }

  if (isRecord(value)) {
    for (const each of Object.values(value)) {
      scribble(each);
    }

    Reflect.deleteProperty(value, Object.keys(value)[0] ?? "none");
    Reflect.defineProperty(value, "scribbled", {
      value: true,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
};

// ---- shapes: the plan's classes (e) to (j), each right in every part the check order reads before it

/** The stream, id and entry every shape starts from. */
const GOOD = { stream: "s", id: "e1", entry: { type: "T", body: {} } } as const;

/** What the shape law draws once: a word, a place in it, and a length past 255. */
export const shapeTexture = Arbitrary.all({
  word: textBetween(NAME_CHARS, 1, 20),
  place: between(0, 20),
  length: between(256, 400),
});

/** A call with one part wrong: the part, the class, and the three arguments. */
interface Shape {
  readonly id: string;
  readonly part: Errors.BadEntry["part"];
  readonly stream: unknown;
  readonly entryId: unknown;
  readonly entry: unknown;
  readonly options: unknown;
}

const withLone = (word: string, place: number, lone: string): string =>
  `${word.slice(0, place % (word.length + 1))}${lone}${word.slice(place % (word.length + 1))}`;

/** The shape classes the plan's (e) to (j) list, with (c) and (i)'s from `refusedBodies` and `refusedMetadata`: one call made for each. */
export const shapes = (texture: Drawn<typeof shapeTexture>): ReadonlyArray<Shape> => {
  const { word, place, length } = texture;

  const stream = <Value>(id: string, value: Value): Shape => ({
    id: `(e) a stream that is ${id}`,
    part: "stream",
    stream: value,
    entryId: GOOD.id,
    entry: GOOD.entry,
    options: undefined,
  });

  const entryId = <Value>(id: string, value: Value): Shape => ({
    id: `(f) an id that is ${id}`,
    part: "id",
    stream: GOOD.stream,
    entryId: value,
    entry: GOOD.entry,
    options: undefined,
  });

  const entry = <Value>(id: string, value: Value): Shape => ({
    id: `(g) an entry that is ${id}`,
    part: "entry",
    stream: GOOD.stream,
    entryId: GOOD.id,
    entry: value,
    options: undefined,
  });

  const type = <Value>(id: string, value: Value): Shape => ({
    id: `(h) a type that is ${id}`,
    part: "type",
    stream: GOOD.stream,
    entryId: GOOD.id,
    entry: { type: value, body: {} },
    options: undefined,
  });

  const expected = <Value>(id: string, value: Value): Shape => ({
    id: `(j) an expectedRevision that is ${id}`,
    part: "expectedRevision",
    stream: GOOD.stream,
    entryId: GOOD.id,
    entry: GOOD.entry,
    options: { expectedRevision: value },
  });

  const onlyInherited = Object.create({ type: "T", body: {} });

  // Probes: a getter and a Proxy that throw when the entry is read. The entry is wrong, and no read of it may end as a defect.
  const throwing = (): never => {
    throw new Error("probe");
  };

  const typeGetter = Object.defineProperty({ body: {} }, "type", {
    enumerable: true,
    get: throwing,
  });
  const bodyGetter = Object.defineProperty({ type: "T" }, "body", {
    enumerable: true,
    get: throwing,
  });
  const slotGetter = Object.defineProperty({ type: "T", body: {} }, "metadata", {
    enumerable: true,
    get: throwing,
  });
  const proxy = new Proxy({}, { ownKeys: throwing, get: throwing, has: throwing });

  // A Proxy over a good entry with one trap that throws: each trap the check's reads can reach, so a read that escapes the guard on any of them is found.
  const trapped = (trap: "getPrototypeOf" | "ownKeys" | "getOwnPropertyDescriptor") =>
    new Proxy({ type: "T", body: {}, metadata: {} }, { [trap]: throwing });

  return [
    stream("empty", ""),
    stream("a number", 42),
    stream("null", null),
    stream("undefined", undefined),
    stream("a record", {}),
    stream("a lone high surrogate", withLone(word, place, "\ud800")),
    stream("a lone low surrogate", withLone(word, place, "\udc00")),
    entryId("empty", ""),
    entryId("256 characters", "a".repeat(256)),
    entryId("longer than 256 characters", "a".repeat(length)),
    entryId("a number", 7),
    entryId("null", null),
    entryId("a text with a space", withLone(word, place, " ")),
    entryId("a text with a slash", withLone(word, place, "/")),
    entryId("a text with a letter past ASCII", withLone(word, place, "é")),
    entryId("a text with a NUL", withLone(word, place, "\u0000")),
    entry("null", null),
    entry("an array", [GOOD.entry]),
    entry("text", "type body"),
    entry("a number", 5),
    entry("one with an extra key `by`", { ...GOOD.entry, by: "someone" }),
    entry("one with an extra key `seen`", { ...GOOD.entry, seen: 1 }),
    entry("one with an extra key `sentAt`", { ...GOOD.entry, sentAt: 1 }),
    entry("one with an extra key and a slot", { ...GOOD.entry, metadata: {}, extra: 1 }),
    entry("one with type and body only on its prototype", onlyInherited),
    entry("one whose type getter throws", typeGetter),
    entry("one whose body getter throws", bodyGetter),
    entry("one whose metadata getter throws", slotGetter),
    entry("a Proxy that throws when it is read", proxy),
    entry("a Proxy whose getPrototypeOf throws", trapped("getPrototypeOf")),
    entry("a Proxy whose ownKeys throws", trapped("ownKeys")),
    entry("a Proxy whose getOwnPropertyDescriptor throws", trapped("getOwnPropertyDescriptor")),
    type("empty", ""),
    type("a number", 5),
    type("null", null),
    type("undefined", undefined),
    type("a lone high surrogate", withLone(word, place, "\ud800")),
    type("a lone low surrogate", withLone(word, place, "\udc00")),
    ...refusedBodies().map((each): Shape => ({
      id: `(c) a body that is ${each.id}`,
      part: "body",
      stream: GOOD.stream,
      entryId: GOOD.id,
      entry: { type: "T", body: each.value },
      options: undefined,
    })),
    ...refusedMetadata().map((each): Shape => ({
      id: `(i) metadata that is ${each.id}`,
      part: "metadata",
      stream: GOOD.stream,
      entryId: GOOD.id,
      entry: { type: "T", body: {}, metadata: each.value },
      options: undefined,
    })),
    expected("minus one", -1),
    expected("a fraction", 1.5),
    expected("NaN", Number.NaN),
    expected("Infinity", Number.POSITIVE_INFINITY),
    expected("text", "0"),
    expected("null", null),
    {
      id: "(j) options whose expectedRevision getter throws",
      part: "expectedRevision",
      stream: GOOD.stream,
      entryId: GOOD.id,
      entry: GOOD.entry,
      options: Object.defineProperty({}, "expectedRevision", { enumerable: true, get: throwing }),
    },
  ];
};

// ---- changes: a body or a slot record that is another value each time the Ledger reads it

/** What the change law draws once: a leaf and a word, to make what a part turns into, and the digit and the powers of ten of its raw numbers. */
export const changeTexture = Arbitrary.all({
  leaf: between(0, 1_000_000),
  word: textBetween(NAME_CHARS, 1, 20),
  digit: between(1, 9),
  tooBig: between(309, 100_000),
  fits: between(0, 300),
});

/** The read a part turns on: it answers as itself before this many reads and as another value from then on. The check reads a part at most three times, so the last one is never reached. */
const TURNS_AT: ReadonlyArray<number> = [0, 1, 2, 3, 4];

/** One call of the change law: the part that changes, how, and the entry that holds it. */
interface Changed {
  readonly id: string;
  readonly part: "body" | "metadata";
  readonly entry: unknown;
  /** The one way this call may end: refused, or kept and read back as this value. None for a part that turns, which may end either way. */
  readonly ends?: "refused" | { readonly reads: Json };
}

/** What a part may hold or turn into: JSON of every kind, what JSON cannot write, and a function that gives one of them (a `toJSON`). */
type Changeable = Json | undefined | bigint | Date | (() => Changeable);

/** What a part may turn into: JSON of every kind, and what JSON cannot write. */
const turnings = (texture: Drawn<typeof changeTexture>): ReadonlyArray<Sample<Changeable>> => [
  { id: "a number", value: texture.leaf },
  { id: "a text", value: texture.word },
  { id: "null", value: null },
  { id: "true", value: true },
  { id: "an array", value: [texture.leaf] },
  { id: "a record", value: { leaf: texture.leaf } },
  { id: "undefined", value: undefined },
  { id: "NaN", value: Number.NaN },
  { id: "a BigInt", value: 1n },
  { id: "a Date", value: new Date(0) },
  { id: "a function", value: () => 1 },
];

/** A getter that answers `before` for `turn` reads and `later` for every read after. */
const turning = (turn: number, before: Changeable, later: Changeable): (() => Changeable) => {
  const reads = { count: 0 };

  return () => {
    const seen = reads.count;
    reads.count += 1;

    return seen < turn ? before : later;
  };
};

const getting = (key: string, get: () => Changeable): object =>
  Object.defineProperty({}, key, { enumerable: true, get });

/** `JSON.rawJSON`, which TypeScript's library does not type yet: an object that passes for a plain record and that `JSON.stringify` writes as the text it holds. */
const { rawJSON } = JSON as typeof JSON & { readonly rawJSON: (text: string) => object };

/**
 * A body or a slot record that holds a raw number, in a slot and deeper: one too big for JavaScript, whose text parses to Infinity, is refused, and one that
 * fits is kept as that number. The shapes are fixed, since a drawn body never holds a raw number.
 */
const rawNumbers = (texture: Drawn<typeof changeTexture>): ReadonlyArray<Changed> =>
  (["body", "metadata"] as const).flatMap((part) =>
    ["", "-"].flatMap((sign) =>
      [texture.tooBig, texture.fits].flatMap((power) => {
        const text = `${sign}${texture.digit}e${power}`;
        const number = Number(text);
        const ends = (reads: Json): NonNullable<Changed["ends"]> =>
          power === texture.tooBig ? "refused" : { reads };

        const held = [
          { id: "in a slot", value: { slot: rawJSON(text) }, ends: ends({ slot: number }) },
          {
            id: "deep in a slot",
            value: { slot: [1, { deep: rawJSON(text) }] },
            ends: ends({ slot: [1, { deep: number }] }),
          },
        ];

        return held.map((each): Changed => ({
          id: `${part} holding ${text} as raw JSON ${each.id}`,
          part,
          entry:
            part === "body"
              ? { type: "T", body: each.value }
              : { type: "T", body: {}, metadata: each.value },
          ends: each.ends,
        }));
      }),
    ),
  );

/**
 * The plan's class (z): a body or a slot record whose value is another one each time it is read, by a getter on a slot or on `toJSON`, at the nth read, into
 * every kind of value. One call is made for each way of holding, turning point, part and kind. A raw number is written as another value than the one checked,
 * so those calls come last.
 */
export const changes = (texture: Drawn<typeof changeTexture>): ReadonlyArray<Changed> => [
  ...(["body", "metadata"] as const).flatMap((part) =>
    TURNS_AT.flatMap((turn) =>
      turnings(texture).flatMap((turned) => {
        const ways: ReadonlyArray<Sample<object>> = [
          {
            id: "a toJSON that answers it",
            value: getting("toJSON", turning(turn, texture.word, turned.value)),
          },
          {
            id: "a toJSON that is a function giving it",
            value: getting(
              "toJSON",
              turning(turn, texture.word, () => turned.value),
            ),
          },
          {
            id: "a slot with a toJSON that is a function giving it",
            value: {
              slot: getting(
                "toJSON",
                turning(turn, texture.word, () => turned.value),
              ),
            },
          },
          {
            id: "a slot that answers it",
            value: getting("slot", turning(turn, texture.word, turned.value)),
          },
        ];

        return ways.map((way): Changed => ({
          id: `${part} held as ${way.id}, turning into ${turned.id} at read ${turn}`,
          part,
          entry:
            part === "body"
              ? { type: "T", body: way.value }
              : { type: "T", body: {}, metadata: way.value },
        }));
      }),
    ),
  ),
  ...rawNumbers(texture),
];

/** Whether a value read back is a record of JSON, as an entry's metadata always is. */
export const holdsRecord = Schema.is(Entry.Metadata);

/** Whether a value read back is JSON, as an entry's body always is. */
export const holdsJson = Schema.is(Schema.Json);

// ---- sizes: the plan's class (k), entries that count exactly the limit minus one, the limit and the limit plus one

/** Characters of one, two, three and four UTF-8 bytes. */
const WIDE: ReadonlyArray<string> = ["a", "é", "设", "€", "😀"];

/** What a body or a slot may hold that JSON writes longer than it reads: quotes, backslashes, a newline, a control character, a lone surrogate. */
const ESCAPED: ReadonlyArray<string> = [...WIDE, '"', "\\", "\n", "\u0001", "\ud800", "\t"];

/** What the size law draws once: a limit, and pieces for each part of an entry. */
export const sizeTexture = Arbitrary.all({
  limit: between(64, 4096),
  stream: Arbitrary.array(pick(WIDE), { maxLength: 2 }),
  entryId: Arbitrary.array(pick(NAME_CHARS), { maxLength: 4 }),
  type: Arbitrary.array(pick(WIDE), { maxLength: 2 }),
  body: Arbitrary.array(pick(ESCAPED), { maxLength: 3 }),
  slot: Arbitrary.array(pick(ESCAPED), { maxLength: 2 }),
});

/** One entry of the size law: its parts, the bytes it counts, and what the Ledger must answer. */
interface Sized {
  readonly id: string;
  readonly stream: string;
  readonly entryId: string;
  readonly entry: { readonly type: string; readonly body: string; readonly metadata: Metadata };
  readonly bytes: number;
  readonly limit: number;
  readonly kept: boolean;
}

/** The three sizes of the law: counting the limit minus one, the limit and the limit plus one, each made of the drawn pieces and filled up with one-byte characters. */
export const sized = (texture: Drawn<typeof sizeTexture>): ReadonlyArray<Sized> => {
  const pieces = {
    stream: [...texture.stream],
    entryId: [...texture.entryId],
    type: [...texture.type],
    body: [...texture.body],
    slot: [...texture.slot],
  };

  const parts = (fill: number) => ({
    stream: `s${pieces.stream.join("")}`,
    entryId: `e${pieces.entryId.join("")}`,
    entry: {
      type: `T${pieces.type.join("")}`,
      body: `${pieces.body.join("")}${"a".repeat(fill)}`,
      metadata: { slot: pieces.slot.join("") },
    },
  });

  const counted = (fill: number): number => {
    const each = parts(fill);

    return countBytes(
      each.stream,
      each.entryId,
      each.entry.type,
      each.entry.body,
      each.entry.metadata,
    );
  };

  // Drop pieces until the entry with no filling counts less than the limit, so each size can be reached by filling.
  while (counted(0) > texture.limit - 1) {
    const longest = Object.values(pieces).reduce((left, right) =>
      right.length > left.length ? right : left,
    );
    longest.pop();
  }

  const base = counted(0);

  return [texture.limit - 1, texture.limit, texture.limit + 1].map((target): Sized => {
    const each = parts(target - base);

    return {
      id:
        target < texture.limit
          ? "one under the limit"
          : target === texture.limit
            ? "at the limit"
            : "one over the limit",
      stream: each.stream,
      entryId: each.entryId,
      entry: each.entry,
      bytes: target,
      limit: texture.limit,
      kept: target <= texture.limit,
    };
  });
};

// ---- histories: the plan's classes (l) to (p) and (r), appends over several streams, in a drawn order

/** The names of the streams the interleavings write to, among them names that a path or a script would split or break. */
export const STREAMS: ReadonlyArray<string> = [
  "ci/requests",
  "ci/results",
  "a",
  "log/é设😀",
  "z with space",
];

/** The types the interleavings draw from. */
export const TYPES: Arr.NonEmptyReadonlyArray<string> = ["Requested", "Done", "Failed", "Other"];

/** One append of a run: where, what type, what body, with what metadata, and how the clock moves before it. */
interface Move {
  readonly stream: string;
  readonly id: string;
  readonly type: string;
  readonly body: Json;
  readonly metadata: Metadata | undefined;
  readonly clock: number;
}

/** What the interleaving laws draw once: how many streams are in play, and a list of moves. */
export const interleaving = Arbitrary.all({
  streams: between(2, 5),
  moves: Arbitrary.array(
    Arbitrary.all({
      stream: between(0, 4),
      type: between(0, 3),
      body: Arbitrary.schema(Schema.Json),
      metadata: Arbitrary.schema(Entry.Metadata),
      withMetadata: between(0, 1),
      clock: pick([-50_000, -1, 0, 0, 1, 50_000]),
    }),
    { minLength: 2, maxLength: 40 },
  ),
});

/**
 * Every run starts with the same moves, two streams and each type among them, so no run passes on a log with one stream or one type: the moves of the
 * draw follow.
 */
const OPENING: ReadonlyArray<Move> = [
  {
    stream: "ci/requests",
    id: "o0",
    type: "Requested",
    body: { n: 0 },
    metadata: undefined,
    clock: 0,
  },
  {
    stream: "ci/results",
    id: "o1",
    type: "Done",
    body: [1],
    metadata: { opening: true },
    clock: 0,
  },
  { stream: "ci/requests", id: "o2", type: "Done", body: "two", metadata: undefined, clock: 0 },
  { stream: "ci/results", id: "o3", type: "Requested", body: null, metadata: undefined, clock: 0 },
  {
    stream: "ci/requests",
    id: "o4",
    type: "Failed",
    body: { n: 4 },
    metadata: undefined,
    clock: 0,
  },
  { stream: "ci/results", id: "o5", type: "Other", body: { n: 5 }, metadata: undefined, clock: 0 },
];

/** The moves of a drawn interleaving, each under its own new id, after the opening moves. */
export const drawnMoves = (texture: Drawn<typeof interleaving>): ReadonlyArray<Move> => [
  ...OPENING,
  ...texture.moves.map((move, at) => ({
    stream: Arr.getUnsafe(STREAMS, move.stream % texture.streams),
    id: `e${at}`,
    type: Arr.getUnsafe(TYPES, move.type),
    body: move.body,
    metadata: move.withMetadata === 1 ? move.metadata : undefined,
    clock: move.clock,
  })),
];

/** The entry a move sends: its type and body, and its metadata only when it has one. */
const entryFromMove = (
  move: Move,
): { readonly type: string; readonly body: Json; readonly metadata?: Metadata } =>
  move.metadata === undefined
    ? { type: move.type, body: move.body }
    : { type: move.type, body: move.body, metadata: move.metadata };

/** An entry as the plan says it is kept, minus its clock: the oracle each placement and read is held to. */
export type Held = Omit<Entry.Entry, "arrivedAt">;

/** What a run of moves must have kept, in the order of the log: revisions count inside a stream and positions across the log, both from 1. */
export const kept = (moves: ReadonlyArray<Move>): ReadonlyArray<Held> => {
  const counts = new Map<string, number>();

  return moves.map((move, at): Held => {
    const revision = (counts.get(move.stream) ?? 0) + 1;
    counts.set(move.stream, revision);

    return {
      id: asId(move.id),
      stream: move.stream,
      revision: asRevision(revision),
      position: Schema.decodeUnknownSync(Entry.Position)(at + 1),
      type: move.type,
      body: viaText(move.body),
      metadata: viaRecord(move.metadata ?? {}),
    };
  });
};

/** The entries of one stream, oldest first. */
export const inStream = (held: ReadonlyArray<Held>, stream: string): ReadonlyArray<Held> =>
  held.filter((each) => each.stream === stream);

/** The streams a run of moves wrote to, each once. */
export const streamsWritten = (moves: ReadonlyArray<Move>): ReadonlyArray<string> => [
  ...new Set(moves.map((move) => move.stream)),
];

/** Appends a run of moves in order, moving the test clock to a place before each (never below 0), and answers the placements. */
export const play = (
  ledger: Remote,
  moves: ReadonlyArray<Move>,
  clock: (at: number) => Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const placed: Array<Entry.Placed> = [];
    let now = 1_000_000;

    for (const move of moves) {
      now = Math.max(0, now + move.clock);
      yield* clock(now);
      placed.push(yield* send(ledger, move.stream, move.id, entryFromMove(move)));
    }

    return placed;
  });

/** What the history laws draw once: a random body, a leaf, and a list of other appends, each on the same stream or on another. */
export const historyTexture = Arbitrary.all({
  json: Arbitrary.schema(Schema.Json),
  other: Arbitrary.schema(Entry.Metadata),
  leaf: between(0, 1_000_000),
  noise: Arbitrary.array(Arbitrary.all({ same: between(0, 1), type: between(0, 3) }), {
    minLength: 0,
    maxLength: 50,
  }),
});

/** The other appends of a history: on the stream `stream` or on `elsewhere`, each under its own new id and with its own body. */
export const noiseMoves = (
  texture: Drawn<typeof historyTexture>,
  stream: string,
  elsewhere: string,
): ReadonlyArray<Move> =>
  texture.noise.map((each, at): Move => ({
    stream: each.same === 1 ? stream : elsewhere,
    id: `n${at}`,
    type: Arr.getUnsafe(TYPES, each.type),
    body: { at },
    metadata: undefined,
    clock: 0,
  }));

/** What the condition laws draw once: how many entries the stream holds, how far to miss the head by, how many callers race and how many other entries the log holds. */
export const conditionTexture = Arbitrary.all({
  held: between(0, 10),
  below: between(1, 5),
  above: between(1, 5),
  callers: between(2, 6),
  elsewhere: between(0, 5),
});

/** What the read laws draw once: an interleaving, and the texture of the shape classes, whose stream classes a read is asked for as well. */
export const readTexture = Arbitrary.all({ run: interleaving, shape: shapeTexture });

/** The classes of (t): an `after` through a cast that is no revision, among them a record with no prototype, which `String` cannot turn into text. */
export const BAD_AFTERS: ReadonlyArray<unknown> = [
  -1,
  1.5,
  Number.NaN,
  "2",
  Number.POSITIVE_INFINITY,
  null,
  Object.create(null),
];

/** The classes of (u): every stream the append's step 1 refuses, the stream classes of (e), as a read may be asked for them past the types. */
export const refusedStreams = (
  texture: Drawn<typeof shapeTexture>,
): ReadonlyArray<Sample<unknown>> =>
  shapes(texture)
    .filter((shape) => shape.part === "stream")
    .map((shape) => ({ id: shape.id, value: shape.stream }));

const listTrap = (): never => {
  throw new Error("a trap of the list was sprung");
};

/** The classes of (v) that are no list of names: `types` through a cast as text, a number, a list of numbers, a record, null, a list holding a record with no prototype, which `String` cannot turn into text, and a list whose every look throws. */
export const BAD_TYPES: ReadonlyArray<unknown> = [
  "Requested",
  5,
  [1, 2],
  {},
  null,
  [Object.create(null)],
  new Proxy(["Requested"], {
    get: listTrap,
    has: listTrap,
    ownKeys: listTrap,
    getPrototypeOf: listTrap,
    getOwnPropertyDescriptor: listTrap,
  }),
];

/** What the setting law draws once: a negative whole number, a fraction, and a text. */
export const limitTexture = Arbitrary.all({
  negative: Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: -1_000_000_000, maximum: -1 })),
  ),
  whole: between(1, 1_000_000),
  tenth: between(1, 9),
  words: Arbitrary.schema(Schema.String),
});

/** The classes of (w): limits through a cast that no setting may hold, one made for each. */
export const badLimits = (texture: Drawn<typeof limitTexture>): ReadonlyArray<Sample<unknown>> => [
  { id: "zero", value: 0 },
  { id: "minus one", value: -1 },
  { id: "a negative whole number", value: texture.negative },
  { id: "a fraction", value: texture.whole + texture.tenth / 10 },
  { id: "NaN", value: Number.NaN },
  { id: "Infinity", value: Number.POSITIVE_INFINITY },
  { id: "minus Infinity", value: Number.NEGATIVE_INFINITY },
  { id: "text", value: texture.words },
  { id: "the text of a good limit", value: String(texture.whole) },
];

// ---- secrets: the plan's (y), a secret in a body and a slot, in each way an append can go

/** What one append flow is: the setting of the ledger it runs on, and the append whose answer is the flow's. */
interface Flow {
  readonly id: string;
  readonly limit: number;
  readonly answer: string;
  readonly run: (
    ledger: Remote,
  ) => Effect.Effect<Exit.Exit<Entry.Placed, Errors.Refusal | Errors.Failure>>;
}

const FLOW_STREAM = "log/flows";

/** The entry a flow sends: the secret in its body and in a slot of its metadata. */
const secretEntry = (secret: string) => ({
  type: "Flowed",
  body: { note: secret },
  metadata: { slot: secret },
});

/** Flows of (y): a secret in the body and a slot of an entry that is kept, resent, refused as `IdReused`, as `TooBig`, as `BadEntry` for its metadata and as `RevisionConflict`. */
export const flows = (texture: SecretTexture): ReadonlyArray<Flow> => {
  const secret = secretText(texture);
  const entry = secretEntry(secret);
  const bytes = countBytes(FLOW_STREAM, "f1", entry.type, entry.body, entry.metadata);

  const first = (ledger: Remote) => send(ledger, FLOW_STREAM, "f1", entry);

  return [
    {
      id: "kept",
      limit: 2_000_000,
      answer: "placed",
      run: (ledger) => Effect.exit(first(ledger)),
    },
    {
      id: "resent",
      limit: 2_000_000,
      answer: "placed",
      run: (ledger) =>
        Effect.exit(
          Effect.andThen(
            first(ledger),
            send(ledger, FLOW_STREAM, "f1", {
              ...entry,
              metadata: { slot: secret, again: secret },
            }),
          ),
        ),
    },
    {
      id: "refused as IdReused",
      limit: 2_000_000,
      answer: "IdReused",
      run: (ledger) =>
        Effect.exit(
          Effect.andThen(
            first(ledger),
            send(ledger, FLOW_STREAM, "f1", { ...entry, body: { note: secret, other: secret } }),
          ),
        ),
    },
    {
      id: "refused as TooBig",
      limit: bytes - 1,
      answer: "TooBig",
      run: (ledger) => Effect.exit(first(ledger)),
    },
    {
      id: "refused as BadEntry for its metadata",
      limit: 2_000_000,
      answer: "BadEntry",
      run: (ledger) =>
        Effect.exit(
          sendRaw(ledger, {
            stream: FLOW_STREAM,
            id: "f1",
            entry: { ...entry, metadata: { slot: secret, broken: 1n } },
          }),
        ),
    },
    {
      id: "refused as RevisionConflict",
      limit: 2_000_000,
      answer: "RevisionConflict",
      run: (ledger) =>
        Effect.exit(
          Effect.andThen(
            first(ledger),
            send(ledger, FLOW_STREAM, "f2", entry, { expectedRevision: asRevision(0) }),
          ),
        ),
    },
  ];
};

// ---- transactions: the plan's classes (a) to (c), a step run on the handle and on a model of the log at once

/** The streams a step may reach by index: the package's names and one more. */
const WORLD: ReadonlyArray<string> = [...STREAMS, "elsewhere"];

/** A stream no step writes to: its head is `{ 0, 0 }` while the log holds entries of other streams. */
const NEVER = "never/written";

/** The model of a log: every entry kept, in the order of the log, as a read gives it. */
export type Log = Array<Entry.Entry>;

const asPosition = Schema.decodeUnknownSync(Entry.Position);

/** What a model answers to an append: a new place, the first answer again, or a reused id. */
interface Modeled {
  readonly answer: "placed" | "resent" | "reused";
  /** The entry the answer is about: the new one, or the first one of a resend. */
  readonly entry?: Entry.Entry;
  readonly said: string;
}

/** The entry kept first under an id in a stream, or none. */
const firstUnder = (log: Log, stream: string, id: string): Entry.Entry | undefined =>
  log.find((each) => each.stream === stream && each.id === id);

/** The model's append: the plan's steps 9 and 10 on the model, with the clock as the ledger takes it (never below the last arrival). */
export const modelAppend = (
  log: Log,
  now: number,
  stream: string,
  id: string,
  entry: { readonly type: string; readonly body: Json },
): Modeled => {
  const first = firstUnder(log, stream, id);

  if (first !== undefined) {
    return first.type === entry.type &&
      JSON.stringify(first.body) === JSON.stringify(viaText(entry.body))
      ? { answer: "resent", entry: first, said: said.placed(first.revision, first.position) }
      : { answer: "reused", said: said.idReused };
  }

  const kept: Entry.Entry = {
    id: asId(id),
    stream,
    revision: asRevision(log.filter((each) => each.stream === stream).length + 1),
    position: asPosition(log.length + 1),
    arrivedAt: Math.max(now, log.at(-1)?.arrivedAt ?? 0),
    type: entry.type,
    body: viaText(entry.body),
    metadata: {},
  };

  log.push(kept);

  return { answer: "placed", entry: kept, said: said.placed(kept.revision, kept.position) };
};

/** The model's head of a stream: its newest entry's revision and position, both 0 when there is none. */
const modelHead = (
  log: Log,
  stream: string,
): { readonly revision: number; readonly position: number } => {
  const newest = log.findLast((each) => each.stream === stream);

  return { revision: newest?.revision ?? 0, position: newest?.position ?? 0 };
};

/** The model's read: a stream's entries above `after`, among the types given (every type when none is). */
const modelRead = (
  log: Log,
  stream: string,
  after: number,
  types: ReadonlyArray<string> | undefined,
): ReadonlyArray<Entry.Entry> =>
  log.filter(
    (each) =>
      each.stream === stream &&
      each.revision > after &&
      (types === undefined || types.includes(each.type)),
  );

/** One call of a step, as numbers a generator draws: what the call is, where, how its id is chosen, and what it carries. */
interface Call {
  /** 0 read, 1 get, 2 head, 3 append. */
  readonly kind: number;
  /** An index into the streams the step reaches; below 0 the stream no step writes to. */
  readonly stream: number;
  /** For an append: 0 a new id, 1 the entry of a known id sent again, 2 a known id with another body, 3 an id another stream holds. For a get: 0 a known id, 1 an id another stream holds, 2 an id nothing holds. */
  readonly mode: number;
  /** Which known entry, counting from the oldest, or from the newest below 0. */
  readonly which: number;
  readonly leaf: number;
  readonly type: number;
  readonly after: number;
  /** For a read: 0 no types, 1 one type, 2 two. */
  readonly typed: number;
}

/** What a step reached: each class the plan names, counted, so a law can fail when one was never reached. */
interface Tally {
  placed: number;
  resentInStep: number;
  resentBefore: number;
  reused: number;
  headEmpty: number;
  headHeld: number;
  getNone: number;
  getSome: number;
  readNone: number;
  readSome: number;
}

export const emptyTally = (): Tally => ({
  placed: 0,
  resentInStep: 0,
  resentBefore: 0,
  reused: 0,
  headEmpty: 0,
  headHeld: 0,
  getNone: 0,
  getSome: 0,
  readNone: 0,
  readSome: 0,
});

/** Adds what one step reached to a total. */
export const addTally = (into: Tally, from: Tally): void => {
  into.placed += from.placed;
  into.resentInStep += from.resentInStep;
  into.resentBefore += from.resentBefore;
  into.reused += from.reused;
  into.headEmpty += from.headEmpty;
  into.headHeld += from.headHeld;
  into.getNone += from.getNone;
  into.getSome += from.getSome;
  into.readNone += from.readNone;
  into.readSome += from.readSome;
};

/** What one call answered, beside what the model says it must. */
interface Seen {
  readonly label: string;
  readonly got: unknown;
  readonly expected: unknown;
}

/** What every run of `steps` draws once: the streams a step reaches, the log before, the calls, and how the clock moves between transactions. */
export const stepTexture = Arbitrary.all({
  streams: between(1, 4),
  held: Arbitrary.array(
    Arbitrary.all({ stream: between(0, 5), type: between(0, 3), leaf: between(0, 1000) }),
    {
      minLength: 0,
      maxLength: 30,
    },
  ),
  others: between(1, 5),
  calls: Arbitrary.array(
    Arbitrary.all({
      kind: between(0, 3),
      stream: between(0, 3),
      mode: between(0, 3),
      which: between(0, 99),
      leaf: between(0, 1000),
      type: between(0, 3),
      after: between(0, 40),
      typed: between(0, 2),
    }),
    { minLength: 0, maxLength: 12 },
  ),
  forward: between(1, 100_000),
  back: between(1, 100_000),
});

type StepTexture = Drawn<typeof stepTexture>;

const call = (
  kind: number,
  stream: number,
  mode: number,
  which: number,
  typed: number = 0,
): Call => ({
  kind,
  stream,
  mode,
  which,
  leaf: 7,
  type: 0,
  after: 0,
  typed,
});

/**
 * The calls every step ends with, whatever was drawn, so every class is reached in every run: a new id, the same entry sent again by its newest id and by its oldest,
 * each id with another body, an id another stream holds, and a head, a get and a read of the streams the step reaches and of the stream no step writes to.
 */
const TAIL = (streams: number): ReadonlyArray<Call> => [
  call(3, 0, 0, 0),
  call(3, 0, 1, -1),
  call(3, 0, 2, -1),
  call(3, 0, 1, 0),
  call(3, 0, 2, 0),
  call(3, 1 % streams, 3, 0),
  ...Arr.range(0, streams - 1).flatMap((stream) => [
    call(2, stream, 0, 0),
    call(1, stream, 0, 0),
    call(1, stream, 1, 0),
    call(1, stream, 2, 0),
    call(0, stream, 0, 0, 0),
    { ...call(0, stream, 0, 0, 1), after: 1 },
    call(0, stream, 0, 0, 2),
  ]),
  call(2, -1, 0, 0),
  call(1, -1, 0, 0),
  call(1, -1, 2, 0),
  call(0, -1, 0, 0),
];

/** The streams a step of this texture reaches, and the ones it does not. */
const streamsFor = (texture: StepTexture): ReadonlyArray<string> => WORLD.slice(0, texture.streams);

/** The entries a log holds before the step: on any stream of the world (loaded), or only on streams the step does not reach (empty). */
export const heldBefore = (
  texture: StepTexture,
  loaded: boolean,
): ReadonlyArray<{
  readonly stream: string;
  readonly id: string;
  readonly type: string;
  readonly body: Json;
}> => {
  const pool = streamsFor(texture);
  const outside = WORLD.filter((each) => !pool.includes(each));

  const drawn = loaded
    ? [
        // The first stream always holds an entry, so a resend of an entry kept before the step is reached.
        { stream: Arr.getUnsafe(pool, 0), type: Arr.getUnsafe(TYPES, 0), leaf: 1 },
        ...texture.held.map((each) => ({
          stream: Arr.getUnsafe(WORLD, each.stream),
          type: Arr.getUnsafe(TYPES, each.type),
          leaf: each.leaf,
        })),
      ]
    : texture.held.map((each) => ({
        stream: Arr.getUnsafe(outside, each.stream % outside.length),
        type: Arr.getUnsafe(TYPES, each.type),
        leaf: each.leaf,
      }));

  // Streams outside the step's reach hold entries in both, so an empty stream sits in a log that is not empty.
  const elsewhere = Arr.range(1, texture.others).map((at) => ({
    stream: Arr.getUnsafe(outside, at % outside.length),
    type: Arr.getUnsafe(TYPES, at % TYPES.length),
    leaf: 5000 + at,
  }));

  return [...drawn, ...elsewhere].map((each, at) => ({
    stream: each.stream,
    id: `b${at}`,
    type: each.type,
    body: { leaf: each.leaf },
  }));
};

/** Every stream of the world, for a read of what the whole log holds. */
export const ALL_STREAMS: ReadonlyArray<string> = [...WORLD, NEVER];

/**
 * Runs the step's calls on the handle and on the model together. It answers what each call gave beside what the model says, and counts what it reached.
 * It runs inside the step and only reads and appends; the laws compare afterwards, so a wrong answer never throws out of the step.
 */
export const walk = (
  tx: Ledger.Transaction,
  log: Log,
  now: number,
  texture: StepTexture,
  round: number,
  inStep: Set<string>,
): { readonly seen: ReadonlyArray<Seen>; readonly tally: Tally } => {
  const pool = streamsFor(texture);
  const seen: Array<Seen> = [];
  const tally = emptyTally();

  for (const [at, each] of [...texture.calls, ...TAIL(texture.streams)].entries()) {
    const stream = each.stream < 0 ? NEVER : Arr.getUnsafe(pool, each.stream % pool.length);
    const type = Arr.getUnsafe(TYPES, each.type);
    const label = `round ${round}, call ${at}: ${["read", "get", "head", "append"][each.kind]} of ${stream}`;

    const known = (from: ReadonlyArray<Entry.Entry>): Entry.Entry | undefined =>
      from.length === 0
        ? undefined
        : from[((each.which % from.length) + from.length) % from.length];

    const here = known(log.filter((entry) => entry.stream === stream));
    const elsewhere = known(log.filter((entry) => entry.stream !== stream));

    if (each.kind === 0) {
      const after = each.after % (log.filter((entry) => entry.stream === stream).length + 2);
      const second = Arr.getUnsafe(TYPES, (each.type + 1) % TYPES.length);

      const typeLists: ReadonlyArray<Arr.NonEmptyReadonlyArray<string> | undefined> = [
        undefined,
        [type],
        [type, second],
      ];

      const types = typeLists[each.typed];

      const expected = modelRead(log, stream, after, types);

      seen.push({
        label,
        got: walked(tx, stream, asRevision(after), types === undefined ? undefined : { types }),
        expected,
      });

      if (expected.length === 0) {
        tally.readNone += 1;
      } else {
        tally.readSome += 1;
      }
    }

    if (each.kind === 1) {
      const id = [here?.id, elsewhere?.id, "no.such.id"][each.mode % 3] ?? "no.such.id";
      const expected = firstUnder(log, stream, id);

      seen.push({
        label: `${label} under ${id}`,
        got: Option.getOrUndefined(tx.get(stream, asId(id))),
        expected,
      });

      if (expected === undefined) {
        tally.getNone += 1;
      } else {
        tally.getSome += 1;
      }
    }

    if (each.kind === 2) {
      const expected = modelHead(log, stream);
      const got = tx.head(stream);

      seen.push({ label, got: { ...got }, expected });

      if (expected.revision === 0) {
        tally.headEmpty += 1;
      } else {
        tally.headHeld += 1;
      }
    }

    if (each.kind === 3) {
      const target =
        each.mode === 1 || each.mode === 2 ? here : each.mode === 3 ? elsewhere : undefined;

      const sent =
        target === undefined
          ? { id: `r${round}n${at}`, entry: { type, body: { leaf: each.leaf } } }
          : {
              id: target.id,
              entry: {
                type: target.type,
                body: each.mode === 2 ? { other: each.leaf } : target.body,
              },
            };

      const key = `${stream}|${sent.id}`;
      const first = firstUnder(log, stream, sent.id);
      const modeled = modelAppend(log, now, stream, sent.id, sent.entry);
      const result = tx.append(stream, asId(sent.id), sent.entry);

      seen.push({
        label: `${label} under ${sent.id}`,
        got: Result.isSuccess(result)
          ? said.placed(result.success.revision, result.success.position)
          : answered(Exit.fail(result.failure)),
        expected: modeled.said,
      });

      if (modeled.answer === "placed") {
        inStep.add(key);
        tally.placed += 1;
      } else if (modeled.answer === "reused") {
        tally.reused += 1;
      } else if (first !== undefined && inStep.has(key)) {
        tally.resentInStep += 1;
      } else {
        tally.resentBefore += 1;
      }
    }
  }

  return { seen, tally };
};

// ---- abandoned steps: the plan's class (d), a step that appends and then throws

/** What the abandon law draws once: how many entries the log holds and the step appends, a word, a leaf, a JSON value and the nine errors' fields. */
export const abandonTexture = Arbitrary.all({
  held: between(1, 6),
  appended: between(1, 8),
  word: textBetween(NAME_CHARS, 1, 20),
  leaf: between(0, 1000),
  json: Arbitrary.schema(Schema.Json),
  errors: errorTexture,
});

/** One way a step gives up: what it throws, or the refused append of its own whose failure it throws. */
interface Abandon {
  readonly id: string;
  /** What the step throws, when it throws a value it made. */
  readonly thrown?: unknown;
  /** The refused append whose failure the step throws, when it throws that. */
  readonly own?: "an id reused" | "a bad stream";
  /** Whether the transaction must fail with the thrown value, as a refusal, or die holding it. */
  readonly refusal: boolean;
}

/** The ways of (d): one for each kind of thing thrown. */
export const abandons = (texture: Drawn<typeof abandonTexture>): ReadonlyArray<Abandon> => [
  { id: "an Error", thrown: new Error(texture.word), refusal: false },
  { id: "a text", thrown: texture.word, refusal: false },
  { id: "undefined", thrown: undefined, refusal: false },
  { id: "a plain object", thrown: { drawn: texture.json }, refusal: false },
  ...eachError(texture.errors)
    .slice(0, REFUSAL_TAGS.length)
    .map((made): Abandon => ({ id: `a ${made.error._tag}`, thrown: made.error, refusal: true })),
  { id: "the failure of its own refused append, an id reused", own: "an id reused", refusal: true },
  { id: "the failure of its own refused append, a bad stream", own: "a bad stream", refusal: true },
];

// ---- twins: the plan's class (e), the same appends inside a transaction and outside it

/** What the twin law draws once: the draws of the shape, size and history laws. */
export const twinTexture = Arbitrary.all({
  shape: shapeTexture,
  size: sizeTexture,
  history: historyTexture,
});

/** One append of a twin law, as a caller from JavaScript may write it. */
export interface Op {
  readonly id: string;
  readonly stream: unknown;
  readonly entryId: unknown;
  readonly entry: unknown;
}

const TWIN_STREAM = "ci/requests";

const TWIN_OTHER = "ci/results";

/** Every shape of (e) to (j) and (c), but the options', since an append inside a transaction takes none, each between two appends that are right. */
export const twinShapes = (texture: Drawn<typeof twinTexture>): ReadonlyArray<Op> => {
  const good = (at: number): Op => ({
    id: `a good append, ${at}`,
    stream: "s",
    entryId: `ok${at}`,
    entry: { type: "T", body: { at } },
  });

  const refused = shapes(texture.shape)
    .filter((shape) => shape.part !== "expectedRevision")
    .map((shape): Op => ({
      id: shape.id,
      stream: shape.stream,
      entryId: shape.entryId,
      entry: shape.entry,
    }));

  return [good(0), ...refused.flatMap((op, at) => [op, good(at + 1)])];
};

/** The three sizes of (k), each alone: one under the limit, at it and one over, with the limit they run under. */
export const twinSizes = (
  texture: Drawn<typeof twinTexture>,
): ReadonlyArray<{ readonly id: string; readonly limit: number; readonly op: Op }> =>
  sized(texture.size).map((each) => ({
    id: each.id,
    limit: each.limit,
    op: { id: each.id, stream: each.stream, entryId: each.entryId, entry: each.entry },
  }));

/**
 * The histories of (l) to (p): `before` is an entry and other appends, and `cases` is each way the first entry can be sent again or reused: its body again, a
 * JSON-equal body, with other metadata, another body, another type, and its id on another stream.
 */
export const twinHistory = (
  texture: Drawn<typeof twinTexture>,
): { readonly before: ReadonlyArray<Op>; readonly cases: ReadonlyArray<Op> } => {
  const body = reusable(texture.history.json, texture.history.leaf);
  const elsewhere = reusable(texture.history.json, texture.history.leaf + 1);

  const op = (id: string, stream: string, entryId: string, entry: Written): Op => ({
    id,
    stream,
    entryId,
    entry,
  });

  const before = [
    op("the first entry", TWIN_STREAM, "r1", {
      type: "Requested",
      body,
      metadata: { first: true },
    }),
    ...noiseMoves(texture.history, TWIN_STREAM, TWIN_OTHER).map((move) =>
      op(`noise ${move.id}`, move.stream, move.id, { type: move.type, body: move.body }),
    ),
  ];

  const resends: ReadonlyArray<Sample<Json>> = [
    { id: "the same body", value: body },
    ...equalVariants(body),
  ];

  const cases = [
    ...resends.map((resend) =>
      op(`a resend, ${resend.id}`, TWIN_STREAM, "r1", {
        type: "Requested",
        body: resend.value,
        metadata: { resent: resend.id },
      }),
    ),
    op("an id reused, one leaf changed", TWIN_STREAM, "r1", { type: "Requested", body: elsewhere }),
    op("an id reused, another type", TWIN_STREAM, "r1", { type: "Done", body }),
    op("an id reused, another type and body", TWIN_STREAM, "r1", { type: "Done", body: elsewhere }),
    op("the id on another stream", TWIN_OTHER, "r1", { type: "Requested", body }),
    op("the id on another stream, sent again", TWIN_OTHER, "r1", { type: "Requested", body }),
  ];

  return { before, cases };
};

// ---- late handles and steps that are not synchronous: the plan's classes (f) and (g)

/** What the late law draws once: a leaf and how many entries the step appends before it gives up. */
export const lateTexture = Arbitrary.all({
  leaf: between(0, 1000),
  appended: between(1, 4),
  word: textBetween(NAME_CHARS, 1, 20),
});

/** The four calls of a handle, as a law may call each one late. */
export const LATE_CALLS = ["read", "get", "head", "append"] as const;

// ---- guards: the plan's class (h), a read's own guards inside a step

/** What the guard law draws once: the shape classes whose stream and id a call is made with, and a leaf. */
export const guardTexture = Arbitrary.all({ shape: shapeTexture, leaf: between(0, 1000) });

/** Every `types` a read refuses: the empty list, and the classes of (v). */
export const REFUSED_TYPES: ReadonlyArray<readonly [string, unknown]> = [
  ["an empty list", []],
  ...BAD_TYPES.map((value, at): readonly [string, unknown] => [`a bad list ${at}`, value]),
  ["a list with a number among the names", ["Requested", 5]],
];

const springTrap = (): never => {
  throw new Error("a trap of the proxy was sprung");
};

/** A value past the types whose every look throws: reading a key, asking for one, listing them or its prototype. Only `typeof` reads it without a throw. */
export const sprung: unknown = new Proxy(
  {},
  {
    get: springTrap,
    has: springTrap,
    ownKeys: springTrap,
    getPrototypeOf: springTrap,
    getOwnPropertyDescriptor: springTrap,
  },
);

/** The stream names and the ids a call is told of past the types, and each class's name: one for each class the append's checks refuse. */
export const refusedCalls = (
  texture: Drawn<typeof guardTexture>,
): {
  readonly streams: ReadonlyArray<Sample<unknown>>;
  readonly ids: ReadonlyArray<Sample<unknown>>;
} => ({
  streams: [
    ...refusedStreams(texture.shape),
    { id: "(e) a stream whose every read throws", value: sprung },
  ],
  ids: [
    ...shapes(texture.shape)
      .filter((shape) => shape.part === "id")
      .map((shape) => ({ id: shape.id, value: shape.entryId })),
    { id: "an id whose every read throws", value: sprung },
  ],
});

// ---- outcomes: the plan's class (n), transactions that keep none, one and many, and end three ways

/** What the outcome law draws once: how many entries the many-entry steps keep, a word and a leaf, and the nine errors' fields. */
export const outcomeTexture = Arbitrary.all({
  many: between(2, 6),
  word: textBetween(NAME_CHARS, 1, 20),
  leaf: between(0, 1000),
  errors: errorTexture,
});

/** How a step ends: it returns, it throws a refusal, or it throws an `Error`. */
interface Ending {
  readonly id: string;
  readonly refusal?: Errors.Refusal;
  readonly error?: Error;
}

/** The endings of (n): a return, each of the five refusals thrown, and an `Error` thrown. */
export const endings = (texture: Drawn<typeof outcomeTexture>): ReadonlyArray<Ending> => [
  { id: "returns" },
  ...eachError(texture.errors)
    .slice(0, REFUSAL_TAGS.length)
    .flatMap((made): ReadonlyArray<Ending> =>
      Schema.is(Errors.Refusal)(made.error)
        ? [{ id: `throws ${made.error._tag}`, refusal: made.error }]
        : [],
    ),
  { id: "throws an Error", error: new Error(texture.word) },
];

// ---- secrets: the plan's (y), a secret inside a transaction, in each way a step can go

/** What one transaction flow is: the setting of the ledger it runs on, and what its answer is. */
interface TxFlow {
  readonly id: string;
  readonly limit: number;
  readonly answer: string;
  readonly run: (
    ledger: Service,
  ) => Effect.Effect<Exit.Exit<unknown, Errors.Refusal | Errors.Failure>>;
}

/** Flows of (y) inside a transaction: a secret in the body and a slot of an entry that is kept, resent, refused as `IdReused`, `TooBig` and `BadEntry`, and each refusal thrown. */
export const txFlows = (texture: SecretTexture): ReadonlyArray<TxFlow> => {
  const secret = secretText(texture);
  const entry = secretEntry(secret);
  const bytes = countBytes(FLOW_STREAM, "f1", entry.type, entry.body, entry.metadata);
  const reusedEntry = { ...entry, body: { note: secret, other: secret } };
  const brokenEntry = { ...entry, metadata: { slot: secret, broken: 1n } };
  const id = asId("f1");

  /** An append of a step, as written past the types, so a part the types refuse can be sent. */
  const sendIn = (tx: Ledger.Transaction, sent: Written) => {
    const result: Result.Result<Entry.Placed, Errors.BadEntry | Errors.TooBig | Errors.IdReused> =
      Reflect.apply(tx.append, tx, [FLOW_STREAM, id, sent]);

    return result;
  };

  /** A step that gives up with the failure of an append of its own. */
  const giving = (tx: Ledger.Transaction, sent: Written) => {
    tx.append(FLOW_STREAM, id, entry);
    const result = sendIn(tx, sent);

    if (Result.isFailure(result)) {
      throw result.failure;
    }

    return result;
  };

  const run = (step: (tx: Ledger.Transaction) => object) => (ledger: Service) =>
    Effect.exit(ledger.transaction(step));

  return [
    { id: "kept", limit: 2_000_000, answer: "ok", run: run((tx) => sendIn(tx, entry)) },
    {
      id: "resent",
      limit: 2_000_000,
      answer: "ok",
      run: run((tx) => [
        sendIn(tx, entry),
        sendIn(tx, { ...entry, metadata: { slot: secret, again: secret } }),
      ]),
    },
    {
      id: "refused as IdReused",
      limit: 2_000_000,
      answer: "ok",
      run: run((tx) => [sendIn(tx, entry), sendIn(tx, reusedEntry)]),
    },
    {
      id: "refused as TooBig",
      limit: bytes - 1,
      answer: "ok",
      run: run((tx) => sendIn(tx, entry)),
    },
    {
      id: "refused as BadEntry for its metadata",
      limit: 2_000_000,
      answer: "ok",
      run: run((tx) => sendIn(tx, brokenEntry)),
    },
    {
      id: "thrown as IdReused",
      limit: 2_000_000,
      answer: "IdReused",
      run: run((tx) => giving(tx, reusedEntry)),
    },
    {
      id: "thrown as TooBig",
      limit: bytes - 1,
      answer: "TooBig",
      run: run((tx) => giving(tx, entry)),
    },
    {
      id: "thrown as BadEntry for its metadata",
      limit: 2_000_000,
      answer: "BadEntry",
      run: run((tx) => giving(tx, brokenEntry)),
    },
  ];
};

// ---- the steps the transaction laws hand the ledger: plain functions, made here so a `throw` is never written inside an Effect

/** What a call made past the types gave: whether it threw, and the value it answered or the value it threw. */
export interface Outcome {
  readonly threw: boolean;
  readonly value: unknown;
}

/** A call made as a caller from JavaScript may make it: what it answered, or what it threw. */
export const attempt = <A>(call: () => A): Outcome => {
  const result = Result.try({ try: call, catch: (error) => error });

  return Result.isFailure(result)
    ? { threw: true, value: result.failure }
    : { threw: false, value: result.success };
};

/** An entry as a step writes it past the types: its parts may be any value. */
interface Written {
  readonly type: string;
  readonly body: unknown;
  readonly metadata?: unknown;
}

/** What a step does at its end, for the laws that need it only to end: it returns, throws an `Error`, or throws a refusal. */
export const ENDS = ["returns", "throws an Error", "throws a refusal"] as const;

export type End = (typeof ENDS)[number];

/** The step of (d): it appends, then gives up the way `way` says. `own` keeps the refusal of an append of its own that the step threw. */
export const abandonStep =
  (
    way: Abandon,
    texture: Drawn<typeof abandonTexture>,
    own: Array<Errors.Refusal>,
    first: string,
    second: string,
  ) =>
  (tx: Ledger.Transaction): never => {
    for (let at = 0; at < texture.appended; at += 1) {
      tx.append(at % 2 === 0 ? first : second, asId(`t${at}`), { type: "T", body: { at } });
    }

    // The failure of an append of its own: an id kept before the step, sent with another body, or a stream no append takes.
    if (way.own === "an id reused") {
      const refused = tx.append(first, asId("h0"), { type: "T", body: { other: texture.leaf } });

      if (Result.isFailure(refused)) {
        own.push(refused.failure);
        throw refused.failure;
      }
    }

    if (way.own === "a bad stream") {
      const refused = tx.append("", asId("x"), { type: "T", body: {} });

      if (Result.isFailure(refused)) {
        own.push(refused.failure);
        throw refused.failure;
      }
    }

    throw way.thrown;
  };

/** The step of (f): it keeps its handle, appends, and ends the way `end` says. */
export const endStep =
  (
    end: End,
    texture: Drawn<typeof lateTexture>,
    stream: string,
    handles: Array<Ledger.Transaction>,
  ) =>
  (tx: Ledger.Transaction): number => {
    handles.push(tx);

    for (let at = 0; at < texture.appended; at += 1) {
      tx.append(stream, asId(`t${at}`), { type: "T", body: { at } });
    }

    if (end === "throws an Error") {
      throw new Error(texture.word);
    }

    if (end === "throws a refusal") {
      throw new Errors.IdReused({});
    }

    return texture.leaf;
  };

/**
 * The step of (g) that is async: it appends, awaits, and appends again after its handle has closed. The late append is not caught, so the step's own promise rejects with
 * what it threw, and only a handler the ledger gave it keeps that rejection from going unhandled. `later` gets what the late append threw. The promise in `done` settles
 * once the late append was made, for the law to wait on, and never rejects.
 */
export const asyncStep =
  (
    texture: Drawn<typeof lateTexture>,
    stream: string,
    later: Array<Outcome>,
    done: Array<PromiseLike<void>>,
  ) =>
  (tx: Ledger.Transaction): Promise<number> => {
    for (let at = 0; at < texture.appended; at += 1) {
      tx.append(stream, asId(`t${at}`), { type: "T", body: { at } });
    }

    let release = (): void => {};

    done.push(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );

    const answer = (async () => {
      await Promise.resolve();

      try {
        // The handle is closed by now, so this call throws: the throw is kept and then let go, so this promise rejects.
        tx.append(stream, asId("after-await"), { type: "T", body: {} });
        later.push({ threw: false, value: undefined });
      } catch (cause) {
        later.push({ threw: true, value: cause });
        throw cause;
      } finally {
        release();
      }

      return texture.leaf;
    })();

    return answer;
  };

/**
 * The step of (g) whose answer is a thenable that throws when its `then` is called: it appends, then answers an object that is no Promise but has a `then`, as a step
 * written past the types could. The ledger must still die saying a step is synchronous, and not with what `then` threw.
 */
export const throwingThenStep =
  (texture: Drawn<typeof lateTexture>, stream: string) =>
  (tx: Ledger.Transaction): PromiseLike<number> => {
    for (let at = 0; at < texture.appended; at += 1) {
      tx.append(stream, asId(`t${at}`), { type: "T", body: { at } });
    }

    return {
      // oxlint-disable-next-line unicorn/no-thenable -- edge: the law hands the ledger a thenable on purpose, the one a step written past the types could answer.
      then: () => {
        throw new Error(texture.word);
      },
    };
  };

/**
 * The step of (g) whose answer has a `then` that throws when it is read: it appends, then answers an object whose `then` is a getter that throws, as a step written past
 * the types could. Only looking for a `then` throws here, so the ledger must look inside the same guard as it calls one.
 */
export const getterThenStep =
  (texture: Drawn<typeof lateTexture>, stream: string) =>
  (tx: Ledger.Transaction): unknown => {
    for (let at = 0; at < texture.appended; at += 1) {
      tx.append(stream, asId(`t${at}`), { type: "T", body: { at } });
    }

    // oxlint-disable-next-line unicorn/no-thenable -- edge: the law hands the ledger a thenable on purpose, one whose `then` throws when it is read.
    return Object.defineProperty({}, "then", {
      enumerable: true,
      get: () => {
        throw new Error(texture.word);
      },
    });
  };

/** One turn of the event loop: Node reports a rejection no one handled only after the microtasks of a turn have run, so a law waits this long to hear one. */
const nextTurn: Effect.Effect<void> = Effect.callback<void>((resume) => {
  const timer = setImmediate(() => resume(Effect.void));

  return Effect.sync(() => clearImmediate(timer));
});

/**
 * Runs `effect` and one turn of the event loop after it, and gives what it answered with how many rejections the process reported as unhandled meanwhile. The listener
 * is on the process only for that time.
 */
export const unhandledDuring = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<{ readonly answer: A; readonly unhandled: number }, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const heard = { count: 0 };

      const listener = (): void => {
        heard.count += 1;
      };

      process.on("unhandledRejection", listener);

      return { heard, listener };
    }),
    ({ heard }) =>
      effect.pipe(
        Effect.tap(() => nextTurn),
        Effect.map((answer) => ({ answer, unhandled: heard.count })),
      ),
    ({ listener }) => Effect.sync(() => process.off("unhandledRejection", listener)),
  );

/** The step of (g) that answers an Effect: the append is inside it, and nothing runs it. */
export const effectStep =
  (stream: string) =>
  (tx: Ledger.Transaction): Effect.Effect<unknown> =>
    Effect.sync(() => tx.append(stream, asId("effect"), { type: "T", body: {} }));

/** The step of (n): it keeps `keeps` new entries, sends one entry again and refuses two, then ends as `ending` says. */
export const outcomeStep =
  (
    keeps: number,
    ending: Ending,
    at: number,
    texture: Drawn<typeof outcomeTexture>,
    stream: string,
  ) =>
  (tx: Ledger.Transaction): number => {
    for (let each = 0; each < keeps; each += 1) {
      tx.append(stream, asId(`n${at}-${each}`), { type: "T", body: {} });
    }

    // A resend and two refused appends among them keep nothing and count none.
    tx.append(stream, asId("known"), { type: "T", body: { leaf: texture.leaf } });
    tx.append(stream, asId("known"), { type: "T", body: { other: texture.leaf } });
    Reflect.apply(tx.append, tx, ["", asId("bad"), { type: "T", body: {} }]);

    if (ending.refusal !== undefined) {
      throw ending.refusal;
    }

    if (ending.error !== undefined) {
      throw ending.error;
    }

    return keeps;
  };

// ---- a step that calls the ledger: the plain calls of the same ledger, made while a step runs

/** What the re-entry law draws once: how many entries the stream holds, and how many the step appends before and after it calls the ledger. */
export const reentryTexture = Arbitrary.all({
  held: between(0, 3),
  before: between(0, 3),
  after: between(0, 3),
  leaf: between(0, 1000),
});

/** The two calls of the ledger a step may try to make while it runs. */
export const REENTRIES = ["append", "transaction"] as const;

type Reentry = (typeof REENTRIES)[number];

/** How a step makes the call: it runs it to an exit and reads the exit, or it runs it so a failure throws, and lets that throw through. */
export const REENTRY_WAYS = ["reads the exit", "lets it throw"] as const;

type ReentryWay = (typeof REENTRY_WAYS)[number];

/**
 * The step of the re-entry law: it appends `before` entries, calls the same ledger the way `way` says, keeps what that call gave in `inner`, appends `after` entries
 * and returns. The inner call goes to `inner` as a plain run of the Effect, as code inside a step could make it.
 */
export const reentryStep =
  (
    ledger: Service,
    call: Reentry,
    way: ReentryWay,
    texture: Drawn<typeof reentryTexture>,
    stream: string,
    inner: Array<Outcome>,
  ) =>
  (tx: Ledger.Transaction): number => {
    for (let at = 0; at < texture.before; at += 1) {
      tx.append(stream, asId(`b${at}`), { type: "T", body: { at } });
    }

    const made: Effect.Effect<unknown, unknown> =
      call === "append"
        ? ledger.append(stream, asId("inner"), { type: "T", body: { leaf: texture.leaf } })
        : ledger.transaction((nested) =>
            nested.append(stream, asId("inner"), { type: "T", body: {} }),
          );

    if (way === "reads the exit") {
      inner.push({ threw: false, value: Effect.runSyncExit(made) });
    } else {
      const thrown = attempt(() => Effect.runSync(made));

      inner.push(thrown);

      if (thrown.threw) {
        throw thrown.value;
      }
    }

    for (let at = 0; at < texture.after; at += 1) {
      tx.append(stream, asId(`a${at}`), { type: "T", body: { at } });
    }

    return texture.leaf;
  };

// ---- stamps (ticket 2084): the four test middlewares, and the plan's classes (a) to (i) and (y)

/** Who asked, as a route provides it around its handler: what `Who` reads. */
export class Caller extends Context.Service<Caller, { readonly name: string }>()(
  "@kalfa/ledger/test/Caller",
) {}

/** A stamp of the slot `left`. */
export class Left extends LedgerMiddleware.Service<Left>()("@kalfa/ledger/test/Left", {
  slot: "left",
}) {}

/** A stamp of the slot `right`. */
export class Right extends LedgerMiddleware.Service<Right>()("@kalfa/ledger/test/Right", {
  slot: "right",
}) {}

/** A second stamp of the slot `left`: the wrong build of (h). */
export class LeftAgain extends LedgerMiddleware.Service<LeftAgain>()(
  "@kalfa/ledger/test/LeftAgain",
  {
    slot: "left",
  },
) {}

/** A trace-shaped stamp: the caller's trace id, span id and sampled flag, or none with no span. */
export class Trace extends LedgerMiddleware.Service<Trace>()("@kalfa/ledger/test/Trace", {
  slot: "trace",
}) {}

/** A stamp that needs a service: who asked, from `Caller`. */
export class Who extends LedgerMiddleware.Service<Who, { requires: Caller }>()(
  "@kalfa/ledger/test/Who",
  {
    slot: "who",
  },
) {}

/** What a span says of itself in the trace slot: a type, not an interface, so it is JSON as a slot's value must be. */
export type Traced = {
  readonly traceId: string;
  readonly spanId: string;
  readonly sampled: boolean;
};

/** A span as the trace slot holds it. */
export const traced = (span: Tracer.AnySpan): Traced => ({
  traceId: span.traceId,
  spanId: span.spanId,
  sampled: span.sampled,
});

/** Trace's layer: it reads the caller's span once per call. */
export const traceLayer: Layer.Layer<Trace> = LedgerMiddleware.layer(
  Trace,
  Effect.map(Effect.option(Effect.currentSpan), (span) => () => Option.map(span, traced)),
);

/** Who's layer: it reads the caller's `Caller` once per call, and needs one. */
export const whoLayer: Layer.Layer<Who, never, Caller> = LedgerMiddleware.layer(
  Who,
  Effect.map(Effect.service(Caller), (caller) => () => Option.some(caller.name)),
);

/** A `Caller` of this name, as an app gives a default at the top. */
export const callerLayer = (name: string): Layer.Layer<Caller> =>
  Layer.succeed(Caller, Caller.of({ name }));

/**
 * What a scripted stamp answers: the same JSON on every call, none, the call's number from 1 (a new value each call), what the entry stamped so far holds under
 * another slot, a fill that dies, or a per-entry function that throws on its `at`-th entry.
 */
export type Script =
  | { readonly kind: "json"; readonly value: Json }
  | { readonly kind: "none" }
  | { readonly kind: "counter" }
  | { readonly kind: "echo"; readonly of: string }
  | { readonly kind: "dies" }
  | { readonly kind: "throws"; readonly at: number };

/** What a scripted stamp did: how many times its fill ran, and how many entries its per-entry function was handed. */
interface Played {
  fills: number;
  entries: number;
}

export const played = (): Played => ({ fills: 0, entries: 0 });

/** The value a script answers on its `call`-th fill for an entry whose metadata, stamped so far, is `metadata`: the oracle a read is held to. */
const scriptValue = (script: Script, call: number, metadata: Metadata): Option.Option<Json> => {
  if (script.kind === "json") {
    return Option.some(script.value);
  }

  if (script.kind === "counter") {
    return Option.some(call);
  }

  if (script.kind === "echo") {
    return Object.hasOwn(metadata, script.of)
      ? Option.fromUndefinedOr(metadata[script.of])
      : Option.none();
  }

  return Option.none();
};

/** A tag's layer that answers as `script` says, and counts in `seen` what it did. */
export const scripted = <Self, Name extends string, Slot extends string>(
  tag: LedgerMiddleware.ServiceClass<Self, Name, Slot, never>,
  script: Script,
  seen: Played,
): Layer.Layer<Self> =>
  LedgerMiddleware.layer(
    tag,
    Effect.suspend(() => {
      seen.fills += 1;
      const call = seen.fills;

      if (script.kind === "dies") {
        return Effect.die(new Error(`the fill of ${tag.slot} died`));
      }

      return Effect.succeed((entry: Entry.NewEntry) => {
        seen.entries += 1;

        if (script.kind === "throws" && seen.entries === script.at) {
          throw new Error(`the stamp of ${tag.slot} threw`);
        }

        return scriptValue(script, call, entry.metadata ?? {});
      });
    }),
  );

/** What the stamp laws draw once: bodies, streams, a run of appends, the writer's metadata of each, and the JSON the stamps and a forger answer. */
export const stampedTexture = Arbitrary.all({
  body: bodyTexture,
  streams: between(1, 4),
  moves: Arbitrary.array(
    Arbitrary.all({
      stream: between(0, 3),
      body: between(0, BODY_CLASSES.length - 1),
      writer: between(0, 99),
    }),
    { minLength: 1, maxLength: 20 },
  ),
  left: Arbitrary.schema(Schema.Json),
  right: Arbitrary.schema(Schema.Json),
  forged: Arbitrary.schema(Schema.Json),
});

type StampedTexture = Drawn<typeof stampedTexture>;

/** The writer's metadata of (a): left out, `{}`, slice 2's slots, and a writer that sends a value under a stamp's slot (a forgery). */
export const writerMetadata = (
  texture: StampedTexture,
): ReadonlyArray<Sample<Metadata | undefined>> => [
  { id: "left out", value: undefined },
  { id: "the empty record", value: {} },
  ...slots(texture.body).map((each) => ({ id: `slots: ${each.id}`, value: each.value })),
  { id: "a forged left", value: { left: texture.forged } },
  { id: "a forged right", value: { right: texture.forged } },
  {
    id: "both forged, beside another slot",
    value: { left: texture.forged, chat: texture.body.json, right: null },
  },
];

/** One append of (a): where, under what id, the entry, and the class of its writer's metadata. */
interface StampedMove {
  readonly stream: string;
  readonly id: string;
  readonly entry: SentEntry;
  readonly writer: string;
}

/** The appends of (a): one for each class of writer's metadata first, so every class is reached in every run, then the drawn ones. */
export const stampedMoves = (texture: StampedTexture): ReadonlyArray<StampedMove> => {
  const kinds = writerMetadata(texture);
  const drawn = bodies(texture.body);
  const pool = STREAMS.slice(0, texture.streams);

  const opening = kinds.map((_, at) => ({ stream: at, body: at, writer: at }));

  return [...opening, ...texture.moves].map((move, at): StampedMove => {
    const kind = Arr.getUnsafe(kinds, move.writer % kinds.length);
    const type = Arr.getUnsafe(TYPES, at % TYPES.length);
    const body = Arr.getUnsafe(drawn, move.body % drawn.length).value;

    return {
      stream: Arr.getUnsafe(pool, move.stream % pool.length),
      id: `m${at}`,
      entry: kind.value === undefined ? { type, body } : { type, body, metadata: kind.value },
      writer: kind.id,
    };
  });
};

/** The values of (b): what `Left` and `Right` answer, each class for each tag, and `Right` reading `Left`'s slot as stamped so far. */
export const scriptPairs = (
  texture: StampedTexture,
): ReadonlyArray<{ readonly id: string; readonly left: Script; readonly right: Script }> => [
  {
    id: "left any JSON, right none",
    left: { kind: "json", value: texture.left },
    right: { kind: "none" },
  },
  {
    id: "left none, right a new value each call",
    left: { kind: "none" },
    right: { kind: "counter" },
  },
  {
    id: "left a new value each call, right any JSON",
    left: { kind: "counter" },
    right: { kind: "json", value: texture.right },
  },
  {
    id: "right reads left's slot as stamped so far",
    left: { kind: "json", value: texture.left },
    right: { kind: "echo", of: "left" },
  },
  {
    id: "left none, and right reads it",
    left: { kind: "none" },
    right: { kind: "echo", of: "left" },
  },
];

/** Metadata with `slot` set to the value, or without `slot` when it is none, as a stamp leaves it. */
const slotted = (metadata: Metadata, slot: string, value: Option.Option<Json>): Metadata =>
  Object.fromEntries([
    ...Object.entries(metadata).filter(([key]) => key !== slot),
    ...Option.match(value, {
      onNone: () => [],
      onSome: (each): ReadonlyArray<[string, Json]> => [[slot, each]],
    }),
  ]);

/**
 * The metadata an entry must be read back with after `wrap(Left, Right)` on the `call`-th call: the writer's slots as JSON writes them, less `left` and `right`,
 * then `left` as `Left` answered and `right` as `Right` answered for the entry stamped so far. The test's own oracle, written with no code of the ledger.
 */
export const stampedMetadata = (
  writer: Metadata | undefined,
  left: Script,
  right: Script,
  call: number,
): Metadata => {
  const kept = viaRecord(writer ?? {});
  const withLeft = slotted(kept, "left", scriptValue(left, call, kept));

  return viaRecord(slotted(withLeft, "right", scriptValue(right, call, withLeft)));
};

/** The metadata `stamp(Left)` makes of a writer's, on its one fill: the writer's slots as JSON writes them, with `left` as `Left` answered. Nothing else changes. */
export const leftStamped = (writer: Metadata | undefined, left: Script): Metadata => {
  const kept = viaRecord(writer ?? {});

  return viaRecord(slotted(kept, "left", scriptValue(left, 1, kept)));
};

/** A class whose instance holds a forged `left`: no plain record, so step 6 refuses it. */
class ForgedSlots {
  readonly left: Json;
  readonly other = 1;

  constructor(left: Json) {
    this.left = left;
  }
}

/** The traps of a metadata Proxy, each of which throws in one class of (f). */
const METADATA_TRAPS = [
  "ownKeys",
  "get",
  "getOwnPropertyDescriptor",
  "getPrototypeOf",
  "has",
] as const;

/**
 * The metadata-level classes of (f), made new on each call since some count their reads: a class instance and a `Date` and a `Map` holding a forged `left`, a
 * Proxy with each trap throwing, a slot getter that throws on its nth read, a slot that is a BigInt on its first reads and a forged text after, and an entry
 * whose metadata is `undefined` and whose `type` throws, or turns, on its second read.
 */
export const metadataShapes = (forged: Json, word: string): ReadonlyArray<Sample<unknown>> => {
  const throwing = (): never => {
    throw new Error("probe");
  };

  const date = Object.assign(new Date(0), { left: forged });
  const map = new Map([["left", forged]]);

  const throwsAt = (nth: number) => {
    const reads = { count: 0 };

    return Object.defineProperty({ note: word }, "left", {
      enumerable: true,
      get: () => {
        reads.count += 1;

        return reads.count === nth ? throwing() : word;
      },
    });
  };

  const typeOnce = (later: () => string) => {
    const reads = { count: 0 };

    return Object.defineProperty({ body: {}, metadata: undefined }, "type", {
      enumerable: true,
      get: () => {
        reads.count += 1;

        return reads.count === 1 ? "T" : later();
      },
    });
  };

  return [
    {
      id: "a class instance holding a forged left",
      value: { type: "T", body: {}, metadata: new ForgedSlots(forged) },
    },
    { id: "a Date holding a forged left", value: { type: "T", body: {}, metadata: date } },
    { id: "a Map holding a forged left", value: { type: "T", body: {}, metadata: map } },
    ...METADATA_TRAPS.map((trap) => ({
      id: `a Proxy whose ${trap} throws`,
      value: {
        type: "T",
        body: {},
        metadata: new Proxy({ a: 1, left: forged }, { [trap]: throwing }),
      },
    })),
    ...[1, 2, 3, 4].map((nth) => ({
      id: `a slot getter that throws on read ${nth}`,
      value: { type: "T", body: {}, metadata: throwsAt(nth) },
    })),
    {
      id: "a slot that is a BigInt on its first two reads and a forged text after",
      value: { type: "T", body: {}, metadata: getting("left", turning(2, 1n, `forged-${word}`)) },
    },
    {
      id: "metadata undefined, and a type that throws on its second read",
      value: typeOnce(throwing),
    },
    {
      id: "metadata undefined, and a type that turns on its second read",
      value: typeOnce(() => `other-${word}`),
    },
  ];
};

/** What the context law draws once: the name the app gives at the top, and the one a route provides around a call. */
export const contextTexture = Arbitrary.all({
  top: textBetween(NAME_CHARS, 1, 20),
  route: textBetween(NAME_CHARS, 1, 20),
  appended: between(1, 4),
});

/** What the trace law draws once: how many calls, how deep each one's spans go, and whether each level is sampled. */
export const traceTexture = Arbitrary.all({
  calls: Arbitrary.array(
    Arbitrary.all({
      depth: between(1, 3),
      sampled: Arbitrary.array(between(0, 1), { minLength: 3, maxLength: 3 }),
    }),
    { minLength: 1, maxLength: 5 },
  ),
  appended: between(1, 4),
});

/** One flow of (y): the setting of the ledger it runs on, the answer it gives, and the run, with the secret as `Left`'s value. */
interface StampFlow {
  readonly id: string;
  readonly limit: number;
  readonly answer: string;
  readonly run: (ledger: Service) => Effect.Effect<Exit.Exit<unknown, unknown>>;
}

const STAMP_STREAM = "log/stamped";

/** The secret a flow stamps into `left`. */
export const stampSecret = secretText;

/** Flows of (y): a secret in `Left`'s slot of an append that is kept, resent, refused as `IdReused`, as `TooBig` and as `BadEntry` for its body, and inside a transaction that keeps and one that throws. */
export const stampFlows = (texture: SecretTexture): ReadonlyArray<StampFlow> => {
  const secret = secretText(texture);
  const entry = { type: "Stamped", body: { note: "plain" } };
  const bytes = countBytes(STAMP_STREAM, "f1", entry.type, entry.body, { left: secret });

  const first = (ledger: Service) => send(ledger, STAMP_STREAM, "f1", entry);

  return [
    { id: "kept", limit: 2_000_000, answer: "placed", run: (ledger) => Effect.exit(first(ledger)) },
    {
      id: "resent",
      limit: 2_000_000,
      answer: "placed",
      run: (ledger) => Effect.exit(Effect.andThen(first(ledger), first(ledger))),
    },
    {
      id: "refused as IdReused",
      limit: 2_000_000,
      answer: "IdReused",
      run: (ledger) =>
        Effect.exit(
          Effect.andThen(
            first(ledger),
            send(ledger, STAMP_STREAM, "f1", { ...entry, body: { other: 1 } }),
          ),
        ),
    },
    {
      id: "refused as TooBig",
      limit: bytes - 1,
      answer: "TooBig",
      run: (ledger) => Effect.exit(first(ledger)),
    },
    {
      id: "refused as BadEntry for its body",
      limit: 2_000_000,
      answer: "BadEntry",
      run: (ledger) =>
        Effect.exit(
          sendRaw(ledger, { stream: STAMP_STREAM, id: "f1", entry: { ...entry, body: 1n } }),
        ),
    },
    {
      id: "inside a transaction that keeps",
      limit: 2_000_000,
      answer: "ok",
      run: (ledger) =>
        Effect.exit(
          ledger.transaction((tx) => Result.isSuccess(tx.append(STAMP_STREAM, asId("f1"), entry))),
        ),
    },
    {
      id: "inside a transaction that throws",
      limit: 2_000_000,
      answer: "defect",
      run: (ledger) =>
        Effect.exit(
          ledger.transaction((tx) => {
            tx.append(STAMP_STREAM, asId("f1"), entry);

            throw new Error("the step gave up");
          }),
        ),
    },
  ];
};

/** What the wrong-build law draws once: a secret one stamp holds while the other breaks, and how many appends a step makes before the second. */
export const misbuiltTexture = Arbitrary.all({ secret: secretTexture, leaf: between(0, 1000) });
