import { constants, type BigIntStats } from "node:fs";
import { access, lstat, realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

import { HumanId, ProjectId } from "@kalfa/identity";
import { Effect, Predicate, Schema } from "effect";

import { NoSession } from "../values.ts";

const Folder = Schema.Struct({
  path: Schema.NonEmptyString,
  device: Schema.NonEmptyString,
  inode: Schema.NonEmptyString,
});
export type Folder = typeof Folder.Type;
export const Place = Schema.Struct({
  project: ProjectId,
  owner: HumanId,
  harness: Schema.NonEmptyString,
  uid: Schema.Natural.check(Schema.isGreaterThan(0)),
  setup: Schema.NonEmptyString,
  folder: Folder,
  objects: Folder,
  home: Folder,
});
export type Place = typeof Place.Type;
export const Storage = Schema.Struct({ service: Folder, book: Folder });
export type Storage = typeof Storage.Type;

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
  ) => Promise<Pick<BigIntStats, "dev" | "ino" | "uid" | "mode" | "isDirectory">>;
  realpath: (path: string) => Promise<string>;
  access: (path: string, mode: number) => Promise<void>;
}
const node: Disk = {
  uid: () => process.getuid?.(),
  euid: () => process.geteuid?.(),
  stat: (p) => lstat(p, { bigint: true }),
  realpath,
  access,
};
const refused = () => new NoSession();
const directory = async (disk: Disk, path: string, uid: number) => {
  if (!isAbsolute(path) || resolve(path) !== path || (await disk.realpath(path)) !== path) return;
  const s = await disk.stat(path);
  if (!s.isDirectory() || s.uid !== BigInt(uid) || (s.mode & 0o777n) !== 0o700n) return;
  return { path, device: String(s.dev), inode: String(s.ino) };
};
export const locations = (p: Place) => [p.folder, p.objects, p.home];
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
const check = async (disk: Disk, p: Place, excluded: readonly Folder[]) => {
  const work = locations(p);
  if (!distinct([...work, ...excluded]) || !excluded.length || !(await verify(disk, work, p.uid)))
    return false;
  // Only a standalone checkout with its own Git directory is supported.
  const git = p.folder.path + "/.git";
  const before = await directory(disk, git, p.uid);
  if (!before || p.objects.path !== git + "/objects" || !distinct([before, ...work, ...excluded]))
    return false;
  for (const f of excluded)
    for (const mode of [constants.R_OK, constants.X_OK, constants.W_OK])
      if (!(await fails(disk.access(f.path, mode), "EACCES"))) return false;
  for (const path of [
    git + "/commondir",
    git + "/objects/info/alternates",
    git + "/objects/info/http-alternates",
  ])
    if (!(await fails(disk.stat(path), "ENOENT"))) return false;
  const after = await directory(disk, git, p.uid);
  return !!after && same(before, after) && verify(disk, work, p.uid);
};

export const inspectWith = Effect.fnUntraced(function* (
  disk: Disk,
  config: Configuration,
  excluded: readonly Folder[],
) {
  const { place, login, clean, inherited } = config;
  if (
    !Schema.is(Place)(place) ||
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
export const inspect = (config: Configuration, excluded: readonly Folder[]) =>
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
