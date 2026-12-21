import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { Schema } from "effect";

const source = import.meta.dirname;
const root = dirname(source);
const workspace = dirname(dirname(root));
const dependencies = Schema.optional(Schema.Record(Schema.String, Schema.Unknown));
const manifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      dependencies,
      peerDependencies: dependencies,
      optionalDependencies: dependencies,
    }),
  ),
);

function* ancestors(start: string) {
  for (let dir = start; ; dir = dirname(dir)) {
    yield dir;
    if (dirname(dir) === dir) break;
  }
}

// Before the first compiler pass there is no inventory. Cover the installed production
// packages and verify below that this actually covered every file the compiler read.
function coldFiles() {
  const files = new Set<string>();
  const packages = new Set([root]);
  function scan(dir: string) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, item.name);
      if (item.name.startsWith(".") || item.name === "node_modules") continue;
      if (item.isDirectory()) scan(file);
      if (
        item.isFile() &&
        /\.(?:[cm]?[jt]sx?|json)$/.test(item.name) &&
        !/\.(?:test|test-support|d)\.ts$/.test(item.name)
      )
        files.add(file);
    }
  }
  for (const pkg of packages) {
    const file = join(pkg, "package.json");
    files.add(file);
    const info = manifest(readFileSync(file, "utf8"));
    for (const name of Object.keys({
      ...info.dependencies,
      ...info.peerDependencies,
      ...info.optionalDependencies,
    })) {
      for (const dir of ancestors(pkg)) {
        const candidate = join(dir, "node_modules", name);
        if (!existsSync(join(candidate, "package.json"))) continue;
        packages.add(realpathSync(candidate));
        break;
      }
    }
    if (pkg.includes("/node_modules/")) scan(pkg);
    else if (existsSync(join(pkg, "src"))) scan(join(pkg, "src"));
  }
  return files;
}

const tools = [
  join(workspace, "pnpm-lock.yaml"),
  join(workspace, "pnpm-workspace.yaml"),
  join(root, "node_modules/esbuild/package.json"),
  join(root, "node_modules/esbuild/lib/main.js"),
  ...readdirSync(source)
    .filter((name) => /^(?:build(?:-\w+)?|Installed|version|BuildError)\.ts$/.test(name))
    .map((name) => join(source, name)),
];

// This is a local proof only. Neither checkout paths nor extra lookups enter a program version.
export function snapshot(files?: readonly string[], required: readonly string[] = []) {
  const inputs = files ? new Set(files) : coldFiles();
  if (required.some((file) => !inputs.has(file)))
    throw new Error("Build input outside source snapshot");
  const hash = createHash("sha256");
  const directories = new Set<string>();
  const lookups = new Set<string>();
  for (const file of [...inputs, ...tools]) {
    const bytes = readFileSync(file);
    hash.update(JSON.stringify([file, realpathSync.native(file), bytes.length])).update(bytes);
    const parent = dirname(file);
    directories.add(parent);
    for (const dir of ancestors(parent)) {
      if (lookups.has(dir)) break;
      lookups.add(dir);
    }
  }
  const checked = new Set<string>();
  const members = (dir: string, modules = false) => {
    const key = JSON.stringify([dir, modules]);
    if (checked.has(key)) return;
    checked.add(key);
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const item of entries) {
      if (item.name.startsWith(".") || (item.name === "dist" && !dir.includes("/node_modules/")))
        continue;
      const path = join(dir, item.name);
      const target = item.isSymbolicLink() ? realpathSync.native(path) : undefined;
      hash.update(JSON.stringify([path, item.isDirectory(), target]));
      if (!modules || !(item.isDirectory() || (target && statSync(target).isDirectory()))) continue;
      const folder = target ?? path;
      if (item.name.startsWith("@")) members(folder, true);
      else {
        // An empty package can gain an entry without changing node_modules or its link.
        members(folder);
        const candidate = join(folder, "package.json");
        if (existsSync(candidate)) hash.update(readFileSync(candidate));
      }
    }
  };
  for (const dir of directories) members(dir);
  for (const dir of lookups) {
    const file = join(dir, "package.json");
    if (existsSync(file)) hash.update(JSON.stringify([file, readFileSync(file, "utf8")]));
    const modules = join(dir, "node_modules");
    if (existsSync(modules)) members(modules, true);
  }
  return hash.digest("hex");
}
