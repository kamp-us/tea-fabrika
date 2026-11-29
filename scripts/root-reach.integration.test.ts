import { spawnSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

// No tsconfig program reaches kalfa/quality's sources through a root file (vitest.config.ts, vitest.shared.ts,
// vitest.projects.ts). The root config takes the test base from those sources by path, so a package whose program
// followed a root file into them would type-check another package's files under its own rules (TS377148 in
// oxlint-plugins, run 46240641240). A package that names @kalfa/quality itself is allowed: that is its dependency.
// It runs the real tsc, a child process, so it is an integration law. Plants are in the commit body.

const root = join(import.meta.dirname, "..");

const tsc = join(root, "node_modules", ".bin", "tsc");

const ROOT_FILES = ["vitest.config.ts", "vitest.shared.ts", "vitest.projects.ts"];

/** An import of a root file, by any number of `../`, in a file's text. */
const ROOT_IMPORT = /from "(?:\.\.\/)+vitest\.(?:config|shared|projects)\.ts"/;

/** The nearest folder at or above `file`'s that holds a tsconfig.json, below the root. */
const tsconfigOf = (file: string): string | undefined => {
  for (let dir = dirname(file); dir !== "."; dir = dirname(dir)) {
    if (existsSync(join(root, dir, "tsconfig.json"))) {
      return dir;
    }
  }

  return undefined;
};

// The programs that may reach a root file: each folder whose files import one. Found by this law's own scan.
const FOLDERS = [
  ...new Set(
    // `**` passes over dot folders, so the two that hold code are named.
    globSync(["**/*.ts", ".github/**/*.ts", ".agents/**/*.ts"], {
      cwd: root,
      exclude: (path) => path === "node_modules" || path.endsWith("/node_modules"),
    })
      .filter(
        (file) => !file.startsWith("fixtures/") && !file.includes("/fixtures/") && !file.startsWith("kalfa/quality/"),
      )
      .filter((file) => ROOT_IMPORT.test(readFileSync(join(root, file), "utf8")))
      .flatMap((file) => tsconfigOf(file) ?? []),
  ),
].toSorted();

it("scenario: the programs that may reach a root file are found", () => {
  expect(FOLDERS).toContain("oxlint-plugins");
  expect(FOLDERS).toContain(".github/ci");
});

it.each(FOLDERS)("scenario: the %s program reaches no kalfa/quality source through a root file", (folder) => {
  const run = spawnSync(tsc, ["--noEmit", "-p", folder, "--explainFiles"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 2 ** 28,
  });
  const lines = run.stdout.split("\n");

  // Each program file's entry is its path, then its reasons, indented; a reason names the file that imports it.
  const reached = lines.flatMap((line, i) => {
    if (!line.startsWith("kalfa/quality/src/")) {
      return [];
    }

    const reasons = lines.slice(i + 1).findIndex((next) => !next.startsWith(" "));
    const own = lines.slice(i + 1, i + 1 + (reasons === -1 ? lines.length : reasons));

    return own
      .filter((reason) => ROOT_FILES.some((file) => reason.includes(`from file '${file}'`)))
      .map((reason) => `${line}: ${reason.trim()}`);
  });

  expect(reached, `${folder}'s program`).toEqual([]);
});
