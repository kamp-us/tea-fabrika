# How to read a file, and what changed between two commits

## Read a file at a commit

```ts
import type { CommitId } from "@kalfa/git/CommitId";
import * as Repository from "@kalfa/git/Repository";
import * as Tree from "@kalfa/git/Tree";
import { Effect, Option, Schema } from "effect";

const config = Schema.decodeSync(Tree.Path)("config/app.toml");

const readConfig = (at: CommitId) =>
  Effect.gen(function* () {
    const repo = yield* Repository.Repository;
    const text = yield* repo.readText(at, config); // Option<string>; NotUtf8 when it is not text
    return Option.getOrElse(text, () => "");
  });
```

None means git proved no file is there. A folder, a link or a submodule at the path, or a link above it, fails
`NotAFile`: the package never answers "no file" where a checkout would find one. For bytes, call `readFile`, which
answers `Option<Uint8Array>`, a copy that is yours to change.

## List what changed

```ts
const changed = (base: CommitId, tip: CommitId) =>
  Effect.gen(function* () {
    const repo = yield* Repository.Repository;
    const files = yield* repo.diff(base, tip);
    return files.map((file) => `${file._tag} ${file.path}`);
  });
```

Each entry is `New`, `Deleted` or `Modified`, with each side's mode and blob, and its `content`: `Text` with the lines
added and removed, or `Binary`. A rename is a deleted file and a new one. The diff fails rather than cut a list: past
`limits.files` with `TooMany`, and past `limits.diff` bytes with `DiffTooLarge`. See
[a diff's lines](../reference/values.md#a-diffs-lines).

## Name a change without reading it

When you only need to know whether two changes are the same, use a patch id. It reads no lines as text and answers in a
shallow repository:

```ts
const same = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  const a = yield* repo.patchId(parentA, commitA);
  const b = yield* repo.patchId(parentB, commitB);
  return Option.isSome(a) && Option.isSome(b) && a.value === b.value;
});
```

Compare ids only from one adapter: `/process` and `/memory` name the same change differently.
