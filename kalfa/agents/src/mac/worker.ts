import { constants, type BigIntStats } from "node:fs";
import { access, lstat, realpath, open, readdir } from "node:fs/promises";
import { isAbsolute, relative, resolve, dirname } from "node:path";

import { HumanId, ProjectId } from "@kalfa/identity";
import { Effect, Equal, Predicate, Schema } from "effect";

import { NoSession } from "../values.ts";

const Folder = Schema.Struct({
  path: Schema.NonEmptyString,
  device: Schema.NonEmptyString,
  inode: Schema.NonEmptyString,
});
export type Folder = typeof Folder.Type;
const Directories = Schema.Struct({ folder: Folder, objects: Folder, home: Folder });
export const Place = Schema.Struct({
  project: ProjectId,
  owner: HumanId,
  harness: Schema.NonEmptyString,
  uid: Schema.Natural.check(Schema.isGreaterThan(0)),
  setup: Schema.NonEmptyString,
  ...Directories.fields,
});
export type Place = typeof Place.Type;
export const Storage = Schema.Struct({ service: Folder, book: Folder });
export type Storage = typeof Storage.Type;
const Excluded = Schema.Struct({ ...Storage.fields, workers: Schema.Array(Directories) });
export type Excluded = typeof Excluded.Type;

/** Read these from the worker's actual adapter configuration. setup identifies
 * that exact launch policy and login. home includes automatic memory. Report
 * any inherited goal, memory, tools, hooks, approvals, Git overrides or payer. */
export interface Configuration {
  readonly place: Place;
  readonly login: HumanId | null;
  readonly clean: boolean;
  readonly inherited: readonly string[];
}
export interface Disk {
  uid: () => number | undefined;
  euid: () => number | undefined;
  stat: (
    path: string,
  ) => Promise<Pick<BigIntStats, "dev" | "ino" | "uid" | "mode" | "isDirectory" | "isFile">>;
  read: (path: string) => Promise<string>;
  list: (path: string) => Promise<string[]>;
  realpath: (path: string) => Promise<string>;
  access: (path: string, mode: number) => Promise<void>;
}
const node: Disk = {
  uid: () => process.getuid?.(),
  euid: () => process.geteuid?.(),
  stat: (p) => lstat(p, { bigint: true }),
  realpath,
  access,
  list: (path) => readdir(path),
  read: async (path) => {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stats = await file.stat();
      if (!stats.isFile() || stats.size > 65536) throw refused();
      return await file.readFile("utf8");
    } finally {
      await file.close();
    }
  },
};
const refused = () => new NoSession();
const directory = async (disk: Disk, path: string, uid: number, nested = false) => {
  if (!isAbsolute(path) || resolve(path) !== path || (await disk.realpath(path)) !== path) return;
  const s = await disk.stat(path);
  if (
    !s.isDirectory() ||
    s.uid !== BigInt(uid) ||
    (nested ? (s.mode & 0o022n) !== 0n : (s.mode & 0o777n) !== 0o700n)
  )
    return;
  return { path, device: String(s.dev), inode: String(s.ino) };
};
export const locations = (p: typeof Directories.Type) => [p.folder, p.objects, p.home];
export const distinct = (roots: readonly Folder[]) =>
  new Set(roots.map((f) => f.path)).size === roots.length &&
  new Set(roots.map((f) => JSON.stringify([f.device, f.inode]))).size === roots.length;
const same = Schema.toEquivalence(Folder);
const verify = async (disk: Disk, roots: readonly Folder[], uid: number) => {
  if (!uid || disk.uid() !== uid || disk.euid() !== uid) return false;
  for (const root of roots) {
    const measured = await directory(disk, root.path, uid);
    if (!measured || !same(root, measured)) return false;
  }
  return true;
};

// The owning account establishes existence. ENOENT, EIO and every other
// inconclusive probe fail closed, even if the other two access checks failed.
const fails = (probe: Promise<unknown>, code: string) =>
  probe.then(
    () => false,
    (e: unknown) => Predicate.hasProperty(e, "code") && e.code === code,
  );
const metadata = async (disk: Disk, path: string, uid: number) => {
  const s = await disk.stat(path);
  if (
    !s.isFile() ||
    s.uid !== BigInt(uid) ||
    (s.mode & 0o022n) !== 0n ||
    (await disk.realpath(path)) !== path
  )
    throw refused();
  const text = await disk.read(path);
  const saved = await disk.stat(path);
  if (saved.dev !== s.dev || saved.ino !== s.ino || saved.mode !== s.mode || saved.uid !== s.uid)
    throw refused();
  return text;
};

// Recognize the ordinary prepared bare config. Includes, overrides and
// continuations would require Git to resolve another source of authority.
const bareConfig = (text: string) => {
  let core = false;
  let found = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim().toLowerCase();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    if (line.endsWith("\\")) return false;
    if (line.startsWith("[")) {
      if (!line.endsWith("]") || /^\[\s*include/u.test(line)) return false;
      core = line === "[core]";
    } else if (core && /^bare\b/u.test(line)) {
      if (found || !/^bare\s*=\s*true$/u.test(line)) return false;
      found = true;
    } else if (/^worktree\b/u.test(line)) return false;
  }
  return found;
};
// Git writes absolute links or direct relative links. Reject a detour
// through a symlink that lexical normalization would silently discard.
const pointsTo = (base: string, text: string, target: string) => {
  const path = text.replace(/\r?\n$/u, "");
  return path === target || path === relative(base, target);
};
const repository = async (disk: Disk, p: Place) => {
  const { uid } = p;
  const checkout = p.folder.path + "/.git";
  const common = dirname(p.objects.path);
  if (p.objects.path !== common + "/objects") return;
  const root = await directory(disk, common, uid);
  if (!root || !(await fails(disk.stat(common + "/commondir"), "ENOENT"))) return;
  for (const name of ["alternates", "http-alternates"])
    if (!(await fails(disk.stat(p.objects.path + "/info/" + name), "ENOENT"))) return;
  if (common === checkout) return [root];

  // Use the registered object store to locate metadata. Never follow a
  // checkout pointer into an arbitrary directory chosen by the draft.
  const trees = await directory(disk, common + "/worktrees", uid, true);
  if (!trees) return;
  const names = await disk.list(trees.path);
  if (names.length !== 1) return;
  const admin = await directory(disk, trees.path + "/" + names[0], uid, true);
  if (!admin) return;
  const link = await metadata(disk, checkout, uid);
  const back = await metadata(disk, admin.path + "/gitdir", uid);
  const shared = await metadata(disk, admin.path + "/commondir", uid);
  const config = await metadata(disk, common + "/config", uid);
  if (
    !link.startsWith("gitdir: ") ||
    !pointsTo(p.folder.path, link.slice(8), admin.path) ||
    !pointsTo(admin.path, back, checkout) ||
    !pointsTo(admin.path, shared, common) ||
    !bareConfig(config) ||
    !(await fails(disk.stat(admin.path + "/config.worktree"), "ENOENT"))
  )
    return;
  return [root, trees, admin];
};

const check = async (disk: Disk, p: Place, { service, book, workers }: Excluded) => {
  const excluded = [service, book, ...workers.flatMap(locations)];
  const work = locations(p);
  if (!distinct([...work, ...excluded]) || !(await verify(disk, work, p.uid))) return false;
  const before = await repository(disk, p);
  if (!before || !distinct([...before, ...work, ...excluded])) return false;
  const paths = new Set(excluded.map((f) => f.path));
  // A linked worktree's refs and administration are outside the checkout.
  for (const { objects } of workers) paths.add(dirname(objects.path));
  for (const path of paths)
    for (const mode of [constants.R_OK, constants.X_OK, constants.W_OK])
      if (!(await fails(disk.access(path, mode), "EACCES"))) return false;
  return Equal.equals(before, await repository(disk, p)) && verify(disk, work, p.uid);
};

export const inspectWith = Effect.fnUntraced(function* (
  disk: Disk,
  config: Configuration,
  excluded: Excluded,
) {
  const { place, login, clean, inherited } = config;
  if (
    !Schema.is(Place)(place) ||
    !Schema.is(Excluded)(excluded) ||
    login !== place.owner ||
    !Array.isArray(inherited) ||
    inherited.length ||
    typeof clean !== "boolean" ||
    !(yield* Effect.tryPromise({ try: () => check(disk, place, excluded), catch: refused }))
  )
    return yield* refused();
  return { place, clean };
}, Effect.withTracerEnabled(false));

/** Run inside the prepared worker account, alongside its harness. */
export const inspect = (config: Configuration, excluded: Excluded) =>
  inspectWith(node, config, excluded);

/** Run on the service account. Both roots are private directories. */
export const storage = Effect.fnUntraced(function* (roots: Storage) {
  const paths = [roots.service, roots.book];
  const uid = node.uid();
  if (
    !uid ||
    !Schema.is(Storage)(roots) ||
    !distinct(paths) ||
    !(yield* Effect.tryPromise({ try: () => verify(node, paths, uid), catch: refused }))
  )
    return yield* refused();
  return roots;
}, Effect.withTracerEnabled(false));
