// L2 (ticket 3660) checks every tracked .oxlintrc.json.
// X1 (ticket 2667), O6 (ticket 3802), I1 (ticket 4082), B1 (ticket 2168), W10 (ticket 1960), P1 (ticket 3551),
// H9 (ticket 2211), the shared checks of the pack (ticket 4742), the Program exit admission (ticket 3981) and M1 (ticket 4573) restrict imports that code-graph cannot see. Each rule
// lives in the package it guards (decision 2563). The root extends the shared baseline and names no package.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
      // Two of the app are for its check on two computers (ticket 4739): one keeps it from sending a signal, the other keeps the laws with real files
      // from changing one outside of their own folder.
      const expectedOverrides =
        file === O6 ? 6 : file === X1 ? 3 : file === P1 ? 4 : file === W10 ? 2 : 1;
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

  it("scenario: P1 pack programs import only the Program root and the pack's checks.ts, which takes one name from git", () => {
    const only = (...more: ReadonlyArray<string>) => ({
      group: ["**", "!@kalfa/program", "@kalfa/program/**", ...more],
      caseSensitive: true,
      message: expect.any(String),
    });
    const rules = (options: object) => ({ "no-restricted-imports": ["error", options] });

    // Oxlint uses the last matching rule, so each narrow entry follows the one for the whole pack.
    expect(decode(read(P1)).overrides).toEqual([
      {
        files: ["**/*"],
        excludeFiles: ["**/*.test.ts", "**/*.test-support.ts", "vitest.config.ts"],
        rules: rules({ patterns: [only()] }),
      },
      { files: ["./*.fab.ts"], rules: rules({ patterns: [only("!./checks.ts")] }) },
      { files: ["./*/*.fab.ts"], rules: rules({ patterns: [only("!../checks.ts")] }) },
      {
        files: ["./checks.ts"],
        rules: rules({
          paths: [
            {
              name: "@kalfa/git/CommitId",
              allowImportNames: ["CommitId"],
              message: expect.any(String),
            },
          ],
          patterns: [only("!@kalfa/git/CommitId")],
        }),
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

    // Oxlint uses the last matching rule, so the build adapters follow the ordinary build override.
    expect(read(O6)).toHaveProperty("overrides", [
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
          "no-restricted-imports": ["error", { patterns: [buildPattern] }],
        },
      },
      {
        files: ["src/Project.ts", "src/ProjectStart.ts", "src/Start.ts", "src/StartFile.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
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
            { patterns: [{ ...buildPattern, allowImportNames: ["statSync"] }] },
          ],
        },
      },
      {
        files: ["src/build-output.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            { patterns: [{ ...buildPattern, allowImportNames: ["cp"] }] },
          ],
        },
      },
    ]);
  });
});

const program = 'import { Program } from "@kalfa/program";';
const beside = 'import { CommitId as beside } from "./checks.ts";';
const above = 'import { CommitId as above } from "../checks.ts";';
const git = 'import { CommitId as git } from "@kalfa/git/CommitId";';

/** The files of a pack that oxlint tells apart, each with the lines it may hold. Every other line of the table is refused there. */
const holds: Readonly<Record<string, ReadonlyArray<string>>> = {
  "ci.fab.ts": [program, beside],
  "work/push.fab.ts": [program, above],
  "tickets/providers/local.fab.ts": [program],
  "work/deep/push.fab.ts": [program],
  "checks.ts": [program, git],
  "work/checks.ts": [program],
  "work/deep/checks.ts": [program],
  "index.ts": [program],
  "helper.ts": [program],
};
/** Each line binds a name of its own: oxlint skips a file that names one thing twice. */
const lines = [
  program,
  beside,
  above,
  git,
  // Another way to checks.ts, or another file with that name.
  'import { CommitId as higher } from "../../checks.ts";',
  'import { CommitId as short } from "./checks";',
  'import { CommitId as lower } from "./work/checks.ts";',
  'import { CommitId as around } from "./work/../checks.ts";',
  'import { CommitId as named } from "@kalfa/fabrika/checks";',
  // Any other file of the pack.
  'import { declaration as near } from "./listener.fab.ts";',
  'import { declaration as far } from "../listener.fab.ts";',
  'import { help } from "./helper.ts";',
  'export * from "./helper.ts";',
  // More of git than the one check.
  'import { from as reader } from "@kalfa/git/CommitId";',
  'import { CommitId as one, from as two } from "@kalfa/git/CommitId";',
  'import { BadCommitId } from "@kalfa/git/CommitId";',
  'import plain from "@kalfa/git/CommitId";',
  'import * as whole from "@kalfa/git/CommitId";',
  'export * from "@kalfa/git/CommitId";',
  'export * as all from "@kalfa/git/CommitId";',
  'export { from } from "@kalfa/git/CommitId";',
  'import * as Repository from "@kalfa/git/Repository";',
  'import * as root from "@kalfa/git";',
  // What no file of the pack may take.
  'import { Schema } from "effect";',
  'import { ledger } from "@kalfa/program/ledger";',
];

const Report = Schema.fromJsonString(
  Schema.Struct({
    diagnostics: Schema.Array(
      Schema.Struct({
        code: Schema.String,
        severity: Schema.String,
        filename: Schema.String,
        labels: Schema.Array(Schema.Struct({ span: Schema.Struct({ line: Schema.Int }) })),
      }),
    ),
  }),
);

// Fixed: a closed list of files and import forms, and one run of oxlint takes them all. Plants: take the `./` off a `files` entry; move git's
// allowed name into `patterns`.
it("B vector: in the pack only programs reach checks.ts, and only checks.ts reaches git's commit check", () => {
  using folder = mkdtempDisposableSync(join(tmpdir(), "pack-imports-"));
  const config = join(folder.path, ".oxlintrc.json");
  writeFileSync(config, JSON.stringify({ extends: [join(root, P1)] }));
  const files = Object.keys(holds).map((name) => join(folder.path, name));
  for (const file of files) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, lines.join("\n") + "\n");
  }

  const run = spawnSync(
    join(root, "node_modules/.bin/oxlint"),
    ["-c", config, "-f", "json", ...files],
    { encoding: "utf8" },
  );
  expect(run.error).toBeUndefined();
  expect(run.status, run.stderr).toBe(1);
  const refused = Schema.decodeUnknownSync(Report)(run.stdout).diagnostics.filter(
    ({ code, severity }) => code === "eslint(no-restricted-imports)" && severity === "error",
  );
  const allowed = files.map((file) => {
    const bad = new Set(
      refused.flatMap(({ filename, labels }) =>
        filename === file ? labels.slice(0, 1).map(({ span }) => span.line) : [],
      ),
    );
    return lines.filter((_, at) => !bad.has(at + 1));
  });
  expect(Object.fromEntries(Object.keys(holds).map((name, at) => [name, allowed[at]]))).toEqual(
    holds,
  );
});
