import { parse } from "yaml";
import type { Rule } from "./folders.ts";

// Today's CI, serving both versions. The root rule files' globs, read one field at a time (ticket 3503), for
// folders.repo.test.ts, and the workflow reader alone for folders.test.ts. Each reader names the files it read, so a law
// can ask whether a change to one of them runs the check.

/** What one field of a rule file holds: the files read, and each glob in them with the file that holds it. */
export type Reader = { readonly files: ReadonlyArray<string>; readonly rules: ReadonlyArray<Rule> };

/** A file's text, by its path from the root. */
export type Read = (file: string) => string;

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A field's strings: a missing field is none, and a value that is not a list of strings is skipped. */
const strings = (holder: unknown, key: string): ReadonlyArray<string> => {
  const value = isFields(holder) ? holder[key] : undefined;

  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
};

/** The objects in a field's list. */
const objects = (holder: unknown, key: string): ReadonlyArray<Fields> => {
  const value = isFields(holder) ? holder[key] : undefined;

  return Array.isArray(value) ? value.filter(isFields) : [];
};

/** JSON with whole-line `//` comments, as a tsconfig and `.oxlintrc.json` are written here. */
const json = (read: Read, file: string): unknown =>
  JSON.parse(
    read(file)
      .split("\n")
      .filter((line) => !/^\s*\/\//.test(line))
      .join("\n"),
  );

const field = (files: ReadonlyArray<string>, globs: (file: string) => ReadonlyArray<string>): Reader => ({
  files,
  rules: files.flatMap((file) => globs(file).map((glob) => ({ file, glob }))),
});

/** Every `paths`, `paths-ignore` (`keys`) or `working-directory` (`directory`) anywhere in a parsed workflow. */
const workflowGlobs = (node: unknown, keys: ReadonlySet<string>): ReadonlyArray<string> => {
  if (Array.isArray(node)) {
    return node.flatMap((item) => workflowGlobs(item, keys));
  }

  if (!isFields(node)) {
    return [];
  }

  return Object.entries(node).flatMap(([key, value]) =>
    keys.has(key) ? [...strings(node, key), ...(typeof value === "string" ? [value] : [])] : workflowGlobs(value, keys),
  );
};

/** Each workflow git tracks: a new one is read without a line added here. */
const workflowFiles = (tracked: ReadonlyArray<string>): ReadonlyArray<string> =>
  tracked.filter((path) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path));

/** The globs a tracked workflow starts on (`paths`, `paths-ignore`) or runs in (`working-directory`). */
export const workflowReaders = (read: Read, tracked: ReadonlyArray<string>) => {
  const files = workflowFiles(tracked);

  return {
    "workflows.paths": field(files, (file) => workflowGlobs(parse(read(file)), new Set(["paths", "paths-ignore"]))),
    "workflows.working-directory": field(files, (file) =>
      workflowGlobs(parse(read(file)), new Set(["working-directory"])),
    ),
  };
};

/** The strings of `projects: [...]` in the root Vitest config that stand alone on a line: each project's glob. */
const projectGlobs = (text: string): ReadonlyArray<string> => {
  const block = /projects:\s*\[([\s\S]*?)\n {4}\],/.exec(text)?.[1] ?? "";

  return [...block.matchAll(/^\s*"([^"]+)",?$/gm)].flatMap((found) => (found[1] === undefined ? [] : [found[1]]));
};

/**
 * The fields whose whole glob must match a tracked path (ticket 3505), not only its first folder. The others hold globs
 * that may match nothing today: `layers.paths` names four folders that are gone (the plan's Findings), and an ignore
 * pattern matches only files git does not track.
 */
export const MATCHED_FIELDS: ReadonlyArray<string> = [
  "oxlint.overrides",
  "layers.allowed",
  "vitest.projects",
  "workflows.paths",
  "workflows.working-directory",
  "codeowners",
  "gitignore",
  "stryker.testFiles",
  "turbo.globalDependencies",
];

/** Each field of each root rule file that holds globs, by name. */
export const readers = (read: Read, tracked: ReadonlyArray<string>): Readonly<Record<string, Reader>> => {
  const tsconfigOverrides = (file: string) => {
    const document = json(read, file);
    const options = isFields(document) ? document["compilerOptions"] : undefined;

    return objects(options, "plugins").flatMap((plugin) => objects(plugin, "overrides"));
  };

  return {
    "tsconfig.include": field(["tsconfig.base.json"], (file) =>
      tsconfigOverrides(file).flatMap((override) => strings(override, "include")),
    ),
    "tsconfig.exclude": field(["tsconfig.base.json"], (file) =>
      tsconfigOverrides(file).flatMap((override) => strings(override, "exclude")),
    ),
    "oxlint.ignorePatterns": field([".oxlintrc.json"], (file) => strings(json(read, file), "ignorePatterns")),
    "oxlint.overrides": field([".oxlintrc.json"], (file) =>
      objects(json(read, file), "overrides").flatMap((override) => strings(override, "files")),
    ),
    oxfmt: field([".oxfmtrc.json"], (file) => [
      ...strings(json(read, file), "ignorePatterns"),
      ...objects(json(read, file), "overrides").flatMap((override) => strings(override, "files")),
    ]),
    "layers.paths": field(["layer-rules.json"], (file) =>
      objects(json(read, file), "layers").flatMap((layer) => strings(layer, "paths")),
    ),
    "layers.roots": field(["layer-rules.json"], (file) => [
      ...strings(json(read, file), "roots"),
      ...strings(json(read, file), "testFiles"),
    ]),
    "layers.allowed": field(["layer-rules.json"], (file) =>
      objects(json(read, file), "allowed").flatMap((row) =>
        [row["from"], row["to"]].flatMap((path) => (typeof path === "string" ? [path] : [])),
      ),
    ),
    "turbo.globalDependencies": field(["turbo.json"], (file) => strings(json(read, file), "globalDependencies")),
    "turbo.inputs": field(["turbo.json"], (file) => {
      const document = json(read, file);
      const tasks = isFields(document) && isFields(document["tasks"]) ? Object.values(document["tasks"]) : [];

      return tasks.flatMap((task) => strings(task, "inputs"));
    }),
    "stryker.testFiles": field(["stryker.config.json"], (file) => strings(json(read, file), "testFiles")),
    "vitest.projects": field(["vitest.config.ts"], (file) => projectGlobs(read(file))),
    ...workflowReaders(read, tracked),
    // Each non-comment line's first word is a path from the root, anchored by its leading slash.
    codeowners: field([".github/CODEOWNERS"], (file) =>
      read(file)
        .split("\n")
        .filter((line) => line.trim() !== "" && !line.trim().startsWith("#"))
        .flatMap((line) => line.trim().split(/\s+/).slice(0, 1)),
    ),
    // A negation anchored to the root (`!/top/...`) names its folder; an unanchored line matches anywhere.
    gitignore: field([".gitignore"], (file) =>
      read(file)
        .split("\n")
        .filter((line) => line.startsWith("!/")),
    ),
  };
};
