// P1: what the package's own manifest says. It reads the manifest at head and runs in memory on every pull request.
// The package stands alone (decision on small libraries usable alone): of this repository's packages it names source control, the settings engine and the Ledger, and no other;
// GitHub's client is only an optional peer and a dev dependency, for the `/github` entry point, so a user of the core alone installs no GitHub client. The words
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
  peerDependenciesMeta: Schema.Record(
    Schema.String,
    Schema.Struct({ optional: Schema.optionalKey(Schema.Boolean) }),
  ),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.String),
});

const manifest = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
    readFileSync(join(root, "package.json"), "utf8"),
  );

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// P1. Plant: add `@kalfa/github` to the dependencies; make the `@kalfa/github` peer required; drop `@kalfa/github` from the dev dependencies; add `@kalfa/diagnostics`; move `@kalfa/ledger` to the dev dependencies; drop `./DocsOnly` from the exports; drop `./memory`, `./test` or `./github`; point `.` or `./github` at a file that is not there;
// make `vitest` a required peer; make the package public; name `@kalfa/codehost` as a peer.
it("P1 scenario: the manifest is a private package whose only kalfa dependencies are source control, the settings engine and the Ledger, with GitHub's client only as an optional peer and a dev dependency, effect as a peer and the test tools as optional peers, and the root, DocsOnly, DocsOnly test support, memory host, host laws, GitHub host and manifest exports, each to a file that exists", () => {
  // scenario: the package's own manifest at head; no generated input says what a manifest holds.
  const found = manifest();

  const named = [
    ...Object.keys(found.dependencies ?? {}),
    ...Object.keys(found.peerDependencies),
    ...Object.keys(found.optionalDependencies ?? {}),
  ];

  const allowed = [part("@kal", "fa/config"), part("@kal", "fa/git"), part("@kal", "fa/ledger")];

  // GitHub's client, for the `/github` entry point only: an optional peer and a dev dependency, never a dependency.
  const github = part("@kal", "fa/github");

  // The shared test settings every kalfa package's own tests run under: a dev dependency only, never shipped.
  const testSettings = part("@kal", "fa/quality");

  expect(found.name).toBe(part("@kal", "fa/ci"));
  expect(found.private, "private").toBe(true);
  expect(
    named.filter((name) => name.startsWith(part("@kal", "fa/")) && !allowed.includes(name)),
    "no other package of this repository's kalfa packages, but GitHub's client as a peer",
  ).toEqual([github]);
  expect(Object.keys(found.dependencies ?? {}), "GitHub's client is no dependency").not.toContain(
    github,
  );
  expect(found.peerDependencies[github], "GitHub's client is a peer, from this workspace").toBe(
    "workspace:*",
  );
  expect(found.peerDependenciesMeta[github], "and an optional one").toEqual({ optional: true });
  expect(
    Object.keys(found.devDependencies)
      .filter((name) => name.startsWith(part("@kal", "fa/")))
      .toSorted(),
    "of the kalfa packages, only GitHub's client and the shared test settings as dev dependencies",
  ).toEqual([github, testSettings]);
  expect(
    found.dependencies,
    "source control, the settings engine and the Ledger are the dependencies",
  ).toEqual({
    [part("@kal", "fa/config")]: "workspace:*",
    [part("@kal", "fa/git")]: "workspace:*",
    [part("@kal", "fa/ledger")]: "workspace:*",
  });
  expect(
    [found.devDependencies, found.peerDependencies, found.optionalDependencies ?? {}].flatMap(
      (each) => Object.keys(each).filter((name) => allowed.includes(name)),
    ),
    "and only a dependency",
  ).toEqual([]);
  expect(
    Object.keys(found.peerDependencies).toSorted(),
    "effect, GitHub's client and the two test tools are the peers",
  ).toEqual(["@effect/vitest", github, "effect", "vitest"]);
  expect(found.peerDependenciesMeta["@effect/vitest"], "the test runner is optional").toEqual({
    optional: true,
  });
  expect(found.peerDependenciesMeta["vitest"], "and so is vitest").toEqual({ optional: true });
  expect(found.peerDependenciesMeta["effect"]?.optional, "effect is not").not.toBe(true);
  expect(found.exports, "the entry points, each to its source file").toEqual({
    ".": "./src/index.ts",
    "./DocsOnly": "./src/DocsOnly.ts",
    "./DocsOnly.test-support": "./src/DocsOnly.test-support.ts",
    "./memory": "./src/MemoryBuildHost.ts",
    "./test": "./src/BuildHostTest.ts",
    "./github": "./src/github/index.ts",
    "./package.json": "./package.json",
  });

  for (const target of Object.values(found.exports)) {
    expect(existsSync(join(root, target)), `${target} is a file`).toBe(true);
  }
});
