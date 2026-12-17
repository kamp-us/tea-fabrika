// Ticket 1926 P2, and P3 and P4 of the docs: what the package's own files say. What the package publishes is held by
// its build (tsdown.config.ts), not here. Plants: at each law below.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { SyntaxKind } from "typescript/unstable/ast";
import { createScanner } from "typescript/unstable/ast/scanner";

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

/** One TypeScript token of a code block: its kind and its text as written. */
type Token = { readonly kind: SyntaxKind; readonly text: string };

/**
 * A code block's tokens, whitespace dropped. Strings and templates stay whole, and each comment is one token with each
 * of its lines trimmed, so its words count and its indent does not.
 */
const scan = (code: string): ReadonlyArray<Token> => {
  const scanner = createScanner(false, undefined, code);
  const found: Array<Token> = [];
  // The brace depth at which each open template substitution started: its `}` goes on with the template.
  const templates: Array<number> = [];
  let depth = 0;

  for (let kind = scanner.scan(); kind !== SyntaxKind.EndOfFile; kind = scanner.scan()) {
    if (kind === SyntaxKind.OpenBraceToken) {
      depth += 1;
    } else if (kind === SyntaxKind.CloseBraceToken && templates.at(-1) === depth) {
      kind = scanner.reScanTemplateToken(false);

      if (kind === SyntaxKind.TemplateTail) {
        templates.pop();
      }
    } else if (kind === SyntaxKind.CloseBraceToken) {
      depth -= 1;
    }

    if (kind === SyntaxKind.TemplateHead) {
      templates.push(depth);
    }

    if (kind === SyntaxKind.SingleLineCommentTrivia || kind === SyntaxKind.MultiLineCommentTrivia) {
      const lines = scanner.getTokenText().split("\n");

      found.push({ kind, text: lines.map((line) => line.trim()).join("\n") });
    } else if (kind !== SyntaxKind.WhitespaceTrivia && kind !== SyntaxKind.NewLineTrivia) {
      found.push({ kind, text: scanner.getTokenText() });
    }
  }

  return found;
};

/**
 * Where each import statement of a run of tokens ends: from the `import` keyword through `from "…"`, or the module
 * string alone, and an optional `;`. A dynamic `import(…)` and `import.meta` are no statement.
 */
const importEnd = (tokens: ReadonlyArray<Token>, at: number): number | undefined => {
  const next = tokens[at + 1]?.kind;

  if (
    tokens[at]?.kind !== SyntaxKind.ImportKeyword ||
    next === SyntaxKind.OpenParenToken ||
    next === SyntaxKind.DotToken
  ) {
    return undefined;
  }

  const module = tokens.findIndex(
    (token, index) =>
      index > at &&
      token.kind === SyntaxKind.StringLiteral &&
      (index === at + 1 || tokens[index - 1]?.kind === SyntaxKind.FromKeyword),
  );

  if (module === -1) {
    return undefined;
  }

  return tokens[module + 1]?.kind === SyntaxKind.SemicolonToken ? module + 2 : module + 1;
};

/** The module string of each import statement in a code block, without its quotes. */
const importedModules = (code: string): ReadonlyArray<string> => {
  const tokens = scan(code);

  return tokens.flatMap((_, at) => {
    const end = importEnd(tokens, at);
    const module =
      end === undefined
        ? undefined
        : tokens.slice(at, end).findLast((token) => token.kind === SyntaxKind.StringLiteral);

    return module === undefined ? [] : [module.text.slice(1, -1)];
  });
};

const CLOSERS = new Set([
  SyntaxKind.CloseParenToken,
  SyntaxKind.CloseBracketToken,
  SyntaxKind.CloseBraceToken,
]);

// A separator no token holds, so a match is whole tokens on both sides.
const SEPARATOR = "\u0001";

/**
 * A code block as the laws compare it: its TypeScript tokens and comments, with no whitespace and no comma before a
 * closing bracket, so a formatter's line breaks and depth do not matter while strings, templates and comments stay. The
 * types file holds each import once, at its top, so a page's import statements are dropped; the file keeps its own.
 */
const tokenText = (code: string, imports: "drop" | "keep"): string => {
  const tokens = scan(code);
  const kept: Array<string> = [];

  for (let at = 0; at < tokens.length; at += 1) {
    const end = imports === "drop" ? importEnd(tokens, at) : undefined;
    const token = tokens[at];

    if (end !== undefined) {
      at = end - 1;
    } else if (
      token !== undefined &&
      !(
        token.kind === SyntaxKind.CommaToken &&
        CLOSERS.has(tokens[at + 1]?.kind ?? SyntaxKind.Unknown)
      )
    ) {
      kept.push(token.text);
    }
  }

  return kept.length === 0 ? "" : `${SEPARATOR}${kept.join(SEPARATOR)}${SEPARATOR}`;
};

/** The code of each `ts` block of a page, as written. */
const blockCode = (page: string): ReadonlyArray<string> =>
  [...page.matchAll(/```ts\n([\s\S]*?)```/g)].map(([, code = ""]) => code);

/** Each `ts` block of a page, as `tokenText` reads it with its import statements dropped. */
const codeBlocks = (page: string): ReadonlyArray<string> =>
  blockCode(page).map((code) => tokenText(code, "drop"));

// P3, the docs' examples compile. They are kept word for word in docs.types.test.ts, which the package's own compiler
// checks (`tsc`, and the root `typecheck`). This law runs in memory: it reads the README, every page under docs/ and
// that file, and checks that every code block of each page is in the file, so an example cannot change in the docs
// without the compiler seeing it, and that every module a page imports is imported there. Plant: edit one block of
// the tutorial so it no longer matches the types file, and that page and block are in the failure; fence a block
// `~~~ts` or `typescript`, or put a space after `ts`, and that fence is in the failure; import `@kalfa/markdown/Markdwn`
// in a page, and that module is in the failure.
it("scenario: P3 every code block of the docs is in the file the compiler checks", () => {
  const source = readFileSync(join(root, "src", "docs.types.test.ts"), "utf8");
  const checked = tokenText(source, "keep");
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
      blockCode(text)
        .flatMap(importedModules)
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
