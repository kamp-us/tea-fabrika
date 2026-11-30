// The credential a fetch law draws, and the secrets a scrub law gets: a credential's text with every class of character it may hold, the
// forms a leak of a value takes, the plain rule a scrub must answer by, and the text around a value that a cut can split. The laws of
// `fetch` (Fetch.test-support.ts), the adapter's laws on the stand-in (ProcessFetch.credential.test.ts), the URL's (Remote.test.ts) and the
// scrub's (internal/credential.test.ts) draw from here.
import { Arbitrary, Redacted, Schema } from "effect";
import * as Credentials from "./Credentials.ts";
import { partArb } from "./History.test-support.ts";
import { scrubber } from "./internal/credential.ts";

/** What the user name and the password of a drawn credential each hold, so a leak of either is seen whole. */
export const CREDENTIAL_CLASSES = [
  "twelve characters or more",
  "a space",
  "a quote",
  "$()",
  "a backtick",
  "%s",
  "*",
  "a backslash",
  "a dash",
  "an equals sign",
  "non-ASCII text",
  "a leading space",
  "a trailing space",
  "a hash",
];

const credentialTraits = (text: string): ReadonlyArray<string> =>
  [
    text.length >= 12 ? "twelve characters or more" : "",
    text.includes(" ") ? "a space" : "",
    text.includes('"') && text.includes("'") ? "a quote" : "",
    text.includes("$(") && text.includes(")") ? "$()" : "",
    text.includes("`") ? "a backtick" : "",
    text.includes("%s") ? "%s" : "",
    text.includes("*") ? "*" : "",
    text.includes("\\") ? "a backslash" : "",
    text.includes("-") ? "a dash" : "",
    text.includes("=") ? "an equals sign" : "",
    /[^\p{ASCII}]/u.test(text) ? "non-ASCII text" : "",
    text.startsWith(" ") ? "a leading space" : "",
    text.endsWith(" ") ? "a trailing space" : "",
    text.includes("#") ? "a hash" : "",
  ].filter((trait) => trait !== "");

/** A drawn credential as plain text, and the classes both of its fields hold. */
export const credentialArb = Arbitrary.all({ one: partArb, two: partArb, three: partArb }).pipe(
  Arbitrary.map(({ one, two, three }) => {
    const username = ` u-${one} "x" 'y' $(z) \`k\` %s * \\ = # é設-${two} `;
    const password = ` p-${three} "x" 'y' $(z) \`k\` %s * \\ = # é設-${one}${two} `;

    const classes = CREDENTIAL_CLASSES.filter(
      (trait) => credentialTraits(username).includes(trait) && credentialTraits(password).includes(trait),
    );

    return { username, password, classes };
  }),
);

/** The credential a drawn text makes. */
export const credentialFrom = (drawn: {
  readonly username: string;
  readonly password: string;
}): Credentials.Credential =>
  new Credentials.Credential({ username: drawn.username, password: Redacted.make(drawn.password) });

/** The kinds of character a credential may hold, each a range of code points (a lone surrogate is none of them: a credential refuses it, as F16 holds). */
const CODE_POINT_CLASSES = [
  "a one-byte character",
  "a two-byte character",
  "a three-byte character below the surrogates",
  "a three-byte character above the surrogates",
  "a four-byte character",
  "a character a decoder treats on its own",
];

/** One code point of `[low, high]` as text. The ends of the range are drawn most often. */
const codePointArb = (low: number, high: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: low, maximum: high }))).pipe(
    Arbitrary.map((point) => String.fromCodePoint(point)),
  );

/** A one-byte character that is no CR, LF or NUL, which a credential refuses. */
const oneByteArb = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 125 }))).pipe(
  // 1 to 125 stand for the code points 1 to 127 without 10 and 13.
  Arbitrary.map((index) => String.fromCodePoint(index + (index >= 10 ? 1 : 0) + (index >= 12 ? 1 : 0))),
);

/** A character a decoder or a line reader treats on its own: the byte order mark, the replacement character, a next line, a line or paragraph separator, a combining mark and a joiner. */
const ownArb = Arbitrary.schema(
  Schema.Literals(["\uFEFF", "\uFFFD", "\u0085", "\u2028", "\u2029", "\u0301", "\u200D"]),
);

/** One drawn character of each class of `CODE_POINT_CLASSES`, in that order. */
const everyKindArb = Arbitrary.all([
  oneByteArb,
  codePointArb(0x80, 0x7ff),
  codePointArb(0x800, 0xd7ff),
  codePointArb(0xe000, 0xffff),
  codePointArb(0x10000, 0x10ffff),
  ownArb,
]);

/** Any code point a credential may hold: all of them but a surrogate, CR, LF and NUL. */
const anyPointArb = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0x10f7ff }))).pipe(
  // The numbers from 0xD800 up stand for the code points 0xE000 up, so no surrogate is drawn; a CR, LF or NUL is moved to the next code point.
  Arbitrary.map((index) => {
    const point = index < 0xd800 ? index : index + 0x800;

    return String.fromCodePoint([0, 10, 13].includes(point) ? point + 1 : point);
  }),
);

/** Any run of characters a credential may hold, up to four. */
const anyRunArb = Arbitrary.array(anyPointArb, { minLength: 0, maxLength: 4 }).pipe(
  Arbitrary.map((characters) => characters.join("")),
);

/** The classes of `credentialArb` and of `CODE_POINT_CLASSES`: what `anyCredentialArb` reaches. */
export const ANY_CREDENTIAL_CLASSES = [...CREDENTIAL_CLASSES, ...CODE_POINT_CLASSES];

/**
 * A credential as plain text like `credentialArb`'s, and with every kind of character a credential may hold: one of each of `CODE_POINT_CLASSES` in each field,
 * drawn from its range, and a drawn run of any characters in front of and behind each field's text (inside its leading and trailing space).
 * It is for the laws that run on the stand-in or on no process at all; the one that runs real git over HTTP keeps `credentialArb`.
 */
export const anyCredentialArb = Arbitrary.all({
  base: credentialArb,
  kinds: Arbitrary.all([everyKindArb, everyKindArb]),
  runs: Arbitrary.all([anyRunArb, anyRunArb, anyRunArb, anyRunArb]),
}).pipe(
  Arbitrary.map(
    ({ base, kinds: [userKinds, passwordKinds], runs: [userFront, userBack, passwordFront, passwordBack] }) => {
      const around = (text: string, front: string, kinds: ReadonlyArray<string>, back: string) =>
        `${text.slice(0, 1)}${front}${text.slice(1, -1)}${kinds.join("")}${back}${text.slice(-1)}`;

      return {
        username: around(base.username, userFront, userKinds, userBack),
        password: around(base.password, passwordFront, passwordKinds, passwordBack),
        classes: ANY_CREDENTIAL_CLASSES,
      };
    },
  ),
);

/** The forms a leak of `secret` takes: as plain text, as the inside of a JSON string, as that again inside a JSON string, and percent-encoded. */
export const secretForms = (secret: string): ReadonlyArray<string> => {
  const once = JSON.stringify(secret).slice(1, -1);

  return [secret, once, JSON.stringify(once).slice(1, -1), encodeURIComponent(secret)];
};

/**
 * What a scrub of `text` must answer, by the plain rule and not by a pattern: every byte any occurrence of any non-empty secret covers, overlapping
 * occurrences included, is gone, and each occurrence the left to right cover needs writes `<redacted>`. At each place, the longest occurrence that starts
 * there and reaches past the covered end is taken; every other character stays, in order.
 */
export const redactedModel = (text: string, secrets: ReadonlyArray<string>): string => {
  const wanted = secrets.filter((secret) => secret !== "");
  let out = "";
  let covered = 0;

  for (let at = 0; at < text.length; at += 1) {
    const ends = wanted.filter((secret) => text.startsWith(secret, at)).map((secret) => at + secret.length);
    const reach = Math.max(covered, ...ends);

    if (reach > covered) {
      out += "<redacted>";
      covered = reach;
    } else if (at >= covered) {
      out += text[at];
    }
  }

  return out;
};

/**
 * Each text of `left` and then of `right` where the end of `left` is the start of `right` as far as it goes, short of the whole of either, one for each size
 * the two can overlap by, the smallest first; side by side where they overlap by none.
 */
export const everyOverlap = (left: string, right: string): ReadonlyArray<string> => {
  const sizes = Array.from({ length: Math.max(0, Math.min(left.length, right.length) - 1) }, (_, at) => at + 1).filter(
    (size) => left.endsWith(right.slice(0, size)),
  );

  return sizes.length === 0 ? [`${left}${right}`] : sizes.map((size) => `${left}${right.slice(size)}`);
};

/** The text of `left` and then of `right` where the end of `left` is the start of `right` as far as it goes, short of the whole of either: the largest overlap of `everyOverlap`. */
export const overlapped = (left: string, right: string): string => everyOverlap(left, right).at(-1) ?? "";

/** Short text over a small alphabet of one-, two-, three- and four-byte characters, none of them in a placeholder's text, so two values drawn from it overlap by chance and a cut can split a character. */
export const smallArb = (minLength: number, maxLength: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(Arbitrary.schema(Schema.Literals(["x", "y", "é", "\uFEFF", "😀"])), { minLength, maxLength }).pipe(
    Arbitrary.map((characters) => characters.join("")),
  );

/** The first twelve whole characters of a value, so a cut never leaves half of a pair, which no credential holds. */
export const head = (text: string): string => Array.from(text).slice(0, 12).join("");

/** The last twelve whole characters of a value, cut as `head` cuts. */
export const tail = (text: string): string => Array.from(text).slice(-12).join("");

/** The classes of secrets a scrub gets, made from one drawn credential: each is a user name and a password, and a label for the class. */
export const SECRET_PAIRS = (
  user: string,
  password: string,
  small: readonly [string, string] = ["xy", "yx"],
): ReadonlyArray<readonly [label: string, secrets: readonly [string, string]]> => [
  ["plain", [user, password]],
  ["(e) a password that holds the user name", [user, `x${user}y`]],
  ["(e) a user name that holds the password", [`x${password}y`, password]],
  ["(e) a user name that starts the password", [user, `${user}${password}`]],
  ["(e) a password that starts the user name", [`${password}${user}`, password]],
  ["(e) a user name that ends with the password", [`x${password}`, password]],
  ["(e) a password that ends with the user name", [user, `x${user}`]],
  ["(o) a user name whose tail is the password's head", [`${user}${password.slice(0, 12)}`, password]],
  ["(o) a password whose tail is the user name's head", [user, `${password}${user.slice(0, 12)}`]],
  ["(o) values whose head is their own tail", [`x${user}x`, `y${password}y`]],
  ["(o) values of one repeated character", ["xx", "yyy"]],
  ["(o) two short values over a small alphabet, which overlap by chance", small],
  [
    "(c) values that begin and end with a character a decoder treats on its own",
    [`\uFEFF${user}`, `${password}\uFFFD`],
  ],
  ["(s) an empty user name", ["", password]],
  ["(s) an empty password", [user, ""]],
  ["(s) both empty", ["", ""]],
  ["(v) characters a pattern reads", ["a.c|(d+)[e]^$", "a*?\\+{1,2}|b"]],
  ["(v) the drawn text with pattern characters beside it", [`${user}.*`, `(${password}|x)`]],
];

/** The labels of `SECRET_PAIRS`, which a law that applies every class checks. */
export const SECRET_CLASSES = SECRET_PAIRS("u", "p").map(([label]) => label);

/** Plain ASCII text such as git prints around a name: letters, digits, spaces and a few marks, so a byte cut of it never splits a character. */
export const fillerArb: Arbitrary.Arbitrary<string> = Arbitrary.array(
  Arbitrary.schema(Schema.Literals([..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .:/'_-"])),
  { minLength: 0, maxLength: 30 },
).pipe(Arbitrary.map((characters) => characters.join("")));

/** How many bytes of UTF-8 a code point takes, from the first code point of each width. */
const WIDTHS = [
  [0, 1],
  [0x80, 2],
  [0x800, 3],
  [0x10000, 4],
] as const;

/**
 * The most whole characters of `text` that fit in `most` bytes of UTF-8, as text: a character the cut would split is left out, so the answer is never
 * more than `most` bytes.
 */
export const cutBytes = (text: string, most: number): string => {
  let used = 0;
  let end = 0;

  for (const character of text) {
    used += WIDTHS.findLast(([from]) => (character.codePointAt(0) ?? 0) >= from)?.[1] ?? 1;

    if (used > most) {
      break;
    }

    end += character.length;
  }

  return text.slice(0, end);
};

/** Text with ASCII, two-byte, three-byte and four-byte characters, so a cut at a byte count can split a character. */
export const wideArb: Arbitrary.Arbitrary<string> = Arbitrary.array(
  Arbitrary.schema(Schema.Literals([..."abXY 019.:'_-", "é", "ß", "設", "語", "😀", "🎉"])),
  { minLength: 0, maxLength: 30 },
).pipe(Arbitrary.map((characters) => characters.join("")));

/**
 * Git's stderr with every byte any occurrence of any non-empty secret covers taken out, then cut to `most` bytes at a character: the fold over the whole
 * text as one chunk, the plain statement of the rule the scrub laws hold.
 */
export const scrub = (stderr: string, secrets: ReadonlyArray<string>, most: number): string => {
  const { empty, step, end } = scrubber(secrets, most);

  return end(step(empty, stderr));
};
