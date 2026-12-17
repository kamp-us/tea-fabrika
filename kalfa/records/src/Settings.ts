/**
 * Records' one setting group: app `kalfa`, the `[records]` table of the repo's `.kalfa/kalfa.toml`, and in it the repo's
 * record kinds, one `[[records.kinds]]` block each.
 *
 * **Details**
 *
 * A kind is a name, a folder, a prompt and, when its records' summaries come from their frontmatter, the name of that
 * value. The kinds are the repo's own, so only the repo file sets them, and only a file: a variable, a flag or the user
 * file that names them stops the start. They have no default: a repo that runs Records names its kinds.
 */
import { Setting, SettingGroup } from "@kalfa/config";
import { Schema } from "effect";

/**
 * A kind's name: a lowercase word with single hyphens, as `runbooks`. Never `check`, the verb of `kalfa records check`.
 *
 * @category models
 */
export const KindName = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u, {
    message: "Expected a lowercase word with single hyphens, such as `runbooks`.",
  }),
  Schema.makeFilter((name: string) => name !== "check", {
    message: "Expected a kind name other than `check`, the verb of `kalfa records check`.",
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

/** Text that is trimmed and not blank. */
const Said = Schema.Trimmed.check(Schema.isNonEmpty());

/** One kind as the settings file writes it. A key it does not name stops the start. */
const KindSetting = Schema.Struct({
  name: KindName,
  // Not branded: a nested file's folder is added to it, and what that makes is checked as a folder again.
  path: Folder,
  prompt: Said,
  summary: Schema.optionalKey(Said),
});

type KindSetting = typeof KindSetting.Type;

const distinctNames = Schema.makeFilter(
  (list: ReadonlyArray<KindSetting>) => new Set(list.map((kind) => kind.name)).size === list.length,
  { message: "Expected record kinds of different names here and in the files above it." },
);

const apart = Schema.makeFilter(
  (list: ReadonlyArray<KindSetting>) =>
    list.every((kind, n) => list.every((other, m) => n === m || !other.path.startsWith(kind.path))),
  { message: "Expected record kinds in different folders, none inside another." },
);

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
    "The repo's record kinds: each one's name, folder, prompt and the frontmatter value its summary comes from.",
  ),
  Setting.files(["repo"]),
  Setting.fileOnly,
  Setting.joined,
  // A nested file writes a kind's folder from its own folder: `fabrikalfa/app/` plus `.kalfa/notes/`.
  Setting.relative((list, folder) =>
    list.map((kind) => ({ ...kind, path: `${folder}${kind.path}` })),
  ),
);

/**
 * Every setting of Records, for a reader that joins the app's groups.
 *
 * @category settings
 */
export const all = [kinds] as const;

/**
 * Records' setting group.
 *
 * @category settings
 */
export const group = SettingGroup.make("kalfa", ...all);
