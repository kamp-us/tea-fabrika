// A descriptor keeps its inode when a different file takes the same path.
import { expect } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";

import { StoreFailed } from "./Errors.ts";
import * as FileStore from "./FileStore.ts";
import { type Disk, Files, type Info, type MakeKey } from "./internal/file/disk.ts";
import * as Name from "./Name.ts";
import { holder } from "./Secrets.test-support.ts";
import { standIn } from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";

export const name = Name.SecretName.make("identity/client");
export const read = (item = name) => holder(FileStore.store).read(item, item);
export const ports = () => {
  const { signs, generates } = FileStore.store;
  if (!signs || !generates) return expect.unreachable("file must sign and generate");
  return { ...signs, ...generates };
};

export const home = "/fixture/demo";
export const directory = home + "/keys";
export const pathOf = (item: typeof name) =>
  FileStore.filename(item).pipe(Effect.map((leaf) => directory + "/" + leaf));

interface Entry {
  info: Info;
  text: string;
}

export const model = (stand = standIn(), system: NodeJS.Platform = "linux") => {
  const entries = new Map<string, Entry>();
  const events: string[] = [];
  let serial = 0n;
  const put = (path: string, text = "", directory = false) => {
    serial++;
    const entry: Entry = {
      text,
      info: {
        kind: directory ? "directory" : "file",
        dev: 1n,
        ino: serial,
        ctimeNs: serial,
        mtimeNs: serial,
        nlink: 1n,
        uid: 7n,
        mode: directory ? 0o700n : 0o600n,
        acl: "private",
      },
    };
    entries.set(path, entry);
    return entry;
  };
  const change = (path: string, patch: Partial<Info>) => {
    const entry = entries.get(path);
    if (!entry) return expect.unreachable("missing fixture");
    entry.info = { ...entry.info, ...patch };
  };
  put(home, "", true);
  put(directory, "", true);
  const hooks = {
    beforeOpen: (_path: string) => {},
    created: (_path: string) => {},
    staged: (_path: string) => {},
    beforeReadOpen: Effect.void,
    afterReadOpen: Effect.void,
    beforeRead: Effect.void,
    duringWrite: Effect.void,
    beforeRename: Effect.void,
    afterLink: Effect.void,
    waiting: Effect.succeed(false),
    metadata: (_path: string) => false,
    observe: Effect.void,
    failure: "",
    quote: "",
  };
  const step = (event: string) =>
    Effect.suspend(() => {
      events.push(event);
      return hooks.failure === event
        ? Effect.fail(new StoreFailed({ cause: Redacted.make(new Error(hooks.quote)) }))
        : Effect.void;
    }).pipe(Effect.tap(() => hooks.observe));
  const disk: Disk = {
    wait: () => hooks.waiting,
    uid: 7n,
    system,
    stat: (path) => step("stat").pipe(Effect.map(() => entries.get(path)?.info)),
    mkdir: (path) =>
      Effect.sync(() => {
        put(path, "", true);
      }),
    open: (path, create) =>
      Effect.gen(function* () {
        yield* step("open");
        if (!create) yield* hooks.beforeReadOpen;
        hooks.beforeOpen(path);
        if (create && entries.has(path)) return undefined;
        const entry = create ? put(path) : entries.get(path);
        if (!entry) return undefined;
        if (create) hooks.created(path);
        else yield* hooks.afterReadOpen;
        return {
          identity: Effect.sync(() => entry.info),
          stat: Effect.suspend(() =>
            hooks.metadata(path)
              ? Effect.fail(new StoreFailed({ cause: Redacted.make(hooks.quote) }))
              : Effect.succeed(entry.info),
          ),
          read: Effect.suspend(() => hooks.beforeRead).pipe(
            Effect.andThen(step("read")),
            Effect.map(() => Redacted.make(entry.text)),
          ),
          write: (text: Redacted.Redacted<string>) =>
            Effect.gen(function* () {
              yield* step("write");
              yield* hooks.duringWrite;
              entry.text = Redacted.value(text);
            }),
          sync: step("sync").pipe(Effect.tap(() => Effect.sync(() => hooks.staged(path)))),
          close: step("close"),
        };
      }),
    publish: (source, target, replace) =>
      step(replace ? "rename" : "link").pipe(
        Effect.tap(() => (replace ? hooks.beforeRename : Effect.void)),
        Effect.map(() => {
          const entry = entries.get(source);
          if (!entry || (!replace && entries.has(target))) return false;
          // A reader may still hold the descriptor for the unlinked inode.
          if (replace && entries.has(target)) change(target, { nlink: 0n });
          entries.set(target, entry);
          if (replace) entries.delete(source);
          else change(target, { nlink: 2n });
          return true;
        }),
        Effect.tap((done) => (done && !replace ? hooks.afterLink : Effect.void)),
      ),
    unlink: (path) =>
      Effect.sync(() => {
        const entry = entries.get(path);
        if (entry?.info.nlink === 2n) change(path, { nlink: 1n });
        entries.delete(path);
      }),
    temporary: (path) => path + ".stage-" + String(++serial),
  };
  const make: MakeKey = (algorithm) =>
    Effect.sync(() => {
      const seed = "generated|" + String(++serial);
      return {
        spki: stand.key(algorithm, seed).spki,
        pem: Redacted.make(stand.text(algorithm, seed, "pkcs8")),
      };
    });
  const layer = (real = false) =>
    Layer.merge(
      Layer.succeed(Files, { disk, parents: [home], directory, ...(real ? {} : { make }) }),
      real ? Signer.layer : stand.layer,
    );
  return { entries, events, disk, put, change, layer, stand, hooks };
};
