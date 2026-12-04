# How to open a repository on disk

`@kalfa/git/process` runs the git binary, 2.38 or newer, on a bare repository. It needs Effect's `ChildProcessSpawner`
and `FileSystem`. On Node, `@effect/platform-node`'s `NodeServices.layer` gives both:

```sh
npm install @effect/platform-node@4.1.3
```

## Build the layer

```ts
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ProcessRepository from "@kalfa/git/process";
import * as Ref from "@kalfa/git/Ref";
import * as Repository from "@kalfa/git/Repository";
import * as Settings from "@kalfa/git/Settings";
import { Effect, Layer, Schema } from "effect";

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

// A bare repository, such as one made with `git init --bare repo.git`.
const RepositoryLive = ProcessRepository.layer({ path: "repo.git", settings }).pipe(Layer.provide(NodeServices.layer));

const program = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  const heads = yield* repo.readRefs(Schema.decodeSync(Ref.RefName)("refs/heads"));
  console.log(heads);
});

Effect.runPromise(program.pipe(Effect.provide(RepositoryLive)));
```

On a repository with one branch it prints:

```
[
  Ref {
    name: 'refs/heads/main',
    commit: 'fa00935183df33674d58dee3d39a73ba518aaece'
  }
]
```

## When it does not open

Building the layer fails before any call runs:

- `NoRepository { path }` when the path holds no git repository.
- `GitTooOld { found, needs: "2.38" }` when git is older.
- `GitUnavailable` when git cannot start, and `TimedOut` past `limits.time`.

`mergeTrees` needs git 2.40. On older git it fails `GitUnavailable` with a `GitTooOld` reason, and so do `mergeCommit`,
`rebase` and `squash` when they merge. Every other call still works.

## Pick the limits

Each limit bounds one call: see [settings](../reference/settings.md). Read them from your app's configuration rather
than writing them in code, and decode them with `Settings.Settings`, which refuses a `stale` too short for `remote` and
`kill`.
