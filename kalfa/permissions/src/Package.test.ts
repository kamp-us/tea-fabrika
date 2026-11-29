// P1 to P4: what the package's own files say. P1 reads the manifest at head, P2 the source and the entry points, P3 and P4 the search P2 makes. They run in memory on every pull
// request. The package imports one package of this repository, the Ledger, for its error classes (decision 0091), and no other. The words P2 looks for are
// written in pieces, so this file does not hold them whole.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Array as Arr, Predicate, Schema } from "effect";
import * as Errors from "./Errors.ts";
import * as Permissions from "./index.ts";
import * as Declare from "./internal/declare.ts";
import * as Walk from "./internal/walk.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Model from "./Model.ts";
import * as Permission from "./Permission.ts";
import { type Anything, heldIn, HOLDERS, holders, reached, SEED } from "./Permissions.test-support.ts";
import * as Proof from "./Proof.ts";
import * as Reference from "./Reference.ts";
import * as Relation from "./Relation.ts";
import * as Store from "./Store.ts";

const root = join(import.meta.dirname, "..");

const Manifest = Schema.Struct({
  name: Schema.String,
  private: Schema.Boolean,
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependenciesMeta: Schema.optionalKey(Schema.Record(Schema.String, Schema.Struct({ optional: Schema.Boolean }))),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.String),
});

const manifest = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(readFileSync(join(root, "package.json"), "utf8"));

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// P1. Plant: add `@kalfa/config` to the dependencies; add `@kalfa/git` to the peers; point `./memory` at another file; leave the `./memory` export out; point the root
// at another file; make `vitest` a peer; make the package public; give `@kalfa/ledger` a version in place of `workspace:*`.
it("P1 scenario: the manifest is a private package with the Ledger as its one dependency of this repository, effect its one peer, and the root, memory and manifest exports, each to a file that exists", () => {
  // scenario: the package's own manifest at head; no generated input says what a manifest holds.
  const found = manifest();

  const named = [
    ...Object.keys(found.dependencies ?? {}),
    ...Object.keys(found.devDependencies),
    ...Object.keys(found.peerDependencies),
    ...Object.keys(found.optionalDependencies ?? {}),
  ];

  expect(found.name).toBe(part("@kal", "fa/permissions"));
  expect(found.private, "private").toBe(true);
  expect(
    Arr.dedupe(
      named.filter((name) => [part("@kal", "fa/"), part("@kam", "pus/")].some((scope) => name.startsWith(scope))),
    ),
    "no other package of this repository, in any list",
  ).toEqual([part("@kal", "fa/ledger")]);
  expect(found.dependencies ?? {}, "the Ledger is its one dependency, a link inside the workspace").toEqual({
    [part("@kal", "fa/ledger")]: "workspace:*",
  });
  expect(Object.keys(found.peerDependencies), "effect is the one peer").toEqual(["effect"]);
  expect(found.peerDependenciesMeta, "and it is not optional").toBeUndefined();
  expect(found.exports, "the entry points, each to its source file").toEqual({
    ".": "./src/index.ts",
    "./memory": "./src/MemoryStore.ts",
    "./package.json": "./package.json",
  });

  for (const target of Object.values(found.exports)) {
    expect(existsSync(join(root, target)), `${target} is a file`).toBe(true);
  }
});

/** The package's source files that are not tests or test support, as paths from the source folder. */
const sources = (): ReadonlyArray<string> =>
  readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.endsWith(".test-support.ts"),
  );

/** Every source file read as the module itself, by its path from the source folder. A file that is added is added here, and P2 fails until it is. */
const MODULES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "index.ts": Permissions,
  "Errors.ts": Errors,
  "MemoryStore.ts": MemoryStore,
  "Model.ts": Model,
  "Permission.ts": Permission,
  "Proof.ts": Proof,
  "Reference.ts": Reference,
  "Relation.ts": Relation,
  "Store.ts": Store,
  "internal/declare.ts": Declare,
  "internal/walk.ts": Walk,
};

/**
 * The inside: every value a source file marks `@internal` (written as the last tag of its comment), and every value a file under `internal/` exports. Its names are read from the files'
 * text and its values from the modules, so a name added later is covered with no edit here. A value of the root may hold no name of the inside, and none of its values.
 */
const inside = (): { readonly names: ReadonlyArray<string>; readonly values: ReadonlyMap<unknown, string> } => {
  const marked = /@internal\s*\*\/\s*export\s+(?:declare\s+)?(?:const|function|class)\s+(\w+)/g;
  const values = new Map<unknown, string>();
  const all: Array<string> = [];

  for (const file of sources()) {
    const module = MODULES[file] ?? {};

    const names = file.startsWith("internal")
      ? Object.keys(module)
      : Array.from(readFileSync(join(root, "src", file), "utf8").matchAll(marked), (found) => found[1] ?? "");

    for (const name of names) {
      expect(Object.hasOwn(module, name), `${file} exports ${name}`).toBe(true);
      values.set(module[name], `${file} ${name}`);
      all.push(name);
    }
  }

  return { names: Arr.dedupe(all), values };
};

const APP_WORDS = [
  part("hum", "an"),
  part("ag", "ent"),
  part("proj", "ect"),
  part("own", "er"),
  part("adm", "in"),
  part("mem", "ber"),
  part("free", "zer"),
];

// P2. Plant: write a `project` type in a doc example in `Model.ts`; write `RelationshipsUnreachable` in a comment of `index.ts`; declare an error class with the tag
// `Unreachable` in `Errors.ts`; export `mint` or `sealed` from the root; export `Proof` or `Reference` as a whole module (`export * as Proof`); export `Model` or `Reference` as a whole module of a file under `internal/` (`export * as Reference from "./internal/walk.ts"`); leave `Permission` out of the root.
it("P2 scenario: the package names no app's words and no forbidden error name, declares no error tagged Unreachable, and its root exports its names and nothing else", () => {
  // scenario: the package's source files at head; no generated input says what a file says.
  const files = sources();
  const words = new RegExp(`\\b(${APP_WORDS.join("|")})s?\\b`, "i");
  const forbidden = part("Relationships", "Unreachable");
  const ownTag = new RegExp(`\\)\\(\\s*"${part("Un", "reachable")}"`);

  expect(files, "the source files the plan names").toEqual(
    expect.arrayContaining([
      "index.ts",
      "Model.ts",
      "Reference.ts",
      "Errors.ts",
      "Proof.ts",
      "Permission.ts",
      "Store.ts",
      "MemoryStore.ts",
    ]),
  );

  expect(
    Object.keys(MODULES).toSorted(),
    "every source file is read as a module, and a file that is added is listed in MODULES",
  ).toEqual(files.toSorted());

  for (const file of files) {
    const text = readFileSync(join(root, "src", file), "utf8");

    expect(text.match(words)?.[0], `${file} names no app's word`).toBeUndefined();
    expect(text.includes(forbidden), `${file} has no ${forbidden}`).toBe(false);
    expect(ownTag.test(text), `${file} declares no error of its own tagged ${part("Un", "reachable")}`).toBe(false);
  }

  const exported = Object.keys(Permissions).toSorted();
  const named = ["Denied", "Model", "Permission", "PermissionsUnavailable", "Relation", "RelationshipStore"];
  // `Proof` and `Reference` are types; a package may make either a namespace of values too, and no other name is let in.
  const mayBe = [...named, "Proof", "Reference"].toSorted();
  const within = inside();

  expect(within.names, "the inside is read from the source, and holds the names this law began with").toEqual(
    expect.arrayContaining([
      part("mi", "nt"),
      part("sea", "led"),
      "check",
      part("isRefe", "rence"),
      part("refu", "sal"),
      part("ho", "lds"),
      part("decl", "areType"),
    ]),
  );

  expect(exported, "the root exports every name the plan gives it").toEqual(expect.arrayContaining(named));
  expect(
    exported.filter((name) => !mayBe.includes(name)),
    "and no other: not `mint`, `sealed`, `holds` or any name of the inside",
  ).toEqual([]);

  // A namespace that is a value at the root, such as a whole module exported as a name, carries the inside of its file with it: `Proof` as `export * as Proof` would give `mint` and `sealed`,
  // and `Model` as `export * as Model` of a file under `internal/` would give `holds` or `declareType`. Any value at the root that holds a name of the inside is refused, whatever module it came from.
  for (const [name, value] of Object.entries(Permissions)) {
    if (Predicate.isObjectKeyword(value)) {
      expect(
        Object.keys(value).filter((key) => within.names.includes(key)),
        `${name} holds no name of the inside`,
      ).toEqual([]);
    }
  }

  // A name is not the value. `export { mint as seal } from "./Proof.ts"` gives the same function another key, so each value of the entry points is searched for the inside's own values,
  // by identity, in whatever holds it: a nested namespace, an array, an object, a function's static, a symbol key, a hidden property, a getter's result, a map or a set, a prototype.
  // Its limit: no search by identity sees the inside behind a wrapper function (`export const seal = (...a) => mint(...a)`) or inside a WeakMap keyed by an exported object, since
  // neither holds the value as a property anyone can list. P2 does not seal those; a review reads them.
  expect(within.values.size, "the inside's values are read from the modules").toBeGreaterThanOrEqual(
    within.names.length,
  );

  for (const [entry, module] of [
    ["the root", Permissions],
    ["the memory entry point", MemoryStore],
  ] as const) {
    expect(reached(entry, module, within.values), `${entry} holds no value of the inside`).toEqual([]);
  }
});

// P3. Plant: stop the search at one holder deep: a re-export held in two or more is missed, red; leave out one way a value holds another (a getter's result, a hidden property, a symbol key, a function's static, a map or a set, a prototype, an
// array's item or an object's field): every line with that holder is red; compare by name in place of identity: red; read a class's getter with its prototype in place of the object
// the search came from: every line with a getter that reads a plain field or a private one of its own object is red.
it.prop(
  "P3 search: the search of a root's values for the inside's own finds a value held in any line of up to four holders, by any of the ways a value holds another, and finds nothing where it is not held",
  { line: holders },
  ({ line }) => {
    const marker = () => 1;
    const other = () => 1;
    const targets = new Map<unknown, string>([[marker, "the marker"]]);

    const around = (inner: Anything) => line.reduce((made, form) => heldIn(form, made), inner);

    expect(reached("root", around(marker), targets), "the marker is found, inside every line of holders").toHaveLength(
      1,
    );
    expect(reached("root", around(other), targets), "a look-alike is not").toEqual([]);
  },
  { arbitrary: { runs: 200, seed: SEED } },
);

it("P4 scenario: coverage: every way a value holds another is one the search is asked about", () => {
  // scenario: the list of forms is a constant of the test support, and each form alone is a line.
  const marker = () => 1;

  for (const form of HOLDERS) {
    expect(reached("root", heldIn(form, marker), new Map([[marker, "the marker"]])), form).toHaveLength(1);
  }
});
