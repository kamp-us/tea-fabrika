import { spawnSync } from "node:child_process";
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, it, onTestFinished } from "vitest";

// No tsconfig program reaches kalfa/quality's sources through the root file vitest.config.ts.
// The root config takes the test base from those sources by path, so a package whose program
// followed a root file into them would type-check another package's files under its own rules (TS377148 in
// oxlint-plugins, run 46240641240). A package that names @kalfa/quality itself is allowed: that is its dependency.
// It runs the real tsc, a child process, so it is an integration law. Plants are in the commit body.

const root = join(import.meta.dirname, "..");

const tsc = join(root, "node_modules", ".bin", "tsc");

const ROOT_FILES = ["vitest.config.ts"];

/** An import of a root file, by any number of `../`, in a file's text. */
const ROOT_IMPORT = /from "(?:\.\.\/)+vitest\.(?:config|shared|projects)\.ts"/;

/** The nearest folder at or above `file`'s that holds a tsconfig.json, below the root. */
const tsconfigOf = (root: string, file: string): string | undefined => {
  for (let dir = dirname(file); dir !== "."; dir = dirname(dir)) {
    if (existsSync(join(root, dir, "tsconfig.json"))) {
      return dir;
    }
  }

  return undefined;
};

// The programs that may reach a root file: each folder whose files import one. Found by this law's own scan.
const scanFolders = (root: string): string[] =>
  [
    ...new Set(
      // `**` passes over dot folders, so the two that hold code are named.
      globSync(["**/*.ts", ".github/**/*.ts", ".agents/**/*.ts"], {
        cwd: root,
        exclude: (path) => path === "node_modules" || path.endsWith("/node_modules"),
      })
        .filter(
          (file) =>
            !file.startsWith("fixtures/") &&
            !file.includes("/fixtures/") &&
            !file.startsWith("kalfa/quality/"),
        )
        .filter((file) => ROOT_IMPORT.test(readFileSync(join(root, file), "utf8")))
        .flatMap((file) => tsconfigOf(root, file) ?? []),
    ),
  ].toSorted();

const explainFiles = (root: string, folder: string) =>
  spawnSync(tsc, ["--noEmit", "-p", folder, "--explainFiles"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 2 ** 28,
  });

const rootReaches = (stdout: string): string[] => {
  const lines = stdout.split("\n");

  // Each program file's entry is its path, then its reasons, indented; a reason names the file that imports it.
  return lines.flatMap((line, i) => {
    if (!line.startsWith("kalfa/quality/src/")) {
      return [];
    }

    const reasons = lines.slice(i + 1).findIndex((next) => !next.startsWith(" "));
    const own = lines.slice(i + 1, i + 1 + (reasons === -1 ? lines.length : reasons));

    return own
      .filter((reason) => ROOT_FILES.some((file) => reason.includes(`from file '${file}'`)))
      .map((reason) => `${line}: ${reason.trim()}`);
  });
};

it("scenario: a relative root import is found and only its quality source reach is reported", () => {
  const scratch = mkdtempSync(join(tmpdir(), "root-reach-"));
  onTestFinished(() => rmSync(scratch, { recursive: true, force: true }));

  const qualityFile = "kalfa/quality/src/base.ts";
  const packageName = "@kalfa/quality/vitest";
  const packageImport = `import { base } from ${JSON.stringify(packageName)};\n`;
  const config = JSON.stringify({
    compilerOptions: {
      module: "esnext",
      moduleResolution: "bundler",
      allowImportingTsExtensions: true,
      types: [],
      paths: { [packageName]: [`../${qualityFile}`] },
    },
    include: ["src/index.ts"],
  });
  const files = {
    "vitest.config.ts": "export const config = 0;\n",
    [qualityFile]: "export const base = 1;\n",
    "matching/tsconfig.json": config,
    // Keep the quoted relative import out of this file's text, so the checkout scan does not find itself.
    "matching/src/index.ts": `import * as config from ${JSON.stringify("../../vitest.config.ts")};\n${packageImport}`,
    "nonmatching/tsconfig.json": config,
    "nonmatching/src/index.ts": packageImport,
  };
  for (const [path, body] of Object.entries(files)) {
    const file = join(scratch, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  }

  expect(scanFolders(scratch)).toEqual(["matching"]);

  const packageReason = `Imported via "${packageName}" from file 'matching/src/index.ts'`;
  const allowed = explainFiles(scratch, "matching");
  expect(allowed.status, allowed.stdout + allowed.stderr).toBe(0);
  expect(allowed.stdout).toContain(`\n${qualityFile}\n   ${packageReason}\n`);
  expect(rootReaches(allowed.stdout)).toEqual([]);

  writeFileSync(
    join(scratch, "vitest.config.ts"),
    `export { base } from ${JSON.stringify(`./${qualityFile}`)};\n`,
  );

  const reached = explainFiles(scratch, "matching");
  expect(reached.status, reached.stdout + reached.stderr).toBe(0);
  expect(reached.stdout).toContain(packageReason);
  expect(rootReaches(reached.stdout)).toEqual([
    `${qualityFile}: Imported via "./${qualityFile}" from file 'vitest.config.ts'`,
  ]);
});

const FOLDERS = scanFolders(root);

it.each(FOLDERS)(
  "scenario: the %s program reaches no kalfa/quality source through a root file",
  (folder) => {
    expect(rootReaches(explainFiles(root, folder).stdout), `${folder}'s program`).toEqual([]);
  },
);
