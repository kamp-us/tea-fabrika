// Ticket 1926 P1 and P2, as ticket 1928 changes P1: what the package's own files say. Plants: P1, add `@kalfa/diagnostics` to the dependencies;
// P2, write a comment with the word `record` in Markdown.ts.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";

// The one package of this repository a kalfa package may name as a dev dependency, and only there: the shared test
// settings its vitest.config.ts merges (the owner's yes of 2026-11-28; decisions 0098 and 0047).
const QUALITY = ["@kal", "fa/quality"].join("");

/** The dev dependencies but the shared test settings. */
const devOnly = (deps: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(deps).filter(([name]) => name !== QUALITY));

const root = join(import.meta.dirname, "..");

const Manifest = Schema.Struct({
  dependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  devDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.Unknown),
  publishConfig: Schema.Struct({ exports: Schema.Record(Schema.String, Schema.Unknown) }),
});

const manifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
  readFileSync(join(root, "package.json"), "utf8"),
);

// The package's files as git lists them, tracked or new and never ignored. `-z` keeps a name with a space or a quote
// whole. A file deleted but not yet committed is still listed, so a name that is gone is skipped.
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\0")
  .filter((path) => path !== "" && existsSync(join(root, path)) && statSync(join(root, path)).isFile())
  .sort();

// A word this package must not hold is built from parts, so this file does not hold it either.
const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

it("scenario: P1 the manifest: the Markdown reader's four packages and yaml are the dependencies, effect the one peer, no sibling package, three exports", () => {
  expect(Object.keys(manifest.dependencies).sort()).toEqual([
    "@types/mdast",
    "mdast-util-from-markdown",
    "mdast-util-gfm",
    "micromark-extension-gfm",
    "yaml",
  ]);
  expect(Object.keys(manifest.peerDependencies)).toEqual(["effect"]);
  expect(Object.keys(manifest.exports).sort()).toEqual(["./Frontmatter", "./Markdown", "./package.json"]);

  for (const name of ["Frontmatter", "Markdown"]) {
    expect(manifest.publishConfig.exports[`./${name}`]).toEqual({
      types: `./dist/${name}.d.ts`,
      default: `./dist/${name}.js`,
    });
  }

  const named = [
    ...Object.keys(manifest.dependencies),
    ...Object.keys(manifest.peerDependencies),
    ...Object.keys(devOnly(manifest.devDependencies ?? {})),
    ...Object.keys(manifest.optionalDependencies ?? {}),
  ];

  for (const scope of ["@kalfa/", part("@kamp", "us/")]) {
    expect(
      named.filter((name) => name.startsWith(scope)),
      `a dependency in ${scope}`,
    ).toEqual([]);
  }
});

// P2. Plant: write the repo's own name into the README, and that file is named in the failure; drop
// `--exclude-standard`, and node_modules is in the list.
// P2 stays in this plain file, not an integration one, though it starts git: the call is a quick read of the
// checkout the law reads anyway, and an integration file would take P2 off pull requests.
it("scenario: P2 nothing of this repo: no file names it, and no source file holds a word that is Records' or a decision's", () => {
  expect(files).toContain("package.json");
  // pnpm makes node_modules in every package folder before a test runs, and git ignores it: it is the ignored
  // folder every run has, so a list that skipped git's ignores would hold it.
  expect(files.filter((path) => path.startsWith("node_modules/"))).toEqual([]);

  const names = [part("fabri", "ka"), part("kamp", "us"), part("kamp", "-us"), part(".kal", "fa/")];
  const words = /\b(?:record|records|kind|decision)\b/iu;

  for (const path of files) {
    const text = readFileSync(join(root, path), "utf8").toLowerCase();

    for (const name of names) {
      expect(text.includes(name), `${relative(root, join(root, path))} holds ${name}`).toBe(false);
    }

    if (path.startsWith("src/") && !/\.test(?:-support)?\.ts$/u.test(path)) {
      expect(words.test(text), `${path} holds a word that is not this package's`).toBe(false);
    }
  }
});
