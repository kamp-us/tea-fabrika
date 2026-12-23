// L2 (ticket 3660) checks every tracked .oxlintrc.json.
// X1 (ticket 2667), O6 (ticket 3802), I1 (ticket 4082), B1 (ticket 2168), W10 (ticket 1960), P1 (ticket 3551),
// H9 (ticket 2211), the Program exit admission (ticket 3981) and M1 (ticket 4573) restrict imports that code-graph cannot see. Each rule
// lives in the package it guards (decision 2563). The root extends the shared baseline and names no package.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

/** The keys L2 reads from a config; the key list itself is checked whole. */
const Config = Schema.Struct({
  $schema: Schema.optionalKey(Schema.String),
  extends: Schema.optionalKey(Schema.Array(Schema.String)),
  ignorePatterns: Schema.optionalKey(Schema.Array(Schema.String)),
  overrides: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        files: Schema.Array(Schema.String),
        rules: Schema.Record(Schema.String, Schema.Unknown),
        excludeFiles: Schema.optionalKey(Schema.Array(Schema.String)),
      }),
    ),
  ),
});

const decode = Schema.decodeUnknownSync(Config);

const root = resolve(import.meta.dirname, "../..");

/** The package configs that guard imports. */
const P1 = ".kalfa/packs/fabrika/.oxlintrc.json";
const X1 = "fabrikalfa/app/.oxlintrc.json";
const B1 = "kalfa/ci/.oxlintrc.json";
const O6 = "kalfa/os/.oxlintrc.json";
const W10 = "kalfa/github/.oxlintrc.json";
const H9 = "kalfa/agents/.oxlintrc.json";
const exitAdmission = "kalfa/program/.oxlintrc.json";
const M1 = "fabrikalfa/measure/.oxlintrc.json";
const importGuards = [X1, O6, B1, W10, P1, H9, exitAdmission, M1];

const tracked = (pattern: string) =>
  execFileSync("git", ["ls-files", "--", pattern], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter((line) => line !== "");

/** A config's text with its whole-line `//` comments taken out: oxlint reads JSON with comments. */
const read = (file: string): unknown =>
  JSON.parse(
    readFileSync(join(root, file), "utf8")
      .split("\n")
      .filter((line) => !/^\s*\/\//.test(line))
      .join("\n"),
  );

/** Each `extends` entry of a config, resolved from its folder to a path from the root. */
const extendsOf = (file: string, config: typeof Config.Type) =>
  (config.extends ?? []).map((entry) => join(dirname(file), entry).replace(/^\.\//, ""));

describe("L2: where oxlint's configs sit", () => {
  it("scenario: only the root and packages with a named import guard have an oxlint config", () => {
    expect(tracked("*.oxlintrc.json").sort()).toEqual([".oxlintrc.json", ...importGuards].sort());
  });

  it("scenario: the root extends the baseline and names no package", () => {
    const raw = read(".oxlintrc.json");
    const config = decode(raw);

    expect(Object.keys(Object(raw)).sort()).toEqual(["$schema", "extends", "ignorePatterns"]);
    expect(extendsOf(".oxlintrc.json", config)).toEqual(["kalfa/quality/src/oxlint/baseline.json"]);
  });

  for (const file of importGuards) {
    it(`scenario: ${file} extends the root, repeats its skip list and guards imports`, () => {
      const raw = read(file);
      const config = decode(raw);
      expect(Object.keys(Object(raw)).sort()).toEqual([
        "$schema",
        "extends",
        "ignorePatterns",
        "overrides",
      ]);
      expect(extendsOf(file, config)).toEqual([".oxlintrc.json"]);
      expect(config.ignorePatterns).toEqual(decode(read(".oxlintrc.json")).ignorePatterns);
      expect(join(dirname(file), config.$schema ?? "")).toBe(
        "node_modules/oxlint/configuration_schema.json",
      );
      const overrides = config.overrides ?? [];
      const expectedOverrides = file === O6 ? 7 : file === W10 ? 2 : 1;
      expect(overrides).toHaveLength(expectedOverrides);
      if (file === X1) expect(overrides[0]?.files).toEqual(["src/**"]);
      for (const override of overrides) {
        // Only the part every project host shares also restricts Node's globals.
        const shared = file === O6 && override.files?.includes("src/Project.ts");
        expect(Object.keys(override.rules)).toEqual([
          "no-restricted-imports",
          ...(shared ? ["no-restricted-globals"] : []),
        ]);
      }
    });
  }

  it("scenario: M1 keeps GitHub's client to the one file that knows its words and the one that joins Layers", () => {
    expect(decode(read(M1)).overrides).toEqual([
      {
        files: ["src/**/*.ts"],
        excludeFiles: ["src/GitHub.ts", "src/main.ts", "src/*.test.ts", "src/*.test-support.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                { group: ["@kalfa/github", "@kalfa/github/*"], message: expect.any(String) },
              ],
            },
          ],
        },
      },
    ]);
  });

  it("scenario: H9 keeps Ledger, Identity and Program out of the Agents core and harness suite", () => {
    expect(decode(read(H9)).overrides).toEqual([
      {
        files: [
          "src/Agents.ts",
          "src/index.ts",
          "src/values.ts",
          "src/memory.ts",
          "src/Test.ts",
          "src/internal/**/*.ts",
        ],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["@kalfa/ledger", "@kalfa/ledger/**", "**/ledger.ts", "**/ledger/**"],
                  message: expect.any(String),
                },
                {
                  group: [
                    "@kalfa/identity",
                    "@kalfa/identity/**",
                    "@kalfa/program",
                    "@kalfa/program/**",
                    "@kalfa/agents/program",
                    "**/program",
                    "**/program.ts",
                    "**/program/**",
                  ],
                  message: expect.any(String),
                },
              ],
            },
          ],
        },
      },
    ]);
  });

  it("scenario: the exit admission may import only Ledger types, Effect and its own definitions", () => {
    expect(decode(read(exitAdmission)).overrides).toEqual([
      {
        files: [
          "src/ProcessLedger.exitAdmission.ts",
          "src/internal/ledgerRegistrationFacts.ts",
          "src/internal/signalEntry.ts",
        ],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: [{ name: "@kalfa/ledger", allowTypeImports: true }],
              patterns: [
                {
                  group: [
                    "**",
                    "!effect",
                    "!@kalfa/ledger",
                    "@kalfa/ledger/**",
                    "!./internal/**",
                    "!./facts.ts",
                    "!./schemas.ts",
                    "!./streams.ts",
                    "!./walk.ts",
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

  it("scenario: P1 pack programs can import only the Program root", () => {
    expect(decode(read(P1)).overrides).toEqual([
      {
        files: ["**/*"],
        excludeFiles: ["**/*.test.ts", "**/*.test-support.ts", "vitest.config.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["**", "!@kalfa/program", "@kalfa/program/**"],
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

  it("scenario: W10 allows only Effect and the shared span helper for webhook verification", () => {
    expect(decode(read(W10)).overrides).toEqual([
      {
        files: ["src/Webhook.ts"],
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
                    "!effect/crypto",
                    "!effect/http",
                    "!./internal/span.ts",
                  ],
                  caseSensitive: true,
                  message: expect.any(String),
                },
              ],
            },
          ],
        },
      },
      {
        files: ["src/internal/span.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["**", "!effect", "*/**"],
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

  it("scenario: the OS guards programs and build files with only the named adapter exceptions", () => {
    const buildPattern = {
      regex: "^(node:)?(fs|path|crypto)(/|$)",
      caseSensitive: true,
      message: expect.any(String),
    };

    /** What the language offers that runs no code of a program. The OS takes the rest from its own file, which runs it apart. */
    const language = {
      regex: "^@kalfa/fabsh$",
      caseSensitive: true,
      allowImportNames: [
        "actorOf",
        "afterResult",
        "importPath",
        "isName",
        "LineHost",
        "mentions",
        "needsOf",
        "openPrompt",
        "ProgramSelection",
        "read",
        "rowOf",
        "Step",
        "tooRare",
        "unserved",
        "Use",
      ],
      allowTypeImports: true,
      message: expect.any(String),
    };

    // Each later rule replaces this one for its files, so each one says it again.
    // Oxlint uses the last matching rule, so the build adapters follow the ordinary build override.
    expect(read(O6)).toHaveProperty("overrides", [
      {
        files: ["src/**/*.ts"],
        excludeFiles: ["src/Checked.ts", "**/*.test.ts", "**/*.test-support.ts"],
        rules: { "no-restricted-imports": ["error", { patterns: [language] }] },
      },
      {
        files: ["src/programs/**"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["**", "!@kalfa/program", "@kalfa/program/**"],
                  caseSensitive: true,
                  message: expect.any(String),
                },
              ],
            },
          ],
        },
      },
      {
        files: [
          "src/build.ts",
          "src/build-*.ts",
          "src/BuildError.ts",
          "src/Installed.ts",
          "src/version.ts",
        ],
        excludeFiles: ["**/*.test.ts", "**/*.test-support.ts"],
        rules: {
          "no-restricted-imports": ["error", { patterns: [language, buildPattern] }],
        },
      },
      {
        files: ["src/Project.ts", "src/ProjectStart.ts", "src/Start.ts", "src/StartFile.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                language,
                {
                  group: [
                    "node:*",
                    "!node:crypto",
                    "@effect/platform-node*",
                    "./startup.ts",
                    "./Installed*.ts",
                  ],
                  caseSensitive: true,
                  message: expect.any(String),
                },
              ],
            },
          ],
          "no-restricted-globals": [
            "error",
            ...[
              "Buffer",
              "process",
              "global",
              "require",
              "module",
              "exports",
              "__dirname",
              "__filename",
              "setImmediate",
              "clearImmediate",
            ].map((name) => ({ name, message: expect.any(String) })),
          ],
        },
      },
      {
        files: ["src/build-sync.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                language,
                {
                  ...buildPattern,
                  allowImportNames: [
                    "existsSync",
                    "readFileSync",
                    "readdirSync",
                    "realpathSync",
                    "statSync",
                  ],
                },
              ],
            },
          ],
        },
      },
      {
        files: ["src/build-external.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            { patterns: [language, { ...buildPattern, allowImportNames: ["statSync"] }] },
          ],
        },
      },
      {
        files: ["src/build-output.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            { patterns: [language, { ...buildPattern, allowImportNames: ["cp"] }] },
          ],
        },
      },
    ]);
  });
});
