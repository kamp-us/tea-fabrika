// `pnpm lint:reach`: every workspace package is reached, so a part nothing uses cannot stay in the
// repo (the repo is kept clean by code checks, never by discipline). A package is reached when a reached package names
// it as a dependency. A start is a package nothing may depend on by its role: an app,
// this lint package, CI's own package, the skills' and the scripts' folders. Today's version only: next/ is left out
// while it grows. The root package.json names no workspace package (monorepo M3): each tool names what it uses, so a
// new package edits no root file but the lockfile, and a change to one package never reads as a root change.
//
//   node oxlint-plugins/workspace-reach.ts            # this repo
//   node oxlint-plugins/workspace-reach.ts <folder>   # another git tree, as the test does
//
// Exit 0 when every package is reached, 1 on a package nothing reaches or one the root names, 2 when it could not read.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Array as Arr, pipe, Predicate, Record as Rec, Result } from "effect";
import { parse } from "yaml";

/** Folders whose packages are starts: nothing depends on an app or a tool. */
// kalfa packages are built ahead of their users, as next/ is.
const STARTS = ["apps/*", "oxlint-plugins", ".github/ci", ".agents", "scripts", "kalfa/*"];

/** The workspace packages the root may still name, each with why. Only these, by name. */
const ROOT_MAY_NAME: Readonly<Record<string, string>> = {
  "@kampus/vitest": "vitest.shards.ts needs it until M8 (#2504)",
};

/** next/ is left out while it grows: Tier 1 builds a piece before its app names it. */
const LEFT_OUT = /^next\//;

const FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

const isMap = (value: unknown): value is Record<string, unknown> => Predicate.isObject(value);

/** A pnpm-workspace.yaml glob as a test on a folder: `*` is one path part, as pnpm reads it here. */
const matcher = (glob: string): RegExp =>
  new RegExp(
    `^${glob
      .replace(/\/$/, "")
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, "[^/]+")}$`,
  );

const root = process.argv[2] ?? join(import.meta.dirname, "..");

type Manifest = { readonly name: string | null; readonly deps: readonly string[] };

const read = (file: string): Manifest => {
  const manifest: unknown = JSON.parse(readFileSync(join(root, file), "utf8"));

  if (!isMap(manifest)) {
    throw new Error(`${file}: not an object`);
  }

  const deps = Arr.flatMap(FIELDS, (field) => {
    const map = manifest[field];

    return isMap(map) ? Rec.keys(map) : [];
  });

  return { name: Predicate.isString(manifest["name"]) ? manifest["name"] : null, deps };
};

const tracked = spawnSync("git", ["ls-files", "-z", "--", "package.json", "**/package.json"], {
  cwd: root,
  encoding: "utf8",
  maxBuffer: 2 ** 30,
});

const fail = (why: string): never => {
  console.error(`workspace-reach: ${why}`);
  process.exit(2);
};

if (tracked.status !== 0) {
  fail(`git could not list files.\n${tracked.stderr}`);
}

const run = (): {
  readonly unreached: readonly string[];
  readonly named: readonly string[];
  readonly total: number;
} => {
  const workspace: unknown = parse(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"));
  const globs = isMap(workspace) && Arr.isArray(workspace["packages"]) ? workspace["packages"] : [];

  const members = pipe(
    globs,
    Arr.filter((g): g is string => Predicate.isString(g)),
    Arr.map(matcher),
  );

  const starts = Arr.map(STARTS, matcher);

  // Every member of the workspace, next/ included: the root may name none of them.
  const all = pipe(
    tracked.stdout.split("\0"),
    Arr.filter((file) => file !== "" && file !== "package.json"),
    Arr.map((file) => dirname(file)),
    Arr.filter((folder) => Arr.some(members, (m) => m.test(folder))),
  );

  const memberNames = new Set(
    Arr.flatMap(all, (folder) => {
      const name = read(join(folder, "package.json")).name;

      return name === null ? [] : [name];
    }),
  );

  // The members the reach check judges: next/ is left out while it grows.
  const folders = Arr.filter(all, (folder) => !LEFT_OUT.test(folder));

  const byName = new Map<string, { readonly folder: string; readonly manifest: Manifest }>();

  for (const folder of folders) {
    const manifest = read(join(folder, "package.json"));

    if (manifest.name !== null) {
      byName.set(manifest.name, { folder, manifest });
    }
  }

  const reached = new Set<string>();

  const named = Arr.filter(
    read("package.json").deps,
    (name) => memberNames.has(name) && !Object.hasOwn(ROOT_MAY_NAME, name),
  ).toSorted();

  const queue = [
    ...pipe(
      [...byName.values()],
      Arr.filter(({ folder }) => Arr.some(starts, (s) => s.test(folder))),
      Arr.flatMap(({ manifest }) => (manifest.name === null ? [] : [manifest.name])),
    ),
  ];

  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    const found = byName.get(name);

    if (found === undefined || reached.has(name)) {
      continue;
    }

    reached.add(name);
    queue.push(...found.manifest.deps);
  }

  const unreached = pipe(
    [...byName.entries()],
    Arr.filter(([name]) => !reached.has(name)),
    Arr.map(([name, { folder }]) => `${folder} (${name})`),
  ).sort();

  return { unreached, named, total: byName.size };
};

const result: ReturnType<typeof run> = Result.match(Result.try(run), {
  onSuccess: (ran) => ran,
  onFailure: (error) => fail(`could not read: ${String(error)}`),
});

for (const name of result.named) {
  console.error(
    `package.json names ${name}, a workspace package: name it in the package that uses it, never at the root (monorepo M3)`,
  );
}

if (result.unreached.length > 0) {
  for (const line of result.unreached) {
    console.error(`${line}: no app, tool or root reaches it`);
  }

  console.error(
    `workspace-reach: ${result.unreached.length} unreached. Delete the package, or name it as a dependency where it is used (the repo is kept clean by code checks, never by discipline).`,
  );
  process.exit(1);
}

if (result.named.length > 0) {
  console.error(`workspace-reach: the root names ${result.named.length} workspace packages.`);
  process.exit(1);
}

console.log(`workspace-reach: ${result.total} packages, every one reached`);
