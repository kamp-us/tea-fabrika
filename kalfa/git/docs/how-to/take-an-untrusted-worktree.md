# How to take the work of a program you do not trust

If a program you do not trust edits files and commits them, give it a private worktree with `@kalfa/git/Worktree`, and take
its commits through a check of your own. What it wrote about its work does not matter: git says what is there.

## Say how a program runs there

`open` and `take` run where the worktree is. Give them a `Read`: a function that runs a program there, holds it to a limit
and answers what it printed. A container's own `read` fits as it is. `seed` takes one too, for the place your store is in.
The worktree's side needs git 2.41 or newer. Yours needs 2.38 for `seed` and 2.39 for `check`.

```ts
import * as Worktree from "@kalfa/git/Worktree";

declare const here: Worktree.Read<Failed>; // where your store is
declare const there: Worktree.Read<Failed>; // where the worktree is
```

## Open the worktree, and take what is left in it

Make `folder`, `folder/.git` and `folder/.git/objects` first, each private to the account the program runs as. `open`
removes all else in `folder`.

```ts
const work = Effect.gen(function* () {
  const seed = yield* Worktree.seed(here, { store, commit: accepted, limit });
  yield* Worktree.open(there, { folder, commit: accepted, seed, limit });

  yield* program; // it commits on the branch `work`, under a name and an email you give it

  const bundle = yield* Worktree.take(there, { folder, scratch, parent: accepted, limit });

  const { commits, index, files } = yield* Worktree.check({
    bundle,
    parent: accepted,
    limit: { commits: 10, time },
  });

  const last = commits.at(-1);

  // Whether there is a commit, and nothing is staged, changed or left over.
  return last !== undefined && index === last.tree && files === last.tree;
});
```

Then point a ref of yours at the last commit with `moveRef`, so git keeps the commits.

Before you delete a worktree, stop every program in it, then ask `Worktree.strays(there, { folder, limit })` whether it has a branch, a tag or a stash beside `work`: a snapshot does not show them.

`Refused` is about the worktree, so the same take gives it again: tell the program, or give up. One case is not: a full
disk under `scratch` gives `"worktree"` too, so look there first when it makes no sense. The read's own failure, and
`GitUnavailable` and `TimedOut` from `check`, are most often about the machines, so you can try again, but only a few
times: a worktree can be made to reach the time limit each time, and then it is the worktree's fault. See
[`Worktree`](../reference/worktree.md) for every reason and for what is promised.
