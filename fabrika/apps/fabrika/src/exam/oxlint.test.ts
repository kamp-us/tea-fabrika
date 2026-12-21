// L2 (ticket 3660): oxlint's configs sit where its nearest-config lookup needs them. Every package under fabrika/ that
// has a tracked .tsx, and only such a package, has an .oxlintrc.json that extends the root config and the shared React
// file and repeats the root's skip list, which oxlint reads only from the nearest config; it holds nothing else.
// X1 (ticket 2667), O6 (ticket 3802) and B1 (ticket 2168) restrict imports that code-graph cannot see. Each rule lives in the package
// it guards (decision 2563). The root extends the shared baseline, skips no part of frozen/, and
// names no package. No oxlint rule reads a config file, so this law reads them: every tracked .tsx under fabrika/ and
// every tracked .oxlintrc.json.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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
      }),
    ),
  ),
});

const decode = Schema.decodeUnknownSync(Config);

const root = resolve(import.meta.dirname, "../../../../..");

/** The package configs that guard imports. */
const X1 = "fabrikalfa/app/.oxlintrc.json";
const B1 = "kalfa/ci/.oxlintrc.json";
const O6 = "kalfa/os/.oxlintrc.json";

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

/** The folder of the nearest package.json above a file, from the root. */
const packageOf = (file: string): string => {
  for (let dir = dirname(file); dir !== "."; dir = dirname(dir)) {
    if (existsSync(join(root, dir, "package.json"))) {
      return dir;
    }
  }

  throw new Error(`no package holds ${file}`);
};

/** Each `extends` entry of a config, resolved from its folder to a path from the root. */
const extendsOf = (file: string, config: typeof Config.Type) =>
  (config.extends ?? []).map((entry) => join(dirname(file), entry).replace(/^\.\//, ""));

describe("L2: where oxlint's configs sit", () => {
  const views = tracked("fabrika/**/*.tsx").filter((file) => !file.includes("/fixtures/"));
  const packages = [...new Set(views.map(packageOf))].sort();
  const configs = tracked("*.oxlintrc.json").sort();

  it("scenario: only the packages with a view, X1, O6 or B1 have an oxlint config", () => {
    expect(views.length).toBeGreaterThan(0);
    expect(configs).toEqual(
      [".oxlintrc.json", X1, O6, B1, ...packages.map((p) => `${p}/.oxlintrc.json`)].sort(),
    );
  });

  it("scenario: each package config extends the root and the React file, repeats the root's skip list, and holds nothing else", () => {
    const skips = decode(read(".oxlintrc.json")).ignorePatterns;

    for (const p of packages) {
      const file = `${p}/.oxlintrc.json`;
      const raw = read(file);
      const config = decode(raw);

      expect(Object.keys(Object(raw)).sort(), file).toEqual([
        "$schema",
        "extends",
        "ignorePatterns",
      ]);
      expect(config.ignorePatterns, file).toEqual(skips);
      expect(extendsOf(file, config), file).toEqual([
        ".oxlintrc.json",
        "kalfa/quality/src/oxlint/react.json",
      ]);
      expect(join(p, config.$schema ?? ""), file).toBe(
        "node_modules/oxlint/configuration_schema.json",
      );
    }
  });

  it("scenario: the root extends the baseline, skips no part of frozen/, and names no package", () => {
    const raw = read(".oxlintrc.json");
    const config = decode(raw);

    expect(Object.keys(Object(raw)).sort()).toEqual(["$schema", "extends", "ignorePatterns"]);
    expect(extendsOf(".oxlintrc.json", config)).toEqual(["kalfa/quality/src/oxlint/baseline.json"]);
    expect((config.ignorePatterns ?? []).filter((p) => p.startsWith("frozen"))).toEqual([]);
  });

  it("scenario: fabrikalfa/app's config extends the root, repeats its skip list, and holds only the X1 override", () => {
    const raw = read(X1);
    const config = decode(raw);

    expect(Object.keys(Object(raw)).sort()).toEqual([
      "$schema",
      "extends",
      "ignorePatterns",
      "overrides",
    ]);
    expect(extendsOf(X1, config)).toEqual([".oxlintrc.json"]);
    expect(config.ignorePatterns).toEqual(decode(read(".oxlintrc.json")).ignorePatterns);
    expect(join("fabrikalfa/app", config.$schema ?? "")).toBe(
      "node_modules/oxlint/configuration_schema.json",
    );

    const overrides = config.overrides ?? [];
    expect(overrides).toHaveLength(1);
    expect(overrides[0]?.files).toEqual(["src/**"]);
    expect(Object.keys(overrides[0]?.rules ?? {})).toEqual(["no-restricted-imports"]);
  });

  for (const [file, law, path, group] of [
    [O6, "O6", "src/programs/**", ["**", "!@kalfa/program", "@kalfa/program/**"]],
    [
      B1,
      "B1",
      "src/Program.ts",
      ["**", "!effect", "*/**", "!@kalfa/program", "@kalfa/program/**", "!./index.ts"],
    ],
  ] as const) {
    it(`scenario: only ${path} has the ${law} import restriction in ${file}`, () => {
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
      expect(config.overrides).toEqual([
        {
          files: [path],
          rules: {
            "no-restricted-imports": [
              "error",
              {
                patterns: [
                  {
                    group,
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
  }
});
