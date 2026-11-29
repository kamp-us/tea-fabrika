// What the laws of `@kalfa/ledger` share: the generators, the forms a secret is written in elsewhere, and the one wrapper a package above makes.
// Each law applies, to each value it draws, one made from it for every class the plan names, so every class is reached in every run and no
// run can pass on less. The package may not import another kalfa package, so the helpers here are this package's own copy of the shape
// `@kalfa/secrets`'s test support has (the plan's finding 2).
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Effect,
  Exit,
  Fiber,
  Inspectable,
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
import type * as Settings from "./Settings.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 119120;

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
  Arbitrary.array(pick(chars), { minLength: length, maxLength: length }).pipe(Arbitrary.map((drawn) => drawn.join("")));

/** Between `minLength` and `maxLength` characters, each one of `chars`. */
export const textBetween = (
  chars: ReadonlyArray<string>,
  minLength: number,
  maxLength: number,
): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(chars), { minLength, maxLength }).pipe(Arbitrary.map((drawn) => drawn.join("")));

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
    pick([...ID_CHARS, " ", "/", "\\", "é", "设", "😀", "\u0000", "\n", "\r", "\t", "\ud800", "５", "%", "+", "#"]),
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
  { id: "a dot in the middle", text: `${texture.name.slice(0, texture.nameLength)}.${texture.name.slice(0, 3)}` },
  { id: "a dot at the end", text: `${texture.name.slice(0, texture.nameLength)}.` },
  { id: "a colon in the middle", text: `${texture.name.slice(0, texture.nameLength)}:${texture.name.slice(0, 3)}` },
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
  candidate.length >= 1 && candidate.length <= ID_LIMIT && [...candidate].every((each) => ID_SET.has(each));

/** Whether a text is a name by the plan's rule: 1 to 209 characters, each an allowed one. */
export const isNameText = (candidate: string): boolean =>
  candidate.length >= 1 && candidate.length <= NAME_LIMIT && [...candidate].every((each) => NAME_SET.has(each));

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
const otherThan = (char: string, flip: string): string => (flip === char ? (char === "a" ? "b" : "a") : flip);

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

  const firstChanged = (parent: string): string => `${otherThan(parent.at(0) ?? "a", texture.flip)}${parent.slice(1)}`;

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
    make("a parent with a colon", name, `${shortParent.slice(0, colon)}:${shortParent.slice(colon)}`),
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
  above: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))),
  below: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: -Number.MAX_SAFE_INTEGER, maximum: -1 }))),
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
  expected: generated(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))),
  actual: generated(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))),
  cause: generated(Schema.Json),
});

type ErrorTexture = Drawn<typeof errorTexture>;

/** The nine errors a package may answer with, as a union a test can list. */
export type AnyError = Errors.Refusal | Errors.EmptyTypes | Errors.Failure;

/** The tags of the five refusals, of the one error a read has of its own, and of the three failures, in the order `eachError` gives them. */
export const REFUSAL_TAGS = ["BadEntry", "IdReused", "TooBig", "AdmissionRefused", "RevisionConflict"] as const;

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
export class ChatUnavailable extends Schema.TaggedError<ChatUnavailable, { readonly brand: unique symbol }>()(
  "ChatUnavailable",
  { reason: Errors.Failure },
) {
  override readonly cause = this.reason;
}

/**
 * Its refusal twin: a package above holds a Ledger refusal as its reason.
 *
 * @category wrappers
 */
export class ChatRefused extends Schema.TaggedError<ChatRefused, { readonly brand: unique symbol }>()("ChatRefused", {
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
type Quoted = Error | string | { readonly reason: string; readonly nested: { readonly reason: string } };

/**
 * The cause a driver's error holds when it quotes the secret: the secret in its message, in the error under it, and under that; or as a text, or in a
 * record.
 */
export const quoting = (texture: SecretTexture): Quoted => {
  const secret = secretText(texture);

  return {
    error: new Error(`bad value ${secret}`, { cause: new Error(`nested ${secret}`, { cause: secret }) }),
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
export const showsAny = (texts: ReadonlyArray<string>, found: ReadonlyArray<string>): ReadonlyArray<string> =>
  found.filter((needle) => texts.some((each) => each.includes(needle))).map((needle) => needle.slice(0, 24));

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
        const value = read === undefined ? described?.value : Result.getOrUndefined(Result.try(() => read.call(next)));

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

// ---- the calls, sent past the types: what a caller from JavaScript can write, and what the laws read

export type Service = Ledger.Ledger["Service"];

/** The Ledger as a client reaches it over a connection: the four calls and no transaction. The calls the laws send are made on this type, so they run on either handle. */
export type RemoteService = Ledger.RemoteLedger["Service"];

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
const asId = Schema.decodeUnknownSync(EntryId.EntryId);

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
  ledger: RemoteService,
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
  ledger: RemoteService,
  stream: string,
  id: string,
  entry: SentEntry,
  options?: SentOptions,
): Effect.Effect<Entry.Placed, Errors.Refusal | Errors.Failure> => sendRaw(ledger, { stream, id, entry, options });

/** A call of `read` as a caller from JavaScript may write it. */
interface RawRead {
  readonly stream: unknown;
  readonly after: unknown;
  readonly options?: unknown;
}

/** A read run to its end, sent as written past the types: the entries it gave, oldest first. */
export const takeRaw = (
  ledger: RemoteService,
  call: RawRead,
): Effect.Effect<ReadonlyArray<Entry.Entry>, Errors.EmptyTypes | Errors.Failure> =>
  Stream.runCollect(
    Stream.unwrap(
      Effect.sync((): Stream.Stream<Entry.Entry, Errors.EmptyTypes | Errors.Failure> =>
        Reflect.apply(
          ledger.read,
          ledger,
          call.options === undefined ? [call.stream, call.after] : [call.stream, call.after, call.options],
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
  ledger: RemoteService,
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
): number => encoder.encode(`${stream}${id}${type}${JSON.stringify(body)}${JSON.stringify(metadata ?? {})}`).length;

/** An error as the text the laws compare: its tag and fields in sorted order, a hidden cause as a fixed word. */
const described = (error: AnyError): string =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(shape(error))
        .map(([name, value]): [string, unknown] => [name, Redacted.isRedacted(value) ? "<redacted>" : value])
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

  return Option.isSome(error) && Predicate.hasProperty(error.value, "_tag") ? String(error.value._tag) : "defect";
};

/** The outcomes the laws expect, written as `answered` writes them: each from the error itself, so no tag is written by hand. */
export const said = {
  placed: (revision: number, position: number): string => `placed ${revision} ${position}`,
  badEntry: (part: Errors.BadEntry["part"]): string => described(new Errors.BadEntry({ part })),
  idReused: described(new Errors.IdReused({})),
  tooBig: (bytes: number, limit: number): string => described(new Errors.TooBig({ bytes, limit })),
  conflict: (expected: number, actual: number): string =>
    described(new Errors.RevisionConflict({ expected: asRevision(expected), actual: asRevision(actual) })),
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

  return found.success instanceof Error ? `${found.success.name} ${found.success.message}` : String(found.success);
};

/** The eight keys an entry read back has, sorted. */
export const ENTRY_KEYS = ["arrivedAt", "body", "id", "metadata", "position", "revision", "stream", "type"] as const;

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
          ...Cause.prettyErrors(status.exit.cause).map((error) => `${error.message}\n${error.stack ?? ""}`),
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
      ([key]) => key.startsWith("kalfa.ledger.") || key.startsWith("messaging.") || key === "error.type",
    ),
  );

const isAnyError = Schema.is(Schema.Union([...Errors.Refusal.members, Errors.EmptyTypes, ...Errors.Failure.members]));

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
  Arr.range(1, levels).reduce<Json>((held, level) => (level % 2 === 0 ? { k: held } : [held]), inner);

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
  { id: "slots with edge names", value: Object.fromEntries(EDGE_STRINGS.map((each) => [each, texture.other])) },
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
    const entries = Object.entries(value).map(([key, each]): [string, Json] => [key, rewritten(each, style)]);

    if (style.reverse) {
      entries.reverse();
    }

    const made: Record<string, Json> = style.bare ? Object.create(null) : {};

    for (const [key, each] of entries) {
      Object.defineProperty(made, key, { value: each, enumerable: true, writable: true, configurable: true });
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
  { id: VARIANT_CLASSES[0], value: rewritten(body, { reverse: true, negativeZero: false, bare: false }) },
  { id: VARIANT_CLASSES[1], value: rewritten(body, { reverse: false, negativeZero: true, bare: false }) },
  { id: VARIANT_CLASSES[2], value: rewritten(body, { reverse: false, negativeZero: false, bare: true }) },
  { id: VARIANT_CLASSES[3], value: rewritten(body, { reverse: true, negativeZero: true, bare: true }) },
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
    Reflect.defineProperty(value, 0, { value: "scribbled", enumerable: true, writable: true, configurable: true });

    return;
  }

  if (isRecord(value)) {
    for (const each of Object.values(value)) {
      scribble(each);
    }

    Reflect.deleteProperty(value, Object.keys(value)[0] ?? "none");
    Reflect.defineProperty(value, "scribbled", { value: true, enumerable: true, writable: true, configurable: true });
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

  const typeGetter = Object.defineProperty({ body: {} }, "type", { enumerable: true, get: throwing });
  const bodyGetter = Object.defineProperty({ type: "T" }, "body", { enumerable: true, get: throwing });
  const slotGetter = Object.defineProperty({ type: "T", body: {} }, "metadata", { enumerable: true, get: throwing });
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

/** What the change law draws once: a leaf and a word, to make what a part turns into. */
export const changeTexture = Arbitrary.all({ leaf: between(0, 1_000_000), word: textBetween(NAME_CHARS, 1, 20) });

/** The read a part turns on: it answers as itself before this many reads and as another value from then on. The check reads a part at most three times, so the last one is never reached. */
const TURNS_AT: ReadonlyArray<number> = [0, 1, 2, 3, 4];

/** One call of the change law: the part that changes, how, and the entry that holds it. */
interface Changed {
  readonly id: string;
  readonly part: "body" | "metadata";
  readonly entry: unknown;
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

/**
 * The plan's class (z): a body or a slot record whose value is another one each time it is read, by a getter on a slot or on `toJSON`, at the nth read, into
 * every kind of value. One call is made for each way of holding, turning point, part and kind.
 */
export const changes = (texture: Drawn<typeof changeTexture>): ReadonlyArray<Changed> =>
  (["body", "metadata"] as const).flatMap((part) =>
    TURNS_AT.flatMap((turn) =>
      turnings(texture).flatMap((turned) => {
        const ways: ReadonlyArray<Sample<object>> = [
          { id: "a toJSON that answers it", value: getting("toJSON", turning(turn, texture.word, turned.value)) },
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
          { id: "a slot that answers it", value: getting("slot", turning(turn, texture.word, turned.value)) },
        ];

        return ways.map((way): Changed => ({
          id: `${part} held as ${way.id}, turning into ${turned.id} at read ${turn}`,
          part,
          entry: part === "body" ? { type: "T", body: way.value } : { type: "T", body: {}, metadata: way.value },
        }));
      }),
    ),
  );

/** Whether a value read back is a record of JSON, as an entry's metadata always is. */
export const holdsRecord = Schema.is(Entry.Metadata);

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

    return countBytes(each.stream, each.entryId, each.entry.type, each.entry.body, each.entry.metadata);
  };

  // Drop pieces until the entry with no filling counts less than the limit, so each size can be reached by filling.
  while (counted(0) > texture.limit - 1) {
    const longest = Object.values(pieces).reduce((left, right) => (right.length > left.length ? right : left));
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
export const STREAMS: ReadonlyArray<string> = ["ci/requests", "ci/results", "a", "log/é设😀", "z with space"];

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
  { stream: "ci/requests", id: "o0", type: "Requested", body: { n: 0 }, metadata: undefined, clock: 0 },
  { stream: "ci/results", id: "o1", type: "Done", body: [1], metadata: { opening: true }, clock: 0 },
  { stream: "ci/requests", id: "o2", type: "Done", body: "two", metadata: undefined, clock: 0 },
  { stream: "ci/results", id: "o3", type: "Requested", body: null, metadata: undefined, clock: 0 },
  { stream: "ci/requests", id: "o4", type: "Failed", body: { n: 4 }, metadata: undefined, clock: 0 },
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
const entryFromMove = (move: Move): { readonly type: string; readonly body: Json; readonly metadata?: Metadata } =>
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
export const play = (ledger: RemoteService, moves: ReadonlyArray<Move>, clock: (at: number) => Effect.Effect<void>) =>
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
  noise: Arbitrary.array(Arbitrary.all({ same: between(0, 1), type: between(0, 3) }), { minLength: 0, maxLength: 50 }),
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

/**
 * The classes of (t) of a read and (g) of a wait: an `after` through a cast that is no revision. The last two are values a message built with `String(...)`
 * cannot name: an object with no prototype throws `TypeError` when it is turned into text, and so does a `Symbol` in a template (issue 2418).
 */
export const BAD_AFTERS: ReadonlyArray<unknown> = [
  -1,
  1.5,
  Number.NaN,
  "2",
  Number.POSITIVE_INFINITY,
  null,
  Object.create(null),
  Symbol("after"),
];

/** A value of any kind, as a law holds one it sends past the types. */
export interface Cast {
  readonly value: unknown;
}

/** A value as a failure message may say it, whatever it is: a law's own label never throws on an object with no prototype or on a `Symbol`. */
export const showing = ({ value }: Cast): string => {
  if (Predicate.isSymbol(value)) {
    return "a Symbol";
  }

  if (Predicate.isObject(value)) {
    return Reflect.getPrototypeOf(value) === null ? "an object with no prototype" : JSON.stringify(value);
  }

  return String(value);
};

/** The classes of (u): every stream the append's step 1 refuses, the stream classes of (e), as a read may be asked for them past the types. */
export const refusedStreams = (texture: Drawn<typeof shapeTexture>): ReadonlyArray<Sample<unknown>> =>
  shapes(texture)
    .filter((shape) => shape.part === "stream")
    .map((shape) => ({ id: shape.id, value: shape.stream }));

/**
 * The classes of (v) that are no list of names: `types` through a cast as text, a number, a list of numbers, a record, null, an object with no prototype and a
 * `Symbol`.
 */
export const BAD_TYPES: ReadonlyArray<unknown> = [
  "Requested",
  5,
  [1, 2],
  {},
  null,
  Object.create(null),
  Symbol("types"),
];

/** What the setting law draws once: a negative whole number, a fraction, and a text. */
export const limitTexture = Arbitrary.all({
  negative: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: -1_000_000_000, maximum: -1 }))),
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
  readonly run: (ledger: Service) => Effect.Effect<Exit.Exit<Entry.Placed, Errors.Refusal | Errors.Failure>>;
}

const FLOW_STREAM = "log/flows";

/** The entry a flow sends: the secret in its body and in a slot of its metadata. */
const secretEntry = (secret: string) => ({ type: "Flowed", body: { note: secret }, metadata: { slot: secret } });

/** Flows of (y): a secret in the body and a slot of an entry that is kept, resent, refused as `IdReused`, as `TooBig`, as `BadEntry` for its metadata and as `RevisionConflict`. */
export const flows = (texture: SecretTexture): ReadonlyArray<Flow> => {
  const secret = secretText(texture);
  const entry = secretEntry(secret);
  const bytes = countBytes(FLOW_STREAM, "f1", entry.type, entry.body, entry.metadata);

  const first = (ledger: Service) => send(ledger, FLOW_STREAM, "f1", entry);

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
            send(ledger, FLOW_STREAM, "f1", { ...entry, metadata: { slot: secret, again: secret } }),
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
          Effect.andThen(first(ledger), send(ledger, FLOW_STREAM, "f2", entry, { expectedRevision: asRevision(0) })),
        ),
    },
  ];
};

// ---- wait and streams: the two calls of ticket 2086, sent past the types, and what the laws of them share

/** A call of `wait` as a caller from JavaScript may write it. */
interface RawWait {
  readonly stream: unknown;
  readonly after: unknown;
}

/** A wait sent as written, past the types: a throw before the Effect exists is a defect of the Effect, as it is for `sendRaw`. */
export const waitRaw = (ledger: RemoteService, call: RawWait): Effect.Effect<Entry.Revision, Errors.Failure> =>
  Effect.suspend((): Effect.Effect<Entry.Revision, Errors.Failure> =>
    Reflect.apply(ledger.wait, ledger, [call.stream, call.after]),
  );

/** A wait whose parts are what the laws mean to write. */
export const waitFor = (
  ledger: RemoteService,
  stream: string,
  after: number,
): Effect.Effect<Entry.Revision, Errors.Failure> => waitRaw(ledger, { stream, after });

/** A call of `streams` as a caller from JavaScript may write it. */
interface RawList {
  readonly prefix: unknown;
}

/** A list run to its end, sent as written past the types: the names it gave. */
export const listRaw = (ledger: RemoteService, call: RawList): Effect.Effect<ReadonlyArray<string>, Errors.Failure> =>
  Stream.runCollect(
    Stream.unwrap(
      Effect.sync((): Stream.Stream<string, Errors.Failure> => Reflect.apply(ledger.streams, ledger, [call.prefix])),
    ),
  );

/** A list whose prefix is what the laws mean to write. */
export const list = (ledger: RemoteService, prefix: string): Effect.Effect<ReadonlyArray<string>, Errors.Failure> =>
  listRaw(ledger, { prefix });

/** What a waiter saw: the revision its wait answered, and the revisions its own read of the stream after the same revision gave right after the answer. */
export interface Woken {
  readonly revision: number;
  readonly read: ReadonlyArray<number>;
}

/** An effect in a fiber of its own that has begun when this returns: a wait is open before the append the law sends next. */
export const begin = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<Fiber.Fiber<A, E>, never, R> =>
  Effect.forkChild(effect, { startImmediately: true });

/** A wait in a fiber of its own, and then its owner's read of the stream after the same revision. */
export const waiter = (ledger: RemoteService, stream: string, after: number) =>
  begin(
    Effect.gen(function* () {
      const revision = yield* waitFor(ledger, stream, after);
      const entries = yield* take(ledger, stream, after);

      return { revision, read: entries.map((entry) => entry.revision) } satisfies Woken;
    }),
  );

/** What is wrong with a wait's answer: not past `after`, past the head, or not in what the waiter's own read gave right after. Nothing when it is right. */
export const wokenWrong = (woken: Woken, after: number, head: number): ReadonlyArray<string> => [
  ...(woken.revision > after ? [] : [`it answered ${woken.revision}, which is not past ${after}`]),
  ...(woken.revision <= head ? [] : [`it answered ${woken.revision}, past the head ${head}`]),
  ...(woken.read.includes(woken.revision)
    ? []
    : [`its own read right after the answer holds ${JSON.stringify(woken.read)}, not ${woken.revision}`]),
];

/**
 * Lets every fiber that can run, run. A check that a wait has not answered looks only after this, so it can miss an answer that comes late and can never
 * fail a ledger that is right: no law passes or fails a wait that is due on this.
 */
export const settle = Effect.forEach(Arr.range(1, 50), () => Effect.yieldNow, { concurrency: 1, discard: true });

/**
 * Stops a fiber after `settle` and says what it was doing: `waiting` when the stop ended it, `answered` or `failed` when it had ended already. A wait that
 * must not answer yet, or ever, is `waiting`.
 */
export const stopped = (fiber: Fiber.Fiber<unknown, unknown>) =>
  Effect.gen(function* () {
    yield* settle;
    yield* Fiber.interrupt(fiber);

    const exit = yield* Fiber.await(fiber);

    if (Exit.isSuccess(exit)) {
      return "answered";
    }

    return Exit.hasInterrupts(exit) && !Cause.hasDies(exit.cause) && !Cause.hasFails(exit.cause) ? "waiting" : "failed";
  });

/** One append of a script: where it goes, what is sent, and the answer it must get, as `answered` writes it. */
export interface Step {
  readonly id: string;
  readonly stream: string;
  readonly entryId: string;
  readonly entry: unknown;
  readonly options?: SentOptions;
  readonly outcome: string;
}

/** The first entry of a stream, as a resend or a reused id names it. */
interface Anchor {
  readonly entryId: string;
  readonly type: string;
  readonly body: Json;
  readonly outcome: string;
}

/** The limit the wait laws' ledgers run under: small enough for an entry over it to be short, large enough for every entry of a history. */
export const WAIT_LIMIT = 600;

/**
 * The test's own count of what a ledger holds, kept while a script is written: each stream's head, the first entry of each stream, and the position the log has
 * reached. It writes the appends of a script one by one, each with the answer it must get, so a script reads the state it is folding and never a fixed list.
 */
export const startLog = (moves: ReadonlyArray<Move>) => {
  const heads = new Map<string, number>();
  const anchors = new Map<string, Anchor>();
  const reached = { position: 0 };

  const keep = (id: string, stream: string, entryId: string, type: string, body: Json): Step => {
    const revision = (heads.get(stream) ?? 0) + 1;

    heads.set(stream, revision);
    reached.position += 1;

    const outcome = said.placed(revision, reached.position);

    if (!anchors.has(stream)) {
      anchors.set(stream, { entryId, type, body, outcome });
    }

    return { id, stream, entryId, entry: { type, body }, outcome };
  };

  for (const move of moves) {
    keep("history", move.stream, move.id, move.type, move.body);
  }

  const head = (stream: string): number => heads.get(stream) ?? 0;

  const refused = (
    id: string,
    stream: string,
    entryId: string,
    sent: Pick<Step, "entry">,
    outcome: string,
    expected?: number,
  ): Step => ({
    id,
    stream,
    entryId,
    entry: sent.entry,
    outcome,
    ...(expected === undefined ? {} : { options: { expectedRevision: expected } }),
  });

  return {
    head,
    keep,
    /** The streams that hold an entry, in the order they got their first. */
    written: (): ReadonlyArray<string> => [...heads.keys()],
    anchored: (stream: string): boolean => anchors.has(stream),
    /** The first entry of the stream sent again, with other metadata: the first answer. */
    resend: (id: string, stream: string): Step | undefined => {
      const first = anchors.get(stream);

      return first === undefined
        ? undefined
        : refused(
            id,
            stream,
            first.entryId,
            { entry: { type: first.type, body: first.body, metadata: { again: true } } },
            first.outcome,
          );
    },
    /** The id of the first entry with another body: `IdReused`. */
    reused: (id: string, stream: string): Step | undefined => {
      const first = anchors.get(stream);

      return first === undefined
        ? undefined
        : refused(
            id,
            stream,
            first.entryId,
            { entry: { type: first.type, body: { reused: first.entryId } } },
            said.idReused,
          );
    },
    /** A new id that expects a head one above the stream's: `RevisionConflict`. */
    conflict: (id: string, stream: string, entryId: string): Step =>
      refused(
        id,
        stream,
        entryId,
        { entry: { type: "T", body: {} } },
        said.conflict(head(stream) + 1, head(stream)),
        head(stream) + 1,
      ),
    /** A body JSON cannot write: `BadEntry` for the body. */
    badBody: (id: string, stream: string, entryId: string): Step =>
      refused(id, stream, entryId, { entry: { type: "T", body: Number.NaN } }, said.badEntry("body")),
    /** An entry over the wait laws' limit: `TooBig`. */
    tooBig: (id: string, stream: string, entryId: string): Step => {
      const body = { big: "x".repeat(WAIT_LIMIT) };

      return refused(
        id,
        stream,
        entryId,
        { entry: { type: "T", body } },
        said.tooBig(countBytes(stream, entryId, "T", body, {}), WAIT_LIMIT),
      );
    },
  };
};

/** The count of a ledger as a script keeps it. */
export type Log = ReturnType<typeof startLog>;

/** Sends each step of a script in order and answers what went wrong: a step whose answer is not the one it must get. */
export const playSteps = (ledger: RemoteService, steps: ReadonlyArray<Step>) =>
  Effect.forEach(
    steps,
    (step) =>
      Effect.map(
        Effect.exit(
          sendRaw(ledger, { stream: step.stream, id: step.entryId, entry: step.entry, options: step.options }),
        ),
        (exit): ReadonlyArray<string> =>
          answered(exit) === step.outcome ? [] : [`${step.id}: answered ${answered(exit)}, not ${step.outcome}`],
      ),
    { concurrency: 1 },
  ).pipe(Effect.map((problems) => problems.flat()));

// ---- waits: the plan's classes (a) to (h), made from one drawn texture

/** The streams a wait law waits on: each has a name that a prefix, a longer name and a letter case can be told apart from. */
export const WAITED: ReadonlyArray<string> = ["ci/requests", "ci/results", "log/é设😀", "z with space"];

/** Streams no history writes to. */
export const EMPTY_STREAMS: ReadonlyArray<string> = ["ci/empty0", "ci/empty1"];

/** How many appends beside the stream's own a wait script holds: four names like it, the same id on another stream, and five that keep nothing. */
const NOISE = 10;

/** What the wait laws draw once: a history, the stream waited on, where the other appends go, a crowd of waits, and what a refused name is made of. */
export const waits = Arbitrary.all({
  streams: between(2, 5),
  history: Arbitrary.array(Arbitrary.all({ stream: between(0, 4), type: between(0, 3) }), {
    minLength: 0,
    maxLength: 30,
  }),
  target: between(0, WAITED.length - 1),
  slots: Arbitrary.array(between(0, 1000), { minLength: NOISE, maxLength: NOISE }),
  crowd: Arbitrary.array(Arbitrary.all({ stream: between(0, 4), ahead: between(0, 3) }), {
    minLength: 6,
    maxLength: 6,
  }),
  size: between(2, 8),
  steps: Arbitrary.array(between(0, 7), { minLength: 4, maxLength: 24 }),
  forever: Arbitrary.array(between(0, 2), { minLength: 1, maxLength: 4 }),
  dropped: Arbitrary.array(between(0, 1000), { minLength: 1, maxLength: 4 }),
  rounds: between(2, 8),
  word: textBetween(NAME_CHARS, 1, 20),
  place: between(0, 20),
});

/** The history a wait law starts from: the opening moves, so two streams hold entries in every run, and the drawn moves. */
export const historyMoves = (texture: Drawn<typeof waits>): ReadonlyArray<Move> => [
  ...OPENING,
  ...texture.history.map((move, at): Move => ({
    stream: Arr.getUnsafe(STREAMS, move.stream % texture.streams),
    id: `h${at}`,
    type: Arr.getUnsafe(TYPES, move.type),
    body: { h: at },
    metadata: undefined,
    clock: 0,
  })),
];

/** The stream whose name is the waited one in the other letter case. */
const otherCase = (name: string): string => (name === name.toUpperCase() ? name.toLowerCase() : name.toUpperCase());

/** The names that are told apart from a waited name (class (c)): a name it starts with, a name that starts with it, a child of it, and its other letter case. */
export const lookalikes = (name: string): ReadonlyArray<Sample<string>> => [
  { id: "a name the waited name starts with", value: Array.from(name).slice(0, -1).join("") },
  { id: "a name that starts with the waited name", value: `${name}2` },
  { id: "a child of the waited name", value: `${name}/7` },
  { id: "the waited name in the other letter case", value: otherCase(name) },
];

/** Where a wait is made in a run: its stream, and how far past the head of that stream its `after` is. */
export interface Scenario {
  readonly id: string;
  readonly stream: string;
  readonly ahead: number;
}

/** The waits of (b): at the head, 1 to 3 past it, and on a stream that holds nothing, at 0 and at 1. */
export const scenarios = (texture: Drawn<typeof waits>): ReadonlyArray<Scenario> => {
  const target = Arr.getUnsafe(WAITED, texture.target);

  return [
    ...Arr.range(0, 3).map((ahead) => ({ id: `${target}, ${ahead} past its head`, stream: target, ahead })),
    { id: "an empty stream, after 0", stream: Arr.getUnsafe(EMPTY_STREAMS, 0), ahead: 0 },
    { id: "an empty stream, after 1", stream: Arr.getUnsafe(EMPTY_STREAMS, 1), ahead: 1 },
  ];
};

/**
 * The appends of one wait of (b): as many to the stream as it takes to pass `after`, one at a time, and before each some of the other appends of (c) and (d),
 * in the places the draw gives them. An append that needs an entry to be sent again or reused waits until the stream has one. Each step has the answer it must get.
 */
export const growthAround = (
  texture: Drawn<typeof waits>,
  log: Log,
  stream: string,
  after: number,
  tag: string,
): ReadonlyArray<Step> => {
  const need = after - log.head(stream) + 1;
  const other = Arr.getUnsafe(STREAMS, STREAMS[0] === stream ? 1 : 0);
  const names = lookalikes(stream);

  const kinds: ReadonlyArray<{ readonly anchored: boolean; readonly make: () => Step | undefined }> = [
    ...names.map((name) => ({
      anchored: false,
      make: () => log.keep(`(c) ${name.id}`, name.value, `${tag}n`, "T", { g: 0 }),
    })),
    {
      anchored: false,
      make: () => log.keep("(c) the same id and body on another stream", other, `${tag}n`, "T", { g: 0 }),
    },
    { anchored: true, make: () => log.resend("(d) a resend", stream) },
    { anchored: true, make: () => log.reused("(d) a reused id", stream) },
    { anchored: false, make: () => log.conflict("(d) a revision conflict", stream, `${tag}c7`) },
    { anchored: false, make: () => log.badBody("(d) a body JSON cannot write", stream, `${tag}c8`) },
    { anchored: false, make: () => log.tooBig("(d) an entry over the limit", stream, `${tag}c9`) },
  ];

  const slotted = kinds.map((kind, at) => {
    const drawn = Arr.getUnsafe(texture.slots, at);

    // An append that names the stream's first entry cannot come before it: a stream with no entry waits for its first to be kept.
    if (kind.anchored && !log.anchored(stream)) {
      return need >= 2 ? 1 + (drawn % (need - 1)) : -1;
    }

    return drawn % need;
  });

  const steps: Array<Step> = [];

  for (const slot of Arr.range(0, need - 1)) {
    for (const [at, kind] of kinds.entries()) {
      if (Arr.getUnsafe(slotted, at) === slot) {
        const step = kind.make();

        if (step !== undefined) {
          steps.push(step);
        }
      }
    }

    steps.push(
      log.keep(`growth ${slot}`, stream, `${tag}g${slot}`, Arr.getUnsafe(TYPES, slot % TYPES.length), { g: slot }),
    );
  }

  return steps;
};

/** The classes of (h): a stream name step 1 refuses, as a string a wait may be asked for. */
export const refusedWaits = (texture: Drawn<typeof waits>): ReadonlyArray<Sample<string>> => [
  { id: "an empty name", value: "" },
  { id: "a name with a lone high surrogate", value: withLone(texture.word, texture.place, "\ud800") },
  { id: "a name with a lone low surrogate", value: withLone(texture.word, texture.place, "\udc00") },
];

// ---- names: the plan's classes (i) to (l), made from one drawn texture

/**
 * The streams the list laws write to: names that share prefixes, that differ only in letter case, that hold what a pattern of SQL `LIKE` or `GLOB` or of a
 * regular expression reads as more than a letter (`%`, `_`, `*`, `?`, `[`, `.`, `\`), and that hold 2-, 3- and 4-byte characters.
 */
export const POOL: ReadonlyArray<string> = [
  "ci",
  "ci/",
  "ci/requests",
  "ci/requests/7",
  "cj",
  "CI/x",
  "ci/x",
  "CI/REQUESTS",
  "a_b",
  "axb",
  "a%b",
  "a*b",
  "a?b",
  "a[b]",
  "a.b",
  "a\\b",
  "100%",
  "x.*",
  "é",
  "éa",
  "日本",
  "日本語",
  "😀",
  "😀x",
  "😀😀",
  "log/é设😀",
];

/** What the list laws draw once: how many entries each stream of the pool gets, in what order the appends are made, and how many times each refused stream is tried. */
export const names = Arbitrary.all({
  counts: Arbitrary.array(between(1, 6), { minLength: POOL.length, maxLength: POOL.length }),
  order: Arbitrary.array(between(0, 1_000_000), { minLength: 6 * POOL.length, maxLength: 6 * POOL.length }),
  refusals: Arbitrary.array(between(1, 4), { minLength: 4, maxLength: 4 }),
});

/** The appends of the pool, 1 to 6 to each stream, in the order the draw gives. */
export const poolMoves = (texture: Drawn<typeof names>): ReadonlyArray<Move> =>
  POOL.flatMap((stream, at) =>
    Arr.range(1, Arr.getUnsafe(texture.counts, at)).map((count) => ({
      stream,
      at,
      count,
      key: Arr.getUnsafe(texture.order, at * 6 + count - 1),
    })),
  )
    .toSorted((left, right) => left.key - right.key)
    .map((each): Move => ({
      stream: each.stream,
      id: `p${each.at}x${each.count}`,
      type: Arr.getUnsafe(TYPES, each.count % TYPES.length),
      body: { count: each.count },
      metadata: undefined,
      clock: 0,
    }));

/** What each character a pattern may read as more than a letter. */
const WILDCARDS: ReadonlyArray<string> = ["_", "%", "*", "?", ".", "["];

/** The streams a wildcard character is put into, in place of a plain one and after: names with a path, with a wildcard, with a letter past ASCII, and with a 4-byte character. */
const WILD_NAMES: ReadonlyArray<string> = ["ci", "ci/requests", "a_b", "日本語", "😀x"];

/**
 * The prefixes of (i), made from each stream of the pool: the empty prefix, a whole stream name, a proper prefix, a whole name plus one character, and a name
 * with a wildcard character in place of a plain one and after it.
 */
export const PREFIXES: ReadonlyArray<string> = [
  ...new Set([
    "",
    ...POOL.flatMap((name) => {
      const chars = Array.from(name);

      return [
        name,
        chars.slice(0, 1).join(""),
        chars.slice(0, -1).join(""),
        `${name}x`,
        `${name}/`,
        ...(WILD_NAMES.includes(name)
          ? WILDCARDS.flatMap((wild) => [
              `${name}${wild}`,
              ...(chars.length > 1 ? [[...chars.slice(0, 1), wild, ...chars.slice(2)].join("")] : []),
            ])
          : []),
      ];
    }),
  ]),
];

/** The streams of the pool that start with the prefix, sorted: what a list of that prefix must give, each name once. */
export const listed = (prefix: string): ReadonlyArray<string> =>
  POOL.filter((name) => name.startsWith(prefix)).toSorted();

/** The classes of (k): a prefix that is not well-formed, among them the half of a 4-byte character that a stream of the pool starts with. */
export const LONE_PREFIXES: ReadonlyArray<Sample<string>> = [
  { id: "the high half of the first 4-byte character of a stream", value: "\ud83d" },
  { id: "the low half of it", value: "\ude00" },
  { id: "a lone high surrogate", value: "\ud800" },
  { id: "a lone low surrogate", value: "\udfff" },
  { id: "a good prefix and then a lone high surrogate", value: "ci/\ud83d" },
  { id: "a lone low surrogate and then a good prefix", value: "\ude00ci" },
  { id: "two high halves", value: "\ud83d\ud83d" },
  { id: "a pair turned around", value: "\ude00\ud83d" },
  { id: "the high half of a 4-byte character that ends a stream", value: "log/é设\ud83d" },
];

/** The classes of (l): a prefix through a cast that is not text. The last two are what a message built with `String(...)` cannot name. */
export const BAD_PREFIXES: ReadonlyArray<unknown> = [undefined, 7, null, Object.create(null), Symbol("prefix")];

/** The four streams of (j) that no append is ever kept on, and one that is kept: where each refused append goes. */
export const REFUSED_STREAMS = ["j/body", "j/big", "j/conflict", "j/mixed"] as const;

/** The stream of (j) that keeps an entry, beside the refused ones. */
export const KEPT_STREAM = "j/kept";

// ---- handles: the plan's class (m), the Ledger and the RemoteLedger of one build

/** What the handle law draws once: an interleaving, and for each move the handle that appends, the one that waits and the one that reads. */
export const handles = Arbitrary.all({
  run: interleaving,
  vias: Arbitrary.array(Arbitrary.all({ append: between(0, 1), waiter: between(0, 1), reader: between(0, 1) }), {
    minLength: 46,
    maxLength: 46,
  }),
});
