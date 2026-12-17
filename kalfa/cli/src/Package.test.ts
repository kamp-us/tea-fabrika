// K15 and K16, and the release bar's manifest and docs lines (ticket 3506): that the manifest is ready for npm, that
// none of the package's files names this repo, what its README tells a package that wants a subcommand and what the
// command is, and that its docs hold the four kinds. They read the package's own files, so they run on every pull
// request; K15 also asks git which files are the package's. The words K15 looks for are spelled in pieces below, so this file is not itself a hit.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const Manifest = Schema.Struct({
  repository: Schema.optional(Schema.Struct({ url: Schema.String, directory: Schema.String })),
  homepage: Schema.optional(Schema.String),
  files: Schema.optional(Schema.Array(Schema.String)),
  exports: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  publishConfig: Schema.optional(
    Schema.Struct({
      bin: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      exports: Schema.optional(
        Schema.Record(
          Schema.String,
          Schema.Union([
            Schema.String,
            Schema.Struct({ types: Schema.String, default: Schema.String }),
          ]),
        ),
      ),
    }),
  ),
});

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

// P7a, the bar's line 11 on the manifest: `docs` ships in the tarball. Plant: take "docs" out of `files`.
it.effect("scenario: P7a the manifest's files ship docs", () =>
  Effect.gen(function* () {
    // scenario: the package's own manifest at head; no generated input says what a manifest holds.
    expect((yield* manifest).files).toContain("docs");
  }).pipe(Effect.provide(NodeServices.layer)),
);

// P12, the hand-written publish shape: tsdown cannot write this package's `publishConfig` (its `devExports` renames the
// bin and adds a `./bin` export), so each export has a twin that names `dist/`, and the bin has one. Plant: add
// `"./Store": "./src/Subcommand.ts"` to `exports` with no twin, and the first check names it; point a twin at `src/`,
// and the second names it; change the published bin to `./src/bin.ts`, and the third fails.
it.effect("scenario: P12 every export has a published twin in dist, and the bin has one", () =>
  Effect.gen(function* () {
    // scenario: the package's own manifest at head; no generated input says what a manifest holds.
    const found = yield* manifest;
    const exported = Object.keys(found.exports ?? {}).toSorted();
    const published = found.publishConfig?.exports ?? {};
    const targets = Object.entries(published).map(([name, spec]) => [
      name,
      typeof spec === "string" ? spec : spec.default,
    ]);

    expect(Object.keys(published).toSorted()).toEqual(exported);
    expect(
      targets.filter(
        ([name, target]) => name !== "./package.json" && !target?.startsWith("./dist/"),
      ),
    ).toEqual([]);
    expect(found.publishConfig?.bin).toEqual({ kalfa: "./dist/bin.js" });
  }).pipe(Effect.provide(NodeServices.layer)),
);

// P7b, the manifest's link fields, which npm's trusted publishing and Homepage read. Plant: point the homepage at
// another folder, and the second check fails; drop `repository`, and the first fails.
it.effect(
  "scenario: P7b the manifest names this repository and the package's own folder, and LICENSE ships",
  () =>
    Effect.gen(function* () {
      // scenario: the package's own manifest at head; no generated input says what a link holds.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const found = yield* manifest;

      expect(found.repository).toEqual({
        url: ["git+https://github.com/kamp", "-us/tea-fab", "rika.git"].join(""),
        directory: "kalfa/cli",
      });
      expect(found.homepage).toBe(
        ["https://github.com/kamp", "-us/tea-fab", "rika/tree/main/kalfa/cli#readme"].join(""),
      );
      expect(yield* fs.exists(path.join(yield* packageDir, "LICENSE")), "LICENSE is there").toBe(
        true,
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

// P11, the bar's line 11: docs/ holds the four kinds, each with an index the README links. Plant: delete
// docs/explanation/index.md, and its path is in the failure; delete the README's link to the reference index, and that
// link is in the failure.
it.effect("scenario: P11 docs/ holds the four kinds, each with an index the README links", () =>
  Effect.gen(function* () {
    // scenario: the package's own files at head; no generated input says what a docs folder holds.
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* packageDir;
    const readme = yield* fs.readFileString(path.join(root, "README.md"));
    const indexes = ["tutorials", "how-to", "reference", "explanation"].map(
      (kind) => `docs/${kind}/index.md`,
    );
    const missing = yield* Effect.filter(indexes, (index) =>
      Effect.map(fs.exists(path.join(root, index)), (x) => !x),
    );

    expect(missing).toEqual([]);
    expect(indexes.filter((index) => !readme.includes(`(./${index})`))).toEqual([]);
  }).pipe(Effect.provide(NodeServices.layer)),
);

// What the package must not name: it holds nothing specific to the repo it sits in. In pieces, so this file does not
// hold them whole.
const FORBIDDEN = [
  ["fab", "rika"],
  ["kam", "pus"],
  ["kamp", "-us"],
  [".kal", "fa/"],
].map((pieces) => pieces.join(""));

// A line that is only an oxlint directive names the rules it switches off, and a rule's name may hold the repo's name
// (a lint rule of this repo's own). The rule names are not read; the reason after ` -- ` is, so a directive cannot hide a
// name, and nothing else on any line is spared.
const DIRECTIVE = /^\s*(?:\/\/|\/\*)\s*oxlint-disable/;

// Three fields name this repo by design (the markdown package's own rule): the manifest's `repository` and `homepage`
// (npm's trusted publishing and Homepage read them), and the license's one copyright line.
const readable = (file: string, text: string): string =>
  (file === "package.json"
    ? JSON.stringify({ ...JSON.parse(text), repository: undefined, homepage: undefined })
    : file === "LICENSE"
      ? text
          .split("\n")
          .filter((line) => line !== ["Copyright (c) 2026 kamp", "-us"].join(""))
          .join("\n")
      : text
  )
    .split("\n")
    .map((line) =>
      DIRECTIVE.test(line) ? (line.includes(" -- ") ? line.slice(line.indexOf(" -- ")) : "") : line,
    )
    .join("\n");

// K15 (P8). Plant: write the repo's own name into the README or into the manifest's `description`, and that file is
// named in the failure; the manifest's `repository` and `homepage` and LICENSE's copyright line are spared. Plant for the spared
// directive lines: import a package of this repo's scope in a code line of `src/internal/packages.ts`, and that file is
// named; write the name in the reason after ` -- ` of a directive line, and it is named too. Plant for the list: drop
// `--exclude-standard`, and node_modules is in it.
// K15 stays in this plain file, not an integration one, though it starts git: the call is a quick read of the
// checkout the law reads anyway, and an integration file would take K15 off pull requests.
it.effect("K15 scenario: no file of the package names this repo", () =>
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
    expect(files).toContain("src/Subcommand.ts");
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

// K16, slice 1. Plant: delete the README's line that links Diagnostics' npm page (P9), or link `../diagnostics/README.md`, and the link check fails; delete the
// sentence that says a reporting package imports `@kalfa/diagnostics`, and the import check fails; delete the sentence
// that limits `@kalfa/cli` to `Subcommand`, and the last check fails.
it.effect(
  "K16 scenario: the README links Diagnostics' README in one line and says what a package imports",
  () =>
    Effect.gen(function* () {
      // scenario: the package's own README at head; no generated input says what a README says.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const lines = (yield* fs.readFileString(path.join(yield* packageDir, "README.md"))).split(
        "\n",
      );

      // One line holds the link to Diagnostics' README and says what it is for: a message and a hint.
      const linked = lines.filter(
        (line) =>
          line.includes("](https://www.npmjs.com/package/@kalfa/diagnostics)") &&
          /message/i.test(line) &&
          /hint/i.test(line),
      );

      // A package that reports imports Diagnostics, and one that only gives a subcommand imports `Subcommand` and
      // nothing else of this package.
      const reports = lines.filter(
        (line) => line.includes("@kalfa/diagnostics") && /report/i.test(line),
      );

      const only = lines.filter(
        (line) => line.includes("@kalfa/cli") && line.includes("Subcommand") && /only/i.test(line),
      );

      expect(
        linked.length,
        "one line links Diagnostics' README for a message and a hint",
      ).toBeGreaterThan(0);
      expect(
        reports.length,
        "a sentence says a package that reports imports @kalfa/diagnostics",
      ).toBeGreaterThan(0);
      expect(
        only.length,
        "a sentence says a package imports @kalfa/cli only for Subcommand",
      ).toBeGreaterThan(0);
    }).pipe(Effect.provide(NodeServices.layer)),
);

// The README's section of one name, from its heading to the next heading of the same level or above.
const section = (readme: string, title: string): string | undefined => {
  const lines = readme.split("\n");
  const start = lines.findIndex((line) => new RegExp(`^#{1,6}\\s+${title}\\s*$`, "i").test(line));

  if (start < 0) {
    return undefined;
  }

  const level = (lines[start]?.match(/^#+/)?.[0] ?? "#").length;
  const length = lines
    .slice(start + 1)
    .findIndex((line) => new RegExp(`^#{1,${level}}\\s`).test(line));

  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join("\n");
};

// K16, slice 2, the "One file" section. Plant: delete the section, and it is not found; write it without an answer,
// and the answer check fails; leave it with the answer and no reason, and the second check fails.
it.effect(
  "K16 scenario: the README has a section One file that answers yes or no and says why",
  () =>
    Effect.gen(function* () {
      // scenario: the package's own README at head; no generated input says what a README says.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const found = section(
        yield* fs.readFileString(path.join(yield* packageDir, "README.md")),
        "One file",
      );

      expect(found, "a section named One file").toBeDefined();
      expect(found ?? "").toMatch(/\b(?:yes|no)\b/i);
      // The reason is a second sentence: the answer alone is one.
      expect(
        (found ?? "").split(/[.!?](?:\s|$)/).filter((sentence) => sentence.trim() !== "").length,
      ).toBeGreaterThan(1);
    }).pipe(Effect.provide(NodeServices.layer)),
);

// The README's code blocks, as written, without their import lines (the types file holds each import once, at its
// top), and with runs of whitespace made one space, so a formatter's line breaks do not matter.
const readmeBlocks = (readme: string): ReadonlyArray<string> =>
  [...readme.matchAll(/```ts\n([\s\S]*?)```/g)].map(([, code = ""]) =>
    code
      .split("\n")
      .filter((line) => !line.startsWith("import "))
      .join("\n")
      .replace(/\s+/g, " ")
      .trim(),
  );

// K16, slice 2, the README's examples compile. They are kept word for word in README.types.test.ts, which the package's
// own compiler checks (`tsc`, and the root `typecheck`). This law runs in memory: it reads both files and checks that
// every code block of the README and of every page under docs/ is in that file, so an example cannot change in the README without the compiler seeing
// it, and a block cannot leave the file.
// Plant: edit one README block so it no longer matches the types file, and that block is in the failure.
it.effect(
  "K16 scenario: every code block of the README and the docs is in the file the compiler checks",
  () =>
    Effect.gen(function* () {
      // scenario: the package's own README and types file at head; no generated input says what an example holds.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* packageDir;

      const pages = [
        "README.md",
        ...(yield* fs.readDirectory(path.join(root, "docs"), { recursive: true }))
          .filter((file) => file.endsWith(".md"))
          .toSorted()
          .map((file) => path.join("docs", file)),
      ];
      const checked = (yield* fs.readFileString(
        path.join(root, "src", "README.types.test.ts"),
      )).replace(/\s+/g, " ");
      const blocks = yield* Effect.forEach(pages, (page) =>
        Effect.map(fs.readFileString(path.join(root, page)), (text) =>
          readmeBlocks(text).map((block) => ({ page, block })),
        ),
      );

      expect(blocks[0]?.length).toBeGreaterThan(0);
      expect(blocks.flat().filter(({ block }) => !checked.includes(block))).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
);

// K16, slice 3, the "The store" section. It says what a store package exports, and its example is checked as the others
// are: it is in the file the compiler reads, word for word.
// Plant: delete the section, and it is not found; leave its example out, and the second check fails; edit its example so it
// no longer matches the types file, and that block is in the failure.
it.effect(
  "K16 scenario: the README has a section The store whose code blocks are in the file the compiler checks",
  () =>
    Effect.gen(function* () {
      // scenario: the package's own README and types file at head; no generated input says what a section holds.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* packageDir;

      const found = section(yield* fs.readFileString(path.join(root, "README.md")), "The store");
      const checked = (yield* fs.readFileString(
        path.join(root, "src", "README.types.test.ts"),
      )).replace(/\s+/g, " ");
      const blocks = readmeBlocks(found ?? "");

      expect(found, "a section named The store").toBeDefined();
      expect(found ?? "", "the section names the field").toContain("kalfa.spans");
      expect(blocks.length, "the section has a ts example").toBeGreaterThan(0);
      expect(blocks.filter((block) => !checked.includes(block))).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
);
