/**
 * Records' one setting group, app `kalfa`: the `[records]` table, with the repo's record kinds and a person's private
 * kinds, and the `[search]` table, with what `kalfa records search` shows.
 *
 * **Details**
 *
 * A kind is a name, which files are its records (a folder of its own, or globs), a prompt and, when its records'
 * summaries come from their frontmatter, the name of that value. The repo's kinds are the repo's own, so only the repo file sets them, and only a file: a variable, a flag or the
 * user file that names them stops the start. They have no default: a repo that runs Records names its kinds. A private
 * kind is a person's own, named in the user file for the repo whose remote its entry names, its folder under home.
 */
import { Setting, SettingGroup } from "@kalfa/config";
import { Array as Arr, PathFilter, Schema } from "effect";

/** The verbs of `kalfa records`, which no kind may be named, so `kalfa records <word>` reads one way. */
const VERBS: ReadonlyArray<string> = ["list", "search"];

/**
 * A kind's name: a lowercase word with single hyphens, as `runbooks`. Never `list` or `search`, the verbs of
 * `kalfa records`.
 *
 * @category models
 */
export const KindName = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u, {
    message: "Expected a lowercase word with single hyphens, such as `runbooks`.",
  }),
  Schema.makeFilter((name: string) => !VERBS.includes(name), {
    message: "Expected a kind name other than `list` or `search`, the verbs of `kalfa records`.",
  }),
).pipe(Schema.brand("@kalfa/records/KindName"));

// A first part that never starts a path in the repo: one that starts with "~" (a home folder) or "$" (a variable), or
// holds a ":" (a drive or a scheme). The rule of a diagnostic's repo path (`isRepoPath` in @kalfa/diagnostics), which
// Records may not import.
const NOT_A_REPO_START = /^[~$]|:/u;

// A segment of a path is not empty, ".", or "..", and holds no backslash.
const isSegment = (segment: string): boolean =>
  segment !== "" && segment !== "." && segment !== ".." && !segment.includes("\\");

// A folder from the repo root, written one way: its parts, each ending in `/`. So no leading `/` and no `./`.
const isFolder = (path: string): boolean => {
  const parts = path.slice(0, -1).split("/");

  return path.endsWith("/") && !NOT_A_REPO_START.test(parts[0] ?? "") && parts.every(isSegment);
};

/** A folder written from the folder of the file that names it, ending in `/`, as `.kalfa/runbooks/`. */
const Folder = Schema.String.check(
  Schema.makeFilter(isFolder, {
    message:
      "Expected a folder from this file's folder that ends in `/`, such as `.kalfa/runbooks/`.",
  }),
);

/**
 * A kind's folder from the repo root, ending in `/`, as `.kalfa/runbooks/`. In a nested settings file it is written
 * from that file's folder, and Records counts it from the root.
 *
 * @category models
 */
export const KindPath = Folder.pipe(Schema.brand("@kalfa/records/KindPath"));

/** A private kind's folder: `~/`, then a folder as a repo kind writes one, as `~/notes/`. */
const HomeFolder = Schema.String.check(
  Schema.makeFilter((path: string) => path.startsWith("~/") && isFolder(path.slice(2)), {
    message:
      "Expected a folder under your home that starts with `~/` and ends in `/`, such as `~/notes/`.",
  }),
);

/**
 * A private kind's folder under the person's home, as `~/notes/`. Records reads it under `HOME`.
 *
 * @category models
 */
export const HomePath = HomeFolder.pipe(Schema.brand("@kalfa/records/HomePath"));

/** Text that is trimmed and not blank. */
const Said = Schema.Trimmed.check(Schema.isNonEmpty());

/**
 * A glob from the folder of the file that names it, `!` first to leave files out: after the `!`, not empty, no leading
 * `/`, no `\`, and no empty, `.` or `..` part. These are the patterns `PathFilter` refuses by dying, so a bad glob stops
 * the start instead.
 */
const isGlob = (glob: string): boolean => {
  const bare = glob.startsWith("!") ? glob.slice(1) : glob;

  return bare !== "" && !bare.startsWith("/") && bare.split("/").every(isSegment) && compiles(bare);
};

/**
 * Whether `PathFilter` takes the glob. It dies on a pattern it refuses, such as a brace that expands to a `..` part,
 * which the rule above cannot see; the start asks first, so such a glob is a fault in the file, not a crash.
 */
const compiles = (glob: string): boolean => {
  try {
    PathFilter.select([glob]);

    return true;
  } catch {
    return false;
  }
};

const Glob = Schema.String.check(
  Schema.makeFilter(isGlob, {
    message:
      "Expected a glob from this file's folder, `!` first to leave files out, such as `**/GLOSSARY.md`.",
  }),
);

/** The keys of one kind as the settings file writes it. A key it does not name stops the start. */
const KindKeys = Schema.Struct({
  name: KindName,
  // Not branded: a nested file's folder is added to it, and what that makes is checked as a folder again.
  path: Schema.optionalKey(Folder),
  files: Schema.optionalKey(Schema.NonEmptyArray(Glob)),
  prompt: Said,
  summary: Schema.optionalKey(Said),
});

type KindKeys = typeof KindKeys.Type;

/** A kind whose records are the `.md` files of a folder of its own. */
type FolderKind = KindKeys & { readonly path: string; readonly files?: never };

/** A kind whose records are the files its globs name, from anywhere below the file that names it. */
type GlobsKind = KindKeys & {
  readonly files: readonly [string, ...Array<string>];
  readonly path?: never;
};

const exactlyOne = (kind: KindKeys): kind is FolderKind | GlobsKind =>
  (kind.path === undefined) !== (kind.files === undefined);

/**
 * One kind as the settings file writes it: its records are the `.md` files of a folder of its own (`path`), or the
 * files its globs name (`files`), exactly one of the two, so both keys or neither stops the start.
 */
const KindSetting = KindKeys.pipe(
  Schema.refine(exactlyOne, {
    message:
      "Expected a kind with exactly one of `path`, a folder of its own, and `files`, a list of globs.",
  }),
);

/**
 * One kind as the settings file writes it, once the start has checked it: a folder kind or a globs kind.
 *
 * @category models
 */
export type KindSetting = typeof KindSetting.Type;

const distinctNames = Schema.makeFilter(
  (list: ReadonlyArray<KindSetting>) => new Set(list.map((kind) => kind.name)).size === list.length,
  { message: "Expected record kinds of different names here and in the files above it." },
);

// Only folder kinds are judged: a globs kind has no folder, and its records may sit anywhere.
const apart = Schema.makeFilter(
  (list: ReadonlyArray<KindSetting>) => {
    const folders = list.flatMap((kind) => (kind.path === undefined ? [] : [kind.path]));

    return folders.every((folder, n) =>
      folders.every((other, m) => n === m || !other.startsWith(folder)),
    );
  },
  { message: "Expected record kinds in different folders, none inside another." },
);

/** A glob written from `folder`, written from the root: the folder goes after a leading `!`. */
const under = (folder: string, glob: string): string =>
  glob.startsWith("!") ? `!${folder}${glob.slice(1)}` : `${folder}${glob}`;

/**
 * `records.kinds`: the repo's record kinds, in the order the file writes them.
 *
 * @category settings
 */
export const kinds = Setting.make(
  "records.kinds",
  Schema.Array(KindSetting).check(distinctNames, apart),
).pipe(
  Setting.withDescription(
    "The repo's record kinds: each one's name, its folder or the globs that name its files, its prompt and the frontmatter value its summary comes from.",
  ),
  Setting.files(["repo"]),
  Setting.fileOnly,
  Setting.joined,
  // A nested file writes a kind's folder and globs from its own folder: `fabrikalfa/app/` plus `.kalfa/notes/`, and
  // `!a.md` there becomes `!fabrikalfa/app/a.md`.
  Setting.relative((list, folder) =>
    list.map((kind) =>
      kind.files === undefined
        ? { ...kind, path: `${folder}${kind.path}` }
        : { ...kind, files: Arr.map(kind.files, (glob) => under(folder, glob)) },
    ),
  ),
);

/** One private kind as the user file writes it: a kind whose folder is under home. */
const PrivateKindSetting = Schema.Struct({
  name: KindName,
  path: HomeFolder,
  prompt: Said,
  summary: Schema.optionalKey(Said),
});

/**
 * `records.repos`: a person's private kinds, grouped under the repo each applies to, named by one of its git remotes.
 * Only the user file sets it. Only `kalfa records search` reads it.
 *
 * @category settings
 */
export const repos = Setting.make(
  "records.repos",
  Schema.Array(
    Schema.Struct({
      remote: Said,
      kinds: Schema.Array(PrivateKindSetting).check(distinctNames),
    }),
  ),
).pipe(
  Setting.withDescription(
    "Your private record kinds, by repo: each entry names a git remote of the repo and the kinds, under your home, that `kalfa records search` reads there.",
  ),
  Setting.withDefault([]),
  Setting.files(["user"]),
  Setting.fileOnly,
);

/**
 * `search.deleted`: whether `kalfa records search` lists the deleted records whose path holds a wording.
 *
 * @category settings
 */
export const deleted = Setting.make("search.deleted", Schema.Boolean).pipe(
  Setting.withDescription(
    "Whether `kalfa records search` lists the deleted records, read from git, whose path holds a wording.",
  ),
  Setting.withDefault(true),
);

const Folders = Schema.Array(Folder);

/**
 * `search.left-out`: folders whose deleted records the search leaves out, each counted from the top of the repo a
 * deleted path is in: the root's repo, and each private kind's own repo alike. A file writes a list; a variable or a flag
 * writes the same list as JSON text, as `'[]'`, since the settings engine reads their text whole.
 *
 * @category settings
 */
export const leftOut = Setting.make(
  "search.left-out",
  Schema.Union([Folders, Schema.fromJsonString(Folders)]),
).pipe(
  Setting.withDescription(
    "Folders, each ending in `/`, whose deleted records `kalfa records search` leaves out, counted from the top of each repo it reads: the root's and each private kind's.",
  ),
  Setting.withDefault([]),
);

/**
 * `search.lines`: the most lines a group of `kalfa records search` shows before its `N more` line.
 *
 * @category settings
 */
export const lines = Setting.make(
  "search.lines",
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
).pipe(
  Setting.withDescription(
    "The most lines each group of `kalfa records search` shows; a line `N more` counts the rest.",
  ),
  Setting.withDefault(15),
);

/**
 * Every setting of Records, for a reader that joins the app's groups.
 *
 * @category settings
 */
export const all = [kinds, repos, deleted, leftOut, lines] as const;

/**
 * Records' setting group.
 *
 * @category settings
 */
export const group = SettingGroup.make("kalfa", ...all);
