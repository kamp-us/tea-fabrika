// D10, D12, D24 and D25: what the package exports, that none of its files names this repo, that its docs show each
// kind of place and their examples compile, and that the docs hold the four kinds and ship. They read the package's
// own module and files, so they run on every pull request; D12 also asks git which files are the package's. The
// words D12 looks for are spelled in pieces below, so this file is not itself a hit. What the package publishes is
// held by its build (tsdown.config.ts), not here.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { SyntaxKind } from "typescript/unstable/ast";
import { createScanner } from "typescript/unstable/ast/scanner";

import * as TestDiagnostics from "./TestDiagnostics.ts";

// The one field of the manifest a law reads: D25 checks that `docs` ships.
const Manifest = Schema.Struct({ files: Schema.Array(Schema.String) });

const packageDir = Effect.gen(function* () {
  const path = yield* Path.Path;

  return path.resolve(import.meta.dirname, "..");
});

const manifest = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const text = yield* fs.readFileString(path.join(yield* packageDir, "package.json"));

  return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Manifest))(text);
});

// The package's docs: the README, the home page, and every Markdown page under docs/, read in a fixed order.
const docs = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* packageDir;

  const pages = (yield* fs.readDirectory(path.join(root, "docs"), { recursive: true }))
    .filter((file) => file.endsWith(".md"))
    .map((file) => path.join("docs", file))
    .toSorted();

  return yield* Effect.forEach(["README.md", ...pages], (file) =>
    Effect.map(fs.readFileString(path.join(root, file)), (text) => ({ file, text })),
  );
});

const docsText = Effect.map(docs, (pages) => pages.map(({ text }) => text).join("\n"));

// D10. Plant: export an `expectMessage` helper from TestDiagnostics.ts, and its exports are four.
it("D10 scenario: TestDiagnostics exports the service, its Layer and the read, and no wording helper", () => {
  // scenario: the module's own exports at head; no generated input says what a module exports.
  expect(Object.keys(TestDiagnostics).toSorted()).toEqual(["TestDiagnostics", "layer", "reported"]);
});

/** The module could not be loaded: it is read here, inside the law that names it, so one missing file fails one law. */
class ModuleMissing extends Schema.TaggedError<ModuleMissing, { readonly brand: unique symbol }>()(
  "ModuleMissing",
  {
    cause: Schema.Defect(),
  },
) {}

// D10, widened. Plant: export a third name from Hidden.ts, and it is in the failure.
it.effect(
  "D10 scenario: Hidden exports the cause schema and the placeholder text, and nothing else",
  () =>
    Effect.gen(function* () {
      // scenario: the module's own exports at head; no generated input says what a module exports.
      const Hidden = yield* Effect.tryPromise({
        try: () => import("./Hidden.ts"),
        catch: (cause) => new ModuleMissing({ cause }),
      });

      expect(Object.keys(Hidden).toSorted()).toEqual(["Cause", "placeholder"]);
    }),
);

// What the package must not name: it holds nothing specific to the repo it sits in. In pieces, so this file
// does not hold them whole.
const FORBIDDEN = [
  ["fab", "rika"],
  ["kam", "pus"],
  ["kamp", "-us"],
  [".kal", "fa/"],
].map((pieces) => pieces.join(""));

// A file's text as D12 reads it. Three fields name this repo by design: the manifest's `repository`, since npm's
// trusted publishing refuses a package whose `repository.url` is not this repo; the manifest's `homepage`, so npm's
// Homepage link opens the package's own folder; and the license's one copyright line, which names the holder. Every
// other line of both files is read, a second copyright line too.
const readable = (file: string, text: string): string =>
  file === "package.json"
    ? JSON.stringify({ ...JSON.parse(text), repository: undefined, homepage: undefined })
    : file === "LICENSE"
      ? text
          .split("\n")
          .filter((line) => line !== ["Copyright (c) 2026 kamp", "-us"].join(""))
          .join("\n")
      : text;

// D12. Plant: write the repo's own name into the README, or into a new file under src that git has not been told
// of, and that file is named in the failure; write it into the manifest's `description`, and package.json is named
// (so `readable` skips one field, not the whole manifest); write it into a line of LICENSE that is not the copyright
// line, and LICENSE is named; delete LICENSE, and the list lacks it; drop `--exclude-standard`, and node_modules is in
// the list; run git outside the checkout, and the list lacks package.json.
// D12 stays in this plain file, not an integration one, though it starts git: the call is a quick read of the
// checkout the law reads anyway, and an integration file would take D12 off pull requests.
it.effect(
  "D12 scenario: no file of the package names this repo, the manifest's repository and homepage and the license's copyright aside",
  () =>
    Effect.gen(function* () {
      // scenario: the files git lists in the package's folder at head, tracked or new and never ignored; no
      // generated input says what a file holds.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const root = yield* packageDir;

      // `-z` keeps a name with a space or a quote whole. A git that fails lists nothing, and the checks below are red.
      const listed = yield* spawner.string(
        ChildProcess.make("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
          cwd: root,
        }),
      );
      const files = listed.split("\0").filter((file) => file !== "");

      const texts = yield* Effect.forEach(
        files,
        (file) =>
          fs.readFileString(path.join(root, file)).pipe(
            Effect.map((text) => ({ file, text: readable(file, text).toLowerCase() })),
            Effect.orElseSucceed(() => ({ file, text: "" })),
          ),
        { concurrency: 4 },
      );

      expect(files).toContain("package.json");
      // git writes `/` on every system.
      expect(files).toContain("src/Diagnostic.ts");
      // The license ships, so the arm of `readable` that skips its copyright line is read on every run.
      expect(files).toContain("LICENSE");
      // pnpm makes node_modules in every package folder before a test runs, and git ignores it: it is the ignored
      // folder every run has, so a list that skipped git's ignores would hold it.
      expect(files.filter((file) => file.startsWith("node_modules/"))).toEqual([]);
      expect(
        texts
          .filter(({ text }) => FORBIDDEN.some((word) => text.includes(word)))
          .map(({ file }) => file),
      ).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
);

// D24. Plant: delete the flag example from the Diagnostic reference page, and its tag is missing from the failure.
it.effect("D24 scenario: the docs show each kind of place with its text form", () =>
  Effect.gen(function* () {
    // scenario: the package's own README and docs at head; no generated input says what the docs show.
    const readme = yield* docsText;

    const tags = ["repo", "home", "environment", "flag"].filter(
      (tag) => !readme.includes(`_tag: "${tag}"`),
    );

    expect(tags).toEqual([]);
    // A home place is shown both ways: starting with the home folder, and starting with a variable.
    expect(readme).toMatch(/_tag: "home",\s*path: "~\//);
    expect(readme).toMatch(/_tag: "home",\s*path: "\$[A-Z][A-Z0-9_]*\//);
    // The text form of each kind: a file with a line and column, an environment variable, and a flag.
    expect(readme).toMatch(/\S+:\d+:\d+/);
    expect(readme).toMatch(/environment variable [A-Z][A-Z0-9_]*/);
    expect(readme).toMatch(/flag --[a-z][a-z0-9.-]*/);
  }).pipe(Effect.provide(NodeServices.layer)),
);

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

// D24, the docs' examples compile. They are kept word for word in docs.types.test.ts, which the package's own
// compiler checks (`tsc`, and the root `typecheck`), as it checks the other type laws. This law runs in memory: it
// reads the README, every page under docs/ and that file, and checks that every code block of each page is in the
// file, so an example cannot change in the docs without the compiler seeing it, and a block cannot leave the file.
// Plant: edit one block of the tutorial so it no longer matches the types file, and that page and block are in the
// failure; fence a block `typescript`, and that fence is in the failure. And in the types file: drop `: Diagnostic.Place` from one example, and `tsc` refuses `formatPlace` on it.
it.effect(
  "D24 scenario: every code block of the docs is in the file the compiler checks, each place typed",
  () =>
    Effect.gen(function* () {
      // scenario: the package's own docs and types file at head; no generated input says what a docs example holds.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* packageDir;

      const pages = yield* docs;
      const checked = tokenText(
        yield* fs.readFileString(path.join(root, "src", "docs.types.test.ts")),
        "keep",
      );
      const blocks = pages.flatMap(({ file, text }) =>
        codeBlocks(text).map((block) => ({ file, block })),
      );

      // A code block fenced any other way would escape the check above, so each fence, backticks or tildes, indented or not, is `ts`, `sh` or `text`.
      const fences = pages.flatMap(({ file, text }) =>
        [...text.matchAll(/^\s*(?:```|~~~)(\S*)\s*$/gm)].map(([, language = ""], at) => ({
          file,
          language,
          at,
        })),
      );

      expect(blocks.length).toBeGreaterThan(0);
      expect(blocks.filter(({ block }) => !checked.includes(block))).toEqual([]);
      // Fences come in pairs: an opening one names its language and the closing one is bare.
      expect(
        fences.filter(
          ({ language, at }) => at % 2 === 0 && !["ts", "sh", "text"].includes(language),
        ),
      ).toEqual([]);
      // A place written as a bare object is not typed, so the compiler would see only a string for its tag.
      expect(checked).not.toMatch(/(?:const|let) \w+ = \{ _tag:/);
    }).pipe(Effect.provide(NodeServices.layer)),
);

// What the docs show of a carried diagnostic: the getter on an error, the maker, the reader, the one way in, the
// maker of a place for a package whose lint refuses a `_tag` written by hand, and that lint's name.
const CARRIED_SHAPE = [
  "get diagnostic(): Diagnostic.Carried",
  "Diagnostic.carry(",
  "Diagnostic.fromError(",
  "Diagnostics.report(carried.declared, carried.fields)",
  "Diagnostic.Place.cases.<kind>.make",
  "no-manual-tagged-construction",
];

// D24, widened. Plant: delete the how-to line that names the makers, and `no-manual-tagged-construction` and
// `Diagnostic.Place.cases.<kind>.make` are in the failure. And edit the carry example in the how-to only, and that block is in the failure above.
it.effect("D24 scenario: the docs show the carried shape and the maker of a place", () =>
  Effect.gen(function* () {
    // scenario: the package's own README and docs at head; no generated input says what the docs show.
    const readme = yield* docsText;

    expect(CARRIED_SHAPE.filter((shown) => !readme.includes(shown))).toEqual([]);
  }).pipe(Effect.provide(NodeServices.layer)),
);

const KINDS = ["tutorials", "how-to", "reference", "explanation"];

// D25. Plant: delete docs/explanation/index.md, and its path is in the failure; drop "docs" from the manifest's
// `files`, and the tarball check fails; delete the README's link to the reference, and that link is in the failure.
it.effect(
  "D25 scenario: docs/ holds the four kinds, each with an index the README links, and ships in the tarball",
  () =>
    Effect.gen(function* () {
      // scenario: the package's own manifest, README and docs at head; no generated input says what a package ships.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* packageDir;

      const indexes = KINDS.map((kind) => `docs/${kind}/index.md`);
      const present = yield* Effect.forEach(indexes, (index) => fs.exists(path.join(root, index)));
      const readme = yield* fs.readFileString(path.join(root, "README.md"));

      expect(indexes.filter((_, at) => present[at] !== true)).toEqual([]);
      expect(indexes.filter((index) => !readme.includes(`(./${index})`))).toEqual([]);
      expect((yield* manifest).files).toContain("docs");
    }).pipe(Effect.provide(NodeServices.layer)),
);
