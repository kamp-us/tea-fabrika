import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

import { Schema } from "effect";

const names = Schema.optional(Schema.Record(Schema.String, Schema.Unknown));
const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.NonEmptyString,
      dependencies: names,
      peerDependencies: names,
      optionalDependencies: names,
    }),
  ),
);
const info = (dir: string) => decode(readFileSync(join(dir, "package.json"), "utf8"));
const hash = (dir: string, files: readonly string[]) => {
  const digest = createHash("sha256");
  for (const file of ["package.json", ...files]) {
    const data = readFileSync(join(dir, file));
    digest.update(JSON.stringify([file, data.length])).update(data);
  }
  return digest.digest("hex");
};
type Proof = Readonly<Record<string, { files: readonly string[]; hash: string }>>;

// Package paths are local to each installation. Carry only package names, relative
// filenames and content digests. A second copy of a shared package is ambiguous.
export function externalInputs(root: string, files: readonly string[]): Proof {
  const groups = new Map<string, string[]>();
  for (const file of files) {
    const dir = dirname(findPackageJSON(pathToFileURL(file))!);
    if (dir === root) continue;
    const group = groups.get(dir) ?? [];
    group.push(relative(dir, file));
    groups.set(dir, group);
  }
  const proof = Object.fromEntries(
    Array.from(groups, ([dir, files]) => [info(dir).name, { files, hash: hash(dir, files) }]),
  );
  if (Object.keys(proof).length !== groups.size) throw new Error("Ambiguous external dependency");
  return proof;
}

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
// Include those directories and each package manifest. The package root itself
// also contains mutable build outputs and caches.
export function unchanged(files: readonly string[]) {
  const paths = new Set(files);
  for (const file of files) {
    for (let dir = dirname(file); !paths.has(dir); dir = dirname(dir)) {
      const manifest = join(dir, "package.json");
      if (existsSync(manifest)) {
        paths.add(manifest);
        break;
      }
      if (dir === dirname(dir)) return false;
      paths.add(dir);
    }
  }
  return [...paths].every(predatesHost);
}

export function matches(
  root: string,
  proof: Proof,
  entry = join(root, "index.js"),
  mode: "content" | "loaded" = "content",
) {
  const packages = new Map([[root, [entry]]]);
  const checked = new Map<string, string>();
  for (const [dir, origins] of packages) {
    const data = info(dir);
    for (const name of Object.keys({
      ...data.dependencies,
      ...data.peerDependencies,
      ...data.optionalDependencies,
    })) {
      if (!Object.hasOwn(proof, name)) continue;
      for (const origin of origins) {
        const target = dirname(realpathSync(findPackageJSON(name, origin)!));
        const previous = checked.get(name);
        if (previous === target) continue;
        if (previous) return false;
        const expected = proof[name]!;
        if (hash(target, expected.files) !== expected.hash) return false;
        const paths = expected.files.map((file) => join(target, file));
        if (mode === "loaded" && !unchanged(paths)) return false;
        checked.set(name, target);
        // A source subdirectory can have its own node_modules. Resolve beside each
        // importer, including when the enclosing package is itself a symlink.
        packages.set(target, [...new Map(paths.map((path) => [dirname(path), path])).values()]);
      }
    }
  }
  return checked.size === Object.keys(proof).length;
}
