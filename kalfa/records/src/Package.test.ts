// The release bar's manifest and docs lines for this package (ticket 3506): the manifest is ready for npm, and docs/
// holds the four kinds, each with an index the README links, with every code block checked by the compiler. What the
// package publishes is held by its build (tsdown.config.ts), not here. Plants: at each law below.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";

const root = join(import.meta.dirname, "..");

const Manifest = Schema.Struct({
  repository: Schema.optional(Schema.Struct({ url: Schema.String, directory: Schema.String })),
  homepage: Schema.optional(Schema.String),
  files: Schema.optional(Schema.Array(Schema.String)),
});

const manifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
  readFileSync(join(root, "package.json"), "utf8"),
);

// P7a, the bar's line 11 on the manifest: `docs` ships in the tarball. Plant: take "docs" out of `files`.
it("scenario: P7a the manifest's files ship docs", () => {
  expect(manifest.files).toContain("docs");
});

// P7b, the manifest's link fields and LICENSE. Plant: point the homepage at another folder, and the second check
// fails; delete LICENSE, and the third fails.
it("scenario: P7b the manifest names this repository and the package's own folder, and LICENSE ships", () => {
  expect(manifest.repository).toEqual({
    url: ["git+https://github.com/kamp", "-us/tea-fabrika.git"].join(""),
    directory: "kalfa/records",
  });
  expect(manifest.homepage).toBe(
    ["https://github.com/kamp", "-us/tea-fabrika/tree/main/kalfa/records#readme"].join(""),
  );
  expect(existsSync(join(root, "LICENSE")), "LICENSE is there").toBe(true);
});

// The package's files as git lists them, tracked or new and never ignored. A read-only call on the checkout.
const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  {
    cwd: root,
    encoding: "utf8",
  },
)
  .split("\0")
  .filter((path) => path !== "" && existsSync(join(root, path)))
  .sort();

const docs = [
  "README.md",
  ...files.filter((path) => path.startsWith("docs/") && path.endsWith(".md")),
].map((file) => ({
  file,
  text: readFileSync(join(root, file), "utf8"),
}));

// A page's code blocks, as written, without their import lines, with runs of whitespace made one space.
const codeBlocks = (page: string): ReadonlyArray<string> =>
  [...page.matchAll(/```ts\n([\s\S]*?)```/g)].map(([, code = ""]) =>
    code
      .split("\n")
      .filter((line) => !line.startsWith("import "))
      .join("\n")
      .replace(/\s+/g, " ")
      .trim(),
  );

// P3, the docs' examples compile: kept word for word in docs.types.test.ts, which the package's compiler checks. Plant:
// edit one block of a page so it no longer matches the types file, and that page is in the failure; fence a block
// `~~~ts` or `typescript`, and that fence is in the failure.
it("scenario: P3 every code block of the docs is in the file the compiler checks", () => {
  const checked = readFileSync(join(root, "src", "docs.types.test.ts"), "utf8").replace(
    /\s+/g,
    " ",
  );
  const blocks = docs.flatMap(({ file, text }) =>
    codeBlocks(text).map((block) => ({ file, block })),
  );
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
});

// P11, the bar's line 11. Plant: delete docs/explanation/index.md, and its path is in the failure; delete the README's
// link to the reference index, and that link is in the failure; drop "docs" from `files`, and P7a fails.
it("scenario: P11 docs/ holds the four kinds, each with an index the README links", () => {
  const indexes = ["tutorials", "how-to", "reference", "explanation"].map(
    (kind) => `docs/${kind}/index.md`,
  );
  const readme = readFileSync(join(root, "README.md"), "utf8");

  expect(indexes.filter((index) => !files.includes(index))).toEqual([]);
  expect(indexes.filter((index) => !readme.includes(`(./${index})`))).toEqual([]);
});
