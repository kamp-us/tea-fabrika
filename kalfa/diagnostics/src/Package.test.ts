// D10, D12 and D24: what the package exports, that none of its files names this repo, and that its README shows each
// kind of place and its examples compile. They read the package's own module and files, so they run on every pull
// request; D12 also asks git which files are the package's. The words D12 looks for are spelled in pieces below, so
// this file is not itself a hit. What the package publishes is held by its build (tsdown.config.ts), not here.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as TestDiagnostics from "./TestDiagnostics.ts";

const packageDir = Effect.gen(function* () {
  const path = yield* Path.Path;

  return path.resolve(import.meta.dirname, "..");
});

// D10. Plant: export an `expectMessage` helper from TestDiagnostics.ts, and its exports are four.
it("D10 scenario: TestDiagnostics exports the service, its Layer and the read, and no wording helper", () => {
  // scenario: the module's own exports at head; no generated input says what a module exports.
  expect(Object.keys(TestDiagnostics).toSorted()).toEqual(["TestDiagnostics", "layer", "reported"]);
});

/** The module could not be loaded: it is read here, inside the law that names it, so one missing file fails one law. */
class ModuleMissing extends Schema.TaggedError<ModuleMissing, { readonly brand: unique symbol }>()("ModuleMissing", {
  cause: Schema.Defect(),
}) {}

// D10, widened. Plant: export a third name from Hidden.ts, and it is in the failure.
it.effect("D10 scenario: Hidden exports the cause schema and the placeholder text, and nothing else", () =>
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

// A file's text as D12 reads it. The manifest's `repository` is left out: it names where the source lives by design,
// since npm's trusted publishing refuses a package whose `repository.url` is not this repo. Every other field is read.
const readable = (file: string, text: string): string =>
  file === "package.json" ? JSON.stringify({ ...JSON.parse(text), repository: undefined }) : text;

// D12. Plant: write the repo's own name into the README, or into a new file under src that git has not been told
// of, and that file is named in the failure; write it into the manifest's `description`, and package.json is named
// (so `readable` skips one field, not the whole manifest); drop `--exclude-standard`, and node_modules is in the list; run git
// outside the checkout, and the list lacks package.json.
// D12 stays in this plain file, not an integration one, though it starts git: the call is a quick read of the
// checkout the law reads anyway, and an integration file would take D12 off pull requests.
it.effect("D12 scenario: no file of the package names this repo, the manifest's repository aside", () =>
  Effect.gen(function* () {
    // scenario: the files git lists in the package's folder at head, tracked or new and never ignored; no
    // generated input says what a file holds.
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const root = yield* packageDir;

    // `-z` keeps a name with a space or a quote whole. A git that fails lists nothing, and the checks below are red.
    const listed = yield* spawner.string(
      ChildProcess.make("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root }),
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
    // pnpm makes node_modules in every package folder before a test runs, and git ignores it: it is the ignored
    // folder every run has, so a list that skipped git's ignores would hold it.
    expect(files.filter((file) => file.startsWith("node_modules/"))).toEqual([]);
    expect(texts.filter(({ text }) => FORBIDDEN.some((word) => text.includes(word))).map(({ file }) => file)).toEqual(
      [],
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);

// D24. Plant: delete the flag example from the README, and its tag is missing from the failure.
it.effect("D24 scenario: the README shows each kind of place with its text form", () =>
  Effect.gen(function* () {
    // scenario: the package's own README at head; no generated input says what a README shows.
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const readme = yield* fs.readFileString(path.join(yield* packageDir, "README.md"));

    const tags = ["repo", "home", "environment", "flag"].filter((tag) => !readme.includes(`_tag: "${tag}"`));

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

// D24, the README's examples compile. They are kept word for word in README.types.test.ts, which the package's own
// compiler checks (`tsc`, and the root `typecheck`), as it checks the other type laws. This law runs in memory: it
// reads both files and checks that every code block of the README is in that file, so an example cannot change in the
// README without the compiler seeing it, and a block cannot leave the file.
// Plant: edit one README block so it no longer matches the types file, and that block is in the failure. And in the
// types file: drop `: Diagnostic.Place` from one example, and `tsc` refuses `formatPlace` on it.
it.effect("D24 scenario: every code block of the README is in the file the compiler checks, each place typed", () =>
  Effect.gen(function* () {
    // scenario: the package's own README and types file at head; no generated input says what a README example holds.
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* packageDir;

    const readme = yield* fs.readFileString(path.join(root, "README.md"));
    const checked = (yield* fs.readFileString(path.join(root, "src", "README.types.test.ts"))).replace(/\s+/g, " ");
    const blocks = readmeBlocks(readme);

    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.filter((block) => !checked.includes(block))).toEqual([]);
    // A place written as a bare object is not typed, so the compiler would see only a string for its tag.
    expect(checked).not.toMatch(/(?:const|let) \w+ = \{ _tag:/);
  }).pipe(Effect.provide(NodeServices.layer)),
);

// What the README shows of a carried diagnostic: the getter on an error, the maker, the reader, the one way in, the
// maker of a place for a package whose lint refuses a `_tag` written by hand, and that lint's name.
const CARRIED_SHAPE = [
  "get diagnostic(): Diagnostic.Carried",
  "Diagnostic.carry(",
  "Diagnostic.fromError(",
  "Diagnostics.report(carried.declared, carried.fields)",
  "Diagnostic.Place.cases.<kind>.make",
  "no-manual-tagged-construction",
];

// D24, widened. Plant: delete the README line that names the makers, and `no-manual-tagged-construction` and
// `Diagnostic.Place.cases.<kind>.make` are in the failure. And edit the carry example in the README only, and that block is in the failure above.
it.effect("D24 scenario: the README shows the carried shape and the maker of a place", () =>
  Effect.gen(function* () {
    // scenario: the package's own README at head; no generated input says what a README shows.
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const readme = yield* fs.readFileString(path.join(yield* packageDir, "README.md"));

    expect(CARRIED_SHAPE.filter((shown) => !readme.includes(shown))).toEqual([]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
