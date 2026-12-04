# How to post a check on a commit

`Check.postCheck` puts one state on one exact check name on one commit of a repository. It needs only
`CodeHost.PostCheckWriter`.

```ts
import { Check, CodeHost, Read } from "@kalfa/codehost";
import { Effect } from "effect";

const name = Check.CheckName.make("ci/build");

const build = Effect.gen(function* () {
  yield* Check.postCheck(repository, commit, { name, state: "Pending" });
  // ... run the build ...
  return yield* Check.postCheck(repository, commit, { name, state: "Passed" }); // the Check just put there
});

const held = CodeHost.CodeHost.use((host) => host.get(Read.Read.checks(repository, commit)));
```

- The states are `Pending`, `Passed`, `Failed` and `None`. `None` is a state the host holds, not a missing check.
- Posting the same name again replaces its state. There is one check for each name.
- `NoSuchCommit` means the host could tell the repository does not hold the commit. A refusal or an outage does not
  prove the commit is absent.
- The call does not read first and does not retry. After `WriteMayHaveApplied`, read the checks back before you post
  again.
