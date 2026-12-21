// P1, P2 and L1: what the package's own files say. P1 reads the manifest at head, P2 the source and the root entry point, L1 each source file's imports. They
// run in memory on every pull request. Only /ledger may also import the remote and transaction APIs beside the Ledger's errors (decision 0091). The words P2
// looks for are written in pieces, so this file does not hold them whole.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Predicate, Schema, SchemaAST } from "effect";
import { parseSync } from "oxc-parser";

import * as Permissions from "./index.ts";
import * as PermissionsMemory from "./MemoryStore.ts";
import * as PermissionsLedger from "./RelationshipsLedger.ts";

// The one package of this repository a kalfa package may name as a dev dependency, and only there: the shared test
// settings its vitest.config.ts merges (the owner's yes of 2026-11-28; decisions 2563 and 1712).
const QUALITY = ["@kal", "fa/quality"].join("");

/** The dev dependencies but the shared test settings. */
const devOnly = (deps: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(deps).filter(([name]) => name !== QUALITY));

const root = join(import.meta.dirname, "..");

const Manifest = Schema.Struct({
  name: Schema.String,
  private: Schema.Boolean,
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependenciesMeta: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Struct({ optional: Schema.Boolean })),
  ),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.String),
});

const manifest = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
    readFileSync(join(root, "package.json"), "utf8"),
  );

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// P1. Plant: add `@kalfa/config` to the dependencies; point `./memory` at another file; drop `@kalfa/ledger` from the dependencies; make `vitest` a peer;
// make the package public.
it("P1 scenario: the manifest is a private package with the Ledger its one dependency, effect its one peer and no other package of this repository in any list, and the root, ledger, memory, test and manifest exports, each to a file that exists", () => {
  // scenario: the package's own manifest at head; no generated input says what a manifest holds.
  const found = manifest();
  const LEDGER = part("@kal", "fa/ledger");
  const dependencies = found.dependencies ?? {};

  const named = [
    ...Object.keys(dependencies).filter((name) => name !== LEDGER),
    ...Object.keys(devOnly(found.devDependencies)),
    ...Object.keys(found.peerDependencies),
    ...Object.keys(found.optionalDependencies ?? {}),
  ];

  expect(found.name).toBe(part("@kal", "fa/permissions"));
  expect(found.private, "private").toBe(true);
  expect(
    named.filter((name) =>
      [part("@kal", "fa/"), part("@kam", "pus/")].some((scope) => name.startsWith(scope)),
    ),
    "no other package of this repository, in any list",
  ).toEqual([]);
  expect(dependencies, "the Ledger is its one dependency, from this workspace").toEqual({
    [LEDGER]: "workspace:*",
  });
  expect(Object.keys(found.peerDependencies), "effect is the one peer").toEqual(["effect"]);
  expect(found.peerDependenciesMeta, "and it is not optional").toBeUndefined();
  expect(found.exports, "the entry points, each to its source file").toEqual({
    ".": "./src/index.ts",
    "./ledger": "./src/RelationshipsLedger.ts",
    "./memory": "./src/MemoryStore.ts",
    "./test": "./src/StoreTest.ts",
    "./package.json": "./package.json",
  });

  for (const target of Object.values(found.exports)) {
    expect(existsSync(join(root, target)), `${target} is a file`).toBe(true);
  }
});

/** The package's source files, including the model shipped through /test. */
const sources = (): ReadonlyArray<string> =>
  readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" }).filter(
    (file) =>
      file === "Relationships.test-support.ts" ||
      (file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.endsWith(".test-support.ts")),
  );

const APP_WORDS = [
  part("hum", "an"),
  part("ag", "ent"),
  part("proj", "ect"),
  part("own", "er"),
  part("adm", "in"),
  part("mem", "ber"),
  part("free", "zer"),
];

/** The tag a value's instances carry, when the value is a tagged class made with Schema: read from its `_tag` field's literal. */
const tagOf = (value: unknown): string | undefined => {
  const fields =
    Schema.isSchema(value) && Predicate.hasProperty(value, "fields") ? value.fields : undefined;
  const tag = Predicate.hasProperty(fields, "_tag") ? fields._tag : undefined;

  return Schema.isSchema(tag) && SchemaAST.isLiteral(tag.ast) && Predicate.isString(tag.ast.literal)
    ? tag.ast.literal
    : undefined;
};

// P2. Plant: write a `project` type in a doc example in `Model.ts`; write `RelationshipsUnreachable` in a comment of `index.ts`; export an `Unreachable` of
// our own from the root; leave `RelationshipStore` out of the root.
it("P2 scenario: the package names no app's words and no forbidden error name, exports no class tagged Unreachable, and its root exports exactly its nine names", () => {
  // scenario: the package's source files at head; no generated input says what a file says.
  const files = sources();
  const words = new RegExp(`\\b(${APP_WORDS.join("|")})s?\\b`, "i");
  const forbidden = part("Relationships", "Unreachable");

  expect(files, "the source files the plan names").toEqual(
    expect.arrayContaining([
      "index.ts",
      "Model.ts",
      "Permission.ts",
      "MemoryStore.ts",
      "Errors.ts",
      "Relationships.ts",
      "StoreTest.ts",
      "Relationships.test-support.ts",
    ]),
  );

  for (const file of files) {
    const text = readFileSync(join(root, "src", file), "utf8");

    expect(text.match(words)?.[0], `${file} names no app's word`).toBeUndefined();
    expect(text.includes(forbidden), `${file} has no ${forbidden}`).toBe(false);
  }

  const exported = [...Object.entries(Permissions), ...Object.entries(PermissionsMemory)];

  expect(
    exported.map(([, value]) => tagOf(value)).filter((tag) => tag !== undefined),
    "the tagged classes it exports, and none is Unreachable",
  ).toEqual(["Denied", "NotFirst", "PermissionsRefused", "PermissionsUnavailable"]);

  expect(
    Object.keys(Permissions).toSorted(),
    "the root exports its nine names and no other",
  ).toEqual([
    "Denied",
    "Model",
    "NotFirst",
    "Permission",
    "PermissionsRefused",
    "PermissionsUnavailable",
    "Relation",
    "RelationshipStore",
    "Relationships",
  ]);
});

/** The names the core may import from the Ledger: its error classes and their union, and nothing else (decision 0091). */
const LEDGER_NAMES = [
  "AdmissionRefused",
  "BadRow",
  "Failure",
  "IdReused",
  "StorageFailed",
  "TooBig",
  "Unreachable",
];

/** One import or re-export of a source file: where from, and how. */
interface Import {
  readonly from: string;
  /** The names it takes by name, or `*` for a namespace or a whole re-export, or `default`. */
  readonly names: ReadonlyArray<string>;
  /** A dynamic import whose module is no quoted string, so no law can read where it goes. */
  readonly dynamic?: boolean;
}

/** What an import entry takes: its name, `*` for a namespace or a whole re-export, or `default`. */
const taken = (name: { readonly kind: string; readonly name: string | null }): string =>
  name.kind === "Name" && name.name !== null
    ? name.name
    : name.kind === "Default"
      ? "default"
      : "*";

/** Every import and re-export declaration of one file, read by a real TypeScript parser (oxc's: TypeScript 7 ships none callable in process). */
const importsOf = (file: string): ReadonlyArray<Import> => {
  const text = readFileSync(join(root, "src", file), "utf8");
  const { module, errors } = parseSync(file, text);

  expect(errors, `${file} parses`).toEqual([]);

  return [
    ...module.staticImports.map((each) => ({
      from: each.moduleRequest.value,
      names: each.entries.map((entry) => taken(entry.importName)),
    })),
    // A dynamic import's module is the text in its parentheses. Only a quoted string can be checked, so any other text is kept as it is and fails below.
    ...module.dynamicImports.map((each) => {
      const written = text.slice(each.moduleRequest.start, each.moduleRequest.end);
      const quoted = /^(["'])(.*)\1$/u.exec(written);

      return { from: quoted?.[2] ?? written, names: ["*"], dynamic: quoted === null };
    }),
    ...module.staticExports.flatMap((each) =>
      each.entries.flatMap((entry) =>
        entry.moduleRequest === null
          ? []
          : [{ from: entry.moduleRequest.value, names: [taken(entry.importName)] }],
      ),
    ),
  ];
};

const isNode = (from: string): boolean => from.startsWith("node:") || builtinModules.includes(from);

it("S10 scenario: the Ledger module exposes the store, admission and replay", () => {
  expect(Object.keys(PermissionsLedger).toSorted()).toEqual([
    "Admission",
    "Change",
    "STREAM",
    "admission",
    "layer",
    "readIn",
    "replay",
  ]);
});

// L1. Plant: import `Ledger` from `@kalfa/ledger` in `Errors.ts`: red; write `import * as Ledger from "@kalfa/ledger"`: red; import `Failure` in
// `MemoryStore.ts`: red; write `export const later = () => import("@kalfa/ledger/memory")` in `Errors.ts`: red.
it("L1 scenario: only /ledger may import the remote and transaction APIs besides named Ledger errors, with no other kalfa package, telemetry or Node module", () => {
  // scenario: the package's source files at head; no generated input says what a file imports.
  const LEDGER = part("@kal", "fa/ledger");
  const files = sources();

  expect(files, "the files the law reads").toEqual(
    expect.arrayContaining([
      "Errors.ts",
      "RelationshipsLedger.ts",
      "MemoryStore.ts",
      "StoreTest.ts",
      "Relationships.test-support.ts",
    ]),
  );

  for (const file of files) {
    for (const { from, names, dynamic = false } of importsOf(file)) {
      const where = `${file} imports ${names.join(", ")} from ${from}`;

      expect(dynamic, `${where}: a dynamic import names its module as a quoted string`).toBe(false);
      expect(isNode(from), `${where}: no Node module`).toBe(false);
      expect(from.startsWith("@opentelemetry/"), `${where}: no telemetry`).toBe(false);

      if (file !== "RelationshipsLedger.ts") {
        expect(from.endsWith("/RelationshipsLedger.ts"), where).toBe(false);
      }
      if (!from.startsWith(part("@kal", "fa/"))) {
        continue;
      }

      expect(
        ["MemoryStore.ts", "StoreTest.ts", "Relationships.test-support.ts"],
        `${where}: /memory and /test import no package of this repository`,
      ).not.toContain(file);
      expect(
        from,
        `${where}: the Ledger's root is the one package of this repository the core imports`,
      ).toBe(LEDGER);
      const allowed =
        file === "RelationshipsLedger.ts"
          ? [
              "BadRow",
              "Failure",
              "Revision",
              "Transaction",
              "RemoteLedger",
              "LedgerAdmission",
              "EntryName",
              "EntryId",
              "child",
            ]
          : LEDGER_NAMES;
      expect(
        names.filter((name) => !allowed.includes(name)),
        `${where}: only named Ledger imports allowed for this file`,
      ).toEqual([]);
    }
  }
});
