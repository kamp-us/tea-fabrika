// Decision 0097's two text rules, `fabrika/no-em-dash` and `fabrika/no-home-path`, over the tracked files oxlint does
// not lint: Markdown, JSON, YAML, shell, patches, and the JS or TS files the config's `ignorePatterns` leave out
// (fixtures, vendor). `lint.ts` calls it: a whole run reads every tracked file, a run on paths reads those under
// them. Each file goes through both rules' own matchers and both `allow` lists, read from `.oxlintrc.json`, so a
// file oxlint lints and a file read here meet the same rule.
//
// What it skips: a file oxlint lints (it reports there itself), a symlink, a file missing from the checkout, and a
// binary file, which holds a NUL byte or is not UTF-8. `lint.ts` given only files oxlint does not read (`textOnly`)
// runs this pass alone, and plancheck.sh reads one plan, tracked or not, by running this file on it (below).
//
// A whole run also checks each allow entry (a stale entry fails the run, as advice.ts does for warn lines): one
// that matches no tracked text file, or no file with a hit of its own rule, is named, so a list only shrinks.
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join, matchesGlob, relative, resolve } from "node:path";
import { Array as Arr, Predicate, Result } from "effect";
import { uncommented } from "./anti-slop.ts";
import { allowedBy, allowGlobs, type Place } from "./match.ts";
import { EM_DASH_MESSAGE, emDashes } from "./no-em-dash.ts";
import { HOME_PATH_MESSAGE, homePaths } from "./no-home-path.ts";

/** One rule this pass runs, with its own matcher and its own words. */
interface TextRule {
  readonly rule: string;
  readonly find: (text: string) => ReadonlyArray<Place>;
  readonly message: string;
}

const RULES: ReadonlyArray<TextRule> = [
  { rule: "fabrika/no-em-dash", find: emDashes, message: EM_DASH_MESSAGE },
  { rule: "fabrika/no-home-path", find: homePaths, message: HOME_PATH_MESSAGE },
];

/** What oxlint parses; any other file is read here. */
const LINTED = /\.[cm]?[jt]sx?$/;

/** One hit in a file this pass read, placed as oxlint places its own. */
interface Hit {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly rule: string;
  readonly message: string;
}

/** What a run read, what it found, and each stale allow entry (a whole run only). */
interface Pass {
  readonly read: ReadonlyArray<string>;
  readonly hits: ReadonlyArray<Hit>;
  readonly stale: ReadonlyArray<string>;
}

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** The file's text, or `null` for a symlink, a missing file or a binary one. */
const textOf = (root: string, file: string): string | null => {
  const full = join(root, file);
  const stat = lstatSync(full, { throwIfNoEntry: false });

  if (stat === undefined || !stat.isFile()) {
    return null;
  }

  const bytes = readFileSync(full);

  if (bytes.includes(0)) {
    return null;
  }

  return Result.getOrNull(Result.try(() => UTF8.decode(bytes)));
};

/** The config's ignore globs and each rule's allow list, or `null` for a rule the config does not turn on. */
const configOf = (root: string) => {
  const config: unknown = JSON.parse(uncommented(readFileSync(join(root, ".oxlintrc.json"), "utf8")));
  const read: Record<string, unknown> = Predicate.isObject(config) ? { ...config } : {};
  const ignore = Arr.isArray(read["ignorePatterns"]) ? Arr.filter(read["ignorePatterns"], Predicate.isString) : [];
  const rules: Record<string, unknown> = Predicate.isObject(read["rules"]) ? { ...read["rules"] } : {};

  const lists = Arr.map(RULES, (rule) => {
    const entry = rules[rule.rule];
    const level = Arr.isArray(entry) ? entry[0] : entry;

    return level === undefined || level === "off" || level === 0
      ? null
      : { ...rule, allow: Arr.isArray(entry) ? allowGlobs(entry.slice(1)) : [] };
  });

  return { ignore, lists: Arr.filter(lists, Predicate.isNotNull) };
};

/** Whether oxlint lints `file`: a JS or TS file the config's `ignorePatterns` do not leave out. */
const lintedBy = (ignore: ReadonlyArray<string>) => (file: string) =>
  LINTED.test(file) && !Arr.some(ignore, (glob) => matchesGlob(file, glob));

/** The hits of the rules turned on in one file's text, each rule's allow list matched against `file`. */
const hitsIn = (lists: ReturnType<typeof configOf>["lists"], file: string, text: string): ReadonlyArray<Hit> =>
  Arr.flatMap(lists, ({ rule, find, message, allow }) =>
    allowedBy(allow, file)
      ? []
      : Arr.map(find(text), ({ line, column }): Hit => ({ file, line, column, rule, message })),
  );

/**
 * Whether `paths` (from the top of the repo) are all files oxlint does not read, so a run on them is this pass
 * alone: each a file or a symlink that is no JS or TS file oxlint lints. A folder or a missing path is not one.
 */
export const textOnly = (root: string, paths: ReadonlyArray<string>): boolean => {
  const linted = lintedBy(configOf(root).ignore);

  return (
    paths.length > 0 &&
    Arr.every(paths, (path) => {
      const stat = lstatSync(join(root, path), { throwIfNoEntry: false });

      return stat !== undefined && (stat.isFile() || stat.isSymbolicLink()) && !linted(path);
    })
  );
};

/**
 * The hits in one file at any path, tracked or not, such as a draft plan outside the repo: both rules as the
 * config at `root` turns them on, each allow list matched against the file's path from `root`. A symlink or a
 * binary file has none.
 */
const textFile = (root: string, file: string): ReadonlyArray<Hit> => {
  const name = relative(root, resolve(root, file));
  const text = textOf(root, name);

  return text === null ? [] : hitsIn(configOf(root).lists, name, text);
};

/** Whether `file` is one of `paths` or lies under one. */
const under = (paths: ReadonlyArray<string>, file: string): boolean =>
  Arr.some(paths, (path) => {
    const folder = path.replace(/\/+$/, "");

    return folder === "" || folder === "." || file === folder || file.startsWith(`${folder}/`);
  });

/**
 * Reads the tracked text files of the git tree at `root` that oxlint does not lint, through both text rules. No
 * `paths` is a whole run, which also names each stale allow entry; `paths` (from the top of the repo) reads only
 * the files under them. Fails with git's words when git does not list the files.
 */
export const trackedText = (root: string, paths: ReadonlyArray<string> = []): Result.Result<Pass, string> => {
  const listed = spawnSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 2 ** 28 });

  if (listed.status !== 0) {
    return Result.fail(`git ls-files exited ${listed.status}: ${listed.stderr}`);
  }

  const tracked = Arr.dedupe(Arr.filter(listed.stdout.split("\0"), (file) => file !== ""));
  const { ignore, lists } = configOf(root);
  const linted = lintedBy(ignore);
  const whole = paths.length === 0;
  const texts = new Map<string, string | null>();

  const text = (file: string) => {
    if (!texts.has(file)) {
      texts.set(file, textOf(root, file));
    }

    return texts.get(file) ?? null;
  };

  const read = Arr.filter(tracked, (file) => (whole || under(paths, file)) && !linted(file) && text(file) !== null);

  const hits = Arr.flatMap(read, (file) => hitsIn(lists, file, text(file) ?? ""));

  // Each allow entry is checked against every tracked text file, linted ones too, by its own rule's matcher.
  const stale = whole
    ? Arr.flatMap(lists, ({ rule, find, allow }) =>
        Arr.flatMap(allow, (glob) => {
          const matched = Arr.filter(tracked, (file) => matchesGlob(file, glob) && text(file) !== null);

          if (matched.length === 0) {
            return [`.oxlintrc.json: ${rule}'s allow entry ${glob} matches no tracked text file; delete it`];
          }

          return Arr.some(matched, (file) => find(text(file) ?? "").length > 0)
            ? []
            : [
                `.oxlintrc.json: ${rule}'s allow entry ${glob} matches no file with a hit; delete it, so the list only shrinks`,
              ];
        }),
      )
    : [];

  return Result.succeed({ read, hits, stale });
};

/** One hit as `pnpm lint` prints it: `file:line:column: message (rule)`. */
export const printed = ({ file, line, column, message, rule }: Hit): string =>
  `${file}:${line}:${column}: ${message} (${rule})`;

// plancheck.sh's run, `node oxlint-plugins/tracked-text.ts <plan>`: each hit in that one file, tracked or not, as
// `line L:C: message (rule)`, against the config of the repo this file sits in.
if (import.meta.main) {
  for (const hit of textFile(join(import.meta.dirname, ".."), process.argv[2] ?? "")) {
    console.info(`line ${hit.line}:${hit.column}: ${hit.message} (${hit.rule})`);
  }
}
