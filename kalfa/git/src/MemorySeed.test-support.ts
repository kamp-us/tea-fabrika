// Seeds in-memory stores for the laws of the in-memory adapter and the shared laws it runs: a history becomes a store with
// its trees and ids computed as git computes them, its refs pointed and its shallow commits marked. Seeds hash with
// `node:crypto`, which answers in the same tick; WebCrypto's digest waits on a thread for every hash, and M1 to M6 keep
// running that one.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { Context, Effect, Layer, Option, Order, Ref as Cell, Schema, type Scope } from "effect";
import { sort, sortWith } from "effect/Array";
import * as Digest from "effect/crypto/Digest";

import * as Commit from "./Commit.ts";
import * as CommitId from "./CommitId.ts";
import { holdGate, type FetchSeeded, type FetchSubject } from "./Fetch.test-support.ts";
import type { FileSpec, FlatSignature, History } from "./History.test-support.ts";
import * as MemoryRepository from "./MemoryRepository.ts";
import * as Ref from "./Ref.ts";
import * as Remote from "./Remote.ts";
import * as Repository from "./Repository.ts";
import type { Seeded, Subject, SuiteOptions } from "./RepositoryTest.test-support.ts";
import type * as Settings from "./Settings.ts";
import * as Tree from "./Tree.ts";

export const signature = (flat: FlatSignature): Commit.Signature =>
  new Commit.Signature({
    name: flat.name,
    email: flat.email,
    at: { seconds: flat.seconds, offset: flat.offset },
  });

export const commitIdFrom = (text: string): CommitId.CommitId =>
  Schema.decodeUnknownSync(CommitId.CommitId)(text);

export const refNameFrom = (text: string): Ref.RefName =>
  Schema.decodeUnknownSync(Ref.RefName)(text);

export const treeIdFrom = (text: string): Tree.TreeId =>
  Schema.decodeUnknownSync(Tree.TreeId)(text);

export const pathFrom = (text: string): Tree.Path => Schema.decodeUnknownSync(Tree.Path)(text);

export const toFile = (mode: string, content: Uint8Array): MemoryRepository.File => ({
  mode: Schema.decodeUnknownSync(Tree.Mode)(mode),
  content,
});

/** The files of a node as the memory store takes them: a Map, so a path named `__proto__` is a path like any other. */
export const toFileMap = (
  files: ReadonlyArray<FileSpec>,
): ReadonlyMap<Tree.Path, MemoryRepository.File> =>
  new Map(files.map((file) => [pathFrom(file.path), toFile(file.mode, file.content)]));

export const idAt = (ids: ReadonlyArray<CommitId.CommitId>, index: number): CommitId.CommitId => {
  const id = ids[index];

  if (id === undefined) {
    throw new Error(`no id for commit ${index}`);
  }

  return id;
};

/** A history as a store, with the id and tree id each of its commits got. */
export interface Built {
  readonly store: MemoryRepository.Store;
  readonly ids: ReadonlyArray<CommitId.CommitId>;
  readonly trees: ReadonlyArray<Tree.TreeId>;
}

/** A store holding the history: trees and ids computed as git computes them, refs pointed, shallow commits marked. */
export const build = (history: History): Effect.Effect<Built, never, Digest.Digest> =>
  Effect.gen(function* () {
    let store = MemoryRepository.empty;
    const ids: Array<CommitId.CommitId> = [];
    const trees: Array<Tree.TreeId> = [];

    for (const node of history.nodes) {
      const made = yield* Effect.orDie(MemoryRepository.tree(store, toFileMap(node.files)));

      const commit = yield* MemoryRepository.commit({
        tree: made.id,
        parents: node.parents.map((parent) => idAt(ids, parent)),
        author: signature(node.author),
        committer: signature(node.committer),
        message: node.message,
      });

      store = yield* Effect.orDie(Effect.fromResult(MemoryRepository.add(made.store, commit)));
      ids.push(commit.id);
      trees.push(made.id);
    }

    for (const ref of history.refs) {
      store = yield* Effect.orDie(
        Effect.fromResult(
          MemoryRepository.point(store, refNameFrom(ref.name), idAt(ids, ref.commit)),
        ),
      );
    }

    return {
      store: { ...store, shallow: new Set(history.shallow.map((i) => idAt(ids, i))) },
      ids,
      trees,
    };
  });

/** The case count and time limit every memory run of the shared laws takes. */
export const MEMORY: SuiteOptions = { runs: 100, timeout: 300_000 };

// Each history's store, built once: a law seeds one history up to ten times. A store is a value, and every write makes a
// new one, so seeds share it safely; each seed gets its own cell over it (M7).
const builtOnce = new WeakMap<History, Built>();

const builtFor = (history: History): Effect.Effect<Built, never, Digest.Digest> =>
  Effect.suspend(() => {
    const cached = builtOnce.get(history);

    return cached === undefined
      ? Effect.tap(build(history), (built) => Effect.sync(() => builtOnce.set(history, built)))
      : Effect.succeed(cached);
  });

// Type aliases, never interfaces: only an object literal type is a `Plain`.
type HeldSignature = {
  readonly name: string;
  readonly email: string;
  readonly seconds: number;
  readonly offset: string;
};

type HeldCommit = {
  readonly id: string;
  readonly tree: string;
  readonly parents: ReadonlyArray<string>;
  readonly author: HeldSignature;
  readonly committer: HeldSignature;
  readonly message: string;
};

/** What a memory store holds, as plain data: each list sorted by key, each byte copied, no part shared with the store. */
export type Held = {
  readonly commits: ReadonlyArray<readonly [string, HeldCommit]>;
  readonly trees: ReadonlyArray<
    readonly [string, ReadonlyArray<readonly [path: string, mode: string, blob: string]>]
  >;
  readonly blobs: ReadonlyArray<readonly [string, Uint8Array]>;
  readonly refs: ReadonlyArray<readonly [string, string]>;
  readonly shallow: ReadonlyArray<string>;
};

/** The entries of a Map sorted by key, so the same content in another order reads the same. */
const byKey = <A>(entries: Iterable<readonly [string, A]>): ReadonlyArray<readonly [string, A]> =>
  sortWith(entries, ([key]) => key, Order.String);

const heldSignature = (signature: Commit.Signature): HeldSignature => ({
  name: signature.name,
  email: signature.email,
  seconds: signature.at.seconds,
  offset: signature.at.offset,
});

/** The store read out as plain data, every field copied, so a change made in place to the store shows against it. */
export const held = (store: MemoryRepository.Store): Held => ({
  commits: byKey(store.commits).map(
    ([id, commit]) =>
      [
        id,
        {
          id: commit.id,
          tree: commit.tree,
          parents: [...commit.parents],
          author: heldSignature(commit.author),
          committer: heldSignature(commit.committer),
          message: commit.message,
        },
      ] as const,
  ),
  trees: byKey(store.trees).map(
    ([id, entries]) =>
      [id, byKey(entries).map(([path, entry]) => [path, entry.mode, entry.blob] as const)] as const,
  ),
  blobs: byKey(store.blobs).map(([id, content]) => [id, content.slice()] as const),
  refs: byKey(store.refs),
  shallow: sort(store.shallow, Order.String),
});

/** A seeded memory store, and the store service it reads, so a law can change the store under it. */
interface Opened<S> {
  readonly seeded: S;
  readonly current: MemoryRepository.MemoryStore["Service"];
}

/** A built store seeded as the shared laws take it. */
export const seedBuilt = (
  built: Built,
  config: Settings.Settings,
): Effect.Effect<Opened<Seeded>, never, Scope.Scope | Digest.Digest> =>
  Effect.gen(function* () {
    const context = yield* Layer.build(MemoryRepository.layer(built.store, config));
    const current = Context.get(context, MemoryRepository.MemoryStore);

    const seeded: Seeded = {
      repository: Context.get(context, Repository.Repository),
      ids: built.ids,
      trees: built.trees,
      fingerprint: Effect.map(current.get, held),
      hidden: [],
    };

    return { seeded, current };
  });

export const memorySubject: Subject = {
  seed: (history, config) =>
    builtFor(history).pipe(
      Effect.flatMap((built) => seedBuilt(built, config)),
      Effect.map(({ seeded }) => seeded),
      Effect.provide(NodeCrypto.layerDigest),
    ),
};

/** The remote's one URL, and the name this repository holds for it. */
const REMOTE_URL = Schema.decodeUnknownSync(Remote.Url)("https://remote.test/r.git");

const NOWHERE_URL = Schema.decodeUnknownSync(Remote.Url)("https://nowhere.test/r.git");

const ORIGIN = Schema.decodeUnknownSync(Remote.Name)("origin");

/**
 * A subject for the laws of fetch: the remote and the local repository are two stores, the local one knows the remote by the name `origin` and
 * by one URL, and the remote store is read as it is at each fetch, so a law moves one of its refs between two fetches. A fetch can be held in one place,
 * the remote store's read: the read runs, and then waits.
 */
export const seedFetchBuilt = (
  there: Built,
  here: Built,
  config: Settings.Settings,
): Effect.Effect<Opened<FetchSeeded>, never, Scope.Scope | Digest.Digest> =>
  Effect.gen(function* () {
    const remoteContext = yield* Layer.build(MemoryRepository.layer(there.store, config));
    const remoteStore = Context.get(remoteContext, MemoryRepository.MemoryStore);

    // The step the next read of the remote store waits in, once, if a law armed one.
    const armed = yield* Cell.make<Option.Option<Effect.Effect<void>>>(Option.none());

    const read = Effect.gen(function* () {
      const now = yield* remoteStore.get;
      const waiting = yield* Cell.getAndSet(armed, Option.none());

      yield* Option.getOrElse(waiting, () => Effect.void);

      return now;
    });

    const remotes: MemoryRepository.Remotes = {
      names: new Map([[ORIGIN, REMOTE_URL]]),
      stores: new Map([[REMOTE_URL, read]]),
    };

    const context = yield* Layer.build(MemoryRepository.layer(here.store, config, remotes));
    const store = Context.get(context, MemoryRepository.MemoryStore);

    const seeded: FetchSeeded = {
      repository: Context.get(context, Repository.Repository),
      remote: Context.get(remoteContext, Repository.Repository),
      ids: here.ids,
      remoteIds: there.ids,
      named: Remote.named(ORIGIN),
      configured: REMOTE_URL,
      urls: [Remote.url(REMOTE_URL)],
      nowhere: NOWHERE_URL,
      shallow: Effect.map(store.get, (now) => now.shallow.size > 0),
      fingerprint: Effect.map(store.get, held),
      hidden: [],
      holds: ["read"],
      hold: () =>
        Effect.gen(function* () {
          const { gate, hold } = yield* holdGate;
          yield* Cell.set(armed, Option.some(hold));

          return gate;
        }),
      packs: Effect.succeed([]),
      garbage: Effect.succeed(0),
      moveRemoteRef: (ref, commit) =>
        Effect.gen(function* () {
          const now = yield* remoteStore.get;

          const moved = yield* Effect.orDie(
            Effect.fromResult(
              MemoryRepository.point(now, refNameFrom(ref), idAt(there.ids, commit)),
            ),
          );

          yield* remoteStore.set(moved);
        }),
    };

    return { seeded, current: store };
  });

/** The fetch laws' subject: two histories built, then seeded as `seedFetchBuilt` seeds them. */
export const memoryFetchSubject: FetchSubject = {
  seed: (remote, local, config) =>
    Effect.gen(function* () {
      const there = yield* build(remote);
      const here = yield* build(local);
      const { seeded } = yield* seedFetchBuilt(there, here, config);

      return seeded;
    }).pipe(Effect.provide(NodeCrypto.layerDigest)),
};
