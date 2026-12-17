// Generators for the laws of globs kinds (ticket 3668, plan https://github.com/kamp-us/tea-fabrika/issues/3668, laws L1
// to L7): a kind whose records are the files its globs name, from anywhere in the repo, and the walk that skips `.git/`
// and what the root `.gitignore` ignores. Each disk is held in memory (Records.files.test-support.ts), and each oracle
// is written from the draw, never from the code.
import { Arbitrary, Option, Schema } from "effect";

import { type KindText, pick, prompt, WORDS, word } from "./Records.files.test-support.ts";

const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const words = (minLength: number, maxLength: number) =>
  Arbitrary.array(pick(WORDS), { minLength, maxLength });

/** A TOML array of basic strings: JSON's escapes are TOML's. */
const tomlList = (items: ReadonlyArray<string>) =>
  `[${items.map((item) => JSON.stringify(item)).join(", ")}]`;

/** A globs kind as a settings file writes it: `files` and no `path`. */
export const globsKind = (
  name: string,
  globs: ReadonlyArray<string>,
  text = `Files named by globs, ${name}.`,
): KindText => ({
  name,
  path: "",
  prompt: text,
  without: ["path"],
  extra: { files: tomlList(globs) },
});

// ---- (a) kind blocks

/** (a) Which of `path` and `files` a kind block writes. */
const KEY_SETS = ["path only", "files only", "both", "neither"] as const;

type KeySet = (typeof KEY_SETS)[number];

/** (a) One kind block: a name, a prompt and one of the four key sets, each passing every other check. */
export const keyedKind = Arbitrary.all({
  name: word,
  prompt,
  keys: pick(KEY_SETS),
  globs: Arbitrary.array(pick(["**/GLOSSARY.md", "docs/*.md", "!**/README.md", "*.md"]), {
    minLength: 1,
    maxLength: 3,
  }),
});

/** (a) One draw of `keyedKind`. */
interface KeyedKind {
  readonly name: string;
  readonly prompt: string;
  readonly keys: KeySet;
  readonly globs: ReadonlyArray<string>;
}

/** (a) The kind block a draw writes. */
export const keyedText = ({ name, prompt: text, keys, globs }: KeyedKind): KindText => {
  const files = { files: tomlList(globs) };

  switch (keys) {
    case "path only":
      return { name, path: `${name}/`, prompt: text };
    case "files only":
      return { name, path: "", prompt: text, without: ["path"], extra: files };
    case "both":
      return { name, path: `${name}/`, prompt: text, extra: files };
    case "neither":
      return { name, path: "", prompt: text, without: ["path"] };
  }
};

// ---- (b) globs

/** (b) A good glob: one to four parts, each a word, `*`, `**` or `*.md`, and maybe a leading `!`. */
export const goodGlob = Arbitrary.all({
  parts: Arbitrary.array(pick([...WORDS, "*", "**", "*.md", "GLOSSARY.md"]), {
    minLength: 1,
    maxLength: 4,
  }),
  not: pick([false, false, true]),
}).pipe(Arbitrary.map(({ parts, not }) => `${not ? "!" : ""}${parts.join("/")}`));

/**
 * (b) The faults of a glob: empty, `!` alone, a leading `/`, a `\`, an empty, `.` or `..` part, and a brace that
 * expands to a `..` part, which only `PathFilter` itself sees.
 */
export const GLOB_FAULTS = [
  "empty",
  "! alone",
  "leading /",
  "backslash",
  "empty part",
  ". part",
  ".. part",
  "brace to ..",
] as const;

/** (b) A good glob broken one way. Each is still a string, so it reaches the glob check. */
export const brokenGlob = (fault: (typeof GLOB_FAULTS)[number], good: string, at: string) => {
  const bare = good.startsWith("!") ? good.slice(1) : good;

  switch (fault) {
    case "empty":
      return "";
    case "! alone":
      return "!";
    case "leading /":
      return `/${bare}`;
    case "backslash":
      return `${at}\\${bare}`;
    case "empty part":
      return `${at}//${bare}`;
    case ". part":
      return `${at}/./${bare}`;
    case ".. part":
      return `${at}/../${bare}`;
    case "brace to ..":
      return `{..,${at}}/${bare}`;
  }
};

// ---- (c) disks

/** (c) Folder names a `.gitignore` may name, never one of `WORDS`, so a drawn folder is ignored only when meant. */
const IGNORED_WORDS = ["cache", "build", "tmp"] as const;

/** (c) Where a file sits: in plain folders, or under a folder the walk skips when the `.gitignore` names it. */
const UNDER = ["plain", "plain", "node_modules", "worktree", ".git", "ignored"] as const;

/** (c) A file's name: two that a globs kind keeps and one its `!` glob leaves out. */
const NAMES = ["GLOSSARY.md", "notes.md", "drop.md"] as const;

/** (c) The globs of the globs kind the disks are drawn for: every `.md`, but `drop.md`. */
export const DISK_GLOBS = ["**/*.md", "!**/drop.md"] as const;

/** (c) One drawn file. */
export const drawnFile = Arbitrary.all({
  folders: words(0, 4),
  name: pick(NAMES),
  under: pick(UNDER),
  nested: pick([false, true]),
  worktree: pick(WORDS),
  ignored: pick(IGNORED_WORDS),
});

/** (c) One draw of `drawnFile`. */
interface DrawnFile {
  readonly folders: ReadonlyArray<string>;
  readonly name: string;
  readonly under: (typeof UNDER)[number];
  readonly nested: boolean;
  readonly worktree: string;
  readonly ignored: string;
}

/** (c) A root `.gitignore`: none, or one that names some of the skipped folders. */
export const drawnIgnore = Arbitrary.schema(
  Schema.Option(
    Schema.Struct({
      nodeModules: Schema.Boolean,
      worktrees: Schema.Boolean,
      words: Schema.Array(Schema.Literals(IGNORED_WORDS)),
    }),
  ),
);

type Ignore = Option.Option<{
  readonly nodeModules: boolean;
  readonly worktrees: boolean;
  readonly words: ReadonlyArray<(typeof IGNORED_WORDS)[number]>;
}>;

/** (c) A drawn file's path from the root, under `base` (`""` for the root). */
export const placeFile = (file: DrawnFile, base = ""): string => {
  const rest = [...file.folders, file.name].join("/");
  const first = file.nested && file.folders.length > 0 ? `${file.folders[0]}/` : "";

  switch (file.under) {
    case "plain":
      return `${base}${rest}`;
    case "node_modules":
      return `${base}${first}node_modules/${rest}`;
    case "worktree":
      return `.claude/worktrees/${file.worktree}/${base}${rest}`;
    case ".git":
      return `.git/${base}${rest}`;
    case "ignored":
      return `${base}${first}${file.ignored}/${rest}`;
  }
};

/** (c) The `.gitignore` text of a draw: its lines, a comment and a blank line among them. */
export const ignoreText = (ignore: Option.Option.Value<Ignore>) =>
  [
    "# Drawn for a law.",
    ...(ignore.nodeModules ? ["node_modules"] : []),
    ...(ignore.worktrees ? [".claude/worktrees"] : []),
    "",
    ...ignore.words,
  ].join("\n");

/** (c) Whether the walk skips a path: inside `.git/`, or inside a folder the drawn `.gitignore` names. */
export const skipped = (path: string, ignore: Ignore): boolean => {
  const folders = path.split("/").slice(0, -1);

  if (folders[0] === ".git") {
    return true;
  }

  return Option.match(ignore, {
    onNone: () => false,
    onSome: (named) =>
      (named.nodeModules && folders.includes("node_modules")) ||
      (named.worktrees && path.startsWith(".claude/worktrees/")) ||
      named.words.some((each) => folders.includes(each)),
  });
};

/** Code-unit order. */
export const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The distinct paths of a draw, with no path that is another's folder: a disk holds no file and folder of one name. */
export const distinctPaths = (paths: ReadonlyArray<string>): ReadonlyArray<string> => {
  const unique = [...new Set(paths)];

  return unique.filter((path) => !unique.some((other) => other.startsWith(`${path}/`)));
};

// ---- (d) nested files

/** (d) A package folder name, never one of `WORDS`, so a drawn folder outside it is never inside it. */
const PACKAGES = ["pkg", "lib", "app"] as const;

/** (d) Files named `NOTE.md`, inside the package or outside it, some in the folder the package's `!` glob names. */
export const nestedDraw = Arbitrary.all({
  pkg: pick(PACKAGES),
  drop: pick(WORDS),
  files: Arbitrary.array(
    Arbitrary.all({
      inside: pick([true, false]),
      dropped: pick([false, true]),
      folders: words(0, 2),
    }),
    { minLength: 1, maxLength: 8 },
  ),
});

// ---- (e) wordings

/** (e) A wording found in one file only: a made-up word no other text holds, and where its file sits. */
export const wordingDraw = Arbitrary.all({
  folders: words(2, 4),
  ignored: pick(IGNORED_WORDS),
  stem: between(100, 999),
});
