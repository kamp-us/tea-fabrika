// P1: what the package's own manifest says. It reads the manifest at head and runs in memory on every pull request.
// The package stands alone (decision on small libraries usable alone): of this repository's packages it names source control, the settings engine and the Ledger, and no other. The words
// P1 looks for are written in pieces, so this file does not hold them whole.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";

const root = join(import.meta.dirname, "..");

const Manifest = Schema.Struct({
  name: Schema.String,
  private: Schema.Boolean,
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependenciesMeta: Schema.Record(Schema.String, Schema.Struct({ optional: Schema.optionalKey(Schema.Boolean) })),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.String),
});

const manifest = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(readFileSync(join(root, "package.json"), "utf8"));

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// P1. Plant: add `@kalfa/github` to the dependencies; add `@kalfa/diagnostics`; move `@kalfa/ledger` to the dev dependencies; drop `./DocsOnly` from the exports; drop `./memory` or `./test`; point `.` at a file that is not there;
// make `vitest` a required peer; make the package public; name `@kalfa/codehost` as a peer.
it("P1 scenario: the manifest is a private package whose only kalfa dependencies are source control, the settings engine and the Ledger, with effect as a peer and the test tools as optional peers, and the root, DocsOnly, DocsOnly test support, memory host, host laws and manifest exports, each to a file that exists", () => {
  // scenario: the package's own manifest at head; no generated input says what a manifest holds.
  const found = manifest();

  const named = [
    ...Object.keys(found.dependencies ?? {}),
    ...Object.keys(found.peerDependencies),
    ...Object.keys(found.optionalDependencies ?? {}),
  ];

  const allowed = [part("@kal", "fa/config"), part("@kal", "fa/git"), part("@kal", "fa/ledger")];

  // The shared test settings every kalfa package's own tests run under: a dev dependency only, never shipped.
  const testSettings = part("@kal", "fa/quality");

  expect(found.name).toBe(part("@kal", "fa/ci"));
  expect(found.private, "private").toBe(true);
  expect(
    named.filter((name) => name.startsWith(part("@kal", "fa/")) && !allowed.includes(name)),
    "no other package of this repository's kalfa packages",
  ).toEqual([]);
  expect(
    Object.keys(found.devDependencies).filter((name) => name.startsWith(part("@kal", "fa/"))),
    "of the kalfa packages, only the shared test settings as a dev dependency",
  ).toEqual([testSettings]);
  expect(found.dependencies, "source control, the settings engine and the Ledger are the dependencies").toEqual({
    [part("@kal", "fa/config")]: "workspace:*",
    [part("@kal", "fa/git")]: "workspace:*",
    [part("@kal", "fa/ledger")]: "workspace:*",
  });
  expect(
    [found.devDependencies, found.peerDependencies, found.optionalDependencies ?? {}].flatMap((each) =>
      Object.keys(each).filter((name) => allowed.includes(name)),
    ),
    "and only a dependency",
  ).toEqual([]);
  expect(Object.keys(found.peerDependencies).toSorted(), "effect and the two test tools are the peers").toEqual([
    "@effect/vitest",
    "effect",
    "vitest",
  ]);
  expect(found.peerDependenciesMeta["@effect/vitest"], "the test runner is optional").toEqual({ optional: true });
  expect(found.peerDependenciesMeta["vitest"], "and so is vitest").toEqual({ optional: true });
  expect(found.peerDependenciesMeta["effect"]?.optional, "effect is not").not.toBe(true);
  expect(found.exports, "the entry points, each to its source file").toEqual({
    ".": "./src/index.ts",
    "./DocsOnly": "./src/DocsOnly.ts",
    "./DocsOnly.test-support": "./src/DocsOnly.test-support.ts",
    "./memory": "./src/MemoryBuildHost.ts",
    "./test": "./src/BuildHostTest.ts",
    "./package.json": "./package.json",
  });

  for (const target of Object.values(found.exports)) {
    expect(existsSync(join(root, target)), `${target} is a file`).toBe(true);
  }
});
