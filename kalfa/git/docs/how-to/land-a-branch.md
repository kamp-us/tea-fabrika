# How to land a branch by merge, rebase or squash

Each way makes new commits and moves nothing. Then you point a ref at the result with `moveRef`, only if that ref is
where you read it. Here `main` and `branch` are the two tips, `candidate` is the ref you land on, and `ada` is an author
`Signature`.

## By a merge commit

```ts
import type { CommitId } from "@kalfa/git/CommitId";
import * as MergeCommit from "@kalfa/git/MergeCommit";
import * as Repository from "@kalfa/git/Repository";
import { Effect, Option } from "effect";

const byMerge = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  const merge = yield* MergeCommit.mergeCommit({
    ours: main,
    theirs: branch,
    author: ada,
    message: "Merge c\n",
  });
  yield* repo.moveRef({ ref: candidate, from: Option.none(), to: merge.id });
  return merge;
});
```

`ours` is the line the merge is made on; the commit's parents are `[ours, theirs]`. It fails `UnrelatedHistories` with no
common history, `SeveralMergeBases` on a criss-cross, and `Conflict` naming each path that could not be combined.

## By a rebase

```ts
const byRebase = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  const made = yield* repo.rebase({ upstream: main, commit: branch, onto: main });
  const tip = made.at(-1)?.id ?? main; // [] when the branch has no own commits
  yield* repo.moveRef({ ref: candidate, from: Option.none(), to: tip });
  return made;
});
```

Each of the branch's own commits becomes one new commit on `onto`, oldest first, with its author and message kept. A
merge commit among them fails `CannotRebase`.

## By a squash

```ts
const bySquash = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  const own = yield* repo.walk({ include: [branch], exclude: [main] });
  const [first] = own;
  if (first === undefined) return Option.none();
  const squashed = yield* repo.squash({
    upstream: main,
    commit: branch,
    onto: main,
    author: first.author,
    message: "Add c (#12)\n",
  });
  if (Option.isSome(squashed)) {
    yield* repo.moveRef({ ref: candidate, from: Option.none(), to: squashed.value.id });
  }
  return squashed;
});
```

The squash commit's files are the files a rebase of the same commits ends with, its one parent is `onto`, and its author
and message are yours, byte for byte. To credit the other authors, read the own commits with `walk`, as here, and write
the `Co-authored-by` lines into the message yourself.

## Check that a squash holds the branch's change

`rangePatchId` names a branch's own change, and `patchId` a commit's. The two match when the squash made the same edit:

```ts
const sameChange = (squash: CommitId) =>
  Effect.gen(function* () {
    const repo = yield* Repository.Repository;
    const own = yield* repo.rangePatchId({ upstream: main, commit: branch }); // Option<PatchId>
    const landedAs = yield* repo.patchId(main, squash);
    return Option.isSome(own) && Option.isSome(landedAs) && own.value === landedAs.value;
  });
```

A branch rebased onto a newer main, or one with main merged in, gives the same id too. See
[About rebase and squash](../explanation/rebase-and-squash.md) for why each call works as it does.
