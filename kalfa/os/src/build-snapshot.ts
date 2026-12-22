import { Effect, FileSystem, Path, type PlatformError } from "effect";

import { checksum, dependencies, hash, input, manifest, parallel } from "./build-proof.ts";
import { immediate } from "./build-sync.ts";
import type { BuildError } from "./BuildError.ts";

type Read<A> = (file: string) => Effect.Effect<A, BuildError | PlatformError.PlatformError>;
interface Reader {
  readonly readFile: Read<Uint8Array>;
  readonly readFileString: Read<string>;
  readonly readDirectoryEntries: Read<readonly FileSystem.DirectoryEntry[]>;
  readonly realPath: Read<string>;
  readonly exists: Read<boolean>;
  readonly stat: Read<{ readonly type: string }>;
}

function* ancestors(path: Path.Path, start: string) {
  for (let dir = start; ; dir = path.dirname(dir)) {
    yield dir;
    if (path.dirname(dir) === dir) break;
  }
}

// Node's asynchronous and synchronous directory listings need not be ordered alike.
const listing = (fs: Reader, dir: string) =>
  Effect.map(fs.readDirectoryEntries(dir), (entries) =>
    entries.toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
  );

// Before the compiler reports an inventory, cover installed production packages.
const coldFiles = Effect.fnUntraced(function* (fs: Reader, path: Path.Path, root: string) {
  const files = new Set<string>();
  const packages = new Set([root]);
  const folders = new Set<string>();
  for (const pkg of packages) {
    const file = path.join(pkg, "package.json");
    files.add(file);
    const info = yield* manifest(yield* fs.readFileString(file));
    for (const name of dependencies(info)) {
      for (const dir of ancestors(path, pkg)) {
        const candidate = path.join(dir, "node_modules", name);
        if (!(yield* fs.exists(path.join(candidate, "package.json")))) continue;
        packages.add(yield* fs.realPath(candidate));
        break;
      }
    }
    if (pkg.includes("/node_modules/")) folders.add(pkg);
    else if (yield* fs.exists(path.join(pkg, "src"))) folders.add(path.join(pkg, "src"));
  }
  for (const dir of folders) {
    for (const { name, type } of yield* listing(fs, dir)) {
      if (name.startsWith(".") || name === "node_modules") continue;
      if (type === "Directory") folders.add(path.join(dir, name));
      if (
        type === "File" &&
        /\.(?:[cm]?[jt]sx?|json)$/.test(name) &&
        !/\.(?:test|test-support|d)\.ts$/.test(name)
      )
        files.add(path.join(dir, name));
    }
  }
  return files;
});

// Fold each level in listing order. A slow directory cannot change the proof.
const candidates = Effect.fnUntraced(function* (
  fs: Reader,
  path: Path.Path,
  directories: Set<string>,
  modules: Set<string>,
  manifests: Set<string>,
) {
  const real = new Map<string, string>();
  // Lookup only distinguishes directories and link targets. The two readers
  // can report an unrelated socket or device with different file types.
  const links: Array<[string, boolean, string | undefined]> = [];
  const seen = new Set<string>();
  const installed = yield* Effect.filter([...modules], (dir) => fs.exists(dir), parallel);
  let pending = installed.map((dir) => ({ dir, modules: true }));
  pending.push(...Array.from(directories, (dir) => ({ dir, modules: false })));
  const list = Effect.fnUntraced(function* ({ dir, modules }: (typeof pending)[number]) {
    const parent = directories.has(dir) ? yield* fs.realPath(dir) : undefined;
    const entries = yield* listing(fs, dir);
    const rows = [];
    for (const { name, type } of entries) {
      if (name.startsWith(".") || (name === "dist" && !dir.includes("/node_modules/"))) continue;
      const file = path.join(dir, name);
      const target = type === "SymbolicLink" ? yield* fs.realPath(file) : undefined;
      if (target) real.set(file, target);
      else if (parent && type === "File") real.set(file, path.join(parent, name));
      const folder =
        modules &&
        (type === "Directory" || (target && (yield* fs.stat(target)).type === "Directory"));
      rows.push({ file, name, type, target, folder });
    }
    return rows;
  });
  while (pending.length) {
    const batch = pending.filter((item) => {
      const key = JSON.stringify(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    pending = [];
    for (const rows of yield* Effect.forEach(batch, list, parallel)) {
      for (const { file, name, type, target, folder } of rows) {
        links.push([file, type === "Directory", target]);
        if (!folder) continue;
        // Even an empty package can gain an entry without changing the link.
        const dir = target ?? file;
        const scoped = name.startsWith("@");
        pending.push({ dir, modules: scoped });
        if (!scoped) manifests.add(path.join(dir, "package.json"));
      }
    }
  }
  return { real, links };
});

// Only this local proof includes checkout paths and extra lookup candidates.
const observe = Effect.fnUntraced(
  function* (
    fs: Reader,
    source: string,
    files?: readonly string[],
    required: readonly string[] = [],
  ) {
    const path = yield* Path.Path;
    const root = path.dirname(source);
    const workspace = path.dirname(path.dirname(root));
    const inputs = files ? new Set(files) : yield* coldFiles(fs, path, root);
    if (required.some((file) => !inputs.has(file)))
      return yield* input(new Error("Build input outside source snapshot"));
    const tools = [
      path.join(workspace, "pnpm-lock.yaml"),
      path.join(workspace, "pnpm-workspace.yaml"),
      path.join(root, "node_modules/esbuild/package.json"),
      path.join(root, "node_modules/esbuild/lib/main.js"),
      ...(yield* listing(fs, source))
        .filter(({ name }) => /^(?:build(?:-\w+)?|Installed|version|BuildError)\.ts$/.test(name))
        .map(({ name }) => path.join(source, name)),
    ];
    const directories = new Set<string>();
    const lookups = new Set<string>();
    const contents = new Set([...inputs, ...tools]);
    for (const file of contents) {
      const parent = path.dirname(file);
      directories.add(parent);
      for (const dir of ancestors(path, parent)) {
        if (lookups.has(dir)) break;
        lookups.add(dir);
      }
    }
    const modules = new Set<string>();
    const manifests = new Set<string>();
    for (const dir of lookups) {
      manifests.add(path.join(dir, "package.json"));
      modules.add(path.join(dir, "node_modules"));
    }
    const lookup = yield* candidates(fs, path, directories, modules, manifests);
    // Direct children share a resolved directory. A symlink has its own target.
    const inspect = Effect.fnUntraced(function* (file: string) {
      const bytes = yield* fs.readFile(file);
      const real = lookup.real.get(file) ?? (yield* fs.realPath(file));
      return [file, real, bytes.length, yield* hash(bytes)];
    });
    const rows = yield* Effect.forEach([...contents], inspect, parallel);
    const other = yield* Effect.filter(
      [...manifests].filter((file) => !contents.has(file)),
      (file) => fs.exists(file),
      parallel,
    );
    const metadata = yield* Effect.forEach(
      other,
      Effect.fnUntraced(function* (file) {
        return [file, yield* hash(yield* fs.readFile(file))];
      }),
      parallel,
    );
    return yield* checksum([rows, metadata, lookup.links]);
  },
  Effect.catchTags({
    PlatformError: (cause) => Effect.fail(input(cause)),
    SchemaError: (cause) => Effect.fail(input(cause)),
  }),
);

export const capture = (files?: readonly string[], source = import.meta.dirname) =>
  observe(immediate, source, files);
export const snapshot = (
  files?: readonly string[],
  required?: readonly string[],
  source = import.meta.dirname,
) => FileSystem.FileSystem.use((fs) => observe(fs, source, files, required));
