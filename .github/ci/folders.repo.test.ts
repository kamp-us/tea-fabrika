import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parse } from "yaml";
import { heads, missing, type Rule } from "./folders.ts";

// Today's CI, serving both versions. A repo law over ticket 3503's lesson: a folder that moves leaves every glob that
// still names its old place matching nothing, and no tool reports it (oxlint's `overrides`, a TypeScript plugin's
// `include`, turbo's `inputs`, Stryker's `testFiles`, a workflow's `paths`, CODEOWNERS and a `.gitignore` negation just
// stop applying). This reads each such glob from the root rule files and holds its first folder to a folder git tracks.
// `git ls-files` is the one read of the checkout, so a leftover folder of ignored files (a `node_modules`, a `dist`)
// counts for nothing. Each plant was run once on a scratch copy and undone, and is named in the commit body.

const repo = join(import.meta.dirname, "..", "..");

/** The files git tracks, from the root. */
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  .split("\0")
  .filter((path) => path !== "");

const read = (file: string): string => readFileSync(join(repo, file), "utf8");

/** JSON with whole-line `//` comments, as a tsconfig and `.oxlintrc.json` are written here. */
const json = (file: string): unknown =>
  JSON.parse(
    read(file)
      .split("\n")
      .filter((line) => !/^\s*\/\//.test(line))
      .join("\n"),
  );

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

const rules = (file: string, globs: ReadonlyArray<string>): ReadonlyArray<Rule> =>
  globs.map((glob) => ({ file, glob }));

const tsconfig = (): ReadonlyArray<Rule> => {
  const document = json("tsconfig.base.json");
  const options = isFields(document) ? document["compilerOptions"] : undefined;

  return rules(
    "tsconfig.base.json",
    objects(options, "plugins")
      .flatMap((plugin) => objects(plugin, "overrides"))
      .flatMap((override) => [...strings(override, "include"), ...strings(override, "exclude")]),
  );
};

const oxlint = (): ReadonlyArray<Rule> => {
  const document = json(".oxlintrc.json");

  return rules(".oxlintrc.json", [
    ...strings(document, "ignorePatterns"),
    ...objects(document, "overrides").flatMap((override) => strings(override, "files")),
  ]);
};

const oxfmt = (): ReadonlyArray<Rule> => {
  const document = json(".oxfmtrc.json");

  return rules(".oxfmtrc.json", [
    ...strings(document, "ignorePatterns"),
    ...objects(document, "overrides").flatMap((override) => strings(override, "files")),
  ]);
};

const layers = (): ReadonlyArray<Rule> => {
  const document = json("layer-rules.json");

  return rules("layer-rules.json", [
    ...objects(document, "layers").flatMap((layer) => strings(layer, "paths")),
    ...strings(document, "roots"),
    ...strings(document, "testFiles"),
    ...objects(document, "allowed").flatMap((row) => [
      ...strings({ from: [row["from"]] }, "from"),
      ...strings({ to: [row["to"]] }, "to"),
    ]),
  ]);
};

const turbo = (): ReadonlyArray<Rule> => {
  const document = json("turbo.json");
  const tasks = isFields(document) && isFields(document["tasks"]) ? Object.values(document["tasks"]) : [];

  return rules("turbo.json", [
    ...strings(document, "globalDependencies"),
    ...tasks.flatMap((task) => strings(task, "inputs")),
  ]);
};

const stryker = (): ReadonlyArray<Rule> =>
  rules("stryker.config.json", strings(json("stryker.config.json"), "testFiles"));

const WORKFLOWS = [
  ".github/workflows/check.yaml",
  ".github/workflows/host.yaml",
  ".github/workflows/lead-quiet.yaml",
  ".github/workflows/mutation.yaml",
  ".github/workflows/publish.yaml",
  ".github/workflows/scheduled.yaml",
  ".github/workflows/text-rules.yaml",
] as const;

/** Every `paths`, `paths-ignore` and `working-directory` anywhere in a parsed workflow. */
const workflowGlobs = (node: unknown): ReadonlyArray<string> => {
  if (Array.isArray(node)) {
    return node.flatMap(workflowGlobs);
  }

  if (!isFields(node)) {
    return [];
  }

  return Object.entries(node).flatMap(([key, value]) =>
    key === "paths" || key === "paths-ignore"
      ? strings(node, key)
      : key === "working-directory" && typeof value === "string"
        ? [value]
        : workflowGlobs(value),
  );
};

const workflows = (): ReadonlyArray<Rule> => WORKFLOWS.flatMap((file) => rules(file, workflowGlobs(parse(read(file)))));

/** CODEOWNERS: each non-comment line's first word is a path from the root, anchored by its leading slash. */
const codeowners = (): ReadonlyArray<Rule> =>
  rules(
    ".github/CODEOWNERS",
    read(".github/CODEOWNERS")
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.trim().startsWith("#"))
      .flatMap((line) => line.trim().split(/\s+/).slice(0, 1)),
  );

/** `.gitignore`: a negation anchored to the root (`!/top/...`) names its folder; an unanchored line matches anywhere. */
const gitignore = (): ReadonlyArray<Rule> =>
  rules(
    ".gitignore",
    read(".gitignore")
      .split("\n")
      .filter((line) => line.startsWith("!/")),
  );

const SOURCES = { tsconfig, oxlint, oxfmt, layers, turbo, stryker, workflows, codeowners, gitignore };

it("every top folder a root rule file names is a folder git tracks", () => {
  const all = Object.values(SOURCES).flatMap((source) => source());

  expect(
    missing(all, tracked),
    "each glob whose first folder holds no tracked file, with the file that holds it",
  ).toEqual([]);
});

/** A folder each kind of rule file names and no move of this repo's code folders changes; `.gitignore`'s one anchored negation names a code folder, so it is held to naming something. */
const STABLE: Readonly<Record<keyof typeof SOURCES, string | undefined>> = {
  tsconfig: "kalfa",
  oxlint: "frozen",
  oxfmt: "frozen",
  layers: "kalfa",
  turbo: ".github",
  stryker: "kalfa",
  workflows: ".kalfa",
  codeowners: "frozen",
  gitignore: undefined,
};

it("every kind of rule file is read, and its globs reach the folders it names", () => {
  for (const [name, source] of Object.entries(SOURCES)) {
    const named = source().flatMap((rule) => heads(rule.glob));
    const stable = STABLE[name as keyof typeof SOURCES];

    if (stable === undefined) {
      expect(named, `${name} yields at least one named folder`).not.toEqual([]);
    } else {
      expect(named, `${name} yields ${stable}`).toContain(stable);
    }
  }
});
