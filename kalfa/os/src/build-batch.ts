import { Effect, FileSystem, Option, Path } from "effect";
import type { Metafile, Plugin } from "esbuild";

import { compile } from "./build-compiler.ts";
import { type Answer, probeTogether, type Resolutions, survey } from "./build-inputs.ts";
import { readFiles } from "./build-pack.ts";
import {
  emission,
  type Known,
  logOverride,
  optionsFor,
  reexportFrom,
  settingsFor,
  versioned,
  warningIds,
} from "./build.ts";
import { failure } from "./BuildError.ts";

// esbuild reads each file once for all its entries, then links every entry by itself. So one run can say what each
// entry's own run would say, once the shared graph is cut down to that entry and its files are named from its folder.
// Where the shared runs give an entry no clean answer, the entry is worked out alone. The batch never reports an error.

const space = "program-entry";

interface Entry {
  readonly given: string;
  /** Names the entry's wrapper module and its output. */
  readonly id: string;
  readonly directory: string;
  readonly specifier: string;
}

const wrappers = (entries: ReadonlyArray<Entry>): Plugin => ({
  name: space,
  setup(plugin) {
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    plugin.onResolve({ filter: /^program-entry:/ }, ({ path }) => ({
      path: path.slice(space.length + 1),
      namespace: space,
    }));
    plugin.onLoad({ filter: /.*/, namespace: space }, ({ path: id }) => {
      const entry = byId.get(id);
      if (entry === undefined) return;
      return {
        contents: reexportFrom(entry.specifier),
        resolveDir: entry.directory,
        loader: "js",
      };
    });
  },
});
const wrapperOf = ({ id }: Entry) => `${space}:${id}`;
const outputOf = ({ id }: Entry, extension: string) => `${space}/${id}.${extension}`;

const reachedFrom = (graph: Metafile, root: string) => {
  const reached = new Set([root]);
  for (const key of reached) {
    for (const edge of graph.inputs[key]?.imports ?? []) {
      if (!edge.external) reached.add(edge.path);
    }
  }
  return reached;
};

/** The shared graph as the entry's own run reports it: only the files it reaches, named from its own folder. */
const cut = (
  path: Path.Path,
  graph: Metafile,
  base: string,
  entry: Entry,
  reached: ReadonlySet<string>,
): Metafile => {
  const wrapper = wrapperOf(entry);
  const rename = (key: string) => {
    if (key === wrapper) return "<stdin>";
    return key === "<runtime>" ? key : path.relative(entry.directory, path.resolve(base, key));
  };
  const renamed = <A>(record: Readonly<Record<string, A>>, change: (value: A) => A) =>
    Object.fromEntries(
      Object.entries(record).map(([key, value]) => [rename(key), change(value)] as const),
    );
  const inputs = Object.fromEntries(
    Object.entries(graph.inputs).filter(([key]) => reached.has(key)),
  );
  // An entry that reaches a style sheet has a second output, for its styles.
  const outputs = Object.entries(graph.outputs).filter(([name]) =>
    name.startsWith(outputOf(entry, "")),
  );
  return {
    inputs: renamed(inputs, (input) => ({
      ...input,
      imports: input.imports.map((edge) =>
        edge.external ? edge : { ...edge, path: rename(edge.path) },
      ),
    })),
    outputs: Object.fromEntries(
      outputs.map(([name, output]) => [
        name,
        { ...output, inputs: renamed(output.inputs, (input) => input) },
      ]),
    ),
  };
};

interface Open {
  readonly entry: Entry;
  readonly metafile: Metafile;
  readonly root: string;
  readonly reached: ReadonlySet<string>;
  readonly open: ReadonlySet<string>;
}
interface Group {
  readonly members: Array<Open>;
  readonly reached: Set<string>;
  readonly open: Set<string>;
}

/** Entries may share a probe when a file they both reach is open for both or for neither. Each then sees its own graph. */
const grouped = (entries: ReadonlyArray<Open>) => {
  const groups: Array<Group> = [];
  for (const entry of entries) {
    let group = groups.find(
      ({ reached, open }) =>
        [...entry.open].every((file) => open.has(file) || !reached.has(file)) &&
        [...open].every((file) => entry.open.has(file) || !entry.reached.has(file)),
    );
    if (group === undefined) {
      group = { members: [], reached: new Set(), open: new Set() };
      groups.push(group);
    }
    group.members.push(entry);
    for (const file of entry.reached) group.reached.add(file);
    for (const file of entry.open) group.open.add(file);
  }
  return groups;
};

const share = Effect.fnUntraced(function* (
  given: ReadonlyArray<string>,
  target: string,
  resolutions: Resolutions,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const known = new Map<string, Known>();
  const entries = yield* Effect.forEach(given, (file, index) =>
    fs.realPath(path.dirname(path.resolve(file))).pipe(
      Effect.map((directory): Entry => ({
        given: file,
        id: String(index),
        directory,
        specifier: `./${path.basename(file)}`,
      })),
      Effect.mapError((cause) => failure("build", cause)),
    ),
  );
  const base = entries[0]?.directory;
  if (base === undefined || entries.length < 2) return known;

  const compiler = optionsFor(base, settingsFor(target));
  const optionsOf = (some: ReadonlyArray<Entry>) => ({
    ...compiler,
    entryPoints: Object.fromEntries(some.map((entry) => [entry.id, wrapperOf(entry)])),
    outdir: space,
    plugins: [wrappers(some)],
  });
  const { metafile: graph, warnings } = yield* compile({ ...optionsOf(entries), logOverride });
  const warned = new Set<string>();
  for (const { id, location } of warnings) {
    if (!warningIds.has(id)) continue;
    // Any entry could be the one that a warning without a place is about.
    if (location === null || graph.inputs[location.file] === undefined) return known;
    warned.add(location.file);
  }

  const unsettled: Array<Open> = [];
  for (const entry of entries) {
    const keys = reachedFrom(graph, wrapperOf(entry));
    // Only a run of its own has the source map that tells whether the entry keeps the warned code.
    if ([...warned].some((key) => keys.has(key))) continue;
    const metafile = cut(path, graph, base, entry, keys);
    const found = yield* Effect.option(emission({ metafile, warnings: [] }));
    if (Option.isNone(found)) continue;
    known.set(entry.given, { metafile, answer: undefined });
    const absolute = (key: string) => path.resolve(entry.directory, key);
    const { files, open } = survey(metafile, found.value.emitted, absolute);
    if (open.size === 0) continue;
    unsettled.push({
      entry,
      metafile,
      root: absolute(found.value.entry),
      reached: new Set(files.keys()),
      open: new Set(open.keys()),
    });
  }

  for (const { members, open } of grouped(unsettled)) {
    if (members.length < 2) continue;
    const some = members.map(({ entry }) => entry);
    const answers: Option.Option<ReadonlyArray<Answer>> = yield* Effect.option(
      probeTogether(
        graph,
        compiler,
        optionsOf(some),
        open,
        new Map(
          members.map(({ entry: { id, specifier }, root }) => [id, { file: root, specifier }]),
        ),
        some.map((entry) => outputOf(entry, "js")),
        resolutions,
      ),
    );
    if (Option.isNone(answers)) continue;
    for (const [index, { entry, metafile }] of members.entries()) {
      known.set(entry.given, { metafile, answer: answers.value[index] });
    }
  }
  return known;
});

/**
 * Work out many entries in few compiler runs, on a checkout that does not change meanwhile. The result answers for one
 * entry what `versioned` answers for it alone, an entry that was not given included.
 */
export const batch = Effect.fnUntraced(function* (entries: ReadonlyArray<string>, target: string) {
  // The entries share most of their imports. Each still checks a resolution against its own graph.
  const resolutions: Resolutions = new Map();
  const known = yield* share([...new Set(entries)], target, resolutions).pipe(
    Effect.orElseSucceed((): ReadonlyMap<string, Known> => new Map()),
  );
  return (entry: string) => {
    const alone = versioned({ entry, target }, resolutions);
    const found = known.get(entry);
    return found === undefined
      ? alone
      : versioned({ entry, target }, resolutions, found).pipe(Effect.catch(() => alone));
  };
});
export type Look = Effect.Success<ReturnType<typeof batch>>;

/** The programs a pack holds, up to the first file its reader refuses. The real read reports that refusal. */
export const entriesIn = Effect.fnUntraced(function* (source: URL) {
  const entries: Array<string> = [];
  const note = (entry: string) =>
    Effect.sync(() => {
      entries.push(entry);
      return { inputs: new Map<string, string>() };
    });
  yield* Effect.ignore(readFiles(source, note));
  return entries;
});
