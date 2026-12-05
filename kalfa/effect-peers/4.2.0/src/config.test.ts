// LE12 (ticket 3197): the low-end run's config. One project per kalfa package this folder lists, rooted at that
// package, running its unit tests as its own `test` script does, with effect, @effect/vitest and @effect/platform-node
// resolved from this folder, the version setup file and the package's own vitest.config.ts, so an alias, an inline or a
// setup it adds holds here too (ticket 3205: ledger's `cloudflare:workers` stand-in; ticket 3207: program's inline of
// tea). The run never skips: it runs on every pull request it is affected by, even while the low end and the build pin
// are one installed copy (the lead's call on the plan).
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Predicate } from "effect";
import * as fc from "fast-check";
import { LOW_END, listed, PLUGIN, project, run } from "./Run.ts";

const here = join(import.meta.dirname, "..");

const runs = { numRuns: runsFor({ fast: 100, full: 1000 }) };

const LISTED = [
  "@kalfa/codehost",
  "@kalfa/config",
  "@kalfa/diagnostics",
  "@kalfa/git",
  "@kalfa/github",
  "@kalfa/ledger",
  "@kalfa/markdown",
  "@kalfa/program",
  "@kalfa/transport",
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
  it("LE12: lists the publish-bound packages this folder names in its devDependencies, the test tools aside", () => {
    expect([...listed(manifest)].sort()).toEqual(LISTED);
  });

  it("LE12: each project is rooted at its package and runs its unit tests on its own vitest.config.ts, with the version setup and the low-end resolver", () => {
    for (const name of listed(manifest)) {
      const p = project(name);

      expect(p.root).toBe(realpathSync(join(here, "node_modules", name)));
      expect(p.extends, "the package's own config, as its own `test` script reads it").toBe(
        join(realpathSync(join(here, "node_modules", name)), "vitest.config.ts"),
      );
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

  it("LE12: the resolver hands each of the three names, with any subpath and from any importer, to Vite's resolve from this folder's package.json, skipping itself, and leaves any other name to the next resolver, asking nothing", async () => {
    const hook = PLUGIN.resolveId;
    const handler = Predicate.isFunction(hook) ? hook : hook?.handler;

    expect(PLUGIN.enforce, "it runs before Vite's own resolver").toBe("pre");
    expect(Predicate.isFunction(handler), "it has a resolveId").toBe(true);

    /** Calls the resolver as Vite does, with a `this.resolve` that records each call and answers a marker. */
    const call = async (source: string, importer: string | undefined, options: object) => {
      const asked: Array<ReadonlyArray<unknown>> = [];
      const marker = { id: `resolved:${source}` };
      const context = {
        resolve: (...args: ReadonlyArray<unknown>) => {
          asked.push(args);

          return Promise.resolve(marker);
        },
      };
      const answer: unknown = await Reflect.apply(handler ?? (() => null), context, [source, importer, options]);

      return { asked, answer, marker };
    };

    const importer = fc.option(
      fc
        .array(fc.stringMatching(/^[a-z0-9._-]{1,8}$/u), { minLength: 1, maxLength: 4 })
        .map((parts) => `/${parts.join("/")}.ts`),
      { nil: undefined },
    );
    const options = fc.record({ isEntry: fc.boolean(), attributes: fc.constant({}), ssr: fc.boolean() });

    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("effect", "@effect/vitest", "@effect/platform-node"),
        subpath,
        importer,
        options,
        async (name, rest, from, given) => {
          const { asked, answer, marker } = await call(`${name}${rest}`, from, given);

          expect(asked).toEqual([[`${name}${rest}`, join(here, "package.json"), { ...given, skipSelf: true }]]);
          expect(answer).toBe(marker);
        },
      ),
      runs,
    );

    await fc.assert(
      fc.asyncProperty(other, subpath, importer, options, async (name, rest, from, given) => {
        const { asked, answer } = await call(`${name}${rest}`, from, given);

        expect(asked).toEqual([]);
        expect(answer).toBeNull();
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
