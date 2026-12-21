import { Effect, Option, Path, Redacted, Result, Schema } from "effect";
import type { Metafile, Plugin, ResolveResult } from "esbuild";

import { compile, type CompilerOptions, failure } from "./build-compiler.ts";

export type Resolutions = Map<string, ResolveResult>;

const binding = "program-binding";
const initialization = "program-initialization";
const emitted = (output: Metafile["outputs"][string]) =>
  Object.entries(output.inputs).filter(([, input]) => input.bytesInOutput > 0);
const keyOf = (namespace: string, key: string) =>
  key.startsWith(`${namespace}:`) ? key.slice(namespace.length + 1) : undefined;

type Candidate = { readonly id: string; readonly key: string; readonly path: string };
type Probe = Candidate & { readonly names: ReadonlyArray<string> };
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
  byPath: ReadonlyMap<string, Candidate>,
  inputsByPath: ReadonlyMap<string, Metafile["inputs"][string]>,
  absolute: (key: string) => string,
  sides: Set<string>,
  joins: Joins,
  representative: Representative,
  entry: { readonly id: string; readonly specifier: string } | undefined,
): Plugin => ({
  name: binding,
  setup(plugin) {
    const resolving = {};
    if (entry !== undefined) {
      plugin.onResolve({ filter: /.*/ }, (args) => {
        if (args.importer === "<stdin>" && args.path === entry.specifier)
          return { path: entry.id, namespace: binding };
      });
    }
    plugin.onResolve({ filter: /.*/, namespace: "file" }, async (args) => {
      if (args.pluginData === resolving) return;
      const edge = inputsByPath
        .get(args.importer)
        ?.imports.find(
          (edge) => !edge.external && edge.kind === args.kind && edge.original === args.path,
        );
      const candidate = edge === undefined ? undefined : byPath.get(absolute(edge.path));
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
      if (resolved.sideEffects) sides.add(candidate.key);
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

export const selectInputs = Effect.fnUntraced(function* (
  graph: Metafile,
  entry: string,
  options: CompilerOptions & { absWorkingDir: string },
  entryOptions: CompilerOptions,
  selected: Set<string>,
  resolutions: Resolutions,
) {
  const path = yield* Path.Path;
  const directory = options.absWorkingDir;
  const absolute = (key: string) => path.resolve(directory, key);
  const inputsByPath = new Map<string, Metafile["inputs"][string]>();
  const candidates = new Map<string, Candidate>();
  for (const [key, input] of Object.entries(graph.inputs)) {
    if (key === "<stdin>" || key === "<runtime>") continue;
    const file = absolute(key);
    inputsByPath.set(file, input);
    if (input.format === "esm") {
      candidates.set(file, { id: String(candidates.size), key, path: file });
    }
  }
  const byPath = new Map([...candidates].filter(([, candidate]) => !selected.has(candidate.key)));
  if (byPath.size === 0) return selected;

  // An emitting barrel can discard an ambiguous name from its namespace without a
  // diagnostic. Probe possible merge points before accepting the compiler's selections.
  for (const [file, candidate] of candidates) {
    if (!selected.has(candidate.key)) continue;
    const targets = new Set<string>();
    for (const edge of graph.inputs[candidate.key]?.imports ?? []) {
      if (!edge.external && edge.kind === "import-statement" && candidates.has(absolute(edge.path)))
        targets.add(edge.path);
    }
    if (targets.size > 1) byPath.set(file, candidate);
  }

  const analyze = Effect.fnUntraced(function* (sources: ReadonlyMap<string, Candidate>) {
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
      const candidate = sources.get(absolute(entryPoint));
      if (candidate === undefined)
        return yield* failure("build", new Error("Unexpected export probe"));
      seen.add(candidate.id);
      if (names.length > 0) byId.set(candidate.id, { ...candidate, names });
    }
    if (seen.size !== sources.size)
      return yield* failure("build", new Error("Missing export probe"));

    const sides = new Set<string>();
    const root = sources.get(absolute(entry));
    const specifier = graph.inputs["<stdin>"]?.imports[0]?.original;
    const wrapper =
      root !== undefined && byId.has(root.id) && specifier !== undefined
        ? { id: root.id, specifier }
        : undefined;
    const probeOptions = (joins: Joins, representative: Representative) => ({
      ...entryOptions,
      plugins: [
        bindings(
          resolutions,
          byId,
          sources,
          inputsByPath,
          absolute,
          sides,
          joins,
          representative,
          wrapper,
        ),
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
    return { probe: checked.success, byId, sides, sources };
  });

  const initial = yield* Effect.result(analyze(byPath));
  let analysis;
  if (Result.isSuccess(initial)) {
    analysis = initial.success;
  } else {
    const cause = initial.failure.cause;
    if (
      cause === undefined ||
      byPath.size === candidates.size ||
      !includesOriginalConflict(Redacted.value(cause))
    )
      return yield* initial.failure;
    // An emitting barrel can resolve the same binding through several probes. Give the
    // original files probes too so the compiler identifies the barrel and all its routes.
    analysis = yield* analyze(candidates);
  }
  const { probe, byId, sides, sources } = analysis;
  for (const output of Object.values(probe.metafile.outputs)) {
    for (const [key] of emitted(output)) {
      const id = keyOf(binding, key);
      if (id === undefined) continue;
      const candidate = byId.get(id);
      if (candidate === undefined)
        return yield* failure("build", new Error("Unexpected binding probe"));
      selected.add(candidate.key);
    }
  }

  const bare = new Map(
    [...sources.values()]
      .filter(
        ({ key }) =>
          !selected.has(key) &&
          sides.has(key) &&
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
