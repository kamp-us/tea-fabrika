import { statSync } from "node:fs";
import { findPackageJSON } from "node:module";

import { Effect, FileSystem, Path } from "effect";

import {
  checksum,
  dependencies,
  hash,
  input,
  manifest,
  parallel,
  services,
} from "./build-proof.ts";

type Proof = Readonly<Record<string, { files: readonly string[]; hash: string }>>;

const metadata = Effect.fnUntraced(function* (dir: string) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const data = yield* fs
    .readFileString(path.join(dir, "package.json"))
    .pipe(Effect.flatMap(manifest), Effect.mapError(input));
  if (!data.name) return yield* input(new Error("Unnamed package"));
  return { name: data.name, dependencies: dependencies(data) };
});

const digest = Effect.fnUntraced(function* (dir: string, files: readonly string[]) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const rows = yield* Effect.forEach(
    ["package.json", ...files],
    Effect.fnUntraced(function* (file) {
      const bytes = yield* fs.readFile(path.join(dir, file)).pipe(Effect.mapError(input));
      return [file, bytes.length, yield* hash(bytes)];
    }),
    parallel,
  );
  return yield* checksum(rows);
});

// Only Node knows how a package name resolves beside each importer.
const locate = (specifier: string | URL, origin?: string) =>
  Effect.try({
    try: () => findPackageJSON(specifier, origin),
    catch: input,
  }).pipe(
    Effect.flatMap((file) =>
      file === undefined ? Effect.fail(input(new Error("Missing package"))) : Effect.succeed(file),
    ),
  );

// Keep checkout paths out of the portable proof. A second copy is ambiguous.
export const externalInputs = Effect.fnUntraced(function* (root: string, files: readonly string[]) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const physicalRoot = yield* fs.realPath(root).pipe(Effect.mapError(input));
  const groups = new Map<string, Set<string>>();
  for (const file of files) {
    const physicalFile = yield* fs.realPath(file).pipe(Effect.mapError(input));
    const url = yield* path.toFileUrl(physicalFile).pipe(Effect.mapError(input));
    const dir = path.dirname(yield* locate(url));
    if (dir === physicalRoot) continue;
    const group = groups.get(dir) ?? new Set<string>();
    group.add(path.relative(dir, physicalFile));
    groups.set(dir, group);
  }
  const proof = new Map<string, Proof[string]>();
  for (const [dir, group] of groups) {
    const { name } = yield* metadata(dir);
    if (proof.has(name)) return yield* input(new Error("Ambiguous external dependency"));
    const files = [...group];
    proof.set(name, { files, hash: yield* digest(dir, files) });
  }
  return Object.fromEntries(proof);
});

// Node may have loaded an earlier revision before the OS was imported. Restoring
// the bytes (and mtime) cannot evict it. A change within this process is grounds
// for refusal only. Neither timestamps nor paths participate in a program version.
function predatesHost(file: string) {
  const stat = statSync(file, { bigint: true });
  // pnpm adds and removes hard links as other worktrees install. The store
  // keeps these files immutable but the link count alone updates ctime.
  const changed = stat.isFile() && stat.nlink > 1n ? stat.mtimeNs : stat.ctimeNs;
  const precision = changed % 1_000_000_000n === 0n ? 1000 : 1;
  return Number(changed) / 1_000_000 < Math.floor(performance.timeOrigin / precision) * precision;
}

// Renaming a whole source directory preserves the timestamps of its children.
// Check those directories too, up to each manifest. Roots contain mutable caches.
export const unchanged = Effect.fnUntraced(function* (files: readonly string[]) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = new Set(files);
  const roots = new Set<string>();
  for (const file of files) {
    for (
      let dir = path.dirname(file);
      !paths.has(dir) && !roots.has(dir);
      dir = path.dirname(dir)
    ) {
      const candidate = path.join(dir, "package.json");
      if (yield* fs.exists(candidate).pipe(Effect.mapError(input))) {
        roots.add(dir);
        paths.add(candidate);
        break;
      }
      if (dir === path.dirname(dir)) return false;
      paths.add(dir);
    }
  }
  // FileSystem dates lose the nanoseconds needed to compare with process start.
  return yield* Effect.try({ try: () => [...paths].every(predatesHost), catch: input });
});

export const matches = Effect.fnUntraced(function* (
  root: string,
  proof: Proof,
  entry?: string,
  mode: "content" | "loaded" = "content",
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const packages = new Map([[root, [entry ?? path.join(root, "index.js")]]]);
  const checked = new Map<string, string>();
  for (const [dir, origins] of packages) {
    const data = yield* metadata(dir);
    for (const name of data.dependencies) {
      if (!Object.hasOwn(proof, name)) continue;
      for (const origin of origins) {
        const file = yield* locate(name, origin);
        const target = path.dirname(yield* fs.realPath(file).pipe(Effect.mapError(input)));
        const previous = checked.get(name);
        if (previous === target) continue;
        if (previous) return false;
        const expected = proof[name]!;
        if ((yield* digest(target, expected.files)) !== expected.hash) return false;
        const paths = expected.files.map((file) => path.join(target, file));
        if (mode === "loaded" && !(yield* unchanged(paths))) return false;
        checked.set(name, target);
        // A dependency can have a nearer copy in a source subdirectory.
        packages.set(target, [
          ...new Map(paths.map((file) => [path.dirname(file), file])).values(),
        ]);
      }
    }
  }
  return checked.size === Object.keys(proof).length;
});

export function installedPackage<A>(entry: string, proof: Proof, versions: A) {
  const check = Effect.gen(function* () {
    const path = yield* Path.Path;
    const root = path.join(path.dirname(entry), "../..");
    if (!(yield* matches(root, proof, entry, "loaded")))
      return yield* input(new Error("Changed installed dependencies"));
    return Object.freeze(versions);
  });
  return Effect.runSync(Effect.cached(check.pipe(Effect.provide(services))));
}
