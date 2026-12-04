# Make your first commit with no working copy

In this tutorial we will write a small program that holds a git repository in memory, reads a file from it, commits a
change to that file, and moves the `main` branch to the new commit. Then we will try to move `main` again from where it
used to be, and watch the package refuse.

You need Node 26 or newer, pnpm, and a terminal.

## Make a folder for the program

The package is not on npm until its first release, so first we pack it from a checkout of its source repository. In
the checkout, run:

```sh
pnpm --filter @kalfa/git pack --pack-destination ~/kalfa-packs
```

Then make an empty folder and install the archive with `effect`, its peer:

```sh
mkdir demo && cd demo
npm init -y
npm pkg set type=module
npm install ~/kalfa-packs/kalfa-git-0.0.0.tgz effect@4.1.3
npm install --save-dev tsx
```

Today the archive holds the package's TypeScript source, and Node does not run TypeScript inside `node_modules`, so we
run the program with `tsx`. Once the package is on npm, install `@kalfa/git` and `effect` from there instead.

## Read a file from main

Make a file named `repo.ts` with this text:

```ts
import { Effect, Option, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as Commit from "@kalfa/git/Commit";
import * as CommitEdit from "@kalfa/git/CommitEdit";
import * as MemoryRepository from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import * as Repository from "@kalfa/git/Repository";
import * as Settings from "@kalfa/git/Settings";
import * as Tree from "@kalfa/git/Tree";

const settings = Schema.decodeUnknownSync(Settings.Settings)({
  limits: {
    commits: 1000,
    refs: 1000,
    bytes: 1000000,
    files: 1000,
    diff: 10000000,
    blob: 10000000,
    time: "10 seconds",
    remote: "10 minutes",
    kill: "5 seconds",
    stale: "1 day",
  },
  committer: { name: "Demo Bot", email: "bot@example.test" },
});

const text = new TextEncoder();
const app = Schema.decodeSync(Tree.Path)("config/app.toml");
const main = Ref.toRef(Schema.decodeSync(Ref.BranchName)("main"));
const ada = new Commit.Signature({ name: "Ada", email: "ada@example.test", at: { seconds: 0, offset: "+0000" } });

// A store with one commit, which holds one file, and main pointing at it.
const seed = Effect.gen(function* () {
  const files = new Map([[app, { mode: "100644" as const, content: text.encode("port = 3000\n") }]]);
  const { store, id: tree } = yield* MemoryRepository.tree(MemoryRepository.empty, files);
  const first = yield* MemoryRepository.commit({ tree, parents: [], author: ada, committer: ada, message: "Start\n" });
  const held = yield* Effect.fromResult(MemoryRepository.add(store, first));
  return yield* Effect.fromResult(MemoryRepository.point(held, main, first.id));
});

const program = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  const [tip] = yield* repo.readRefs(main);
  if (tip === undefined) return;
  console.log("main is at", tip.commit);
  console.log(yield* repo.readText(tip.commit, app));
});

const run = Effect.gen(function* () {
  const store = yield* seed;
  yield* program.pipe(Effect.provide(MemoryRepository.layer(store, settings)));
});

Effect.runPromise(run.pipe(Effect.provide(Digest.layerWebCrypto)));
```

The settings are the limits every call keeps and the name the package writes as the committer of its commits. They have
no defaults, so we give them all. `seed` builds a repository by hand: one file in a tree, one commit on that tree, and a
`main` ref at the commit. `program` asks the `Repository` service for `main` and reads the file there.

Run it:

```sh
npx tsx repo.ts
```

It prints:

```
main is at fa00935183df33674d58dee3d39a73ba518aaece
{ _id: 'Option', _tag: 'Some', value: 'port = 3000\n' }
```

That commit id is the one git itself gives the same commit: the memory store computes ids as git does.

## Commit a change and move main

Now we change the port. Add these lines at the end of `program`, after the `readText` line:

```ts
  const changes = new Map([[app, text.encode("port = 4000\n")]]);
  const next = yield* CommitEdit.commitEdit({ parent: tip.commit, changes, message: "Use port 4000\n", author: ada });
  yield* repo.moveRef({ ref: main, from: Option.some(tip.commit), to: next.id });
  console.log("main moved to a new commit on", next.parents);
  console.log(yield* repo.readText(next.id, app));
```

`commitEdit` writes one commit with the file changed and moves nothing. `moveRef` then points `main` at it, but only if
`main` is still at `tip.commit`, where we read it.

Run it again:

```sh
npx tsx repo.ts
```

Two more lines appear:

```
main moved to a new commit on [ 'fa00935183df33674d58dee3d39a73ba518aaece' ]
{ _id: 'Option', _tag: 'Some', value: 'port = 4000\n' }
```

The new commit's id changes on every run, since its committer time is the clock's, so we print its parent instead.

## Move main from where it used to be

Now we pretend we are a second writer who read `main` before the change. Add these lines at the end of `program`:

```ts
  const refused = yield* Effect.flip(repo.moveRef({ ref: main, from: Option.some(tip.commit), to: next.id }));
  console.log(refused);
```

`Effect.flip` turns the failure into the answer, so we can print it. Run it once more:

```sh
npx tsx repo.ts
```

The last line is:

```
{ _tag: 'RefMoved', ref: 'refs/heads/main' }
```

`main` is no longer at the commit we named as `from`, so the move is refused and `main` stays where it is.

## What we did

We built a repository in memory, read a file at a branch, committed a change with no working copy, and moved the branch
only from where we had read it. A real repository works the same way: swap `MemoryRepository.layer` for
`ProcessRepository.layer`, as [How to open a repository on disk](../how-to/open-a-repository.md) shows.
