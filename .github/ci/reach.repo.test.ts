import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

it("every include and exclude glob of tsconfig.base.json reaches a file some package's typecheck compiles", () => {
  const rules = ["tsconfig.include", "tsconfig.exclude"].flatMap((name) => fields[name]?.rules ?? []);

  expect(rules.length, "the base holds globs").toBeGreaterThan(50);
  expect(unreached(rules, compiled), "each glob no compiled file matches, with the file that holds it").toEqual([]);
});

it("pinned: the compiled files are the typechecks' root files, not every tracked file", () => {
  expect(compiled, "a records source is compiled").toContain("fabrikalfa/records/src/Records.ts");
  expect(compiled, "a tracked file no tsconfig includes is not").not.toContain("stylelint.config.ts");
  expect(compiled.length, "the typechecks list their root files").toBeGreaterThan(1000);
  expect(compiled.length, "and not all of the tracked ones").toBeLessThan(tracked.length);
});
