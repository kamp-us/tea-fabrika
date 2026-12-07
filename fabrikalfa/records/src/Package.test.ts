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
  private: Schema.optional(Schema.Boolean),
  license: Schema.optional(Schema.String),
  engines: Schema.optional(Schema.Unknown),
  repository: Schema.optional(Schema.Struct({ url: Schema.String, directory: Schema.String })),
  homepage: Schema.optional(Schema.String),
  files: Schema.optional(Schema.Array(Schema.String)),
  scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  peerDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  publishConfig: Schema.optional(
    Schema.Struct({
      access: Schema.optional(Schema.String),
      exports: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    }),
  ),
  exports: Schema.Record(Schema.String, Schema.String),
});

const manifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
  readFileSync(join(root, "package.json"), "utf8"),
);

// P7a, the bar's lines 3, 5, 7 and 8 on the manifest. Plants: put back `"private": true` (first check), put back
// `engines` (second), drop `@kalfa/cli` from the peers or add `@effect/platform-node` back (peers check), write
// `"effect": "catalog:"` in the peers (peers check), name a `workspace:*` spec in the dependencies (dependencies
// check), take `"docs"` out of `files` (files check), drop `prepack` (scripts check).
it("scenario: P7a the manifest is ready for npm: public, no engines, files, caret ranges on kalfa, peers from the peers catalog", () => {
  expect(manifest.private, "not private").toBeUndefined();
  expect(manifest.engines, "no engines (bar line 5)").toBeUndefined();
  expect(manifest.license).toBe("MIT");
  expect(manifest.publishConfig?.access).toBe("public");
  expect(manifest.files).toEqual(["dist", "docs", "src", "!src/**/*.test.ts", "!src/**/*.test-support.ts"]);
  expect(manifest.scripts?.["build"]).toBe("tsdown");
  expect(manifest.scripts?.["prepack"]).toBe("tsdown");
  expect(manifest.peerDependencies).toEqual({ "@kalfa/cli": "workspace:^", effect: "catalog:peers" });
  expect(
    Object.entries(manifest.dependencies ?? {}).filter(
      ([name, spec]) => name.startsWith("@kalfa/") && spec !== "workspace:^",
    ),
  ).toEqual([]);
  expect(Object.keys(manifest.dependencies ?? {})).toEqual(
    expect.arrayContaining(["@kalfa/config", "@kalfa/diagnostics", "@kalfa/markdown", "@types/mdast"]),
  );
  // Every export has a published twin in dist, and `publishConfig` is what `devExports` writes.
  expect(Object.keys(manifest.publishConfig?.exports ?? {}).toSorted()).toEqual(
    Object.keys(manifest.exports).toSorted(),
  );
});

// P7b, the manifest's link fields and LICENSE. Plant: point the homepage at another folder, and the second check
// fails; delete LICENSE, and the third fails.
it("scenario: P7b the manifest names this repository and the package's own folder, and LICENSE ships", () => {
  expect(manifest.repository).toEqual({
    url: ["git+https://github.com/kamp", "-us/tea-fabrika.git"].join(""),
    directory: "fabrikalfa/records",
  });
  expect(manifest.homepage).toBe(
    ["https://github.com/kamp", "-us/tea-fabrika/tree/main/fabrikalfa/records#readme"].join(""),
  );
  expect(existsSync(join(root, "LICENSE")), "LICENSE is there").toBe(true);
});

// The package's files as git lists them, tracked or new and never ignored. A read-only call on the checkout.
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\0")
  .filter((path) => path !== "" && existsSync(join(root, path)))
  .sort();

const docs = ["README.md", ...files.filter((path) => path.startsWith("docs/") && path.endsWith(".md"))].map((file) => ({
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
  const checked = readFileSync(join(root, "src", "docs.types.test.ts"), "utf8").replace(/\s+/g, " ");
  const blocks = docs.flatMap(({ file, text }) => codeBlocks(text).map((block) => ({ file, block })));
  const fences = docs.flatMap(({ file, text }) =>
    [...text.matchAll(/^[ \t]*(?:```|~~~).*$/gm)].map(([line], at) => ({ file, line, at })),
  );

  expect(blocks.length).toBeGreaterThan(0);
  expect(blocks.filter(({ block }) => !checked.includes(block))).toEqual([]);
  expect(
    fences.filter(({ line, at }) => (at % 2 === 0 ? !["```ts", "```sh", "```text"].includes(line) : line !== "```")),
  ).toEqual([]);
});

// P11, the bar's line 11. Plant: delete docs/explanation/index.md, and its path is in the failure; delete the README's
// link to the reference index, and that link is in the failure; drop "docs" from `files`, and P7a fails.
it("scenario: P11 docs/ holds the four kinds, each with an index the README links", () => {
  const indexes = ["tutorials", "how-to", "reference", "explanation"].map((kind) => `docs/${kind}/index.md`);
  const readme = readFileSync(join(root, "README.md"), "utf8");

  expect(indexes.filter((index) => !files.includes(index))).toEqual([]);
  expect(indexes.filter((index) => !readme.includes(`(./${index})`))).toEqual([]);
});
