import { Effect, Redacted, Result } from "effect";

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

const same = (a: Info | undefined, b: Pick<Info, "dev" | "ino">) =>
  a?.dev === b.dev && a.ino === b.ino;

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
  for (let attempt = 0; generating && info?.nlink === 2n; attempt++) {
    if (!privateObject(files, { ...info, nlink: 1n }, "file") || !(yield* files.disk.wait(attempt)))
      break;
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

// A changed observation is distinct from an I/O failure. Always close the first
// handle before considering a replacement, and propagate any failure to close.
const observe = (files: Folder, path: string, before: Info) =>
  Effect.acquireUseRelease(
    files.disk.open(path, false),
    (file) =>
      Effect.gen(function* () {
        if (!file) return yield* refused(files.disk.system, "file changed");
        const opened = yield* file.stat;
        if (
          !same(opened, before) ||
          !privateObject(files, opened, "file") ||
          !same(yield* target(files, path), opened)
        )
          return undefined;
        const text = yield* file.read;
        const after = yield* file.stat;
        if (version(after) !== version(opened) || !privateObject(files, after, "file"))
          return undefined;
        return { files, path, text, version: version(opened) };
      }),
    (file) => (file ? file.close : Effect.void),
  );

export const load = Effect.fnUntraced(function* (leaf: string, create = false) {
  const files = yield* folder(yield* Files, create);
  if (!files) return undefined;
  const path = files.directory + "/" + leaf;
  const before = yield* target(files, path, create);
  if (!before) return { files, path, version: undefined, text: undefined };
  const snapshot = yield* observe(files, path, before);
  if (snapshot) return snapshot;

  // A competing generate can rename its complete file over an empty one during
  // the read. Reopen a different inode once, solely to recognize a taken name.
  // Never authorize a write from a stale observation or retry an I/O error.
  if (create) {
    const replacement = yield* target(files, path);
    if (replacement && !same(replacement, before)) {
      const fresh = yield* observe(files, path, replacement);
      if (fresh && Redacted.value(fresh.text)) return fresh;
    }
  }
  return yield* refused(files.disk.system, "file changed");
});

type Snapshot = NonNullable<Effect.Success<ReturnType<typeof load>>>;

// Only a competing writer may already hold the lock. No caller takes over a stranded
// lock. A private, random temporary name must be unused on the first attempt.
const reserve = Effect.fnUntraced(function* (files: Folder, path: string, lock: boolean) {
  const { disk } = files;
  for (let attempt = 0; ; attempt++) {
    yield* check(files);
    const file = yield* disk.open(path, true);
    if (file) return file;
    if (!lock) return yield* refused(disk.system, "cannot reserve private file");
    yield* target(files, path);
    if (!(yield* disk.wait(attempt))) return yield* refused(disk.system, "writer lock is busy");
  }
});

// A private sibling stays ours only as long as that name still points at the file we created.
// Keep the name in the publication scope. The descriptor closes before publication and
// its close failure, just like a failed write, remains a typed StoreFailed.
const stage = Effect.fnUntraced(function* (
  files: Folder,
  path: string,
  text?: Redacted.Redacted<string>,
) {
  const { disk } = files;
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.acquireUseRelease(
      reserve(files, path, text === undefined),
      (handle) =>
        Effect.gen(function* () {
          // A failed metadata call still leaves an exclusively created file. Recover
          // just its identity from the open descriptor, never from the path alone.
          const metadata = yield* Effect.result(handle.stat);
          const created = Result.isSuccess(metadata) ? metadata.success : yield* handle.identity;
          yield* Effect.addFinalizer(() =>
            Effect.gen(function* () {
              yield* check(files);
              if (same(yield* disk.stat(path), created)) yield* disk.unlink(path);
            }).pipe(
              Effect.ignore({ log: "Warn", message: "Could not remove a private temporary file." }),
            ),
          );
          if (Result.isFailure(metadata)) return yield* metadata.failure;
          if (
            !privateObject(files, metadata.success, "file") ||
            !same(yield* target(files, path), created)
          )
            return yield* refused(disk.system, "cannot reserve private file");
          if (text) yield* restore(handle.write(text).pipe(Effect.andThen(handle.sync)));
          return yield* handle.stat;
        }),
      (handle) => handle.close,
    ),
  );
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
