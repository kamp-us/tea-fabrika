import { Effect, Redacted } from "effect";

import { StoreFailed } from "../../Errors.ts";
import * as Name from "../../Name.ts";
import { Files, type Info } from "./disk.ts";

type Folder = Files["Service"] & { readonly identity: Info };

export const refused = (system: NodeJS.Platform, cause: unknown) =>
  new StoreFailed({
    cause: Redacted.make(cause),
    hint:
      system === "win32"
        ? "Give only your Windows user access to this folder and file. Check inherited permissions."
        : system === "linux" || system === "darwin"
          ? "Use a folder you own with mode 700 and files you own with mode 600. Remove extra access grants."
          : "Owner-only access could not be verified on this system.",
  });

const same = (a: Info | undefined, b: Info) => a?.dev === b.dev && a.ino === b.ino;

const privateObject = (
  { disk }: Files["Service"],
  info: Info,
  kind: "file" | "directory" | "parent",
) => {
  if (
    typeof info.dev !== "bigint" ||
    typeof info.ino !== "bigint" ||
    info.ino === 0n ||
    info.kind !== (kind === "file" ? "file" : "directory")
  )
    return false;
  if (
    kind === "file" &&
    (info.nlink !== 1n || info.mtimeNs === undefined || info.ctimeNs === undefined)
  )
    return false;
  if (disk.system === "win32")
    return info.acl === "private" || (kind === "parent" && info.acl === "trusted");
  if (
    (disk.system !== "linux" && disk.system !== "darwin") ||
    info.acl !== "private" ||
    disk.uid === undefined
  )
    return false;
  if (kind === "parent") {
    // A root-owned sticky directory (e.g. /tmp) protects the next component from other users.
    return (
      (info.uid === disk.uid || info.uid === 0n) &&
      ((info.mode & 0o022n) === 0n || (info.uid === 0n && (info.mode & 0o1000n) !== 0n))
    );
  }
  return info.uid === disk.uid && (info.mode & 0o077n) === 0n;
};

const folder = Effect.fnUntraced(function* (files: Files["Service"], create: boolean) {
  const { disk, directory, parents } = files;
  const unsafe = () => refused(disk.system, "unsafe directory");
  if (!directory) return yield* unsafe();
  for (const parent of parents) {
    const info = yield* disk.stat(parent);
    if (!info || !privateObject(files, info, "parent")) return yield* unsafe();
  }
  let identity = yield* disk.stat(directory);
  if (!identity && create) {
    yield* disk.mkdir(directory);
    identity = yield* disk.stat(directory);
    if (!identity) return yield* unsafe();
  }
  if (!identity) return undefined;
  if (!privateObject(files, identity, "directory")) return yield* unsafe();
  return { ...files, identity };
});

const check = Effect.fnUntraced(function* (files: Folder) {
  const now = yield* files.disk.stat(files.directory);
  if (!now || !privateObject(files, now, "directory") || !same(now, files.identity))
    return yield* refused(files.disk.system, "directory changed");
});

const target = Effect.fnUntraced(function* (files: Folder, path: string, generating = false) {
  yield* check(files);
  let info = yield* files.disk.stat(path);
  // A competing generate links its complete file, then drops its staging name. Never
  // read a two-link file, but give the winner time to finish that scoped cleanup.
  for (let remaining = 8; generating && info?.nlink === 2n && remaining > 0; remaining--) {
    yield* Effect.yieldNow;
    yield* check(files);
    info = yield* files.disk.stat(path);
  }
  if (info && !privateObject(files, info, "file"))
    return yield* refused(files.disk.system, "unsafe file");
  return info;
});

const version = (info: Info) =>
  Name.Version.make(
    [info.dev, info.ino, info.ctimeNs, info.mtimeNs].map((n) => n?.toString(36)).join("-"),
  );

export const load = Effect.fnUntraced(function* (leaf: string, create = false) {
  const files = yield* folder(yield* Files, create);
  if (!files) return undefined;
  const { disk } = files;
  const path = files.directory + "/" + leaf;
  const before = yield* target(files, path, create);
  if (!before) return { files, path };
  const file = yield* Effect.acquireRelease(disk.open(path, false), (handle) =>
    handle ? handle.close.pipe(Effect.orDie) : Effect.void,
  );
  const changed = () => refused(disk.system, "file changed");
  if (!file) return yield* changed();
  const opened = yield* file.stat;
  if (
    !same(opened, before) ||
    !privateObject(files, opened, "file") ||
    !same(yield* target(files, path), opened)
  )
    return yield* changed();
  const text = yield* file.read;
  const after = yield* file.stat;
  if (version(after) !== version(opened) || !privateObject(files, after, "file"))
    return yield* changed();
  return { files, path, text, version: version(opened) };
}, Effect.scoped);

type Snapshot = NonNullable<Effect.Success<ReturnType<typeof load>>>;

// A private sibling stays ours only as long as that name still points at the file we created.
const stage = Effect.fnUntraced(function* (
  files: Folder,
  path: string,
  text?: Redacted.Redacted<string>,
) {
  const { disk } = files;
  yield* check(files);
  const fail = () => refused(disk.system, "cannot reserve private file");
  let closed = false;
  // Register cleanup before interruption can strand a writer lock. The body
  // that writes and syncs remains interruptible.
  const { handle, created } = yield* Effect.uninterruptible(
    Effect.gen(function* () {
      const handle = yield* Effect.acquireRelease(disk.open(path, true), (file) =>
        file && !closed ? file.close.pipe(Effect.orDie) : Effect.void,
      );
      if (!handle) return yield* fail();
      const created = yield* handle.stat;
      const cleanup = Effect.gen(function* () {
        yield* check(files);
        if (same(yield* disk.stat(path), created)) yield* disk.unlink(path);
      }).pipe(
        Effect.ignore({ log: "Warn", message: "Could not remove a private temporary file." }),
      );
      yield* Effect.addFinalizer(() => cleanup);
      return { handle, created };
    }),
  );
  if (!privateObject(files, created, "file") || !same(yield* target(files, path), created))
    return yield* fail();
  if (text) {
    yield* handle.write(text);
    yield* handle.sync;
  }
  const final = yield* handle.stat;
  yield* handle.close;
  closed = true;
  return final;
});

export const publish = Effect.fnUntraced(function* (
  snapshot: Snapshot,
  text: Redacted.Redacted<string>,
) {
  const { files, path } = snapshot;
  const { disk } = files;
  const temporary = disk.temporary(path);
  const staged = yield* stage(files, temporary, text);
  const replace = snapshot.version !== undefined;
  if (replace) {
    const lock = path + ".lock";
    const held = yield* stage(files, lock);
    if (!same(yield* target(files, lock), held))
      return yield* refused(disk.system, "writer lock changed");
  }
  const ready = yield* target(files, temporary);
  if (!ready || version(ready) !== version(staged))
    return yield* refused(disk.system, "staging file changed");
  const latest = yield* target(files, path, !replace);
  if (replace && (!latest || version(latest) !== snapshot.version)) return false;
  if (!replace && latest) return false;
  const published = yield* Effect.uninterruptible(disk.publish(temporary, path, replace));
  if (!published) yield* target(files, path, true);
  return published;
}, Effect.scoped);
