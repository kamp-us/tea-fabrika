import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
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

export function matches(root: string, proof: Proof, entry = join(root, "index.js")) {
  const packages = new Set([root]);
  const checked = new Map<string, string>();
  for (const dir of packages) {
    const data = info(dir);
    for (const name of Object.keys({
      ...data.dependencies,
      ...data.peerDependencies,
      ...data.optionalDependencies,
    })) {
      if (!Object.hasOwn(proof, name)) continue;
      const target = dirname(
        realpathSync(findPackageJSON(name, dir === root ? entry : join(dir, "package.json"))!),
      );
      const previous = checked.get(name);
      if (previous === target) continue;
      if (previous) return false;
      const expected = proof[name]!;
      if (hash(target, expected.files) !== expected.hash) return false;
      checked.set(name, target);
      packages.add(target);
    }
  }
  return checked.size === Object.keys(proof).length;
}
