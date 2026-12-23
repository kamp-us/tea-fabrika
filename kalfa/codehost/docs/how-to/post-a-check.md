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
- Posting the same name again replaces the whole check, its state and its summary. There is one check for each name.
- `NoSuchCommit` means the host could tell the repository does not hold the commit. A refusal or an outage does not
  prove the commit is absent.
- The call does not read first and does not retry. After `WriteMayHaveApplied`, read the checks back before you post
  again.

## Add a text

A post can carry a `summary`, Markdown that people read on the check:

```ts
const review = Check.CheckName.make("review");

const publish = (notes: Check.CheckSummary) =>
  Check.postCheck(repository, commit, { name: review, state: "Failed", summary: notes });
```

- Make one with `Check.CheckSummary`, a schema: 1 to 60,000 bytes of UTF-8. A longer text is refused, never cut.
- A post without a summary leaves none, whatever was there before.
- On GitHub no name in the text notifies anybody. The adapter puts an invisible character (U+200B) after each `@`, and
  inside each reference that stands for one, such as `&#64;`. A read takes it out again. Code that a person copies off
  GitHub's page, such as `@kalfa/codehost`, still has it.
- Those characters count toward GitHub's own limit of 65,535. A text that passes it is `HostRefused` with reason
  `denied`, and nothing is sent.
