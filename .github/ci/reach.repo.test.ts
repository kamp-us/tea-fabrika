import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import picomatch from "picomatch/posix.js";
import { expect, it } from "vitest";
import { compiledFiles, readers } from "./folders.test-support.ts";
import { unreached } from "./folders.ts";

// Today's CI, serving both versions. A repo law over ticket 3535: a rule in `tsconfig.base.json` whose glob names no
// file a package's typecheck compiles changes no check, and nothing says so. This reads the base's `include` and
// `exclude` globs and holds each to a compiled, tracked source file. It is its own file, with its own turbo task, since
// the sources it reads are no input of the root's `check` task.

const repo = join(import.meta.dirname, "..", "..");

/** The files git tracks, from the root. */
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  .split("\0")
  .filter((path) => path !== "");

const read = (file: string): string => readFileSync(join(repo, file), "utf8");

const fields = readers(read, tracked);

const compiled = compiledFiles(repo, read, tracked);

/** The fields whose globs the reach law holds to a compiled file: every `include` and every `exclude` row. */
const reached = ["tsconfig.include", "tsconfig.exclude"];

const held = reached.flatMap((name) => fields[name]?.rules ?? []);

it("every include and exclude glob of tsconfig.base.json reaches a file some package's typecheck compiles", () => {
  expect(held.length, "the base holds globs").toBeGreaterThan(50);
  expect(unreached(held, compiled), "each glob no compiled file matches, with the file that holds it").toEqual([]);
});

it("every exclude glob of tsconfig.base.json is held to the same reach as an include", () => {
  const excludes = fields["tsconfig.exclude"]?.rules ?? [];

  expect(excludes.length, "the base holds excludes").toBeGreaterThan(0);
  expect(
    excludes.filter((rule) => !held.includes(rule)),
    "each exclude the reach law above does not read",
  ).toEqual([]);
});

it("pinned: the compiled files are the typechecks' root files, not every tracked file", () => {
  expect(compiled, "a records source is compiled").toContain("fabrikalfa/records/src/Records.ts");
  expect(compiled, "a tracked file no tsconfig includes is not").not.toContain("stylelint.config.ts");
  expect(compiled.length, "the typechecks list their root files").toBeGreaterThan(1000);
  expect(compiled.length, "and not all of the tracked ones").toBeLessThan(tracked.length);
});

/** The inputs of the root task that runs this file, from turbo.json. */
const reachInputs = (): ReadonlyArray<string> => {
  const document = JSON.parse(read("turbo.json")) as {
    readonly tasks?: Readonly<Record<string, { readonly inputs?: ReadonlyArray<string> } | undefined>>;
  };

  return document.tasks?.["//#reach"]?.inputs ?? [];
};

it("a change to any file the reach law reads runs `turbo run reach`, since turbo replays the task when no input changed", () => {
  const inputs = reachInputs();
  const include = inputs.filter((glob) => !glob.startsWith("!"));
  const exclude = inputs.filter((glob) => glob.startsWith("!")).map((glob) => glob.slice(1));
  const manifests = tracked.filter((path) => /(^|\/)(package\.json|tsconfig[^/]*\.json)$/.test(path));
  const reads = [
    ...compiled,
    ...manifests,
    "turbo.json",
    "tsconfig.base.json",
    ".github/ci/reach.repo.test.ts",
    ".github/ci/folders.ts",
  ];
  const covered = (file: string): boolean =>
    include.some((glob) => picomatch(glob, { dot: true })(file)) &&
    !exclude.some((glob) => picomatch(glob, { dot: true })(file));

  expect(inputs.length, "turbo.json names a //#reach task with inputs").toBeGreaterThan(0);
  expect(
    reads.filter((file) => !covered(file) && !file.startsWith("frozen/")),
    "each file the law reads that is no input of //#reach",
  ).toEqual([]);
});
