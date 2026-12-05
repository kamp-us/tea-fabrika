// P7 to P9 (ticket 3207, second slice): the engine ships inside the package. Every published engine asks an older effect
// (https://github.com/kamp-us/demlik/issues/1059) and lacks a name this package imports
// (https://github.com/kamp-us/demlik/issues/1060), so the build copies the patched engine in until it ships both. P7
// reads the manifest; P8 and P9 run the package's own build in memory, with nothing written, so they run on every pull
// request. The engine's name is written in pieces, so this file does not hold it whole.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { build } from "tsdown";

const root = join(import.meta.dirname, "..");

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

const ENGINE = part("@dem", "lik/tea");

/** The manifest's fields npm reads on an install: a package named in one is fetched beside this one. */
const PUBLISHED_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies", "peerDependenciesMeta"] as const;

const Manifest = Schema.Record(Schema.String, Schema.Unknown);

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
        chunk.type === "chunk" ? [{ fileName: chunk.fileName, code: chunk.code, moduleIds: chunk.moduleIds }] : [],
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

const isEngine = (specifier: string): boolean => specifier === ENGINE || specifier.startsWith(`${ENGINE}/`);

const isEffect = (specifier: string): boolean => specifier === "effect" || specifier.startsWith("effect/");

// P7. Plant: put the engine back in `dependencies`; name it in `peerDependencies` with a `peerDependenciesMeta` entry.
it("P7 scenario: the engine is in no published dependency field of the manifest: not in dependencies, peerDependencies, optionalDependencies or peerDependenciesMeta, so an install never fetches a published engine", () => {
  // scenario: the manifest at head; no generated input says what a file lists.
  const manifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
    readFileSync(join(root, "package.json"), "utf8"),
  );

  for (const field of PUBLISHED_FIELDS) {
    const listed = manifest[field];

    expect(typeof listed === "object" && listed !== null && ENGINE in listed, `the engine is not in ${field}`).toBe(
      false,
    );
  }
});

// P8. Plant: drop the engine from the build's `alwaysBundle`; drop the type build's own `alwaysBundle`, so the engine's
// types are copied in and import theirs.
it.effect(
  "P8 scenario: the build copies the engine in: no built file, code or types, imports an engine path, and the engine is among the packages the build copied",
  () =>
    // scenario: the package's own build at head; no generated input says what a build makes.
    Effect.gen(function* () {
      const built = yield* buildInMemory;

      expect(built.files.length, "the build made files").toBeGreaterThan(0);
      expect(
        built.files.flatMap((file) =>
          packagesImported(file.code)
            .filter(isEngine)
            .map((specifier) => `${file.fileName}: ${specifier}`),
        ),
        "no built file imports the engine",
      ).toEqual([]);
      expect(built.inlined, "the engine is copied in").toContain(ENGINE);
    }),
);

// P9. Plant: add effect to the build's `alwaysBundle`.
it.effect(
  "P9 scenario: effect stays the app's: the built files import effect, the engine's copy among them, and the build carries no module of effect's own and copies no effect in",
  () =>
    // scenario: the package's own build at head; no generated input says what a build makes.
    Effect.gen(function* () {
      const built = yield* buildInMemory;
      const importsEffect = (file: BuiltFile) => packagesImported(file.code).some(isEffect);
      const engineFiles = built.files.filter((file) => file.moduleIds.some((id) => id.includes(`/${ENGINE}/`)));

      expect(built.files.some(importsEffect), "a built file imports effect").toBe(true);
      expect(engineFiles.length, "the engine's copy is in the build").toBeGreaterThan(0);
      expect(engineFiles.some(importsEffect), "the engine's copy imports the app's effect").toBe(true);
      expect(
        built.files.flatMap((file) =>
          file.moduleIds.filter((id) => /\/node_modules\/effect\//.test(id)).map((id) => `${file.fileName}: ${id}`),
        ),
        "no module of effect is in the build",
      ).toEqual([]);
      expect(built.inlined.filter(isEffect), "effect is not copied in").toEqual([]);
    }),
);
