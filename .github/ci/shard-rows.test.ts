import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { it, expect } from "@effect/vitest";
// Today's CI, about next/. The unusual keys and line breaks exercise the check's edges.
import { Effect, Schema } from "effect";
import * as fc from "fast-check";
import { createVitest } from "vitest/node";
import { projects } from "../../vitest.config.ts";
import { nextFiles, visualFiles } from "./shard-rows.ts";

/** A promise the test waits on rejected: the test's own failure, with the rejection as its cause. */
class TestFailure extends Schema.TaggedError<TestFailure, { readonly brand: unique symbol }>()("TestFailure", {
  cause: Schema.Unknown,
}) {}

/** Waits on a promise inside the test's Effect, as `Effect.tryPromise` in its object form. */
const promised = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => TestFailure.make({ cause }) });

/** A scratch folder under the temp folder, removed when the test's scope closes. */
const scratch = (prefix: string) =>
  Effect.acquireRelease(
    Effect.sync(() => mkdtempSync(join(tmpdir(), prefix))),
    (folder) => Effect.sync(() => rmSync(folder, { recursive: true, force: true })),
  );

const root = fileURLToPath(new URL("../../", import.meta.url));

const options = { seed: 119120, numRuns: 100 };

/** A project's globs from vitest.config.ts, by its name: the arrays themselves, so a push is seen. */
const globsOf = (name: string) => {
  const project = projects.find((each) => each.test.name === name);

  if (project === undefined) {
    throw new Error(`no project ${name}`);
  }

  return project.test;
};

/** Vitest's own selection under `folder` for the named projects' globs, in path order. */
const selectedBy = async (folder: string, names: readonly string[]) => {
  const files: string[] = [];

  for (const name of names) {
    const { include, exclude } = globsOf(name);
    const vitest = await createVitest("test", { root: folder, config: false, watch: false, include, exclude });

    try {
      files.push(...(await vitest.globTestSpecifications()).map((spec) => relative(vitest.config.root, spec.moduleId)));
    } finally {
      await vitest.close();
    }
  }

  return files.toSorted();
};

// L3. Plants, each run once on shard-rows.ts and restored: narrow the next/ globs to `*.test.ts`,
// so the scratch folder's view.test.tsx is lost (red); add `next/apps/*/e2e/**/*.test.ts`, so the
// app's end-to-end files are found (red).
// A test that needs a real resource runs only in main's full run: the vitest legs' files are the `next` and `next-integration` projects; a visual file, which
// the end-to-end legs run, is never one, and an integration file in the e2e folder is.
it.live(
  "scenario: L3 the real config finds TSX and integration tests and excludes visual, plain e2e, node_modules and dist",
  () =>
    Effect.gen(function* () {
      // This law is about the file set selected by today's real Vitest config. No .tsx test is left
      // under next/ in the repo, so the scratch folder's view.test.tsx holds that case.
      const files = yield* promised(() => nextFiles(root));
      expect(files.length).toBeGreaterThan(0);
      expect(files.every((path) => !/(?:^|\/)(?:node_modules|dist)\//.test(path))).toBe(true);
      expect(files.filter((path) => /\.visual\.test\.tsx?$/.test(path))).toEqual([]);
      expect(files.filter((path) => path.includes("/e2e/") && !/\.integration\.test\.tsx?$/.test(path))).toEqual([]);
      const folder = yield* scratch("t890-files-");

      const selected = [
        "next/apps/toy/e2e/stored.integration.test.ts",
        "next/apps/toy/src/db.integration.test.ts",
        "next/apps/toy/src/plain.test.ts",
        "next/apps/toy/src/view.test.tsx",
        "kalfa/toy/src/plain.test.ts",
        "kalfa/toy/src/view.test.tsx",
        "kalfa/toy/src/stored.integration.test.ts",
      ].toSorted();

      const excluded = [
        "next/apps/toy/e2e/wire.test.ts",
        "next/apps/toy/e2e/window.visual.test.ts",
        "next/apps/toy/src/page.visual.test.tsx",
        "next/apps/toy/src/node_modules/dependency.test.ts",
        "next/apps/toy/src/dist/generated.test.ts",
        "kalfa/toy/src/window.visual.test.ts",
        "kalfa/toy/src/node_modules/dependency.test.ts",
        "kalfa/toy/src/dist/generated.test.ts",
        "kalfa/toy/test/consumer.test.ts",
        "other/toy/src/plain.test.ts",
      ];

      for (const path of [...selected, ...excluded]) {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), "");
      }

      const actual = yield* promised(() => selectedBy(folder, ["next", "next-integration"]));
      expect(yield* promised(() => nextFiles(folder))).toEqual(actual);
      expect(actual).toEqual(selected);

      // New next/ globs in the config must be read on every call.
      const added = "next/extra/fresh.test.tsx";
      mkdirSync(dirname(join(folder, added)), { recursive: true });
      writeFileSync(join(folder, added), "");
      yield* Effect.acquireUseRelease(
        Effect.sync(() => globsOf("next").include.push("next/extra/*.test.tsx")),
        () =>
          Effect.gen(function* () {
            expect(yield* promised(() => nextFiles(folder))).toEqual([...selected, added].toSorted());
          }),
        () => Effect.sync(() => globsOf("next").include.pop()),
      );
    }),
);

// T967, E8, today's CI about next/. The end-to-end selection is the `next-visual` project as
// Vitest reads it: every `*.visual.test.ts(x)` under next/, at any depth, beside the module it
// tests (a test that needs a real resource runs only in main's full run), and no other file, whatever its folder.
it.live("scenario: E8 the end-to-end files are next/'s visual tests and nothing else, on a scratch tree", () =>
  Effect.gen(function* () {
    // A scratch tree, as L3's. Plant, run once on vitest.config.ts and restored: make the visual glob
    // `next/apps/fabrika/e2e/*.visual.test.ts` (red: tuval's key laws and e2e/node/b lost).
    const folder = yield* scratch("t967-e2e-");

    const selected = [
      "next/apps/fabrika/e2e/a.visual.test.ts",
      "next/apps/fabrika/e2e/node/b.visual.test.ts",
      "next/apps/other/e2e/e.visual.test.tsx",
      "next/packages/tuval/src/browser/key.laws.visual.test.ts",
    ].toSorted();

    const left = [
      "next/apps/fabrika/e2e/stored.integration.test.ts",
      "next/apps/fabrika/e2e/d.test.ts",
      "next/apps/fabrika/src/c.test.ts",
      "next/packages/tuval/src/browser/other.laws.test.ts",
      "next/packages/tuval/dist/key.visual.test.ts",
      "apps/fabrika/src/today.visual.test.ts",
    ];

    for (const path of [...selected, ...left]) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), "");
    }

    expect(yield* promised(() => visualFiles(folder))).toEqual(selected);
  }),
);

// Generated paths under the three next/ include roots. A folder or file name may start with a dot
// or end in `.git`, and a folder may be one the config or Vitest's defaults exclude, so the dot
// rules and every exclude meet in one walk. fast-check supplies the paths; no domain schema fits.
const segment = fc.oneof(
  fc.stringMatching(/^\.?[a-z]{1,4}(?:\.git)?$/),
  fc.constantFrom("e2e", "dist", "node_modules", ".git"),
);

const testPath = fc
  .tuple(
    fc.constantFrom("next/apps", "next/packages", "next/programs", "kalfa"),
    segment,
    fc.constantFrom("src", "e2e", ".src"),
    fc.array(segment, { maxLength: 2 }),
    fc.stringMatching(/^\.?[a-z]{1,4}$/),
    fc.constantFrom(".test.ts", ".test.tsx", ".ts", ".integration.test.ts", ".visual.test.ts"),
  )
  .map(([top, name, src, folders, file, end]) => [top, name, src, ...folders, file + end].join("/"));

// L3, the class: the file set is Vitest's own selection on any tree, the `next` and
// `next-integration` projects' together (a test that needs a real resource runs only in main's full run), and a new exclude in the config is read on every call. Plants, each run once on shard-rows.ts and restored: the reviewed
// `node:fs` globSync, which skips dot folders and dot files (red, `next/apps/a/src/.a.test.ts`
// lost); read the excludes once at load, so the pushed exclude is ignored (red).
// Each run gets its own folder and its own Vitest: one Vitest reused over a changed tree kept its
// first selection, so a reused one is no reference.
it("L3: next files equal Vitest's own selection on generated trees, new excludes included", () =>
  fc.assert(
    fc.asyncProperty(fc.uniqueArray(testPath, { minLength: 1, maxLength: 8 }), fc.nat(), async (paths, pick) => {
      const folder = mkdtempSync(join(tmpdir(), "t890-dots-"));

      try {
        for (const path of paths) {
          mkdirSync(dirname(join(folder, path)), { recursive: true });
          writeFileSync(join(folder, path), "");
        }

        const selected = await selectedBy(folder, ["next", "next-integration"]);
        expect(await nextFiles(folder)).toEqual(selected);

        // A new exclude is picked up: exclude one selected file by its own path.
        const gone = selected[pick % Math.max(selected.length, 1)];

        if (gone !== undefined) {
          const holder = globsOf(/\.integration\.test\.tsx?$/.test(gone) ? "next-integration" : "next").exclude;
          holder.push(gone);

          try {
            expect(await nextFiles(folder)).toEqual(selected.filter((path) => path !== gone));
          } finally {
            holder.pop();
          }
        }
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    }),
    options,
  ));

// A test that needs a real resource runs only in main's full run: a next/ test file runs on exactly one layer. Plants, each run once on vitest.config.ts and
// restored: drop the integration glob from the `next` project's exclude (red: every integration file
// in two projects); narrow the visual glob to `next/apps/**` (red: tuval's key laws in none).
it.live(
  "scenario: every tracked next/ or Kalfa test file is in exactly one of next, next-integration and next-visual",
  () =>
    Effect.gen(function* () {
      const tracked = spawnSync("git", ["ls-files", "-z", "--", "next", "kalfa"], { cwd: root, encoding: "utf8" })
        .stdout.split("\0")
        .filter((path) => /\.test\.tsx?$/.test(path) && !/(?:^|\/)dist\//.test(path));

      const [memory, integration, visual] = yield* promised(() =>
        Promise.all(["next", "next-integration", "next-visual"].map((name) => selectedBy(root, [name]))),
      );

      const all = [...memory!, ...integration!, ...visual!];
      expect(new Set(all).size, "a file in two projects").toBe(all.length);
      expect(all.toSorted()).toEqual(tracked.toSorted());
      expect(
        integration!.every((path) => path.endsWith(".integration.test.ts") || path.endsWith(".integration.test.tsx")),
      ).toBe(true);
      expect(visual!.every((path) => /\.visual\.test\.tsx?$/.test(path))).toBe(true);
    }),
);
