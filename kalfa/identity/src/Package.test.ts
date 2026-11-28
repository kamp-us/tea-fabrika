// P1 and P2: what the package's own files say. P1 reads the manifest at head, P2 the root entry point. They run in memory on every pull request. The package stands alone in this slice (decision 0047): its one
// dependency is the signature library, held at an exact version, and it names no other package of this repository. The words P1 looks for are written in pieces, so this file does not hold them whole.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Predicate, Schema } from "effect";
import * as Change from "./Change.ts";
import * as Errors from "./Errors.ts";
import * as Ids from "./Ids.ts";
import * as Root from "./index.ts";
import { verifies } from "./internal/verify.ts";
import * as Key from "./Key.ts";
import * as Project from "./Project.ts";
import * as Signed from "./Signed.ts";

const root = join(import.meta.dirname, "..");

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

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// P1. Plant: add `@kalfa/ledger` to the dependencies; write `^2.4.0`; add a second dependency; move `@noble/curves` to the dev dependencies; make `effect` an optional peer; add a second peer; add a `./memory` export;
// point the root at another file; make the package public; name `@noble/hashes` as a dependency.
it("P1 scenario: the manifest is a private package whose one dependency is @noble/curves at exactly 2.4.0, with effect its one peer, the root and manifest exports each to a file that exists, and no package of this repository in any list", () => {
  // scenario: the package's own manifest at head; no generated input says what a manifest holds.
  const found = manifest();

  const { name: _, ...rest } = Schema.decodeUnknownSync(
    Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
  )(readFileSync(join(root, "package.json"), "utf8"));

  expect(found.name).toBe(part("@kal", "fa/identity"));
  expect(found.private, "private").toBe(true);
  expect(
    [part("@kal", "fa/"), part("@kam", "pus/"), part("@tea-", "fabrika/"), part("@dem", "lik/")].filter((scope) =>
      JSON.stringify(rest).includes(scope),
    ),
    "no other package of this repository, and no demlik package, named anywhere",
  ).toEqual([]);
  expect(found.dependencies, "one dependency, held at exactly 2.4.0").toEqual({ [part("@noble/", "curves")]: "2.4.0" });
  expect(Object.keys(found.devDependencies), "the signature library is no dev dependency").not.toContain(
    part("@noble/", "curves"),
  );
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

// P2. Plant: export `internal/verify.ts`'s function from the root; export a ninth name; leave `ChangeRefused` out; export `Reason` beside it; export a copy of `Project` made again; leave out the type `Signer`.
it("P2 scenario: the root entry point exports exactly ProjectId, HumanId, KeyId, Kind, Change, Signed, Project and ChangeRefused, the very ones their files make, and nothing from internal/", () => {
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

  // Nothing of internal/: not the check itself, at the root or one level into any of its names.
  const reached = Object.values(Root).flatMap((each) =>
    Predicate.isObject(each) ? [each, ...Object.values(each)] : [each],
  );

  expect(reached.includes(verifies), "the signature check is not reachable from the root").toBe(false);
});
