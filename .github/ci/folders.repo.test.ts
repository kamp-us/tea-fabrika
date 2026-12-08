import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import picomatch from "picomatch/posix.js";
import { expect, it } from "vitest";
import { compiledFiles, MATCHED_FIELDS, readers } from "./folders.test-support.ts";
import { heads, missing, unmatched, unreached } from "./folders.ts";

/** Case-sensitive like CI's Linux: `node:path`'s `matchesGlob` ignores case on a Mac. */
const matchesGlob = (path: string, glob: string): boolean => picomatch(glob)(path);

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

const fields = readers((file) => readFileSync(join(repo, file), "utf8"), tracked);

it("every top folder a root rule file names is a folder git tracks", () => {
  const all = Object.values(fields).flatMap((reader) => reader.rules);

  expect(
    missing(all, tracked),
    "each glob whose first folder holds no tracked file, with the file that holds it",
  ).toEqual([]);
});

it("every field of a rule file that holds globs is read, and its globs reach a folder", () => {
  for (const [name, reader] of Object.entries(fields)) {
    expect(
      reader.rules.flatMap((rule) => heads(rule.glob)),
      `${name} yields at least one named folder`,
    ).not.toEqual([]);
  }
});

/** The turbo rows that decide whether `//#check` replays from its cache: its `inputs` and the global dependencies. */
const checkInputs = (): { readonly include: ReadonlyArray<string>; readonly exclude: ReadonlyArray<string> } => {
  const globs = [
    ...(fields["turbo.inputs"]?.rules ?? []).filter((rule) => rule.glob !== "$TURBO_DEFAULT$").map((rule) => rule.glob),
    ...(fields["turbo.globalDependencies"]?.rules ?? []).map((rule) => rule.glob),
  ];

  return {
    include: globs.filter((glob) => !glob.startsWith("!")),
    exclude: globs.filter((glob) => glob.startsWith("!")).map((glob) => glob.slice(1)),
  };
};

it("a change to any file the folder law reads runs `turbo run check`, since turbo replays the task when no input changed", () => {
  const { include, exclude } = checkInputs();
  const read = [...new Set(Object.values(fields).flatMap((reader) => reader.files))];

  expect(
    read.filter(
      (file) => !include.some((glob) => matchesGlob(file, glob)) || exclude.some((glob) => matchesGlob(file, glob)),
    ),
    "each file read that is no input of //#check and no global dependency",
  ).toEqual([]);
});

it("every glob of the nine rule fields that move with a package matches a tracked file or folder, not only its first folder", () => {
  expect(
    MATCHED_FIELDS.filter((name) => fields[name] === undefined),
    "each named field is one the folder law reads",
  ).toEqual([]);

  const all = MATCHED_FIELDS.flatMap((name) => fields[name]?.rules ?? []);

  expect(all.length, "the nine fields hold globs").toBeGreaterThan(50);
  expect(unmatched(all, tracked), "each glob that matches nothing, with the file that holds it").toEqual([]);
});

it("every include and exclude glob of tsconfig.base.json reaches a file some package's typecheck compiles", () => {
  const rules = ["tsconfig.include", "tsconfig.exclude"].flatMap((name) => fields[name]?.rules ?? []);
  const compiled = compiledFiles(repo, (file) => readFileSync(join(repo, file), "utf8"), tracked);

  expect(rules.length, "the base holds globs").toBeGreaterThan(50);
  expect(compiled.length, "the typechecks list their root files").toBeGreaterThan(1000);
  expect(unreached(rules, compiled), "each glob no compiled file matches, with the file that holds it").toEqual([]);
});
