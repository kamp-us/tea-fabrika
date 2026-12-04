// LE12 (ticket 3197): the low-end run's config. One project per kalfa package this folder lists, rooted at that
// package, running its unit tests as its own `test` script does, with effect, @effect/vitest and @effect/platform-node
// resolved from this folder, and the version setup file. The run never skips: it runs on every pull request it is
// affected by, even while the low end and the build pin are one installed copy (the lead's call on the plan).
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Predicate } from "effect";
import * as fc from "fast-check";
import { LOW_END, listed, PLUGIN, project, run } from "./Run.ts";

const here = join(import.meta.dirname, "..");

const runs = { numRuns: runsFor({ fast: 100, full: 1000 }) };

const SIX = [
  "@kalfa/codehost",
  "@kalfa/config",
  "@kalfa/diagnostics",
  "@kalfa/git",
  "@kalfa/github",
  "@kalfa/markdown",
];

const manifest = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));

const subpath = fc.oneof(
  fc.constant(""),
  fc
    .array(fc.stringMatching(/^[A-Za-z0-9._-]{1,10}$/u), { minLength: 1, maxLength: 3 })
    .map((parts) => `/${parts.join("/")}`),
);

/** A specifier that is none of the three names, nor a subpath of one. */
const other = fc.oneof(
  fc.constantFrom(
    "effect-x",
    "effects",
    "@effect/platform-node-shared",
    "@effect/platform-browser",
    "@effect/vitest-x",
    "@effect/sql-d1",
    "@effect/tsgo",
    "@kalfa/effect",
    "./effect",
    "vitest",
  ),
  fc
    .stringMatching(/^@effect\/[a-z-]{1,12}$/u)
    .filter((name) => !["@effect/vitest", "@effect/platform-node"].includes(name)),
);

describe("LE12: the low-end run's config", () => {
  it("LE12: lists the six publish-bound packages this folder names in its devDependencies, the test tools aside", () => {
    expect([...listed(manifest)].sort()).toEqual(SIX);
  });

  it("LE12: each project is rooted at its package and runs its unit tests with the version setup and the low-end resolver", () => {
    for (const name of listed(manifest)) {
      const p = project(name);

      expect(p.root).toBe(realpathSync(join(here, "node_modules", name)));
      expect(p.test.name).toBe(`${name} on effect 4.2.0`);
      expect(p.test.exclude).toContain("**/*.{integration,visual,repo}.test.*");
      expect(p.test.setupFiles).toContain(join(here, "src/version.setup.ts"));
      expect(p.plugins.map((plugin) => plugin.name)).toContain(PLUGIN.name);
    }
  });

  it("LE12: the resolver takes effect, @effect/vitest and @effect/platform-node with any subpath, and nothing else", () => {
    fc.assert(
      fc.property(fc.constantFrom("effect", "@effect/vitest", "@effect/platform-node"), subpath, (name, rest) => {
        expect(LOW_END.test(`${name}${rest}`)).toBe(true);
      }),
      runs,
    );

    fc.assert(
      fc.property(other, subpath, (name, rest) => {
        expect(LOW_END.test(`${name}${rest}`)).toBe(false);
      }),
      runs,
    );
  });

  it("LE12: the run holds this folder's own tests and one project per listed package, and never passes with no tests", () => {
    const settings: { readonly projects: ReadonlyArray<unknown>; readonly passWithNoTests?: boolean } = run(
      listed(manifest),
    );
    const projects = settings.projects;
    const names = projects.map((p) =>
      Predicate.hasProperty(p, "test") && Predicate.hasProperty(p.test, "name") ? p.test.name : p,
    );

    expect(names).toEqual(["@kalfa/effect-peers-4.2.0", ...listed(manifest).map((name) => `${name} on effect 4.2.0`)]);
    expect(settings.passWithNoTests).not.toBe(true);
  });
});
