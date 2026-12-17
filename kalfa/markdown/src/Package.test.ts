// Ticket 1926 P2, and P3 and P4 of the docs: what the package's own files say. What the package publishes is held by
// its build (tsdown.config.ts), not here. Plants: at each law below.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";

const root = join(import.meta.dirname, "..");

// The one field of the manifest a law reads: P4 checks that `docs` ships.
const Manifest = Schema.Struct({ files: Schema.Array(Schema.String) });

const manifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
  readFileSync(join(root, "package.json"), "utf8"),
);

// The package's files as git lists them, tracked or new and never ignored. `-z` keeps a name with a space or a quote
// whole. A file deleted but not yet committed is still listed, so a name that is gone is skipped.
const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  {
    cwd: root,
    encoding: "utf8",
  },
)
  .split("\0")
  .filter(
    (path) => path !== "" && existsSync(join(root, path)) && statSync(join(root, path)).isFile(),
  )
  .sort();

// A word this package must not hold is built from parts, so this file does not hold it either.
const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// A file's text as P2 reads it. Three fields name this repo by design: the manifest's `repository`, since npm's
// trusted publishing refuses a package whose `repository.url` is not this repo; the manifest's `homepage`, so npm's
// Homepage link opens the package's own folder; and the license's one copyright line, which names the holder. Every
// other line of both files is read, a second copyright line too.
const readable = (path: string, text: string): string =>
  path === "package.json"
    ? JSON.stringify({ ...JSON.parse(text), repository: undefined, homepage: undefined })
    : path === "LICENSE"
      ? text
          .split("\n")
          .filter((line) => line !== part("Copyright (c) 2026 kamp", "-us"))
          .join("\n")
      : text;

// P2. Plant: write the repo's own name into the README, and that file is named in the failure; write it into the
// manifest's `description`, or into a line of LICENSE that is not the copyright line, and that file is named (so
// `readable` skips one field and one line, not the file); drop `--exclude-standard`, and node_modules is in the list;
// delete LICENSE, and the list lacks it.
// P2 stays in this plain file, not an integration one, though it starts git: the call is a quick read of the
// checkout the law reads anyway, and an integration file would take P2 off pull requests.
it("scenario: P2 nothing of this repo: no file names it, the manifest's repository and homepage and the license's copyright aside, and no source file holds a word that is Records' or a decision's", () => {
  expect(files).toContain("package.json");
  // The license ships, so the arm of `readable` that skips its copyright line is read on every run.
  expect(files).toContain("LICENSE");
  // pnpm makes node_modules in every package folder before a test runs, and git ignores it: it is the ignored
  // folder every run has, so a list that skipped git's ignores would hold it.
  expect(files.filter((path) => path.startsWith("node_modules/"))).toEqual([]);

  const names = [part("fabri", "ka"), part("kamp", "us"), part("kamp", "-us"), part(".kal", "fa/")];
  const words = /\b(?:record|records|kind|decision)\b/iu;

  for (const path of files) {
    const text = readable(path, readFileSync(join(root, path), "utf8")).toLowerCase();

    for (const name of names) {
      expect(text.includes(name), `${relative(root, join(root, path))} holds ${name}`).toBe(false);
    }

    if (path.startsWith("src/") && !/\.test(?:-support)?\.ts$/u.test(path)) {
      expect(words.test(text), `${path} holds a word that is not this package's`).toBe(false);
    }
  }
});

// The package's docs: the README, the home page, and every Markdown page under docs/, in a fixed order.
const docs = [
  "README.md",
  ...files.filter((path) => path.startsWith("docs/") && path.endsWith(".md")),
].map((file) => ({
  file,
  text: readFileSync(join(root, file), "utf8"),
}));

// A page's code blocks, as written, without their import lines (the types file holds each import once, at its top),
// and with runs of whitespace made one space, so a formatter's line breaks do not matter.
/**
 * Code with its layout taken out: no space beside a bracket, one space for any other run, and no trailing comma. The
 * formatter breaks a line by its depth, which differs between a page and the types file, so both read the same here.
 */
const layoutFree = (code: string): string =>
  code
    .replace(/,(\s*[)\]}])/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/([([{]) /g, "$1")
    .replace(/ ([)\]}])/g, "$1")
    .trim();

/** Each `ts` block of a page, its import statements dropped, whatever lines each spans. */
const codeBlocks = (page: string): ReadonlyArray<string> =>
  [...page.matchAll(/```ts\n([\s\S]*?)```/g)].map(([, code = ""]) =>
    layoutFree(code.replace(/^import\b[\s\S]*?;[ \t]*$/gm, "")),
  );

// The module each import line of a page names, so a typo in an import path is caught too.
const importedModules = (text: string): ReadonlyArray<string> =>
  [...text.matchAll(/^import .* from "([^"]+)";$/gm)].map(([, name = ""]) => name);

// P3, the docs' examples compile. They are kept word for word in docs.types.test.ts, which the package's own compiler
// checks (`tsc`, and the root `typecheck`). This law runs in memory: it reads the README, every page under docs/ and
// that file, and checks that every code block of each page is in the file, so an example cannot change in the docs
// without the compiler seeing it, and that every module a page imports is imported there. Plant: edit one block of
// the tutorial so it no longer matches the types file, and that page and block are in the failure; fence a block
// `~~~ts` or `typescript`, or put a space after `ts`, and that fence is in the failure; import `@kalfa/markdown/Markdwn`
// in a page, and that module is in the failure.
it("scenario: P3 every code block of the docs is in the file the compiler checks", () => {
  const source = readFileSync(join(root, "src", "docs.types.test.ts"), "utf8");
  const checked = layoutFree(source);
  const blocks = docs.flatMap(({ file, text }) =>
    codeBlocks(text).map((block) => ({ file, block })),
  );
  const modules = new Set(importedModules(source));

  // Only a fence line written exactly as the reader above expects can open a block: three backticks and `ts`, `sh` or
  // `text`, at the start of the line, with nothing after. Every other line that looks like a fence (tildes, an indent,
  // a space after the language, another language) is in the failure, so no block escapes the check. Fences come in
  // pairs, and the closing one is three bare backticks.
  const fences = docs.flatMap(({ file, text }) =>
    [...text.matchAll(/^[ \t]*(?:```|~~~).*$/gm)].map(([line], at) => ({ file, line, at })),
  );

  expect(blocks.length).toBeGreaterThan(0);
  expect(blocks.filter(({ block }) => !checked.includes(block))).toEqual([]);
  expect(
    fences.filter(({ line, at }) =>
      at % 2 === 0 ? !["```ts", "```sh", "```text"].includes(line) : line !== "```",
    ),
  ).toEqual([]);
  expect(
    docs.flatMap(({ file, text }) =>
      importedModules(text)
        .filter((name) => !modules.has(name))
        .map((name) => ({ file, name })),
    ),
  ).toEqual([]);
});

const KINDS = ["tutorials", "how-to", "reference", "explanation"];

// P4. Plant: delete docs/explanation/index.md, and its path is in the failure; drop "docs" from the manifest's
// `files`, and the tarball check fails; delete the README's link to the reference, and that link is in the failure.
it("scenario: P4 docs/ holds the four kinds, each with an index the README links, and ships in the tarball", () => {
  const indexes = KINDS.map((kind) => `docs/${kind}/index.md`);
  const readme = readFileSync(join(root, "README.md"), "utf8");

  expect(indexes.filter((index) => !files.includes(index))).toEqual([]);
  expect(indexes.filter((index) => !readme.includes(`(./${index})`))).toEqual([]);
  expect(manifest.files).toContain("docs");
});
