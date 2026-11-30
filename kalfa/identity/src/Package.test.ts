// P1, P2, L1 and L2: what the package's own files say. P1 reads the manifest at head, P2 the root entry point, L1 and L2 each product file's imports and the
// globals it reads. They run in memory on every pull request. The package stands alone in this slice (decision 0047): its one dependency is the signature
// library, held at an exact version, and it names no other package of this repository but the shared test settings, as a dev dependency. The words these
// laws look for are written in pieces, so this file does not hold them whole.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Predicate, Schema } from "effect";
import { parseSync } from "oxc-parser";
import * as Change from "./Change.ts";
import * as Errors from "./Errors.ts";
import * as Ids from "./Ids.ts";
import * as Root from "./index.ts";
import * as Curve from "./internal/ed25519.ts";
import * as Key from "./Key.ts";
import * as Project from "./Project.ts";
import * as Signed from "./Signed.ts";

const root = join(import.meta.dirname, "..");

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// The one package of this repository a kalfa package may name, as a dev dependency only: the shared test settings its vitest.config.ts uses.
const QUALITY = part("@kal", "fa/quality");

const NOBLE_CURVES = part("@noble/", "curves");

const Manifest = Schema.Struct({
  name: Schema.String,
  private: Schema.Boolean,
  dependencies: Schema.Record(Schema.String, Schema.String),
  devDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependenciesMeta: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Struct({ optional: Schema.optionalKey(Schema.Boolean) })),
  ),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.String),
});

const manifest = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(readFileSync(join(root, "package.json"), "utf8"));

const OURS = [part("@kal", "fa/"), part("@kam", "pus/"), part("@tea-", "fabrika/"), part("@dem", "lik/")];

// P1. Plant: add `@kalfa/ledger` to the dependencies; write `^2.4.0`; add a `./memory` export.
it("P1 scenario: the manifest is a private package whose one dependency is @noble/curves at exactly 2.4.0, with effect its one peer, not optional, the root and manifest exports each to a file that exists, and no package of this repository in any list but the shared test settings as a dev dependency", () => {
  // scenario: the package's own manifest at head; no generated input says what a manifest holds.
  const found = manifest();

  const named = [
    ...Object.keys(found.dependencies),
    ...Object.keys(found.devDependencies).filter((name) => name !== QUALITY),
    ...Object.keys(found.peerDependencies),
    ...Object.keys(found.optionalDependencies ?? {}),
  ];

  expect(found.name).toBe(part("@kal", "fa/identity"));
  expect(found.private, "private").toBe(true);
  expect(
    named.filter((name) => OURS.some((scope) => name.startsWith(scope))),
    "no other package of this repository, in any list",
  ).toEqual([]);
  expect(found.dependencies, "one dependency, held at exactly 2.4.0").toEqual({ [NOBLE_CURVES]: "2.4.0" });
  expect(Object.keys(found.devDependencies), "the signature library is no dev dependency").not.toContain(NOBLE_CURVES);
  expect(Object.keys(found.peerDependencies), "effect is the one peer").toEqual(["effect"]);
  expect(found.peerDependenciesMeta?.["effect"]?.optional, "and it is not optional").not.toBe(true);
  expect(Object.keys(found.optionalDependencies ?? {}), "no optional dependency").toEqual([]);
  expect(found.exports, "the entry points, each to its source file").toEqual({
    ".": "./src/index.ts",
    "./package.json": "./package.json",
  });

  for (const target of Object.values(found.exports)) {
    expect(existsSync(join(root, target)), `${target} is a file`).toBe(true);
  }
});

// P2. Plant: export `internal/ed25519.ts`'s `verifies` from the root.
it("P2 scenario: the root entry point exports exactly Change, ChangeRefused, HumanId, KeyId, Kind, Project, ProjectId and Signed, the very ones their files make, the types Key, Human and Signer, and nothing from internal/", () => {
  // scenario: the root entry point at head; no generated input says what a module re-exports.
  expect(Object.keys(Root).toSorted(), "the root exports its eight names and no other").toEqual([
    "Change",
    "ChangeRefused",
    "HumanId",
    "KeyId",
    "Kind",
    "Project",
    "ProjectId",
    "Signed",
  ]);

  expect(Root.ProjectId, "the project id").toBe(Ids.ProjectId);
  expect(Root.HumanId, "the human id").toBe(Ids.HumanId);
  expect(Root.KeyId, "the key id").toBe(Ids.KeyId);
  expect(Root.Kind, "the kind").toBe(Key.Kind);
  expect(Root.Project, "the project").toBe(Project.Project);
  expect(Root.ChangeRefused, "the refusal").toBe(Errors.ChangeRefused);
  expect(Root.Signed.make, "Signed.make").toBe(Signed.make);
  expect(Root.Signed.Signed, "Signed.Signed").toBe(Signed.Signed);
  expect(Root.Change.text, "Change.text").toBe(Change.text);
  expect(Root.Change.read, "Change.read").toBe(Change.read);

  // The types the root gives: this line does not compile without them.
  const types: [Root.Key?, Root.Human?, Root.Signer<never, never>?] = [];
  expect(types, "the types Key, Human and Signer are the root's").toEqual([]);

  // Nothing of internal/: none of its functions, at the root or one level into any of its names.
  const reached = Object.values(Root).flatMap((each) =>
    Predicate.isObject(each) ? [each, ...Object.values(each)] : [each],
  );

  for (const [name, inner] of Object.entries(Curve)) {
    expect(reached.includes(inner), `internal/ed25519.ts's ${name} is not reachable from the root`).toBe(false);
  }
});

/** The package's product files: the source files that are not tests or test support, as paths from the source folder. */
const sources = (): ReadonlyArray<string> =>
  readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.endsWith(".test-support.ts"),
  );

/** One import or re-export of a product file: where from, and whether it is a dynamic import whose module is no quoted string. */
interface Import {
  readonly from: string;
  readonly dynamic: boolean;
}

/** A parsed product file: its imports and re-exports, and every name its code reads as a variable. */
interface Parsed {
  readonly imports: ReadonlyArray<Import>;
  readonly references: ReadonlyArray<string>;
}

/** The nodes whose name, when not computed, is a property's name and no reference: `a.process`, `{ crypto: 1 }`, a class member. */
const NAMED = new Set(["MemberExpression", "Property", "PropertyDefinition", "MethodDefinition"]);

/** The names of the global object itself: a property read on one of these is a read of the global of that name. */
const GLOBAL_OBJECTS = ["globalThis", "self", "window", "global"];

/** The global a member expression reads through the global object, as `globalThis.crypto` or `self["crypto"]`, or `undefined`. */
const globalRead = (node: object): string | undefined => {
  if (
    !Predicate.hasProperty(node, "type") ||
    node.type !== "MemberExpression" ||
    !Predicate.hasProperty(node, "object")
  ) {
    return undefined;
  }

  const target = node.object;
  const onGlobal =
    Predicate.isObject(target) &&
    Predicate.hasProperty(target, "type") &&
    target.type === "Identifier" &&
    Predicate.hasProperty(target, "name") &&
    GLOBAL_OBJECTS.includes(String(target.name));
  const property = Predicate.hasProperty(node, "property") ? node.property : undefined;

  if (!onGlobal || !Predicate.isObject(property)) {
    return undefined;
  }

  if (
    Predicate.hasProperty(property, "type") &&
    property.type === "Identifier" &&
    Predicate.hasProperty(property, "name")
  ) {
    return Predicate.hasProperty(node, "computed") && node.computed === true ? undefined : String(property.name);
  }

  return Predicate.hasProperty(property, "value") && Predicate.isString(property.value) ? property.value : undefined;
};

/**
 * Every name a syntax tree reads as a variable, found by walking every node. A property's name is skipped: `g.process` reads `g`, not the
 * global `process` (Stryker's instrumentation writes `g.process.env`, CI run 46367227089). A property read on the global object itself,
 * as `globalThis.crypto`, is a read of that global.
 */
const referencesIn = (node: unknown, found: Array<string>): Array<string> => {
  if (Array.isArray(node)) {
    for (const each of node) {
      referencesIn(each, found);
    }
  } else if (Predicate.isObject(node)) {
    if (Predicate.hasProperty(node, "type") && node.type === "Identifier" && Predicate.hasProperty(node, "name")) {
      found.push(String(node.name));
    }

    const throughGlobal = globalRead(node);

    if (throughGlobal !== undefined) {
      found.push(throughGlobal);
    }

    const named =
      Predicate.hasProperty(node, "type") &&
      NAMED.has(String(node.type)) &&
      Predicate.hasProperty(node, "computed") &&
      node.computed === false;

    for (const [key, value] of Object.entries(node)) {
      if (!(named && (key === "property" || key === "key"))) {
        referencesIn(value, found);
      }
    }
  }

  return found;
};

/** One product file, read by a real TypeScript parser (oxc's: TypeScript 7 ships none callable in process). */
const parse = (file: string): Parsed => {
  const text = readFileSync(join(root, "src", file), "utf8");
  const { module, program, errors } = parseSync(file, text);

  expect(errors, `${file} parses`).toEqual([]);

  return {
    imports: [
      ...module.staticImports.map((each) => ({ from: each.moduleRequest.value, dynamic: false })),
      // A dynamic import's module is the text in its parentheses. Only a quoted string can be checked, so any other text is kept as it is and fails below.
      ...module.dynamicImports.map((each) => {
        const written = text.slice(each.moduleRequest.start, each.moduleRequest.end);
        const quoted = /^(["'])(.*)\1$/u.exec(written);

        return { from: quoted?.[2] ?? written, dynamic: quoted === null };
      }),
      ...module.staticExports.flatMap((each) =>
        each.entries.flatMap((entry) =>
          entry.moduleRequest === null ? [] : [{ from: entry.moduleRequest.value, dynamic: false }],
        ),
      ),
    ],
    references: referencesIn(program, []),
  };
};

const isNode = (from: string): boolean => from.startsWith("node:") || builtinModules.includes(from);

/** The globals a product file never reads: the platform's crypto, a console, the process and Node's byte buffer. */
const GLOBALS = [part("cry", "pto"), part("con", "sole"), part("pro", "cess"), part("Buf", "fer")];

// L1. Plant: import `@kalfa/ledger` in `Project.ts`; import `effect/crypto/Signature` in `Signed.ts`; call `crypto.subtle` in `internal/ed25519.ts`.
it("L1 scenario: the product files import no package of this repository, no telemetry, no Node module and no effect/crypto, every dynamic import names a quoted module, and no product file reads the global crypto, console, process or Buffer", () => {
  // scenario: the package's product files at head; no generated input says what a file imports.
  const files = sources();

  expect(files, "the files the law reads").toEqual(
    expect.arrayContaining(["index.ts", "Ids.ts", "Project.ts", "Signed.ts", join("internal", "ed25519.ts")]),
  );

  for (const file of files) {
    const { imports, references } = parse(file);

    for (const { from, dynamic } of imports) {
      const where = `${file} imports ${from}`;

      expect(dynamic, `${where}: a dynamic import names its module as a quoted string`).toBe(false);
      expect(isNode(from), `${where}: no Node module`).toBe(false);
      expect(
        OURS.some((scope) => from.startsWith(scope)),
        `${where}: no package of this repository`,
      ).toBe(false);
      expect(from.startsWith("@opentelemetry/"), `${where}: no telemetry`).toBe(false);
      expect(from === "effect/crypto" || from.startsWith("effect/crypto/"), `${where}: no effect/crypto`).toBe(false);
    }

    expect(
      references.filter((name) => GLOBALS.includes(name)),
      `${file} reads no global crypto, console, process or Buffer`,
    ).toEqual([]);
  }
});

// L1 pinned. Plant: walk a non-computed property's name as a reference (Stryker's `g.process` reads as the global); skip every member
// expression whole (`process.env` reads as nothing); skip a property read on the global object (`globalThis.crypto` reads as nothing).
it("L1 pinned: a property's name is no global read, as Stryker's instrumentation writes `g.process.env`, and a free `process`, `crypto`, `console` or `Buffer` is one, as is one read on globalThis, self, window or global", () => {
  // pinned: CI run 46367227089, Stryker's dry run failed L1 on the `g.process.env` its preamble writes into every product file.
  const read = (text: string) =>
    referencesIn(parseSync("pinned.ts", text).program, []).filter((name) => GLOBALS.includes(name));

  expect(
    read(
      "var g = globalThis; if (g.process && g.process.env) { g.console = { crypto: g.Buffer }; } class A { process = 1; crypto() {} }",
    ),
    "property names and keys",
  ).toEqual([]);
  expect(
    read("const a = process.env; crypto.subtle; console.log(1); const b = { k: Buffer }; const c = x[process];"),
    "free reads",
  ).toEqual(["process", "crypto", "console", "Buffer", "process"]);
  // The review's case: `globalThis.crypto.subtle` in internal/ed25519.ts read as nothing once property names were skipped.
  expect(
    read(
      'globalThis.crypto.subtle; self.console.log(1); window.Buffer; global.process.env; globalThis["crypto"]; const k = { globalThis: 1 }.crypto;',
    ),
    "reads on the global object",
  ).toEqual(["crypto", "console", "Buffer", "process", "crypto"]);
});

// L2. Plant: import `@noble/curves/ed25519.js` in `Project.ts`.
it("L2 scenario: @noble/curves and @noble/hashes are imported by src/internal/ed25519.ts and by no other product file", () => {
  // scenario: as L1.
  const importers = sources().filter((file) =>
    parse(file).imports.some(({ from }) => from.startsWith(part("@noble/", ""))),
  );

  expect(importers, "the one file that holds the curve").toEqual([join("internal", "ed25519.ts")]);
});
