# How to check a repository's host settings

Read the six settings the host holds for a repository, then ask which of the values you want differ. Comparing writes
nothing.

```ts
import { CodeHost, Read } from "@kalfa/codehost";
import * as Ref from "@kalfa/git/Ref";
import { Effect, Schema } from "effect";

const drift = Effect.gen(function* () {
  const host = yield* CodeHost.CodeHost;
  const current = yield* host.get(Read.Read.hostSettings(repository));
  return current.differences({
    squash: true,
    mergeCommit: false,
    defaultBranch: Schema.decodeSync(Ref.BranchName)("main"),
  }); // for example ["mergeCommit"] when the host allows merge commits
});
```

- The six settings are `mergeCommit`, `squash`, `rebase`, `defaultBranch`, `deleteSourceBranch` and `autoMerge`.
- `differences(patch)` names each field you gave that differs, in that order. A field you leave out is not compared,
  and `false` is a value like any other.
- On GitHub, a token that cannot see every field gives an answer with fields missing, and the read fails
  `HostUnreadable`. The package does not fill in defaults.
