// P1 reads the real manifest. GitHub and Program stay optional for callers of the core.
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

it("P1 scenario: CI ships its entry points with GitHub and Program as optional peers", () => {
  const found = manifest();

  const named = [
    ...Object.keys(found.dependencies ?? {}),
    ...Object.keys(found.peerDependencies),
    ...Object.keys(found.optionalDependencies ?? {}),
  ];

  const allowed = [
    part("@kal", "fa/config"),
    part("@kal", "fa/container"),
    part("@kal", "fa/git"),
    part("@kal", "fa/ledger"),
  ];

  const github = part("@kal", "fa/github");
  const program = part("@kal", "fa/program");

  // The shared test settings every kalfa package's own tests run under: a dev dependency only, never shipped.
  const testSettings = part("@kal", "fa/quality");

  expect(found.name).toBe(part("@kal", "fa/ci"));
  expect(found.private, "private").toBe(true);
  expect(
    named.filter((name) => name.startsWith(part("@kal", "fa/")) && !allowed.includes(name)),
  ).toEqual([github, program]);
  for (const name of [github, program]) {
    expect(found.peerDependencies[name]).toBe("workspace:*");
    expect(found.peerDependenciesMeta[name]).toEqual({ optional: true });
    expect(found.devDependencies[name]).toBe("workspace:*");
  }
  expect(
    Object.keys(found.devDependencies)
      .filter((name) => name.startsWith(part("@kal", "fa/")))
      .toSorted(),
  ).toEqual([github, program, testSettings]);
  expect(
    found.dependencies,
    "source control, the settings engine, the containers and the Ledger are the dependencies",
  ).toEqual({
    [part("@kal", "fa/config")]: "workspace:*",
    [part("@kal", "fa/container")]: "workspace:*",
    [part("@kal", "fa/git")]: "workspace:*",
    [part("@kal", "fa/ledger")]: "workspace:*",
  });
  expect(
    [found.devDependencies, found.peerDependencies, found.optionalDependencies ?? {}].flatMap(
      (each) => Object.keys(each).filter((name) => allowed.includes(name)),
    ),
    "and only a dependency",
  ).toEqual([]);
  expect(Object.keys(found.peerDependencies).toSorted()).toEqual([
    "@effect/vitest",
    github,
    program,
    "effect",
    "vitest",
  ]);
  expect(found.peerDependenciesMeta["@effect/vitest"], "the test runner is optional").toEqual({
    optional: true,
  });
  expect(found.peerDependenciesMeta["vitest"], "and so is vitest").toEqual({ optional: true });
  expect(found.peerDependenciesMeta["effect"]?.optional, "effect is not").not.toBe(true);
  expect(found.exports, "the entry points, each to its source file").toEqual({
    ".": "./src/index.ts",
    "./memory": "./src/MemoryBuildHost.ts",
    "./test": "./src/BuildHostTest.ts",
    "./github": "./src/github/index.ts",
    "./program": "./src/Program.ts",
    "./local": "./src/local/index.ts",
    "./test/local": "./src/local/ProcessRunner.test-support.ts",
    "./package.json": "./package.json",
  });

  for (const target of Object.values(found.exports)) {
    expect(existsSync(join(root, target)), `${target} is a file`).toBe(true);
  }
});

// The plain run guards the exact scope. The integration law exercises these imports through oxlint.
it("B1 scenario: only the program entry has CI's import allowlist", () => {
  const config: { readonly overrides: unknown } = JSON.parse(
    readFileSync(join(root, ".oxlintrc.json"), "utf8"),
  );
  expect(config.overrides).toEqual([
    {
      files: ["src/Program.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: [
                  "**",
                  "!effect",
                  "*/**",
                  "!@kalfa/program",
                  "@kalfa/program/**",
                  "!./index.ts",
                ],
                caseSensitive: true,
                message: expect.any(String),
              },
            ],
          },
        ],
      },
    },
  ]);
});
