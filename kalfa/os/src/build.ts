import { findPackageJSON } from "node:module";
import { pathToFileURL } from "node:url";

import { eachMapping, TraceMap } from "@jridgewell/trace-mapping";
import * as Hidden from "@kalfa/diagnostics/Hidden";
import { Effect, FileSystem, Path, Redacted, Schema } from "effect";
import { Digest } from "effect/crypto";
import * as Esbuild from "esbuild";

import { ProgramVersion } from "./version.ts";

/** A program version could not be determined from the selected entry. */
export class BuildError extends Schema.TaggedError<BuildError>()("BuildError", {
  reason: Schema.Literals(["build", "input"]),
  cause: Schema.optional(Hidden.Cause),
}) {}

const failure = (reason: BuildError["reason"], cause: unknown) =>
  new BuildError({ reason, cause: Redacted.make(cause) });

const PackageIdentity = Schema.fromJsonString(
  Schema.Struct({ name: Schema.NonEmptyString, version: Schema.NonEmptyString }),
);
const encoder = new TextEncoder();
const format = "kalfa/os/program-version/1";
const wrapper = "<stdin>";
const settingsFor = (target: string) =>
  ["neutral", "esm", true, true, target, "{}", ["module", "main"], []] as const;

const compile = (
  directory: string,
  filename: string,
  specifier: string,
  source: string,
  settings: ReturnType<typeof settingsFor>,
) => {
  const [platform, format, bundle, treeShaking, target, tsconfigRaw, mainFields, conditions] =
    settings;
  return Effect.tryPromise({
    try: () =>
      Esbuild.build({
        absWorkingDir: directory,
        stdin: { contents: source, resolveDir: directory, loader: "js" },
        platform,
        format,
        bundle,
        treeShaking,
        target,
        tsconfigRaw,
        mainFields: [...mainFields],
        conditions: [...conditions],
        write: false,
        metafile: true,
        logLevel: "silent",
        // Map warnings to emitted code. The map and its output filename never enter the version.
        sourcemap: "external",
        outfile: "program-version.js",
        allowOverwrite: true,
        plugins: [
          {
            name: "entry-url",
            setup(plugin) {
              plugin.onResolve({ filter: /^\.\// }, (args) => {
                if (args.importer !== wrapper || args.path !== specifier) return;
                return plugin.resolve(`./${filename}`, { resolveDir: directory, kind: args.kind });
              });
            },
          },
        ],
        logOverride: {
          "unsupported-dynamic-import": "warning",
          "unsupported-require-call": "warning",
          "indirect-require": "warning",
          "empty-glob": "warning",
        },
      }),
    catch: (cause) => failure("build", cause),
  });
};

type Build = Effect.Success<ReturnType<typeof compile>>;
type Edge = readonly [kind: Esbuild.ImportKind, target: number];
type ModuleFormat = Esbuild.Metafile["inputs"][string]["format"];
type Module = readonly [file: string, format: ModuleFormat, edges: ReadonlyArray<Edge>];

const warningIds = new Set([
  "unsupported-dynamic-import",
  "unsupported-require-call",
  "indirect-require",
  "empty-glob",
  "import-is-undefined",
]);

const utf16Column = (line: string, byteOffset: number) =>
  Buffer.from(line).subarray(0, byteOffset).toString().length;

const validateWarnings = Effect.fnUntraced(function* (build: Build) {
  const path = yield* Path.Path;
  const warnings = build.warnings.filter(({ id }) => warningIds.has(id));
  if (warnings.length === 0) return;
  const mapFile = build.outputFiles.find(({ path }) => path.endsWith(".map"));
  if (mapFile === undefined)
    return yield* failure("build", new Error("Missing compiler source map"));
  const map = yield* Effect.try({
    try: () => new TraceMap(mapFile.text),
    catch: (cause) => failure("build", cause),
  });

  const unlocated = [];
  const locations = new Map<
    string,
    Array<{
      readonly warning: Esbuild.Message;
      readonly first: number;
      readonly last: number;
    }>
  >();
  for (const warning of warnings) {
    const location = warning.location;
    if (location === null || location.file === wrapper) {
      unlocated.push(warning);
      continue;
    }
    const key = JSON.stringify([path.normalize(location.file), location.line]);
    const position = {
      warning,
      first: utf16Column(location.lineText, location.column),
      last: utf16Column(location.lineText, location.column + location.length),
    };
    const line = locations.get(key);
    if (line === undefined) locations.set(key, [position]);
    else line.push(position);
  }
  const incomplete = new Set(unlocated);
  eachMapping(map, ({ source, originalLine, originalColumn }) => {
    if (source === null || originalColumn === null) return;
    const key = JSON.stringify([path.normalize(source), originalLine]);
    for (const { first, last, warning } of locations.get(key) ?? []) {
      if (originalColumn >= first && originalColumn < last) incomplete.add(warning);
    }
  });
  if (incomplete.size > 0) return yield* failure("build", [...incomplete]);
});

const graph = Effect.fnUntraced(function* (build: Build) {
  const { inputs, outputs } = build.metafile;
  const entry = inputs[wrapper]?.imports[0]?.path;
  if (entry === undefined || inputs[entry]?.format !== "esm") {
    return yield* failure(
      "build",
      build.warnings.length ? build.warnings : new Error("Expected an ES module entry"),
    );
  }

  // Walk backward from emitted code to retain forwarding modules with no emitted bytes.
  const importers = new Map<string, Array<string>>();
  for (const [file, { imports }] of Object.entries(inputs)) {
    if (file === wrapper) continue;
    for (const edge of imports) {
      if (edge.external) continue;
      const parents = importers.get(edge.path);
      if (parents === undefined) importers.set(edge.path, [file]);
      else parents.push(file);
    }
  }

  const retained = new Set([entry]);
  for (const output of Object.values(outputs)) {
    if (output.imports.length > 0) return yield* failure("build", output.imports);
    for (const [file, { bytesInOutput }] of Object.entries(output.inputs)) {
      if (file !== wrapper && bytesInOutput > 0) retained.add(file);
    }
  }
  for (const file of retained) {
    for (const importer of importers.get(file) ?? []) retained.add(importer);
  }

  yield* validateWarnings(build);

  // File keys locate inputs for this build. Ordered module numbers cross the hash boundary.
  const files = [entry];
  const numbers = new Map([[entry, 0]]);
  const modules: Array<Module> = [];
  for (const file of files) {
    const input = inputs[file];
    if (input === undefined) return yield* failure("build", new Error("Missing resolved input"));
    const edges: Array<Edge> = [];
    for (const edge of input.imports) {
      // The output import list and mapped warnings already check unresolved external code.
      if (edge.external) continue;
      if (inputs[edge.path] === undefined) return yield* failure("build", edge);
      if (!retained.has(edge.path)) continue;
      const number = numbers.get(edge.path) ?? files.length;
      if (number === files.length) {
        numbers.set(edge.path, number);
        files.push(edge.path);
      }
      edges.push([edge.kind, number]);
    }
    modules.push([file, input.format, edges]);
  }
  if (files.length !== retained.size)
    return yield* failure("build", new Error("Disconnected build input"));
  return modules;
});

const moduleRows = Effect.fnUntraced(function* (directory: string, modules: ReadonlyArray<Module>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const manifests = new Map<string, string | undefined>();
  const packages = new Map<string, typeof PackageIdentity.Type>();
  const lookup = Effect.fnUntraced(function* (file: string) {
    const parent = path.dirname(file);
    if (manifests.has(parent)) return manifests.get(parent);
    const manifest = yield* Effect.try({
      try: () => findPackageJSON(pathToFileURL(file)),
      catch: (cause) => failure("input", cause),
    });
    manifests.set(parent, manifest);
    return manifest;
  });
  const entry = modules[0];
  if (entry === undefined) return yield* failure("build", new Error("Missing entry input"));
  const own = yield* lookup(path.resolve(directory, entry[0]));

  return yield* Effect.forEach(modules, ([file, moduleFormat, edges]) =>
    Effect.gen(function* () {
      const filename = path.resolve(directory, file);
      const manifest = yield* lookup(filename);
      const root = manifest === undefined ? directory : path.dirname(manifest);
      const name = path.relative(root, filename).split(path.sep).join("/");
      const bytes = yield* fs
        .readFile(filename)
        .pipe(Effect.mapError((cause) => failure("input", cause)));
      const hash = yield* digest.digestHex(Digest.sha256, bytes);
      if (manifest === own) return [["own", name], moduleFormat ?? null, hash, edges] as const;
      if (manifest === undefined)
        return yield* failure("input", new Error("Dependency has no package identity"));

      let dependency = packages.get(manifest);
      if (dependency === undefined) {
        dependency = yield* fs.readFileString(manifest).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(PackageIdentity)),
          Effect.mapError((cause) => failure("input", cause)),
        );
        packages.set(manifest, dependency);
      }
      return [
        ["dependency", dependency.name, dependency.version, name],
        moduleFormat ?? null,
        hash,
        edges,
      ] as const;
    }),
  );
});

/**
 * Calculate an entry's version in a read-only checkout. Supply the returned source in the entry's
 * directory in the same host build, with the same compiler settings. The original pair stays in the
 * host's module graph.
 */
export const buildProgram = Effect.fnUntraced(function* (options: {
  readonly entry: string;
  readonly target: string;
}): Effect.fn.Return<
  { readonly version: ProgramVersion; readonly source: string },
  BuildError,
  FileSystem.FileSystem | Path.Path | Digest.Digest
> {
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const entry = path.resolve(options.entry);
  const directory = path.dirname(entry);
  const filename = path.basename(entry);
  const specifier = `./${encodeURIComponent(filename)}`;
  const reexport = `export { declaration, implementation } from ${JSON.stringify(specifier)};\n`;
  const settings = settingsFor(options.target);
  const build = yield* compile(directory, filename, specifier, reexport, settings);
  const modules = yield* graph(build);
  const rows = yield* moduleRows(directory, modules);
  const tuple = [format, ["esbuild", Esbuild.version], settings, rows] as const;
  const hex = yield* digest.digestHex(Digest.sha256, encoder.encode(JSON.stringify(tuple)));
  const version = yield* Schema.decodeUnknownEffect(ProgramVersion)(hex).pipe(Effect.orDie);
  return { version, source: `${reexport}export const version = ${JSON.stringify(version)};\n` };
});
