import { Effect, Option, Path, Redacted, Result, Schema } from "effect";
import type { Metafile, Plugin, ResolveResult } from "esbuild";

import { type BuildError, compile, type CompilerOptions, failure } from "./build-compiler.ts";

export type Resolutions = Map<string, ResolveResult>;

const binding = "program-binding";
const initialization = "program-initialization";
/** What a binding probe says about one entry, by absolute path. */
export interface Answer {
  /** The files whose bindings the entry's output uses. */
  readonly kept: ReadonlySet<string>;
  /** The files that may do something when they are only imported. */
  readonly sides: ReadonlySet<string>;
}
const emitted = (output: Metafile["outputs"][string]) =>
  Object.entries(output.inputs).filter(([, input]) => input.bytesInOutput > 0);
const keyOf = (namespace: string, key: string) =>
  key.startsWith(`${namespace}:`) ? key.slice(namespace.length + 1) : undefined;

type Input = Metafile["inputs"][string];
type Directory = CompilerOptions & { absWorkingDir: string };
type Source = { readonly id: string; readonly path: string };
type Candidate = Source & { readonly key: string };
type Probe = Source & { readonly names: ReadonlyArray<string> };
/** The entry that a wrapper module names, and the words it uses. */
type Root = { readonly file: string; readonly specifier: string };
type Joins = Map<string, Map<number, Set<string>>>;

const Location = Schema.NullOr(Schema.Struct({ file: Schema.String, line: Schema.Int }));
const BuildMessages = Schema.Struct({
  errors: Schema.NonEmptyArray(
    Schema.Struct({
      text: Schema.String,
      location: Location,
      notes: Schema.Array(Schema.Struct({ location: Location })),
    }),
  ),
});

// The original build was valid. A probe can give a single star-exported binding several identities.
const joinConflicts = (cause: unknown, probes: ReadonlyMap<string, Probe>): Joins | undefined => {
  const decoded = Schema.decodeUnknownOption(BuildMessages)(cause);
  if (Option.isNone(decoded)) return;
  const joins: Joins = new Map();
  for (const { text, location, notes } of decoded.value.errors) {
    if (!text.startsWith("Ambiguous import ") || location === null) return;
    const id = keyOf(binding, location.file);
    const parent = id === undefined ? undefined : probes.get(id);
    const index = location.line - 1;
    const name = parent?.names[index];
    if (parent === undefined || name === undefined) return;

    const byExport = joins.get(parent.id) ?? new Map<number, Set<string>>();
    const routes = byExport.get(index) ?? new Set<string>();
    for (const note of notes) {
      if (note.location === null) return;
      const route = keyOf(binding, note.location.file);
      const child = route === undefined ? undefined : probes.get(route);
      if (child === undefined || child.names[note.location.line - 1] !== name) return;
      routes.add(child.id);
    }
    if (routes.size < 2) return;
    byExport.set(index, routes);
    joins.set(parent.id, byExport);
  }
  return joins;
};

const addJoins = (known: Joins, discovered: Joins) => {
  let changed = false;
  for (const [id, byExport] of discovered) {
    const previous = known.get(id) ?? new Map<number, Set<string>>();
    for (const [index, routes] of byExport) {
      const joined = previous.get(index) ?? new Set<string>();
      const size = joined.size;
      for (const route of routes) joined.add(route);
      if (size !== joined.size) changed = true;
      previous.set(index, joined);
    }
    known.set(id, previous);
  }
  return changed;
};

const representativeBindings = (joins: Joins, probes: ReadonlyMap<string, Probe>) => {
  const aliases = new Map<string, Map<string, string>>();
  const representative = (id: string, name: string) => {
    const group = aliases.get(name);
    let root = id;
    for (let next = group?.get(root); next !== undefined; next = group?.get(root)) root = next;
    return root;
  };
  for (const [id, byExport] of joins) {
    for (const [index, routes] of byExport) {
      const name = probes.get(id)?.names[index];
      const first = routes.values().next().value;
      if (name === undefined || first === undefined) continue;
      const root = representative(first, name);
      const group = aliases.get(name) ?? new Map<string, string>();
      for (const route of routes) {
        const current = representative(route, name);
        if (current !== root) group.set(current, root);
      }
      aliases.set(name, group);
    }
  }
  return representative;
};

type Representative = (id: string, name: string) => string;
const sameBinding: Representative = (id) => id;

const bindingSource = ({ id, names }: Probe, joins: Joins, representative: Representative) =>
  names
    .map((name, index) => {
      const quoted = JSON.stringify(name);
      const shared = representative(id, name);
      if (shared !== id) return `export { ${quoted} } from "${binding}:${shared}";`;
      const routes = joins.get(id)?.get(index);
      if (routes === undefined) {
        return `import { ${quoted} as a${index} } from "original"; var b${index} = a${index}; export { b${index} as ${quoted} };`;
      }
      const aliases = [...routes].map((route, key) => [route, `a${index}_${key}`] as const);
      const imports = aliases.map(
        ([route, local]) => `import { ${quoted} as ${local} } from "${binding}:${route}";`,
      );
      const locals = aliases.map(([, local]) => local);
      return `import "original"; ${imports.join(" ")} var b${index} = [${locals.join(", ")}]; export { b${index} as ${quoted} };`;
    })
    .join("\n");

const bindings = (
  resolutions: Resolutions,
  byId: ReadonlyMap<string, Probe>,
  sources: ReadonlyMap<string, Source>,
  files: ReadonlyMap<string, Input>,
  absolute: (key: string) => string,
  sides: Set<string>,
  joins: Joins,
  representative: Representative,
  roots: ReadonlyMap<string, Root>,
): Plugin => ({
  name: binding,
  setup(plugin) {
    const resolving = {};
    plugin.onResolve({ filter: /.*/ }, (args) => {
      const root = roots.get(args.importer);
      if (root?.specifier !== args.path) return;
      const id = sources.get(root.file)?.id;
      if (id !== undefined && byId.has(id)) return { path: id, namespace: binding };
    });
    plugin.onResolve({ filter: /.*/, namespace: "file" }, async (args) => {
      if (args.pluginData === resolving) return;
      const edge = files
        .get(args.importer)
        ?.imports.find(
          (edge) => !edge.external && edge.kind === args.kind && edge.original === args.path,
        );
      const candidate = edge === undefined ? undefined : sources.get(absolute(edge.path));
      if (candidate === undefined) return;
      const request = {
        importer: args.importer,
        kind: args.kind,
        namespace: args.namespace,
        resolveDir: args.resolveDir,
        with: args.with,
      };
      const key = JSON.stringify([args.path, request]);
      const resolved =
        resolutions.get(key) ??
        (await plugin.resolve(args.path, { ...request, pluginData: resolving }));
      if (resolved.errors.length > 0) return resolved;
      if (resolved.path !== candidate.path || resolved.namespace !== "file" || resolved.external) {
        throw new Error("Analysis resolution differs from the original build");
      }
      resolutions.set(key, resolved);
      if (resolved.sideEffects) sides.add(candidate.path);
      if (!byId.has(candidate.id)) return resolved;
      return { ...resolved, path: candidate.id, namespace: binding };
    });
    plugin.onResolve({ filter: /.*/, namespace: binding }, ({ path: specifier, importer }) => {
      if (specifier === "original") {
        const probe = byId.get(importer);
        return probe === undefined ? undefined : { path: probe.path, namespace: "file" };
      }
      const id = keyOf(binding, specifier);
      return id === undefined ? undefined : { path: id, namespace: binding };
    });
    plugin.onLoad({ filter: /.*/, namespace: binding }, ({ path: id }) => {
      const probe = byId.get(id);
      return probe === undefined
        ? undefined
        : { contents: bindingSource(probe, joins, representative) };
    });
  },
});

const includesOriginalConflict = (cause: unknown) => {
  const decoded = Schema.decodeUnknownOption(BuildMessages)(cause);
  if (Option.isNone(decoded)) return false;
  const errors = decoded.value.errors;
  return (
    errors.every(({ text }) => text.startsWith("Ambiguous import ")) &&
    errors.some(({ location, notes }) =>
      [location, ...notes.map((note) => note.location)].some(
        (position) => position !== null && keyOf(binding, position.file) === undefined,
      ),
    )
  );
};

const bareImports = (candidates: ReadonlyMap<string, Candidate>, directory: string): Plugin => ({
  name: initialization,
  setup(plugin) {
    plugin.onResolve({ filter: /^program-initialization:/ }, ({ path }) => ({
      path: path.slice(initialization.length + 1),
      namespace: initialization,
    }));
    plugin.onLoad({ filter: /.*/, namespace: initialization }, ({ path }) => {
      const candidate = candidates.get(path);
      if (candidate === undefined) return;
      return {
        contents: `import ${JSON.stringify(candidate.path)}; export {};`,
        resolveDir: directory,
      };
    });
  },
});

const filesOf = (graph: Metafile, absolute: (key: string) => string) => {
  const files = new Map<string, Input>();
  for (const [key, input] of Object.entries(graph.inputs)) {
    if (key !== "<stdin>" && key !== "<runtime>") files.set(absolute(key), input);
  }
  return files;
};

/** The files one entry reaches, and the open ones: its own output does not settle whether they matter. */
export const survey = (
  graph: Metafile,
  selected: ReadonlySet<string>,
  absolute: (key: string) => string,
) => {
  const candidates = new Map<string, Candidate>();
  for (const [key, input] of Object.entries(graph.inputs)) {
    if (key === "<stdin>" || key === "<runtime>" || input.format !== "esm") continue;
    candidates.set(absolute(key), { id: String(candidates.size), key, path: absolute(key) });
  }
  const open = new Map([...candidates].filter(([, { key }]) => !selected.has(key)));
  if (open.size > 0) {
    // An emitting barrel can discard an ambiguous name from its namespace without a
    // diagnostic. Probe possible merge points before accepting the compiler's selections.
    for (const [file, candidate] of candidates) {
      if (!selected.has(candidate.key)) continue;
      const targets = new Set<string>();
      for (const edge of graph.inputs[candidate.key]?.imports ?? []) {
        if (
          !edge.external &&
          edge.kind === "import-statement" &&
          candidates.has(absolute(edge.path))
        )
          targets.add(edge.path);
      }
      if (targets.size > 1) open.set(file, candidate);
    }
  }
  return { files: filesOf(graph, absolute), candidates, open };
};

/** The names each source exports. A source with none needs no probe. */
const exportTable = Effect.fnUntraced(function* (
  options: Directory,
  sources: ReadonlyMap<string, Source>,
) {
  const path = yield* Path.Path;
  const table = yield* compile({
    ...options,
    entryPoints: Object.fromEntries([...sources.values()].map(({ id, path }) => [id, path])),
    outdir: "program-version-exports",
    splitting: true,
  });
  const byId = new Map<string, Probe>();
  const seen = new Set<string>();
  for (const { entryPoint, exports: names } of Object.values(table.metafile.outputs)) {
    if (entryPoint === undefined) continue;
    const source = sources.get(path.resolve(options.absWorkingDir, entryPoint));
    if (source === undefined) return yield* failure("build", new Error("Unexpected export probe"));
    seen.add(source.id);
    if (names.length > 0) byId.set(source.id, { ...source, names });
  }
  if (seen.size !== sources.size) return yield* failure("build", new Error("Missing export probe"));
  return byId;
});

const keptIn = Effect.fnUntraced(function* (
  outputs: ReadonlyArray<Metafile["outputs"][string]>,
  byId: ReadonlyMap<string, Probe>,
) {
  const kept = new Set<string>();
  for (const [key] of outputs.flatMap(emitted)) {
    const id = keyOf(binding, key);
    if (id === undefined) continue;
    const probe = byId.get(id);
    if (probe === undefined) return yield* failure("build", new Error("Unexpected binding probe"));
    kept.add(probe.path);
  }
  return kept;
});

/**
 * Probe several entries of one graph in one run. They must agree: a file that is open for one entry is open for each
 * entry that reaches it. A star export that needs a join fails the whole run. `outputs` names each entry's output.
 */
export const probeTogether = Effect.fnUntraced(function* (
  graph: Metafile,
  options: Directory,
  entryOptions: CompilerOptions,
  open: ReadonlySet<string>,
  roots: ReadonlyMap<string, Root>,
  outputs: ReadonlyArray<string>,
  resolutions: Resolutions,
) {
  const path = yield* Path.Path;
  const absolute = (key: string) => path.resolve(options.absWorkingDir, key);
  const sources = new Map(
    [...open].map((file, index) => [file, { id: String(index), path: file }]),
  );
  const byId = yield* exportTable(options, sources);
  const files = filesOf(graph, absolute);
  const sides = new Set<string>();
  const plugin = bindings(
    resolutions,
    byId,
    sources,
    files,
    absolute,
    sides,
    new Map(),
    sameBinding,
    roots,
  );
  const probe = yield* compile({
    ...entryOptions,
    plugins: [plugin, ...(entryOptions.plugins ?? [])],
  });
  return yield* Effect.forEach(outputs, (name): Effect.Effect<Answer, BuildError> => {
    const output = probe.metafile.outputs[name];
    if (output === undefined) return failure("build", new Error("Missing binding output"));
    return Effect.map(keptIn([output], byId), (kept) => ({ kept, sides }));
  });
});

export const selectInputs = Effect.fnUntraced(function* (
  graph: Metafile,
  entry: string,
  options: Directory,
  entryOptions: CompilerOptions,
  selected: Set<string>,
  resolutions: Resolutions,
  known?: Answer,
) {
  const path = yield* Path.Path;
  const directory = options.absWorkingDir;
  const absolute = (key: string) => path.resolve(directory, key);
  const { files, candidates, open } = survey(graph, selected, absolute);
  if (open.size === 0) return selected;

  const analyze = Effect.fnUntraced(function* (sources: ReadonlyMap<string, Candidate>) {
    const byId = yield* exportTable(options, sources);
    const sides = new Set<string>();
    const specifier = graph.inputs["<stdin>"]?.imports[0]?.original;
    const roots = new Map(
      specifier === undefined ? [] : [["<stdin>", { file: absolute(entry), specifier }]],
    );
    const probeOptions = (joins: Joins, representative: Representative) => ({
      ...entryOptions,
      plugins: [
        bindings(resolutions, byId, sources, files, absolute, sides, joins, representative, roots),
        ...(entryOptions.plugins ?? []),
      ],
    });
    const joins: Joins = new Map();
    const separate: Joins = new Map();
    let checked = yield* Effect.result(compile(probeOptions(separate, sameBinding)));
    while (Result.isFailure(checked)) {
      const cause = checked.failure.cause;
      const discovered =
        cause === undefined ? undefined : joinConflicts(Redacted.value(cause), byId);
      if (discovered === undefined || !addJoins(joins, discovered)) return yield* checked.failure;

      // Esbuild reports two conflicting locations. Give known routes one identity so the
      // next batch can reveal any other route before the final probe keeps them all.
      const shared = yield* Effect.result(
        compile(probeOptions(separate, representativeBindings(joins, byId))),
      );
      checked = Result.isFailure(shared)
        ? shared
        : yield* Effect.result(compile(probeOptions(joins, sameBinding)));
    }
    const kept = yield* keptIn(Object.values(checked.success.metafile.outputs), byId);
    return { kept, sides, sources };
  });

  const probed = Effect.gen(function* () {
    const initial = yield* Effect.result(analyze(open));
    if (Result.isSuccess(initial)) return initial.success;
    const cause = initial.failure.cause;
    if (
      cause === undefined ||
      open.size === candidates.size ||
      !includesOriginalConflict(Redacted.value(cause))
    )
      return yield* initial.failure;
    // An emitting barrel can resolve the same binding through several probes. Give the
    // original files probes too so the compiler identifies the barrel and all its routes.
    return yield* analyze(candidates);
  });
  const { kept, sides, sources } =
    known === undefined ? yield* probed : { ...known, sources: open };
  for (const file of kept) {
    const candidate = sources.get(file);
    if (candidate === undefined)
      return yield* failure("build", new Error("Unexpected binding probe"));
    selected.add(candidate.key);
  }

  const bare = new Map(
    [...sources.values()]
      .filter(
        ({ key, path }) =>
          !selected.has(key) &&
          sides.has(path) &&
          graph.inputs[key]?.imports.some(
            (edge) => !edge.external && edge.kind === "import-statement",
          ),
      )
      .map((candidate) => [candidate.id, candidate]),
  );
  if (bare.size === 0) return selected;
  const side = yield* compile({
    ...options,
    entryPoints: Object.fromEntries([...bare.keys()].map((id) => [id, `${initialization}:${id}`])),
    outdir: "program-version-initialization",
    splitting: false,
    plugins: [bareImports(bare, directory)],
  });
  const outputs = Object.values(side.metafile.outputs);
  if (outputs.length !== bare.size)
    return yield* failure("build", new Error("Missing initialization probe"));
  const effects = new Set<string>();
  for (const output of outputs) {
    const id =
      output.entryPoint === undefined ? undefined : keyOf(initialization, output.entryPoint);
    const candidate = id === undefined ? undefined : bare.get(id);
    if (candidate === undefined)
      return yield* failure("build", new Error("Unexpected initialization probe"));
    if (emitted(output).some(([file]) => graph.inputs[file] !== undefined))
      effects.add(candidate.key);
  }
  const reachable = new Set([entry]);
  for (const file of reachable) {
    for (const edge of graph.inputs[file]?.imports ?? []) {
      if (edge.external) continue;
      if (edge.kind === "import-statement" && effects.has(edge.path)) selected.add(edge.path);
      if (selected.has(edge.path)) reachable.add(edge.path);
    }
  }
  return selected;
});
