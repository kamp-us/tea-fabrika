import { findPackageJSON } from "node:module";
import { pathToFileURL } from "node:url";

import { eachMapping, TraceMap } from "@jridgewell/trace-mapping";
import { Effect, FileSystem, Path, Schema } from "effect";
import { Digest } from "effect/crypto";
import * as Esbuild from "esbuild";

import {
  type Build,
  BuildError,
  compile,
  type CompilerOptions,
  failure,
} from "./build-compiler.ts";
import { type Answer, type Resolutions, selectInputs } from "./build-inputs.ts";
import { ProgramVersion } from "./version.ts";

export { BuildError };

const PackageMetadata = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.optional(Schema.Unknown),
    version: Schema.optional(Schema.Unknown),
    type: Schema.optional(Schema.Unknown),
  }),
);
const PackageIdentity = Schema.Struct({
  name: Schema.NonEmptyString,
  version: Schema.NonEmptyString,
});
const usesPackageType = new Set([".js", ".jsx", ".ts", ".tsx"]);
const encoder = new TextEncoder();
const format = "kalfa/os/program-version/1";
const wrapper = "<stdin>";
export const settingsFor = (target: string) =>
  ["neutral", "esm", true, true, target, "{}", ["module", "main"], []] as const;

export const optionsFor = (directory: string, settings: ReturnType<typeof settingsFor>) => {
  const [platform, format, bundle, treeShaking, target, tsconfigRaw, mainFields, conditions] =
    settings;
  return {
    absWorkingDir: directory,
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
    allowOverwrite: true,
  } satisfies CompilerOptions;
};

export const reexportFrom = (specifier: string) =>
  `export { declaration, implementation } from ${JSON.stringify(specifier)};\n`;

export const versionExport = (version: ProgramVersion) =>
  `export const version = ${JSON.stringify(version)};\n`;

type Edge = readonly [kind: Esbuild.ImportKind, target: number];
type ModuleFormat = Esbuild.Metafile["inputs"][string]["format"];
type Module = readonly [file: string, format: ModuleFormat, edges: ReadonlyArray<Edge>];

/** The warnings that say an entry could load code its build does not show. */
export const warningIds = new Set([
  "unsupported-dynamic-import",
  "unsupported-require-call",
  "indirect-require",
  "empty-glob",
  "import-is-undefined",
]);

const utf16Column = (line: string, byteOffset: number) =>
  Buffer.from(line).subarray(0, byteOffset).toString().length;

/** Report these at any log level, as the emitted code decides which of them count. */
export const logOverride = {
  "unsupported-dynamic-import": "warning",
  "unsupported-require-call": "warning",
  "indirect-require": "warning",
  "empty-glob": "warning",
} satisfies CompilerOptions["logOverride"];

type Run = Pick<Build, "metafile" | "warnings" | "outputFiles">;

const validateWarnings = Effect.fnUntraced(function* (build: Run) {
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

/** The entry a run's wrapper names, and the files whose code its output holds. */
export const emission = Effect.fnUntraced(function* ({
  metafile: { inputs, outputs },
  warnings,
}: Pick<Run, "metafile" | "warnings">) {
  const entry = inputs[wrapper]?.imports[0]?.path;
  if (entry === undefined || inputs[entry]?.format !== "esm") {
    return yield* failure(
      "build",
      warnings.length ? warnings : new Error("Expected an ES module entry"),
    );
  }

  const emitted = new Set([entry]);
  for (const output of Object.values(outputs)) {
    if (output.imports.length > 0) return yield* failure("build", output.imports);
    for (const [file, { bytesInOutput }] of Object.entries(output.inputs)) {
      if (file !== wrapper && file !== "<runtime>" && bytesInOutput > 0) emitted.add(file);
    }
  }
  return { entry, emitted };
});

const graph = Effect.fnUntraced(function* (
  build: Run,
  options: CompilerOptions & { absWorkingDir: string },
  entryOptions: CompilerOptions,
  resolutions: Resolutions,
  answer: Answer | undefined,
) {
  const { inputs } = build.metafile;
  const { entry, emitted } = yield* emission(build);
  yield* validateWarnings(build);
  const retained = yield* selectInputs(
    build.metafile,
    entry,
    options,
    entryOptions,
    emitted,
    resolutions,
    answer,
  );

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
  const packages = new Map<
    string,
    {
      readonly identity: typeof PackageIdentity.Type | undefined;
      readonly module: boolean;
    }
  >();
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
  const packageAt = Effect.fnUntraced(function* (manifest: string) {
    const saved = packages.get(manifest);
    if (saved !== undefined) return saved;
    const metadata = yield* fs.readFileString(manifest).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(PackageMetadata)),
      Effect.mapError((cause) => failure("input", cause)),
    );
    const identity =
      manifest === own
        ? undefined
        : yield* Schema.decodeUnknownEffect(PackageIdentity)(metadata).pipe(
            Effect.mapError((cause) => failure("input", cause)),
          );
    const result = { identity, module: metadata.type === "module" };
    packages.set(manifest, result);
    return result;
  });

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
      const packageInfo = manifest === undefined ? undefined : yield* packageAt(manifest);
      // esbuild uses the package type for Node's CommonJS interop even with explicit ESM syntax.
      const packageModule =
        packageInfo?.module === true && usesPackageType.has(path.extname(filename));
      const module = [moduleFormat ?? null, packageModule, hash, edges] as const;
      if (manifest === own) return [["own", name], ...module] as const;
      const dependency = packageInfo?.identity;
      if (dependency === undefined)
        return yield* failure("input", new Error("Dependency has no package identity"));
      return [["dependency", dependency.name, dependency.version, name], ...module] as const;
    }),
  );
});

interface Options {
  readonly entry: string;
  readonly target: string;
}

/** What shared runs already said about one entry, in the words of a run of its own. */
export interface Known {
  /** The entry's part of the shared graph. No warning reaches it, so it needs no source map. */
  readonly metafile: Esbuild.Metafile;
  /** Without an answer the entry's bindings are probed alone. */
  readonly answer: Answer | undefined;
}

export const versioned = Effect.fnUntraced(function* (
  options: Options,
  resolutions?: Resolutions,
  known?: Known,
) {
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const fs = yield* FileSystem.FileSystem;
  const entry = path.resolve(options.entry);
  // esbuild reports input paths relative to the physical working directory.
  // Keep the selected filename for both re-exports beside the entry.
  const directory = yield* fs
    .realPath(path.dirname(entry))
    .pipe(Effect.mapError((cause) => failure("build", cause)));
  const filename = path.basename(entry);
  const hostEntry = reexportFrom(`./${filename}`);
  const nodeEntry = reexportFrom(`./${encodeURIComponent(filename)}`);
  const settings = settingsFor(options.target);
  const compiler = optionsFor(directory, settings);
  const selected = {
    ...compiler,
    stdin: { contents: hostEntry, resolveDir: directory, loader: "js" },
    outfile: "program-version.js",
  } satisfies CompilerOptions;
  const build: Run =
    known === undefined
      ? // Check warnings against emitted code. The map and its filename stay out of the version.
        yield* compile({ ...selected, sourcemap: "external", logOverride })
      : { metafile: known.metafile, warnings: [], outputFiles: [] };
  const modules = yield* graph(build, compiler, selected, resolutions ?? new Map(), known?.answer);
  const rows = yield* moduleRows(directory, modules);
  const tuple = [format, ["esbuild", Esbuild.version], settings, rows] as const;
  const hex = yield* digest.digestHex(Digest.sha256, encoder.encode(JSON.stringify(tuple)));
  const version = yield* Schema.decodeUnknownEffect(ProgramVersion)(hex).pipe(Effect.orDie);
  const program = {
    version,
    source: nodeEntry + versionExport(version),
    hostSource: hostEntry + versionExport(version),
  } as const;
  // The graph version protects this entry. Check each file too, since another entry
  // can share an import that Node already evaluated for this one.
  const inputs = new Map<string, string>([["graph:" + entry, version]]);
  for (const [index, [file]] of modules.entries()) {
    inputs.set(path.resolve(directory, file), rows[index]![3]);
  }
  const files = Object.keys(build.metafile.inputs)
    .filter((name) => name !== wrapper && name !== "<runtime>")
    .map((name) => path.resolve(directory, name));
  return { program, inputs, files };
});

/**
 * Calculate an entry's version in a read-only checkout. Supply hostSource in the entry's directory
 * in the same esbuild graph with the same compiler settings. Use source for native Node imports.
 * Both forms re-export the original declaration and implementation.
 */
export const buildProgram = (options: Options) =>
  Effect.map(versioned(options), ({ program }) => program);
