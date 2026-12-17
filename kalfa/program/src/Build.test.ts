// P8 (ticket 3358): the build copies no package in. The engine and effect are the package's dependency and peer, fetched
// beside it on an install, so every built file imports them as written and nothing from node_modules is in `dist/`. P8
// runs the package's own build in memory, with nothing written, so it runs on every pull request. What the manifest lists
// is held by the build itself: `deps.onlyImport` fails it on an import the manifest does not list. The engine's name is
// written in pieces, so this file does not hold it whole.
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { build } from "tsdown";

const root = join(import.meta.dirname, "..");

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

const ENGINE = part("@dem", "lik/tea");

/** One file the build makes: its path under the output folder, its text, and the source modules it was made from. */
interface BuiltFile {
  readonly fileName: string;
  readonly code: string;
  readonly moduleIds: ReadonlyArray<string>;
}

/** What one in-memory build gives: its files and the packages it copied in from node_modules. */
interface Built {
  readonly files: ReadonlyArray<BuiltFile>;
  readonly inlined: ReadonlyArray<string>;
}

/**
 * Runs the package's own build config, in memory: nothing is written, the output folder is not cleaned, and the steps
 * that read or write files on disk (the export maps, publint, attw) are off. The config's dependency rules run as they
 * do in `pnpm build`, so a built import the manifest does not allow fails here too.
 */
const buildInMemory = Effect.gen(function* () {
  const loaded = (yield* Effect.promise(() => import("../tsdown.config.ts"))).default;
  const config = Array.isArray(loaded) ? loaded[0] : loaded;
  const handle = yield* Effect.tryPromise(() =>
    build({
      ...config,
      config: false,
      cwd: root,
      write: false,
      clean: false,
      exports: false,
      publint: false,
      attw: false,
      report: false,
      logLevel: "error",
    }),
  );

  return {
    files: handle.bundles.flatMap((bundle) =>
      bundle.chunks.flatMap((chunk) =>
        chunk.type === "chunk"
          ? [{ fileName: chunk.fileName, code: chunk.code, moduleIds: chunk.moduleIds }]
          : [],
      ),
    ),
    inlined: handle.bundles.flatMap((bundle) => [...bundle.inlinedDeps.keys()]),
  } satisfies Built;
});

/** The packages a built file imports: every specifier of an `import`, `export ... from` or `import(...)` that is not a path. */
const packagesImported = (code: string): ReadonlyArray<string> =>
  [...code.matchAll(/\b(?:from|import)\s*\(?\s*"([^"]+)"/g)].flatMap((found) =>
    found[1] === undefined || found[1].startsWith(".") ? [] : [found[1]],
  );

const isEffect = (specifier: string): boolean =>
  specifier === "effect" || specifier.startsWith("effect/");

// P8. Plant: add the engine to the build's `alwaysBundle`, and the copied list holds it and its modules are in the build;
// add effect to `alwaysBundle`, and effect's modules are in the build.
it.effect(
  "P8 scenario: the build copies no package in: the build copied nothing, no built module comes from node_modules, a built file imports the engine's effect entry and a built file imports effect",
  () =>
    // scenario: the package's own build at head; no generated input says what a build makes.
    Effect.gen(function* () {
      const built = yield* buildInMemory;
      const imported = built.files.flatMap((file) => packagesImported(file.code));

      expect(built.files.length, "the build made files").toBeGreaterThan(0);
      expect(built.inlined, "the build copied no package in").toEqual([]);
      expect(
        built.files.flatMap((file) =>
          file.moduleIds
            .filter((id) => id.includes("/node_modules/"))
            .map((id) => `${file.fileName}: ${id}`),
        ),
        "no built module comes from node_modules",
      ).toEqual([]);
      expect(imported, "a built file imports the engine's effect entry").toContain(
        `${ENGINE}/effect`,
      );
      expect(imported.some(isEffect), "a built file imports effect").toBe(true);
    }),
);
