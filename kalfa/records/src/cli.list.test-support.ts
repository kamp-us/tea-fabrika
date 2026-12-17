// Stand-ins and generators for the laws of `kalfa records` and `kalfa records <kind>` (ticket 2272,
// .kalfa/quests/records-list-2272-PLAN.md): the repo held in memory, so no law reads a disk, starts git or reads the
// environment.
//
// `listLayers(disk, here)` is what `kalfa` gives the `records` command, on one disk (Records.files.test-support.ts): its file
// system, a `Path` whose relative paths start at the repo root, as `kalfa` roots a subcommand's, the user's folder at
// `HOME` and the host `Command.runWith` asks for. Its
// `History` dies on any call, since only `search` may read git history (ticket 3667, law L19); a search law hands in
// its own stand-in and the variables it sets.
import * as Subcommand from "@kalfa/cli/Subcommand";
import {
  Arbitrary,
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Path,
  Stdio,
  Terminal,
} from "effect";
import { ChildProcessSpawner } from "effect/process";

import { History } from "./History.ts";
import {
  type Disk,
  fileSystem,
  HOME,
  type KindText,
  pick,
  ROOT,
  WORDS,
} from "./Records.files.test-support.ts";

/** `Path` with relative paths from the repo root. */
const rooted = Layer.effect(
  Path.Path,
  Effect.map(Path.Path, (path) =>
    Path.make({ ...path, resolve: (...segments) => path.resolve(ROOT, ...segments) }),
  ),
).pipe(Layer.provide(Path.layer));

/** What `Command.runWith` asks of its host, none of which a command may use: a terminal, the streams and a spawner. */
const host = Layer.mergeAll(
  Stdio.layerTest({}),
  Layer.succeed(
    Terminal.Terminal,
    Terminal.make({
      columns: Effect.succeed(80),
      rows: Effect.succeed(24),
      size: Effect.die("unused"),
      readInput: Effect.die("unused"),
      readLine: Effect.die("unused"),
      display: () => Effect.void,
    }),
  ),
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(() => Effect.die("unused")),
  ),
);

/** The home folder `~` names, `$HOME`: not the user's settings folder, `$KALFA_HOME`. */
export const HOME_FOLDER = "/house";

/** A `History` that dies on any call: the listing verbs never read git history. */
const noHistory = Layer.succeed(History)(
  History.of({
    top: () => Effect.die(new Error("History.top was called")),
    remotes: () => Effect.die(new Error("History.remotes was called")),
    deleted: () => Effect.die(new Error("History.deleted was called")),
  }),
);

/** What `kalfa` gives the `records` command, on one disk. */
export const listLayers = (
  disk: Disk,
  here: string = ROOT,
  options: {
    readonly history?: Layer.Layer<History>;
    readonly env?: Readonly<Record<string, string>>;
  } = {},
) => {
  return Layer.mergeAll(
    Layer.succeed(FileSystem.FileSystem)(fileSystem(disk)),
    rooted,
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({ KALFA_HOME: HOME, HOME: HOME_FOLDER, ...options.env }),
    ),
    options.history ?? noHistory,
    // The folders `kalfa` gives every subcommand: the repo's root, and the folder it ran in.
    Layer.succeed(Subcommand.Folders)({ root: ROOT, here }),
    host,
  );
};

/**
 * Undoes the listing's escape of one field: JSON's escapes, so a field read as a JSON string's insides gives the text
 * back. A raw `"` is not escaped by the listing, so it is escaped here first.
 */
const unescape = (field: string): string => JSON.parse(`"${field.replaceAll('"', '\\"')}"`);

/** A line's fields, each unescaped. */
export const fields = (line: string) => line.split("\t").map(unescape);

// ---- record text

// A YAML double-quoted string: every character outside printable ASCII, and `"` and `\`, written as an escape, so a
// tab, a line break, U+2028 or a character outside the first plane reads back as itself.
export const yamlQuote = (text: string) =>
  `"${[...text]
    .map((character) => {
      const point = character.codePointAt(0) ?? 0;

      if (character === '"' || character === "\\") {
        return `\\${character}`;
      }

      if (point >= 0x20 && point < 0x7f) {
        return character;
      }

      return point > 0xffff
        ? `\\U${point.toString(16).padStart(8, "0")}`
        : `\\u${point.toString(16).padStart(4, "0")}`;
    })
    .join("")}"`;

/** A record of `kind` whose summary is `summary`: in the field its kind names, or as its first level-one heading. */
export const withSummary = (kind: KindText, summary: string) =>
  kind.summary === undefined
    ? `# ${summary}\n\nA body.\n`
    : `---\ntitle: a record\n${kind.summary}: ${yamlQuote(summary)}\n---\n\n# A title\n\nA body.\n`;

/** (d) The ways a record has no summary, by kind: a field kind's and a heading kind's. */
export const FIELD_FAULTS = [
  "no field",
  "blank field",
  "spaces field",
  "number field",
  "no frontmatter",
] as const;

export const HEADING_FAULTS = [
  "no heading",
  "heading in a code block",
  "level-two heading",
  "empty file",
] as const;

type Fault = (typeof FIELD_FAULTS)[number] | (typeof HEADING_FAULTS)[number];

/** A record of `kind` with no summary, the way `fault` says. A fault of the other kind's sort gives its first own. */
export const withoutSummary = (kind: KindText, fault: Fault): string => {
  if (kind.summary !== undefined) {
    const field = kind.summary;

    switch (fault) {
      case "blank field":
        return `---\n${field}: ""\n---\n\n# A title\n`;
      case "spaces field":
        return `---\n${field}: "   "\n---\n\n# A title\n`;
      case "number field":
        return `---\n${field}: 3\n---\n\n# A title\n`;
      case "no frontmatter":
        return "# A title\n\nA body.\n";
      default:
        return `---\nother-${field}: a line\n---\n\n# A title\n`;
    }
  }

  switch (fault) {
    case "heading in a code block":
      return "A body.\n\n```md\n# Not a title\n```\n";
    case "level-two heading":
      return "## A section\n\nA body.\n";
    case "empty file":
      return "";
    default:
      return "A body with no title.\n";
  }
};

// ---- generators

/** (b) The characters that could break a line or rewrite a terminal, and the one that undoes the escape. */
const UNSAFE = [
  "\t",
  "\n",
  "\r",
  "\\",
  "\u001b",
  "\u0007",
  "\u2028",
  "\u2029",
  "\u200b",
  "\u{1F375}",
  '"',
] as const;

/** (b) Text that starts and ends with a plain word, so it is trimmed and not blank, with unsafe characters inside. */
export const unsafeText = Arbitrary.all({
  first: pick(WORDS),
  middle: Arbitrary.array(pick([...WORDS, ...UNSAFE]), { minLength: 1, maxLength: 6 }),
  last: pick(WORDS),
}).pipe(Arbitrary.map(({ first, middle, last }) => `${first} ${middle.join("")} ${last}`));

/** (b) A file name's stem that holds a character a terminal or a line must not see raw. */
export const unsafeStem = Arbitrary.all({
  first: pick(WORDS),
  bit: pick(["\t", "\u001b", "\u2028", "\u200b", "\u{1F375}", "\n"]),
  last: pick(WORDS),
}).pipe(Arbitrary.map(({ first, bit, last }) => `${first}${bit}${last}`));

/** (c) Where a file sits under a kind's folder, and whether it is a record. */
const SHAPES = [
  "top",
  "one down",
  "two down",
  "three down",
  "top README",
  "nested README",
  "png",
  "txt",
] as const;

export const placeOf = (
  shape: (typeof SHAPES)[number],
  folder: string,
  a: string,
  b: string,
  c: string,
): { readonly path: string; readonly record: boolean } => {
  switch (shape) {
    case "top":
      return { path: `${folder}${a}.md`, record: true };
    case "one down":
      return { path: `${folder}${a}/${b}.md`, record: true };
    case "two down":
      return { path: `${folder}${a}/${b}/${c}.md`, record: true };
    case "three down":
      return { path: `${folder}${a}/${b}/${c}/${a}.md`, record: true };
    case "top README":
      return { path: `${folder}README.md`, record: false };
    case "nested README":
      return { path: `${folder}${a}/README.md`, record: true };
    case "png":
      return { path: `${folder}${a}.png`, record: false };
    case "txt":
      return { path: `${folder}${a}.txt`, record: false };
  }
};

/** (c) Drawn files under one folder. */
export const shapes = Arbitrary.array(
  Arbitrary.all({ shape: pick(SHAPES), a: pick(WORDS), b: pick(WORDS), c: pick(WORDS) }),
  { minLength: 1, maxLength: 10 },
);

/** (e) The ways a name is no kind's: another word, a kind's name with its first letter in capitals, or one letter dropped. */
export const UNKNOWN = ["another word", "capital", "a letter dropped"] as const;

export const unknownName = (
  names: ReadonlyArray<string>,
  how: (typeof UNKNOWN)[number],
  other: string,
) => {
  const name = names[0] ?? other;

  switch (how) {
    case "another word":
      return other;
    case "capital":
      return `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`;
    case "a letter dropped":
      return name.slice(0, -1);
  }
};

/**
 * What `kalfa` itself gives a subcommand on one disk (ticket 3668, law L9): the platform, whose spawner dies on any
 * spawn (`host`), and the folders. No `History` and no `Tracked`: the subcommand's own layer gives what it needs.
 */
export const platformLayers = (disk: Disk) =>
  Layer.mergeAll(
    Layer.succeed(FileSystem.FileSystem)(fileSystem(disk)),
    rooted,
    ConfigProvider.layer(ConfigProvider.fromUnknown({ KALFA_HOME: HOME, HOME: HOME_FOLDER })),
    Layer.succeed(Subcommand.Folders)({ root: ROOT, here: ROOT }),
    host,
  );
