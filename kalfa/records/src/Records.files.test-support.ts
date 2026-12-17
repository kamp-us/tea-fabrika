// Stand-ins and generators for the laws of the Records service (ticket 2268, .kalfa/quests/records-service-2268-PLAN.md):
// a repo held in memory, so no law reads a disk, starts git or reads the environment.
//
// `disk(files)` is one repo: `files` maps a path to its text, the settings file included. A path that starts with `/`
// is absolute, as the user's settings file is; any other is from the repo root, `ROOT`. Folders are every folder above
// a file. The file system is Effect's own `FileSystem.make` over five calls (`readFile`, `readDirectoryEntries`, `stat`,
// `readLink`, `access`), so its `glob` is Effect's walk, run on this memory: a folder that is not there answers
// `NotFound`, and a file listed as a folder answers `BadResource`, as Node's does. A path named in `vanish` is listed by
// its folder but gone when it is read, as a file deleted between the walk and the read is. A folder named in `locked`
// refuses its listing with `PermissionDenied`, as a folder with no read permission does.
//
// `recordsLayer(files)` is `Records.layer` on that disk, with the user's folder at `HOME` and only the variables a law
// hands in.
import {
  Arbitrary,
  Array as Arr,
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  PlatformError,
  Schema,
} from "effect";
import * as ByteSize from "effect/ByteSize";

import { Records } from "./Records.ts";

/** The repo root every law reads. */
export const ROOT = "/repo";

/** The user's folder, `$KALFA_HOME`. */
export const HOME = "/people";

/** The repo's settings file, from the root. */
export const SETTINGS = ".kalfa/kalfa.toml";

/** The user's settings file. */
export const USER_SETTINGS = `${HOME}/kalfa.toml`;

export interface Disk {
  /** Each file's text, by its path from the root, or by its absolute path. */
  readonly files: Readonly<Record<string, string>>;
  /** Paths from the root that the walk finds and the read does not. */
  readonly vanish?: ReadonlyArray<string>;
  /** Folders from the root whose listing is refused, as a folder with no read permission is. */
  readonly locked?: ReadonlyArray<string>;
  /** Absolute folders that are links, each to the folder it resolves to, as `/home` to `/var/home`. `realPath` follows them. */
  readonly links?: Readonly<Record<string, string>>;
}

const absolute = (path: string) => (path.startsWith("/") ? path : `${ROOT}/${path}`);

// A path as the walk names it: Effect's `glob` joins its root with each name, and a root may end in `/`.
const normal = (path: string) =>
  (path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path).replace(/\/+/gu, "/");

const fault = (
  tag: "NotFound" | "BadResource" | "PermissionDenied" | "Unknown",
  method: string,
  path: string,
) =>
  // oxlint-disable-next-line fabrika/no-hand-tag -- edge: Effect's PlatformError takes its system error tag as `_tag`
  PlatformError.systemError({ _tag: tag, module: "FileSystem", method, pathOrDescriptor: path });

const info = (type: FileSystem.File.Type, size: number): FileSystem.File.Info => ({
  type,
  mtime: Option.none(),
  atime: Option.none(),
  birthtime: Option.none(),
  dev: 0n,
  ino: Option.none(),
  mode: type === "Directory" ? 0o755 : 0o644,
  nlink: Option.none(),
  uid: Option.none(),
  gid: Option.none(),
  rdev: Option.none(),
  size: ByteSize.bytes(size),
  blksize: Option.none(),
  blocks: Option.none(),
});

/** The file system on one disk. */
export const fileSystem = (disk: Disk): FileSystem.FileSystem => {
  const files = new Map(Object.entries(disk.files).map(([path, text]) => [absolute(path), text]));
  const vanished = new Set((disk.vanish ?? []).map(absolute));
  const locked = new Set((disk.locked ?? []).map((path) => normal(absolute(path))));
  const folders = new Set<string>(["/"]);

  for (const path of files.keys()) {
    for (let at = path.lastIndexOf("/"); at > 0; at = path.lastIndexOf("/", at - 1)) {
      folders.add(path.slice(0, at));
    }
  }

  const children = (folder: string): ReadonlyArray<FileSystem.DirectoryEntry> => {
    const prefix = folder === "/" ? "/" : `${folder}/`;
    const names = new Map<string, FileSystem.File.Type>();

    for (const path of [...files.keys(), ...folders]) {
      if (path.startsWith(prefix) && path !== folder) {
        const rest = path.slice(prefix.length);
        const name = rest.split("/")[0] ?? "";

        names.set(
          name,
          rest.includes("/") || folders.has(`${prefix}${name}`) ? "Directory" : "File",
        );
      }
    }

    return [...names].map(([name, type]) => ({ name, type }));
  };

  return FileSystem.make({
    ...FileSystem.makeNoop({}),
    access: (path) => {
      const at = normal(path);

      return files.has(at) || folders.has(at)
        ? Effect.void
        : Effect.fail(fault("NotFound", "access", path));
    },
    readFile: (path) => {
      const at = normal(path);
      const text = files.get(at);

      return text === undefined || vanished.has(at)
        ? Effect.fail(fault(folders.has(at) ? "BadResource" : "NotFound", "readFile", path))
        : Effect.succeed(new TextEncoder().encode(text));
    },
    readDirectoryEntries: (path) => {
      const at = normal(path);

      return locked.has(at)
        ? Effect.fail(fault("PermissionDenied", "readDirectoryEntries", path))
        : folders.has(at)
          ? Effect.succeed(children(at))
          : Effect.fail(
              fault(files.has(at) ? "BadResource" : "NotFound", "readDirectoryEntries", path),
            );
    },
    stat: (path) => {
      const at = normal(path);
      const text = files.get(at);

      return folders.has(at)
        ? Effect.succeed(info("Directory", 0))
        : text === undefined
          ? Effect.fail(fault("NotFound", "stat", path))
          : Effect.succeed(info("File", text.length));
    },
    // A path under a link resolves through it; any other path is its own real path.
    realPath: (path) => {
      const at = normal(path);
      const link = Object.entries(disk.links ?? {}).find(
        ([from]) => at === from || at.startsWith(`${from}/`),
      );

      return Effect.succeed(link === undefined ? at : `${link[1]}${at.slice(link[0].length)}`);
    },
    // No link is held: Node reads a path that is no link as `Unknown`.
    readLink: (path) => {
      const at = normal(path);

      return Effect.fail(
        fault(files.has(at) || folders.has(at) ? "Unknown" : "NotFound", "readLink", path),
      );
    },
  });
};

/** `Records.layer` on one disk, with the user's folder at `HOME` and the variables given. */
export const recordsLayer = (disk: Disk, env: Readonly<Record<string, string>> = {}) =>
  Records.layer({ version: "0.0.0", repo: ROOT }).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(FileSystem.FileSystem)(fileSystem(disk)),
        Path.layer,
        ConfigProvider.layer(ConfigProvider.fromUnknown({ KALFA_HOME: HOME, ...env })),
      ),
    ),
  );

// ---- settings text

/** One kind as a settings file writes it. */
export interface KindText {
  readonly name: string;
  readonly path: string;
  readonly prompt: string;
  readonly summary?: string | undefined;
  /** Keys written in the kind's block beyond its own, each with its TOML value text. */
  readonly extra?: Readonly<Record<string, string>> | undefined;
  /** Keys of its own left out of the kind's block. */
  readonly without?: ReadonlyArray<"name" | "path" | "prompt"> | undefined;
}

// A TOML basic string: JSON's escapes are TOML's, for text with no lone surrogate.
const quote = (text: string) => JSON.stringify(text);

const pairs = (kind: KindText): ReadonlyArray<readonly [string, string]> => [
  ...(["name", "path", "prompt"] as const)
    .filter((key) => !(kind.without ?? []).includes(key))
    .map((key) => [key, quote(kind[key])] as const),
  ...(kind.summary === undefined ? [] : [["summary", quote(kind.summary)] as const]),
  ...Object.entries(kind.extra ?? {}),
];

/** The settings text in the `[[records.kinds]]` form: one block per kind. Zero kinds is `kinds = []`. */
export const blocks = (kinds: ReadonlyArray<KindText>, header = "records.kinds") =>
  kinds.length === 0
    ? "[records]\nkinds = []\n"
    : `# The repo's records.\n${kinds
        .map(
          (kind) =>
            `[[${header}]]\n${pairs(kind)
              .map(([key, value]) => `${key} = ${value}`)
              .join("\n")}\n`,
        )
        .join("\n")}`;

/** The settings text in the inline form: `kinds = [{ ... }, ...]` under `[records]`. */
export const inline = (kinds: ReadonlyArray<KindText>) =>
  `[records]\nkinds = [${kinds
    .map(
      (kind) =>
        `{ ${pairs(kind)
          .map(([key, value]) => `${key} = ${value}`)
          .join(", ")} }`,
    )
    .join(", ")}]\n`;

/** The 1-based line range of the `index`th `[[records.kinds]]` block in a `blocks` text: its header to its last line. */
export const blockLines = (text: string, index: number) => {
  const lines = text.split("\n");
  const headers = lines.flatMap((line, at) => (line.startsWith("[[") ? [at + 1] : []));
  const first = headers[index] ?? 0;
  const next = headers[index + 1] ?? lines.length;

  return { first, last: next - 1 };
};

// ---- generators

const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

/** This repo's eight kind names, so a law runs on the names we use, with random settings around them. */
const REPO_KINDS = [
  "decisions",
  "glossary",
  "guidelines",
  "patterns",
  "runbooks",
  "quests",
  "research",
  "retro",
] as const;

/** Records' own test words, for names, folders and prose. */
export const WORDS = [
  "notes",
  "plans",
  "pages",
  "logs",
  "drafts",
  "ideas",
  "steps",
  "tea",
  "shelf",
  "order",
] as const;

const NAMES = [...REPO_KINDS, ...WORDS] as const;

/** A word, drawn from both lists. */
export const word = pick(NAMES);

/** What a word in a prompt may be: a plain word, or one that holds a tab, a line break, a quote or a character outside the first plane. */
const promptWord = pick([...WORDS, "a\tb", "line\nbreak", 'say "so"', "tea🍵", "back\\slash"]);

/** A prompt: words, starting and ending with a plain one, so it is trimmed and not blank. */
export const prompt = Arbitrary.all({
  first: pick(WORDS),
  middle: Arbitrary.array(promptWord, { maxLength: 5 }),
  last: pick(WORDS),
}).pipe(Arbitrary.map(({ first, middle, last }) => [first, ...middle, last].join(" ")));

/**
 * (a) 0 to 6 kinds, distinct names in the order drawn, each folder `<word>-<n>/` or `<word>-<n>/<word>/` so none sits
 * inside another, and a random half naming the frontmatter value their summary comes from. A kind may instead sit
 * beside the one before it, in a folder whose name starts with that one's (`a-0/` and `a-0-old1/`), which is not
 * inside it either.
 */
export const kinds: Arbitrary.Arbitrary<ReadonlyArray<KindText>> = Arbitrary.array(
  Arbitrary.all({
    name: word,
    top: pick(WORDS),
    below: Arbitrary.schema(Schema.Option(Schema.Literals(WORDS))),
    beside: pick([false, false, true]),
    prompt,
    summary: Arbitrary.schema(Schema.Option(Schema.Literals([...WORDS, "summary", "where"]))),
  }),
  { maxLength: 6 },
).pipe(
  Arbitrary.map((drawn) =>
    Arr.dedupeWith(drawn, (a, b) => a.name === b.name).reduce<ReadonlyArray<KindText>>(
      (made, kind, n) => {
        const before = made[n - 1];
        const own = `${kind.top}-${n}/${Option.match(kind.below, { onNone: () => "", onSome: (below) => `${below}/` })}`;

        return [
          ...made,
          {
            name: kind.name,
            path:
              kind.beside && before !== undefined ? `${before.path.slice(0, -1)}-old${n}/` : own,
            prompt: kind.prompt,
            summary: Option.getOrUndefined(kind.summary),
          },
        ];
      },
      [],
    ),
  ),
);

/** One kind whose summary is the first level-one heading, at `notes/`. */
export const HEADING_KIND: KindText = {
  name: "notes",
  path: "notes/",
  prompt: "Notes, one per idea.",
};

/** One kind whose summary is the frontmatter value `field`, at `pages/`. */
export const fieldKind = (field: string): KindText => ({
  name: "pages",
  path: "pages/",
  prompt: "Pages, one per topic.",
  summary: field,
});
