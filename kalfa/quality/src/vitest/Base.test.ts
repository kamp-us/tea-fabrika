import { existsSync, statSync } from "node:fs";
import { dirname } from "node:path";

import { it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import fc from "fast-check";
import { expect, inject } from "vitest";
import { configDefaults, defineConfig, mergeConfig } from "vitest/config";

import { base } from "./Base.ts";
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
  "VB1: a package config that merges the base keeps both 60 s limits, the base's setup file and the base's globalSetup first, whatever its own settings",
  {
    name: Schema.String,
    include: Schema.Array(Glob),
    exclude: Schema.Array(Glob),
    own: Schema.Array(OwnSetup),
  },
  ({ name, include, exclude, own }) => {
    const merged = mergeConfig(
      base,
      defineConfig({
        test: {
          name,
          include: [...include],
          exclude: [...exclude],
          ...(own.length === 0 ? {} : { globalSetup: [...own] }),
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
