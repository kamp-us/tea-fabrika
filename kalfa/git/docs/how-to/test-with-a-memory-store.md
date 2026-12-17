# How to test against a repository in memory

`@kalfa/git/memory` answers the calls as git does, but for a few named cases, from a plain value, with no git binary and no files. Use it in your
own tests: seed a store with the commits and refs the test needs, then provide its layer where your program asks for
`Repository`.

## Seed a store

A store is built in four steps: files into a tree, a commit on the tree, the commit into the store, a ref at the commit.

```ts
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Commit from "@kalfa/git/Commit";
import * as MemoryRepository from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import * as Repository from "@kalfa/git/Repository";
import * as Tree from "@kalfa/git/Tree";
import { Effect, Option, Schema } from "effect";

const ada = new Commit.Signature({
  name: "Ada",
  email: "ada@example.test",
  at: { seconds: 0, offset: "+0000" },
});
const main = Schema.decodeSync(Ref.RefName)("refs/heads/main");

const seed = Effect.gen(function* () {
  const readme = Schema.decodeSync(Tree.Path)("README.md");
  const files = new Map([
    [readme, { mode: "100644" as const, content: new TextEncoder().encode("hi\n") }],
  ]);
  const { store, id: tree } = yield* MemoryRepository.tree(MemoryRepository.empty, files);
  const first = yield* MemoryRepository.commit({
    tree,
    parents: [],
    author: ada,
    committer: ada,
    message: "Start\n",
  });
  const second = yield* MemoryRepository.commit({
    tree,
    parents: [first.id],
    author: ada,
    committer: ada,
    message: "Again\n",
  });
  const held = yield* Effect.fromResult(MemoryRepository.add(store, first));
  const both = yield* Effect.fromResult(MemoryRepository.add(held, second));
  return {
    store: yield* Effect.fromResult(MemoryRepository.point(both, main, first.id)),
    first,
    second,
  };
});
```

- `tree` and `commit` need a `Digest`, which computes ids as git does. `NodeCrypto.layerDigest` gives one on Node, and
  `effect/crypto/Digest`'s `Digest.layerWebCrypto` gives one anywhere Web Crypto runs.
- `add` refuses a commit whose parents or tree are not in the store, and `point` a ref at a missing commit or one
  another ref is in the way of, each with `BadStore`.
- Give each commit fixed signatures, as here, and its id is the same on every run.

## Change the store in the middle of a test

The layer also provides `MemoryStore`, which reads and replaces the store. Use it to play a second writer. This test
moves `main` behind the program's back and checks that the program's move is refused:

```ts
const test = Effect.gen(function* () {
  const { store, first, second } = yield* seed;

  return yield* Effect.gen(function* () {
    const repo = yield* Repository.Repository;
    const memory = yield* MemoryRepository.MemoryStore;
    const now = yield* memory.get;
    yield* memory.set(yield* Effect.fromResult(MemoryRepository.point(now, main, second.id))); // the other writer
    return yield* Effect.flip(
      repo.moveRef({ ref: main, from: Option.some(first.id), to: second.id }),
    );
  }).pipe(Effect.provide(MemoryRepository.layer(store, settings)));
}).pipe(Effect.provide(NodeCrypto.layerDigest));

console.log(await Effect.runPromise(test)); // { _tag: 'RefMoved', ref: 'refs/heads/main' }
```

`settings` is a `Settings.Settings` value, as in [How to open a repository on disk](open-a-repository.md).

## Know where memory and git differ

The memory adapter merges by whole file, finds no renames, and holds no submodule. Where your test needs git's own
answer, such as a merge of two edits to one file, run it on `/process` instead. The full list is in
[adapters](../reference/adapters.md#where-the-two-differ).
