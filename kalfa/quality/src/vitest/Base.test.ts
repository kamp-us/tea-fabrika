import { existsSync } from "node:fs";
import { it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import fc from "fast-check";
import { expect } from "vitest";
import { defineConfig, mergeConfig } from "vitest/config";
import { base } from "./Base.ts";
import { runsFor } from "./Depth.ts";
import { SEED } from "./Seed.ts";

// A package config that merges the base gets the one seed for both property engines and both time limits, whatever
// its own name and globs. Plants are in the commit body.

const RUNS = runsFor({ fast: 100, full: 200 });

const Glob = Schema.Literals(["src/**/*.test.ts", "*.test.ts", "**/*.test.{ts,tsx}", "**/*.integration.test.ts"]);

it.prop(
  "VB1: a package config that merges the base keeps both 60 s limits and the base's setup file, whatever its own settings",
  { name: Schema.String, include: Schema.Array(Glob), exclude: Schema.Array(Glob) },
  ({ name, include, exclude }) => {
    const merged = mergeConfig(base, defineConfig({ test: { name, include: [...include], exclude: [...exclude] } }));
    expect(merged.test?.testTimeout).toBe(60_000);
    expect(merged.test?.hookTimeout).toBe(60_000);
    const setup = [merged.test?.setupFiles ?? []].flat();
    expect(setup).toEqual([base.test?.setupFiles ?? []].flat());
    expect(setup.length).toBeGreaterThan(0);

    for (const file of setup) {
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
      Arbitrary.sampleEffect(Arbitrary.schema(Schema.String), { count: 20, ...(seed === undefined ? {} : { seed }) }),
    );

  expect(draw()).toEqual(draw(SEED));
});

// Plant: drop the json reporter or move its file. A package run then leaves no report where turbo keeps it.
it("VB3: a package config that merges the base writes the console's report and Vitest's JSON report to .turbo/test-report.json", () => {
  const merged = mergeConfig(base, defineConfig({ test: { name: "any" } }));
  expect(merged.test?.reporters).toEqual(["default", "json"]);
  expect(merged.test?.outputFile).toEqual({ json: ".turbo/test-report.json" });
});
