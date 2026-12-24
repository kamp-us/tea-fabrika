import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, matchesGlob } from "node:path";

import { it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import fc from "fast-check";
import { expect, inject } from "vitest";
import { configDefaults, defineConfig, mergeConfig, type ViteUserConfig } from "vitest/config";

import { base, mutation, packageConfig } from "./Base.ts";
import { runsFor } from "./Depth.ts";
import { SEED } from "./Seed.ts";

// A package config that merges the base gets the one seed for both property engines and both time limits, whatever
// its own name and globs, and the run folder its fresh homes live in. Plants are in the commit body.

const RUNS = runsFor({ fast: 100, full: 200 });

const Glob = Schema.Literals([
  "src/**/*.test.ts",
  "*.test.ts",
  "**/*.test.{ts,tsx}",
  "**/*.integration.test.ts",
]);

/** A globalSetup file a package may add of its own, relative or absolute, as fabrika's e2e suite root does. */
const OwnSetup = Schema.Literals([
  "e2e/suite-root.global-setup.ts",
  "./setup.ts",
  "/repo/fabrika/setup.ts",
]);

it.prop(
  "VB1: a package config that merges the base keeps both 60 s limits, the base's setup file, the base's globalSetup first and the base's inlined @effect/vitest beside its own, whatever its own settings",
  {
    name: Schema.String,
    include: Schema.Array(Glob),
    exclude: Schema.Array(Glob),
    own: Schema.Array(OwnSetup),
    inline: Schema.Array(Schema.Literals(["@demlik/tea", "effect", "./src/own.ts"])),
  },
  ({ name, include, exclude, own, inline }) => {
    const merged = mergeConfig(
      base,
      defineConfig({
        test: {
          name,
          include: [...include],
          exclude: [...exclude],
          ...(own.length === 0 ? {} : { globalSetup: [...own] }),
          ...(inline.length === 0 ? {} : { server: { deps: { inline: [...inline] } } }),
        },
      }),
    );
    expect(merged.test?.testTimeout).toBe(60_000);
    expect(merged.test?.hookTimeout).toBe(60_000);
    const setup = [merged.test?.setupFiles ?? []].flat();
    expect(setup).toEqual([base.test?.setupFiles ?? []].flat());
    expect(setup.length).toBeGreaterThan(0);

    for (const file of setup) {
      expect(existsSync(file), `${file} exists`).toBe(true);
    }

    expect(merged.test?.server?.deps?.inline).toEqual(["@effect/vitest", ...inline]);

    const ours = [base.test?.globalSetup ?? []].flat();
    expect(ours.length).toBeGreaterThan(0);
    expect([merged.test?.globalSetup ?? []].flat()).toEqual([...ours, ...own]);

    for (const file of ours) {
      expect(existsSync(file), `${file} exists`).toBe(true);
    }
  },
  { arbitrary: { seed: SEED, runs: RUNS, size: 30 } },
);

// scenario: this file runs under a config that merges the base, so its setup has run here. A property with no seed of
// its own draws from the one seed, in both engines.
it("VB2 scenario: under a config that merges the base, both property engines draw from the one seed", () => {
  expect(fc.readConfigureGlobal().seed).toBe(SEED);

  const draw = (seed?: number) =>
    Effect.runSync(
      Arbitrary.sampleEffect(Arbitrary.schema(Schema.String), {
        count: 20,
        ...(seed === undefined ? {} : { seed }),
      }),
    );

  expect(draw()).toEqual(draw(SEED));
});

// Vitest's own list holds `github-actions` on GitHub Actions and `minimal` under an agent, so a hand-written list is
// red there. R1 and R2 (Reporters.integration.test.ts) prove what each env makes of it. Plants are in the commit body.
it("VB3: a package config that merges the base keeps Vitest's own reporters, then writes Vitest's JSON report to .turbo/test-report.json", () => {
  const merged = mergeConfig(base, defineConfig({ test: { name: "any" } }));
  expect(merged.test?.reporters).toEqual([...configDefaults.reporters, "json"]);
  expect(merged.test?.outputFile).toEqual({ json: ".turbo/test-report.json" });
});

// scenario: this file runs under a config that merges the base, so main Vitest made a run folder and Setup.ts gave
// this file its home inside it.
it("RF6 scenario: under a config that merges the base, the worker got a run folder that exists, and this file's HOME is directly in it", () => {
  const folder: unknown = inject("runFolder");
  expect(typeof folder).toBe("string");
  expect(statSync(String(folder)).isDirectory()).toBe(true);
  expect(dirname(process.env.HOME ?? "")).toBe(folder);
});

// The mutation config: a package's own config less its integration and visual laws, the one config mutator runs a
// package's tests with. Plants are in the commit body.

/** The globs a config leaves out, or Vitest's own when it names none, as Vitest reads them. */
const excludeOf = (config: ViteUserConfig): readonly string[] =>
  config.test?.exclude ?? configDefaults.exclude;
const excluded = (config: ViteUserConfig, file: string) =>
  excludeOf(config).some((glob) => matchesGlob(file, glob));

/**
 * A Vitest config: no `test` key, `test` with no `exclude`, or an own exclude, which may already hold the integration
 * glob.
 */
const Config = Schema.Struct({
  resolve: Schema.optionalKey(
    Schema.Struct({ alias: Schema.Record(Schema.String, Schema.String) }),
  ),
  test: Schema.optionalKey(
    Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      include: Schema.optionalKey(Schema.mutable(Schema.Array(Glob))),
      exclude: Schema.optionalKey(
        Schema.mutable(
          Schema.Array(
            Schema.Union([
              Glob,
              Schema.Literals([
                "**/*.integration.test.?(c|m)[jt]s?(x)",
                "**/node_modules/**",
                "e2e/**",
              ]),
            ]),
          ),
        ),
      ),
      testTimeout: Schema.optionalKey(Schema.Int),
    }),
  ),
});

/** A fresh copy of the drawn config, so no law shares arrays with another run. */
const toVite = (config: ViteUserConfig): ViteUserConfig => structuredClone(config);

const from = Arbitrary.schema;
const Extension = Schema.Literals(["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"]);
const Segment = Schema.Union([
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,8}$/)),
  Schema.Literals(["e2e", "src", "test"]),
]);
/** A file name's stem, with no dot of its own, so the kind part is the only one. */
const Stem = Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9-]{0,10}$/));
const Word = Schema.Literals(["visual", "integration"]);
const folders = Arbitrary.array(from(Segment), { maxLength: 4 });
const under = (dirs: readonly string[], file: string) => [...dirs, file].join("/");

/** A law file of one kind: `<dirs>/<name>.<kind>.test.<ext>` or `<dirs>/<name>.laws.<kind>.test.<ext>`. */
const lawFile = (kind: "visual" | "integration") =>
  Arbitrary.map(
    Arbitrary.all([folders, from(Stem), from(Schema.Boolean), from(Extension)]),
    ([dirs, name, laws, ext]) => under(dirs, `${name}${laws ? ".laws" : ""}.${kind}.test.${ext}`),
  );

/** The shapes of a plain test file with "visual" or "integration" anywhere but the kind's place. */
const PlainShape = Schema.Literals(["bare", "dashed", "folder", "dotted", "camel", "alone"]);
const plainShapes: Record<
  typeof PlainShape.Type,
  (dirs: readonly string[], name: string, word: string, ext: string) => string
> = {
  bare: (dirs, name, _word, ext) => under(dirs, `${name}.test.${ext}`),
  dashed: (dirs, name, word, ext) => under(dirs, `${name}-${word}.test.${ext}`),
  folder: (dirs, name, word, ext) => under([...dirs, word], `${name}.test.${ext}`),
  dotted: (dirs, name, word, ext) => under(dirs, `${name}.${word}ize.test.${ext}`),
  camel: (dirs, name, word, ext) => under(dirs, `${name}.${word}Test.test.${ext}`),
  alone: (dirs, _name, word, ext) => under(dirs, `${word}ize.test.${ext}`),
};
const plainFile = Arbitrary.map(
  Arbitrary.all([from(PlainShape), folders, from(Stem), from(Word), from(Extension)]),
  ([shape, dirs, name, word, ext]) => plainShapes[shape](dirs, name, word, ext),
);

it.prop(
  "VB4: a mutation config leaves out every integration law and every visual law, whatever the package's own config",
  { config: Config, visual: lawFile("visual"), integration: lawFile("integration") },
  ({ config, visual, integration }) => {
    const result = mutation(toVite(config));
    expect(excluded(result, visual), visual).toBe(true);
    expect(excluded(result, integration), integration).toBe(true);
  },
  { arbitrary: { seed: SEED, runs: RUNS, size: 30 } },
);

it.prop(
  "VB5: a mutation config keeps every glob the package's config left out, and Vitest's own when the package names none",
  { config: Config },
  ({ config }) => {
    const own = toVite(config);
    const result = excludeOf(mutation(own));
    for (const glob of excludeOf(own)) expect(result).toContain(glob);
    for (const glob of configDefaults.exclude) {
      if (own.test?.exclude === undefined) expect(result).toContain(glob);
    }
  },
  { arbitrary: { seed: SEED, runs: RUNS, size: 30 } },
);

it.prop(
  "VB6: a mutation config keeps every other setting of the package's config, inside test and outside it",
  { config: Config },
  ({ config }) => {
    const own = toVite(config);
    const { test: ownTest, ...ownRest } = own;
    const { test: resultTest, ...resultRest } = mutation(own);
    expect(resultRest).toEqual(ownRest);
    const { exclude: _ownExclude, ...ownTestRest } = ownTest ?? {};
    const { exclude: _resultExclude, ...resultTestRest } = resultTest ?? {};
    expect(resultTestRest).toEqual(ownTestRest);
  },
  { arbitrary: { seed: SEED, runs: RUNS, size: 30 } },
);

it.prop(
  "VB7: a plain test file is in or out of a mutation config just as the package's own config has it, even with visual or integration in its name",
  { config: Config, file: plainFile },
  ({ config, file }) => {
    const own = toVite(config);
    expect(excluded(mutation(own), file), file).toBe(excluded(own, file));
  },
  { arbitrary: { seed: SEED, runs: RUNS, size: 30 } },
);

it.effect.prop(
  "VB8: packageConfig reads what a folder's vitest.config.ts exports",
  {
    testTimeout: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
    exclude: Schema.Array(Schema.Literals(["e2e/**", "**/*.slow.test.ts", "dist/**"])),
  },
  ({ testTimeout, exclude }) =>
    Effect.gen(function* () {
      const folder = join(process.env.HOME ?? "", `vb8-${crypto.randomUUID()}`);
      mkdirSync(folder);
      const config = { test: { testTimeout, exclude } };
      writeFileSync(
        join(folder, "vitest.config.ts"),
        `export default ${JSON.stringify(config)};\n`,
      );
      expect(yield* Effect.promise(() => packageConfig(folder))).toEqual(config);
    }),
  { arbitrary: { seed: SEED, runs: runsFor({ fast: 5, full: 20 }) } },
);

it("VB9 scenario: packageConfig of a folder with no vitest.config.ts is an empty config, not an error", async () => {
  const folder = join(process.env.HOME ?? "", `vb9-${crypto.randomUUID()}`);
  mkdirSync(folder);
  expect(await packageConfig(folder)).toEqual({});
});
