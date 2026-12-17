// LE12 (ticket 3197): the low-end run's config. One project per kalfa package this folder lists, rooted at that
// package, running its unit tests as its own `test` script does, with effect, @effect/vitest and @effect/platform-node
// resolved from this folder, the version setup file and the package's own vitest.config.ts, so an alias, an inline or a
// setup it adds holds here too (ticket 3205: ledger's `cloudflare:workers` stand-in; ticket 3207: program's inline of
// tea). The run never skips: it runs on every pull request it is affected by, even while the low end and the build pin
// are one installed copy (the lead's call on the plan).
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Predicate } from "effect";
import * as fc from "fast-check";

import { LOW_END, listed, PLUGIN, project, run, tasks, tools } from "./Run.ts";

const here = join(import.meta.dirname, "..");

const runs = { numRuns: runsFor({ fast: 100, full: 1000 }) };

const LISTED = [
  "@kalfa/cli",
  "@kalfa/codehost",
  "@kalfa/config",
  "@kalfa/diagnostics",
  "@kalfa/git",
  "@kalfa/github",
  "@kalfa/ledger",
  "@kalfa/markdown",
  "@kalfa/program",
  "@kalfa/records",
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
      fc.property(
        fc.constantFrom("effect", "@effect/vitest", "@effect/platform-node"),
        subpath,
        (name, rest) => {
          expect(LOW_END.test(`${name}${rest}`)).toBe(true);
        },
      ),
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
      const answer: unknown = await Reflect.apply(handler ?? (() => null), context, [
        source,
        importer,
        options,
      ]);

      return { asked, answer, marker };
    };

    const importer = fc.option(
      fc
        .array(fc.stringMatching(/^[a-z0-9._-]{1,8}$/u), { minLength: 1, maxLength: 4 })
        .map((parts) => `/${parts.join("/")}.ts`),
      { nil: undefined },
    );
    const options = fc.record({
      isEntry: fc.boolean(),
      attributes: fc.constant({}),
      ssr: fc.boolean(),
    });

    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("effect", "@effect/vitest", "@effect/platform-node"),
        subpath,
        importer,
        options,
        async (name, rest, from, given) => {
          const { asked, answer, marker } = await call(`${name}${rest}`, from, given);

          expect(asked).toEqual([
            [`${name}${rest}`, join(here, "package.json"), { ...given, skipSelf: true }],
          ]);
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
    const settings: {
      readonly projects: ReadonlyArray<unknown>;
      readonly passWithNoTests?: boolean;
    } = run(listed(manifest));
    const projects = settings.projects;
    const names = projects.map((p) =>
      Predicate.hasProperty(p, "test") && Predicate.hasProperty(p.test, "name") ? p.test.name : p,
    );

    expect(names).toEqual([
      "@kalfa/effect-peers-4.2.0",
      ...listed(manifest).map((name) => `${name} on effect 4.2.0`),
    ]);
    expect(settings.passWithNoTests).not.toBe(true);
  });
});

// LE16 and LE17 (ticket 3339): the run is split into one turbo task per listed package, so a change reruns only the
// packages it reaches. Each task runs one project, writes its own report and is hashed on that package's transit and the
// test tools' alone, beside the root files that package's own `test` task reads.

/** A script's words as the shell splits them: single quotes hold a phrase, nothing else is quoted here. */
const argv = (script: string): ReadonlyArray<string> =>
  [...script.matchAll(/'([^']*)'|(\S+)/gu)].map((found) => found[1] ?? found[2] ?? "");

/** The values each `--project` flag names, in order. */
const projectsOf = (words: ReadonlyArray<string>): ReadonlyArray<string> =>
  words.flatMap((word, i) => (word === "--project" ? [words[i + 1] ?? ""] : []));

const ROOT = "$TURBO_ROOT$";

/** (n) A kalfa package's short name, never the test tool's. */
const slug = fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/u).filter((s) => s !== "quality");

/** (p) Two short names that a loose rule would mix up: one the other's prefix, or one head before a `-`. */
const confusable = fc
  .oneof(
    fc
      .tuple(slug, fc.stringMatching(/^[a-z0-9-]{1,5}$/u))
      .map(([head, tail]) => [head, `${head}${tail}`] as const),
    fc
      .tuple(
        fc.stringMatching(/^[a-z][a-z0-9]{0,4}$/u),
        fc.uniqueArray(fc.stringMatching(/^[a-z0-9]{1,4}$/u), { minLength: 2, maxLength: 2 }),
      )
      .map(([head, [a = "a", b = "b"]]) => [`${head}-${a}`, `${head}-${b}`] as const),
  )
  .filter(([a, b]) => a !== "quality" && b !== "quality" && a.length <= 11 && b.length <= 11);

/** (n) and (p): the listed names, unique, with a confusable pair placed among them or not. */
const listedDraw = fc
  .record({
    plain: fc.uniqueArray(slug, { maxLength: 12 }),
    pair: fc.option(confusable, { nil: undefined }),
    at: fc.nat(),
  })
  .map(({ plain, pair, at }) => {
    const rest = plain.filter((s) => s !== pair?.[0] && s !== pair?.[1]);
    const where = rest.length === 0 ? 0 : at % (rest.length + 1);
    const slugs =
      pair === undefined ? rest : [...rest.slice(0, where), ...pair, ...rest.slice(where)];

    return { names: slugs.map((s) => `@kalfa/${s}`), paired: pair !== undefined };
  });

/** (r) One package's `test` inputs: root reads mixed with package-relative entries. */
const readsDraw = fc.array(
  fc.oneof(
    fc.stringMatching(/^[a-z][a-z0-9.-]{0,12}$/u).map((file) => `${ROOT}/${file}`),
    fc.constantFrom("$TURBO_DEFAULT$", "src/**", "!**/*.md", "pnpm-workspace.yaml"),
  ),
  { maxLength: 5 },
);

/** (v) The low end, `X.Y.0`. */
const lowEndDraw = fc
  .tuple(fc.integer({ min: 1, max: 9 }), fc.integer({ min: 0, max: 20 }))
  .map(([x, y]) => `${x}.${y}.0`);

describe("LE16: the low-end tasks, one per listed package", () => {
  it("LE16: property: each listed package gets its own task, project, report and hash inputs, and no other listed package's", () => {
    const seen = { paired: false, empty: false, rootReads: false };

    fc.assert(
      fc.property(
        listedDraw,
        fc.uniqueArray(slug, { maxLength: 2 }),
        fc.array(readsDraw, { minLength: 14, maxLength: 14 }),
        lowEndDraw,
        ({ names, paired }, extra, reads, lowEnd) => {
          // (t) the test tools: @kalfa/quality and up to two other kalfa names that are not listed.
          const tools = [
            "@kalfa/quality",
            ...extra.map((s) => `@kalfa/x-${s}`).filter((n) => !names.includes(n)),
          ];
          const rootReads = (name: string) => reads[names.indexOf(name)] ?? [];
          const got = tasks(names, tools, lowEnd, rootReads);

          seen.paired ||= paired;
          seen.empty ||= names.length === 0;
          seen.rootReads ||= names.some((name) =>
            rootReads(name).some((entry) => entry.startsWith(`${ROOT}/`)),
          );

          expect(got.map((task) => task.name)).toEqual(names);
          expect(new Set(got.map((task) => task.task)).size).toBe(got.length);
          expect(new Set(got.map((task) => task.report)).size).toBe(got.length);

          for (const task of got) {
            const short = task.name.slice("@kalfa/".length);

            expect(task.task).toBe(`low-end:${short}`);
            expect(task.report.startsWith(".turbo/")).toBe(true);
            expect(task.report).not.toBe(".turbo/test-report.json");
            expect(
              argv(task.script),
              "vitest runs exactly this package's project and writes this task's report",
            ).toEqual([
              "vitest",
              "run",
              "--project",
              `${task.name} on effect ${lowEnd}`,
              `--outputFile.json=${task.report}`,
            ]);
            expect(
              task.dependsOn,
              "this package's transit, then each tool's, and nothing else",
            ).toEqual([`${task.name}#transit`, ...tools.map((tool) => `${tool}#transit`)]);
            expect(
              task.inputs,
              "this folder's files, then only the root reads of this package's own test task",
            ).toEqual([
              "$TURBO_DEFAULT$",
              ...rootReads(task.name).filter((entry) => entry.startsWith(`${ROOT}/`)),
            ]);
          }
        },
      ),
      runs,
    );

    expect(seen, "every class was drawn").toEqual({ paired: true, empty: true, rootReads: true });
  });
});

describe("LE17: this folder's scripts and turbo.json are the low-end tasks", () => {
  it("LE17: the scripts and turbo.json match the tasks derived from this folder's devDependencies", () => {
    const turbo = JSON.parse(readFileSync(join(here, "turbo.json"), "utf8"));
    const scripts: Record<string, string> = manifest.scripts ?? {};
    const rootReads = (name: string): ReadonlyArray<string> => {
      const file = join(here, "node_modules", name, "turbo.json");

      return existsSync(file)
        ? (JSON.parse(readFileSync(file, "utf8"))?.tasks?.test?.inputs ?? [])
        : [];
    };
    const expected = tasks(listed(manifest), tools(manifest), basename(here), rootReads);
    const names = expected.map((task) => task.task);

    expect(
      Object.keys(scripts).toSorted(),
      "typecheck, the folder's own tests and one script per low-end task",
    ).toEqual(["low-end:own", "typecheck", ...names].toSorted());

    for (const task of expected) {
      expect(
        scripts[task.task],
        `package.json "scripts": ${JSON.stringify({ [task.task]: task.script })}`,
      ).toBe(task.script);

      const entry = { dependsOn: task.dependsOn, inputs: task.inputs, outputs: [task.report] };

      expect(
        turbo?.tasks?.[task.task],
        `turbo.json "tasks": ${JSON.stringify({ [task.task]: entry })}`,
      ).toEqual(entry);
    }

    // The folder has no `test` script (ticket 3552): its own tests are the task `low-end:own`, so the CI plan can put
    // them in a job of their own, and `test` only waits on every low-end task and `low-end:own`.
    expect(scripts["test"], "the folder's test has no script").toBeUndefined();
    expect(
      turbo?.tasks?.test?.dependsOn,
      "the folder's test waits on every low-end task and its own",
    ).toEqual(["$TURBO_EXTENDS$", ...names, "low-end:own"]);
    expect(
      turbo?.tasks?.["low-end:own"],
      "the own tests are a task with the test task's report",
    ).toEqual({
      dependsOn: ["transit"],
      inputs: ["$TURBO_DEFAULT$"],
      outputs: [".turbo/test-report.json"],
    });
    expect(Object.keys(turbo?.tasks ?? {}).toSorted()).toEqual(
      ["low-end:own", "test", ...names].toSorted(),
    );
    expect(
      projectsOf(argv(scripts["low-end:own"] ?? "")),
      "the own tests run this project alone",
    ).toEqual([`@kalfa/effect-peers-${basename(here)}`]);
  });
});
