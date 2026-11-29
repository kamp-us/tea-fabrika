// What the branch law reads (B1): the generators of the plan's classes (a) to (d), and git's own rules for a ref name, written as the test's own copy so a
// case is valid whatever the code under test does.
import { Arbitrary, Array as Arr } from "effect";
import { ALNUM, between, LOWER, pick, text } from "./GitHubBuildHost.test-support.ts";

/** The characters of an entry id, so of a build id: letters, digits, `-`, `_`, `.` and `:`. */
const ID_CHARS = [...ALNUM, "-", "_", ".", ":"];

/** The longest part of a ref CI writes: one part of a ref is one file name, at most 255 bytes on the common file systems, and 200 leaves room. */
const PART_LIMIT = 200;

// ---- the branch name: the plan's classes (a) to (d)

/** What a branch law draws once: the fill of each id, and the pieces of the prefixes and of the names CI never made. */
export const branchTexture = Arbitrary.all({
  single: pick(ID_CHARS),
  middle: text(ID_CHARS, 60, 60),
  long: text(ID_CHARS, 255, 255),
  word: text(LOWER, 1, 12),
  part: text([...ALNUM, "-"], 1, 20),
  parts: between(1, 4),
  over: text(ALNUM, PART_LIMIT + 1, PART_LIMIT + 40),
  short: text(ALNUM, 1, PART_LIMIT - 1),
});

type BranchTexture = typeof branchTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The marks the plan's class (a) holds in every id longer than one character: `_`, `.`, `:`, `-`, `..`, a leading `.`, `__` and `_c`. */
const MARKED = "._.:-..__x_c";

/** An id of exactly `length` characters made of a fill, with `MARKED` at its start when it is long enough to hold it. */
const marked = (fill: string, length: number): string =>
  length >= MARKED.length ? `${MARKED}${fill}`.slice(0, length) : fill.slice(0, length);

/** The plan's class (a): build ids of 1, 60 and 255 characters, each longer one holding every mark. */
export const buildIds = (texture: BranchTexture): ReadonlyArray<string> => [
  texture.single,
  marked(texture.middle, 60),
  marked(texture.long, 255),
  // An id whose escapes fall on a part's edge: 199 plain characters, then `:`, which is written `_c` across the cut.
  `${"a".repeat(PART_LIMIT - 1)}:${texture.middle}`.slice(0, 255),
];

/** The plan's class (c): prefixes the setting takes, the two the plan names and one drawn. */
export const goodPrefixes = (texture: BranchTexture): ReadonlyArray<string> => [
  "kalfa-ci",
  "a/b-c",
  Array.from({ length: texture.parts }, (_, index) => `${Arr.getUnsafe(ALNUM, index * 7)}${texture.part}`).join("/"),
];

/** The plan's class (d): prefixes the setting refuses, each with what it breaks. */
export const badPrefixes: ReadonlyArray<{ readonly label: string; readonly value: string }> = [
  { label: "empty", value: "" },
  { label: "an empty part", value: "a//b" },
  { label: "a part that starts with a dot", value: ".a" },
  { label: "a part that ends .lock", value: "a.lock" },
  { label: "a colon", value: "a:b" },
  { label: "a trailing slash", value: "-a/" },
];

/** The plan's class (b): names CI never made under a prefix, each with why it is not CI's. */
export const strangeNames = (
  prefix: string,
  texture: BranchTexture,
): ReadonlyArray<{ readonly label: string; readonly name: string }> => [
  { label: "another prefix", name: `other${texture.word}/build_c${texture.word}` },
  { label: "the bare prefix", name: prefix },
  { label: "the prefix and a slash", name: `${prefix}/` },
  { label: "a name that only starts like the prefix", name: `${prefix}${texture.word}/build_c${texture.word}` },
  { label: "an unknown escape", name: `${prefix}/${texture.word}_x` },
  { label: "a lone escape mark at the end", name: `${prefix}/${texture.word}_` },
  { label: "a part over 200 characters", name: `${prefix}/${texture.over}` },
  {
    label: "a part before the last one shorter than 200 characters",
    name: `${prefix}/${texture.short}/${texture.word}`,
  },
  { label: "an empty last part", name: `${prefix}/${"a".repeat(PART_LIMIT)}/` },
  { label: "a dot written as itself", name: `${prefix}/${texture.word}.${texture.word}` },
  { label: "a colon written as itself", name: `${prefix}/${texture.word}:${texture.word}` },
  { label: "a build id over 255 characters", name: `${prefix}/${"a".repeat(PART_LIMIT)}/${"b".repeat(56)}` },
  { label: "main", name: "main" },
];

/**
 * Whether a branch name is one git takes, by git's own rules for a ref (`git check-ref-format`): no part empty, starting with `.` or ending `.lock`; no
 * `..`, `@{`, control character, space, `~`, `^`, `:`, `?`, `*`, `[` or `\`; not ending with `.` or `/`; and, for CI, no part over 200 characters.
 */
export const isRefName = (name: string): boolean => {
  const parts = name.split("/");

  return (
    name.length > 0 &&
    !name.endsWith(".") &&
    !name.includes("..") &&
    !name.includes("@{") &&
    ![...name].some((each) => (each.codePointAt(0) ?? 0) <= 0x20 || each === "\u007f" || "~^:?*[\\".includes(each)) &&
    parts.every(
      (part) => part.length > 0 && part.length <= PART_LIMIT && !part.startsWith(".") && !part.endsWith(".lock"),
    )
  );
};
