// The small values a history is drawn from: pieces, commit ids, ref names, messages and signatures, tree ids, modes
// and paths, and settings. Part of the history value; History.test-support.ts re-exports what the laws use.

import { Arbitrary, Schema, Duration } from "effect";

// ---------------------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------------------

export const intBetween = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <const A extends ReadonlyArray<string>>(values: A): Arbitrary.Arbitrary<A[number]> =>
  Arbitrary.schema(Schema.Literals(values));

const alphabetText = (
  alphabet: ReadonlyArray<string>,
  minLength: number,
  maxLength: number,
): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet), { minLength, maxLength }).pipe(
    Arbitrary.map((characters) => characters.join("")),
  );

export const at = <A>(items: ReadonlyArray<A>, index: number): A => {
  const item = items[index % items.length];

  if (item === undefined) {
    throw new Error("a generated list is empty");
  }

  return item;
};

const encoder = new TextEncoder();

/** The UTF-8 bytes of a text: ordering by them is how git sorts a ref, and a size by them is a commit's. */
export const utf8 = (text: string): Uint8Array => encoder.encode(text);

/** git sorts refs by their UTF-8 bytes. JavaScript's `<` sorts by UTF-16 units, which differ past U+E000. */
export const byBytes = (a: string, b: string): number => {
  const x = utf8(a);
  const y = utf8(b);

  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const delta = (x[i] ?? 0) - (y[i] ?? 0);

    if (delta !== 0) {
      return delta;
    }
  }

  return x.length - y.length;
};

const LETTERS = [..."abcdefghijklmnopqrstuvwxyz0123456789"];

/** Bytes of a file: any octet, so a draw reaches NUL, 0xff and bytes that are no UTF-8. */
export const bytesArb: Arbitrary.Arbitrary<Uint8Array> = Arbitrary.array(intBetween(0, 255), {
  minLength: 1,
  maxLength: 16,
}).pipe(Arbitrary.map((octets) => Uint8Array.from(octets)));

/** Every ASCII mark git allows inside a ref name part (not `. - @`, which come apart, and not `/`). */
const MARKS = "!\"#$%&'()+,;<=>]_`{|}";

const WIDE = ["\u0250", "\u8BBE", "\u8A9E", "\uFF5A", "\uFF21", "\u{1F600}", "\u{1D4B3}"];

// ---------------------------------------------------------------------------------------------------------
// Commit ids
// ---------------------------------------------------------------------------------------------------------

const HEX = [..."0123456789abcdef"];

/** 40 lowercase hex digits. The first is a letter, so an uppercase form differs from the id. */
export const commitIdArb: Arbitrary.Arbitrary<string> = alphabetText(HEX, 39, 39).pipe(
  Arbitrary.map((rest) => `a${rest}`),
);

export const ID_ACCEPT_CLASSES = ["lowercase hex"] as const;

export const ID_REFUSE_CLASSES = [
  "39 characters",
  "41 characters",
  "64 characters (a sha-256 id)",
  "uppercase hex",
  "a non-hex letter",
  "a leading space",
  "a trailing space",
  "a leading line break",
  "a trailing line break",
  "0x in front",
  "the empty text",
  "an Arabic-Indic digit",
  "a fullwidth digit",
] as const;

/** Each refused form of a good id, one per class above. */
export const idRefusals = (id: string): ReadonlyArray<readonly [label: string, text: string]> => [
  ["39 characters", id.slice(1)],
  ["41 characters", `${id}0`],
  ["64 characters (a sha-256 id)", `${id}${id.slice(0, 24)}`],
  ["uppercase hex", id.toUpperCase()],
  ["a non-hex letter", `g${id.slice(1)}`],
  ["a leading space", ` ${id}`],
  ["a trailing space", `${id} `],
  ["a leading line break", `\n${id}`],
  ["a trailing line break", `${id}\n`],
  ["0x in front", `0x${id}`],
  ["the empty text", ""],
  ["an Arabic-Indic digit", `\u0660${id.slice(1)}`],
  ["a fullwidth digit", `\uFF10${id.slice(1)}`],
];

/** git's empty tree: an id that names a real object in a repository fast-import filled, and never a commit. */
export const TREE_ID = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

// ---------------------------------------------------------------------------------------------------------
// Ref names
// ---------------------------------------------------------------------------------------------------------

const sanitizePart = (raw: string): string =>
  `p${raw}`
    .replaceAll("..", ".x")
    .replaceAll("@{", "@x")
    .replace(/\.$/, ".x")
    .replace(/\.lock$/, ".lockx");

/** One good name part: a letter first, then marks, dots, dashes, `@` and wide characters; never `..`, `@{`, a trailing `.` or `.lock`. */
export const partArb: Arbitrary.Arbitrary<string> = alphabetText(
  [...LETTERS, ...MARKS, ".", "-", "@", ...WIDE],
  0,
  12,
).pipe(Arbitrary.map(sanitizePart));

const padTo = (part: string, bytes: number): string =>
  part + "a".repeat(Math.max(0, bytes - utf8(part).length));

/** Each accepted class of ref name, made from a drawn part `p`. A branch name is the text after `refs/heads/`. */
const REF_ACCEPT: ReadonlyArray<readonly [label: string, make: (p: string) => string]> = [
  ["plain", (p) => `refs/heads/${p}`],
  ["a character past U+024F inside the Basic Multilingual Plane", (p) => `refs/heads/${p}\u8BBE`],
  ["a character from U+E000 to U+FFFF", (p) => `refs/heads/${p}\uFF5A`],
  ["a character outside the Basic Multilingual Plane", (p) => `refs/heads/${p}\u{1F600}`],
  ["every ASCII mark git allows", (p) => `refs/heads/${p}${MARKS}`],
  ["a lone @ part", (p) => `refs/heads/${p}/@`],
  ["@ inside a part", (p) => `refs/heads/${p}@b`],
  ["a dot inside a part", (p) => `refs/heads/${p}.b`],
  ["a part starting with a dash", (p) => `refs/heads/-${p}`],
  ["a part HEAD", (p) => `refs/heads/${p}/HEAD`],
  ["a part of 200 bytes", (p) => `refs/heads/${padTo(p, 200)}`],
  ["ten parts deep", (p) => `refs/${Array.from({ length: 10 }, () => p).join("/")}`],
  [
    "past 1000 characters in all",
    (p) => `refs/heads/${Array.from({ length: 6 }, () => padTo(p, 190)).join("/")}`,
  ],
  ["a candidate ref", (p) => `refs/kalfa/candidates/${p}`],
  ["a remote ref", (p) => `refs/remotes/origin/${p}`],
  ["a tag ref", (p) => `refs/tags/${p}`],
  ["two parts", (p) => `refs/${p}`],
];

/** Each refused class of ref name, made from a good name `g`: one break at a time. */
const REF_REFUSE: ReadonlyArray<readonly [label: string, make: (g: string) => string]> = [
  ["a part starting with a dot", (g) => g.replace(/[^/]*$/, (last) => `.${last}`)],
  ["a part .", (g) => `${g}/./z`],
  ["a part ..", (g) => `${g}/../z`],
  ["a space", (g) => `${g} z`],
  ["a tab", (g) => `${g}\tz`],
  ["a line feed", (g) => `${g}\nz`],
  ["a carriage return", (g) => `${g}\rz`],
  ...Array.from({ length: 32 }, (_, code) => code)
    .filter((code) => code !== 9 && code !== 10 && code !== 13)
    .map((code): readonly [string, (g: string) => string] => [
      `the control character U+${code.toString(16).padStart(4, "0")}`,
      (g) => `${g}${String.fromCharCode(code)}z`,
    ]),
  ["DEL", (g) => `${g}\u007Fz`],
  ["~", (g) => `${g}~z`],
  ["^", (g) => `${g}^z`],
  [":", (g) => `${g}:z`],
  ["?", (g) => `${g}?z`],
  ["*", (g) => `${g}*z`],
  ["[", (g) => `${g}[z`],
  ["a backslash", (g) => `${g}\\z`],
  ["two dots", (g) => `${g}..z`],
  ["@{", (g) => `${g}@{z`],
  ["the name @", () => "@"],
  ["a part ending .lock", (g) => `${g}.lock`],
  ["a part .lock inside", (g) => `${g}.lock/z`],
  ["an empty part", (g) => `${g}//z`],
  ["a leading slash", (g) => `/${g}`],
  ["a trailing slash", (g) => `${g}/`],
  ["a trailing dot", (g) => `${g}.`],
  ["a lone high surrogate inside", (g) => `${g}\uD800z`],
  ["a lone low surrogate inside", (g) => `${g}\uDC00z`],
  ["a lone surrogate at the end", (g) => `${g}\uD800`],
  ["the empty text", () => ""],
  ["refs alone", () => "refs"],
  ["a name not under refs/", (g) => g.replace(/^refs\//, "heads/")],
];

export const refAccepted = (p: string): ReadonlyArray<readonly [label: string, name: string]> =>
  REF_ACCEPT.map(([label, make]) => [label, make(p)]);

/** Every break applied to every good name. */
export const refRefused = (p: string): ReadonlyArray<readonly [label: string, name: string]> =>
  refAccepted(p).flatMap(([goodLabel, good]) =>
    REF_REFUSE.map(([label, make]): readonly [string, string] => [
      `${label} (on ${goodLabel})`,
      make(good),
    ]),
  );

const HEADS = "refs/heads/";

/** A branch name's accepted classes: refName's classes under refs/heads/, and the trap `refs/heads/x`. */
export const branchAccepted = (
  p: string,
): ReadonlyArray<readonly [label: string, name: string]> => [
  ...refAccepted(p)
    .filter(([label, name]) => name.startsWith(HEADS) && label !== "a part starting with a dash")
    .map(([label, name]): readonly [string, string] => [label, name.slice(HEADS.length)]),
  ["a branch that is named like a ref", `refs/heads/${p}`],
];

/** A branch name's refused classes: a leading dash, HEAD, the empty name, and refName's refusals under refs/heads/. */
export const branchRefused = (p: string): ReadonlyArray<readonly [label: string, name: string]> => [
  ["a leading dash", `-${p}`],
  ["a lone dash", "-"],
  ["HEAD", "HEAD"],
  ["the empty name", ""],
  ...refRefused(p)
    .filter(([, name]) => name.startsWith(HEADS) && name.length > HEADS.length)
    .map(([label, name]): readonly [string, string] => [label, name.slice(HEADS.length)]),
];

// ---------------------------------------------------------------------------------------------------------
// Messages and signatures
// ---------------------------------------------------------------------------------------------------------

/** A short line of text with no newline: letters, spaces and wide characters. */
export const wordArb: Arbitrary.Arbitrary<string> = alphabetText(
  [...LETTERS, " ", ...WIDE],
  0,
  20,
).pipe(Arbitrary.map((raw) => `w${raw}z`));

export const MESSAGE_CLASSES = [
  "empty",
  "no trailing newline",
  "one trailing newline",
  "several trailing newlines",
  "leading blank lines",
  "CRLF",
  "a lone CR",
  "a tab",
  "a NUL",
  "a character past U+024F inside the Basic Multilingual Plane",
  "a character from U+E000 to U+FFFF",
  "a character outside the Basic Multilingual Plane",
  "long text",
  "header-looking lines",
] as const;

export const messageVariants = (
  base: string,
): ReadonlyArray<readonly [label: string, text: string]> => [
  ["empty", ""],
  ["no trailing newline", base],
  ["one trailing newline", `${base}\n`],
  ["several trailing newlines", `${base}\n\n\n`],
  ["leading blank lines", `\n\n${base}\n`],
  ["CRLF", `${base}\r\n${base}\r\n`],
  ["a lone CR", `${base}\r${base}\n`],
  ["a tab", `${base}\t${base}\n`],
  ["a NUL", `${base}\u0000${base}\n`],
  ["a character past U+024F inside the Basic Multilingual Plane", `${base}\u8BBE\n`],
  ["a character from U+E000 to U+FFFF", `${base}\uFF5A\n`],
  ["a character outside the Basic Multilingual Plane", `${base}\u{1F600}\n`],
  ["long text", `${base}\n`.repeat(Math.ceil(10_001 / (base.length + 1)))],
  ["header-looking lines", `parent ${"b".repeat(40)}\ngpgsig ${base}\n\n${base}\n`],
];

/** A signature as the commit's plain value holds it. */
interface PlainSignature {
  readonly name: string;
  readonly email: string;
  readonly at: { readonly seconds: number; readonly offset: string };
}

export interface FlatSignature {
  readonly name: string;
  readonly email: string;
  readonly seconds: number;
  readonly offset: string;
}

export const OFFSETS = ["+0000", "-0000", "+0530", "+0545", "-1200", "+1400"] as const;

export const SIGNATURE_CLASSES = [
  "an empty name",
  "a space at the start of a name",
  "a space inside a name",
  "a space at the end of a name",
  "a tab inside a name",
  "an empty email",
  "an email with a space",
  "a character past U+024F inside the Basic Multilingual Plane",
  "a character outside the Basic Multilingual Plane",
  "a name past 200 characters",
  "seconds 0",
  "seconds past 2^32",
  "the offset +0000",
  "the offset -0000",
  "the offset +0530",
  "the offset +0545",
  "the offset -1200",
  "the offset +1400",
] as const;

/** A drawn signature: a name and an email that no class has bent yet. */
export const flatSignatureArb: Arbitrary.Arbitrary<FlatSignature> = Arbitrary.all({
  name: alphabetText([...LETTERS, ...WIDE], 0, 10).pipe(Arbitrary.map((raw) => `n${raw}z`)),
  email: alphabetText(LETTERS, 0, 10).pipe(Arbitrary.map((raw) => `${raw}@example.test`)),
  seconds: intBetween(1, 4_000_000_000),
  offset: pick(OFFSETS),
});

export const signatureVariants = (
  base: FlatSignature,
): ReadonlyArray<readonly [label: string, flat: FlatSignature]> => [
  ["an empty name", { ...base, name: "" }],
  ["a space at the start of a name", { ...base, name: ` ${base.name}` }],
  ["a space inside a name", { ...base, name: `${base.name} ${base.name}` }],
  ["a space at the end of a name", { ...base, name: `${base.name} ` }],
  ["a tab inside a name", { ...base, name: `${base.name}\t${base.name}` }],
  ["an empty email", { ...base, email: "" }],
  ["an email with a space", { ...base, email: `a b${base.email}` }],
  [
    "a character past U+024F inside the Basic Multilingual Plane",
    { ...base, name: `${base.name}\u8BBE` },
  ],
  ["a character outside the Basic Multilingual Plane", { ...base, name: `${base.name}\u{1F600}` }],
  [
    "a name past 200 characters",
    { ...base, name: base.name.repeat(Math.ceil(201 / base.name.length)) },
  ],
  ["seconds 0", { ...base, seconds: 0 }],
  ["seconds past 2^32", { ...base, seconds: 4_294_967_296 + base.seconds }],
  ...OFFSETS.map((offset): readonly [string, FlatSignature] => [
    `the offset ${offset}`,
    { ...base, offset },
  ]),
];

/** Fields git's format cannot hold, each one break of a good signature, as the plain value a decode takes. */
export const signatureRefusals = (
  base: FlatSignature,
): ReadonlyArray<readonly [label: string, plain: PlainSignature]> => {
  const plain = (flat: FlatSignature): PlainSignature => toPlain(flat);

  return [
    ["a name with <", plain({ ...base, name: `${base.name}<x` })],
    ["a name with >", plain({ ...base, name: `${base.name}>x` })],
    ["a name with a line break", plain({ ...base, name: `${base.name}\nx` })],
    ["an email with >", plain({ ...base, email: `${base.email}>x` })],
    ["an email with a line break", plain({ ...base, email: `${base.email}\nx` })],
    ["the offset +9999", plain({ ...base, offset: "+9999" })],
    ["an offset with no sign", plain({ ...base, offset: "0530" })],
    ["fractional seconds", plain({ ...base, seconds: base.seconds + 0.5 })],
    ["negative seconds", plain({ ...base, seconds: -1 })],
  ];
};

export const toPlain = (flat: FlatSignature): PlainSignature => ({
  name: flat.name,
  email: flat.email,
  at: { seconds: flat.seconds, offset: flat.offset },
});

// ---------------------------------------------------------------------------------------------------------
// Tree ids, modes and paths
// ---------------------------------------------------------------------------------------------------------

/** A path as a drawn value: one to three good parts joined by `/`. Each part starts with `p`, so no rule of `Path` touches it. */
export const pathArb: Arbitrary.Arbitrary<string> = Arbitrary.array(partArb, {
  minLength: 1,
  maxLength: 3,
}).pipe(Arbitrary.map((parts) => parts.join("/")));

export const MODE_ACCEPT = ["100644", "100755", "120000"] as const;

/** Each refused form of a file mode, with the class it stands for. */
export const MODE_REFUSALS: ReadonlyArray<readonly [label: string, text: string]> = [
  ["a submodule", "160000"],
  ["a folder with a leading zero", "040000"],
  ["a folder", "40000"],
  ["a mode with three digits", "644"],
  ["a mode git does not write", "100664"],
  ["the empty text", ""],
];

const ENDS_OF_THE_IGNORED = ["\u200C", "\u200F", "\u202A", "\u202E", "\u206A", "\u206F", "\uFEFF"];

/** Each part that git's own check calls `.git` (checked with `git fsck --strict` on git 2.40.1, one class each). */
export const DOT_GIT_FORMS: ReadonlyArray<readonly [label: string, part: string]> = [
  ["the part .git", ".git"],
  ["the part .GIT in capitals", ".GIT"],
  ["the part .Git in mixed case", ".Git"],
  ["a trailing space", ".git "],
  ["two trailing spaces", ".git  "],
  ["a trailing dot", ".git."],
  ["capitals with a dot and a space after", ".GIT. "],
  ["a space and a dot after", ".git ."],
  ["the short name git~1", "git~1"],
  ["the short name GIT~1 in capitals", "GIT~1"],
  ["the short name git~1 with a trailing space", "git~1 "],
  ["the short name git~1 with a trailing dot", "git~1."],
  ["a stream name .git:x", ".git:x"],
  ["a stream name with nothing after the colon", ".git:"],
  ...ENDS_OF_THE_IGNORED.map((c): readonly [string, string] => [
    `U+${c.charCodeAt(0).toString(16).toUpperCase()} inside, a character git's HFS check ignores`,
    `.g${c}it`,
  ]),
  ["U+200C after, a character git's HFS check ignores", ".git\u200C"],
  ["U+200C before, a character git's HFS check ignores", "\u200C.git"],
  ["U+FEFF after, a character git's HFS check ignores", ".git\uFEFF"],
  ["U+FEFF before, a character git's HFS check ignores", "\uFEFF.git"],
  // NTFS reads a backslash as a folder separator, so a piece between backslashes is a name of its own (checked with
  // `git fsck --strict` on git 2.40.1).
  [".git after a backslash", "x\\.git"],
  [".git before a backslash", ".git\\x"],
  ["git~1 after a backslash", "x\\git~1"],
  ["git~1 before a backslash", "git~1\\x"],
  [".git in capitals after a backslash, with a trailing space", "x\\.GIT "],
  [".git in capitals with U+200C inside, a character git's HFS check ignores", ".G\u200CIT"],
  [".git in capitals with U+202E inside, a character git's HFS check ignores", ".Gi\u202Et"],
];

/** Parts next to those git's check refuses, which git accepts: a rule that reaches too far is seen here. */
export const NEAR_DOT_GIT: ReadonlyArray<readonly [label: string, part: string]> = [
  ["the part .gitx", ".gitx"],
  ["the part git", "git"],
  ["the part ..a", "..a"],
  ["the part a.", "a."],
  ["the part .git2", ".git2"],
  ["the part git~2", "git~2"],
  ["the part git~10", "git~10"],
  ["U+200B inside .git, which git does not ignore", ".g\u200Bit"],
  ["U+2010 inside .git, just past the ignored U+200C to U+200F", ".g\u2010it"],
  ["U+2029 inside .git, just before the ignored U+202A to U+202E", ".g\u2029it"],
  ["U+202F inside .git, just past the ignored U+202A to U+202E", ".g\u202Fit"],
  ["U+2069 inside .git, just before the ignored U+206A to U+206F", ".g\u2069it"],
  ["U+2070 inside .git, just past the ignored U+206A to U+206F", ".g\u2070it"],
  ["U+FEFE inside .git, just before the ignored U+FEFF", ".g\uFEFEit"],
  [
    ".git with U+200C inside after a backslash: an HFS volume has no folders to split",
    "x\\.g\u200Cit",
  ],
  ["U+200C before .git, then a backslash", "\u200C.git\\x"],
  [".git, U+200C, then a backslash", ".git\u200C\\x"],
  ["a backslash and git~2", "x\\git~2"],
];

/** The names that are on JavaScript's object prototype: a store that keeps paths in a plain object loses them. */
export const PROTOTYPE_NAMES = ["__proto__", "constructor", "hasOwnProperty", "toString"] as const;

/** Each accepted class of path, made from a drawn path `p`. */
export const pathAccepted = (p: string): ReadonlyArray<readonly [label: string, path: string]> => [
  ["plain", p],
  ["a character past U+024F inside the Basic Multilingual Plane", `${p}\u8BBE`],
  ["a character outside the Basic Multilingual Plane", `${p}\u{1F600}`],
  ["a character from U+E000 to U+FFFF", `${p}\uFF5A`],
  ["a space", `${p} z`],
  ["a line break", `${p}\nz`],
  ["a tab and a carriage return", `${p}\t\rz`],
  ["a backslash", `${p}\\z`],
  ["a leading dash", `-${p}`],
  ["a leading quote", `"${p}`],
  ["a part of 300 bytes", `${p}/${"a".repeat(300)}`],
  ["forty folders deep", Array.from({ length: 40 }, () => p).join("/")],
  ...NEAR_DOT_GIT.flatMap(([label, part]): ReadonlyArray<readonly [string, string]> => [
    [label, part],
    [`${label}, as a folder in the middle`, `${p}/${part}/${p}`],
  ]),
  ...PROTOTYPE_NAMES.flatMap((name): ReadonlyArray<readonly [string, string]> => [
    [`the name ${name}`, name],
    [`the name ${name} as a folder`, `${name}/${p}`],
    [`the name ${name} deep`, `${p}/${name}`],
  ]),
];

/** Each refused class of path, made from a drawn path `p`: one break at a time, in a path every other rule lets through. */
export const pathRefused = (p: string): ReadonlyArray<readonly [label: string, path: string]> => [
  ["an empty part: the empty text", ""],
  ["an empty part: a leading slash", `/${p}`],
  ["an empty part: a trailing slash", `${p}/`],
  ["an empty part: two slashes inside", `${p}//${p}`],
  ["a part .: alone", "."],
  ["a part .: first", `./${p}`],
  ["a part .: inside", `${p}/./${p}`],
  ["a part .: last", `${p}/.`],
  ["a part ..: alone", ".."],
  ["a part ..: first", `../${p}`],
  ["a part ..: inside", `${p}/../${p}`],
  ["a part ..: last", `${p}/..`],
  ...DOT_GIT_FORMS.flatMap(([label, part]): ReadonlyArray<readonly [string, string]> => [
    [`.git form, ${label}: at the top`, part],
    [`.git form, ${label}: as a folder`, `${part}/${p}`],
    [`.git form, ${label}: three folders deep`, `a/b/c/${part}`],
  ]),
  ["a NUL: inside a part", `${p}\u0000${p}`],
  ["a NUL: alone as a part", `${p}/\u0000`],
  ["a NUL: first in a part", `\u0000${p}`],
  ["a NUL: last in a path", `${p}\u0000`],
  ["a lone surrogate: a high one inside", `${p}\uD800${p}`],
  ["a lone surrogate: a low one inside", `${p}\uDC00${p}`],
  ["a lone surrogate: one at the end", `${p}\uD800`],
];

// ---------------------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------------------

/** Duration text across units, as `Duration.fromInput` reads it: `"10 seconds"`. Always more than zero. */
const durationTextArb: Arbitrary.Arbitrary<string> = Arbitrary.all({
  amount: intBetween(1, 9_999),
  unit: pick(["millis", "seconds", "minutes", "hours"]),
}).pipe(Arbitrary.map(({ amount, unit }) => `${amount} ${unit}`));

const textMillis = (text: string): number =>
  Duration.toMillis(Schema.decodeSync(Schema.DurationFromString)(text));

/** The longest a fetch holds its folder: the remote limit and two kill waits. A stale age must be above it. */
export const staleFloor = (limits: { readonly remote: string; readonly kill: string }): number =>
  textMillis(limits.remote) + 2 * textMillis(limits.kill);

/** Positive whole counts, a time limit, a remote limit, a kill wait and a stale age, each time as duration text: what the settings accept. The stale age is above `staleFloor`, by a drawn number of milliseconds. */
export const limitsArb = Arbitrary.all({
  commits: intBetween(1, 1_000_000_000),
  refs: intBetween(1, 1_000_000_000),
  bytes: intBetween(1, 1_000_000_000),
  files: intBetween(1, 1_000_000_000),
  diff: intBetween(1, 1_000_000_000),
  blob: intBetween(1, 1_000_000_000),
  time: durationTextArb,
  remote: durationTextArb,
  kill: durationTextArb,
  above: intBetween(1, 1_000_000_000),
}).pipe(
  Arbitrary.map(({ above, ...limits }) => ({
    ...limits,
    stale: `${staleFloor(limits) + above} millis`,
  })),
);
