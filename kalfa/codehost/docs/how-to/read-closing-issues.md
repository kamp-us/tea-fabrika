# How to read which issues a change request closes

Read `Read.closingIssues` for a repository and a change request filter. It answers, for each change request the filter
passes, the issues the host closes when it merges that change request.

```ts
import { ChangeRequest, CodeHost, Read } from "@kalfa/codehost";
import { Effect } from "effect";

const live = new ChangeRequest.Filter({ states: ["Draft", "Open"] });

const closing = Effect.gen(function* () {
  const host = yield* CodeHost.CodeHost;
  const answers = yield* host.get(Read.Read.closingIssues(repository, live));
  for (const each of answers) {
    console.log(
      each.id.number,
      each.issues.map((issue) => `${issue.repository}#${issue.number}`),
    );
  }
});
// 7 [ 'Acme/Infra#3', 'acme/board#3' ]
// 9 []
```

- There is one `ChangeRequest.ClosingIssues` for every change request the filter passes, ordered by number. One that
  closes nothing has an empty list.
- Each list is sorted by repository path, as exact text, then number, with no issue twice. An issue may sit in another
  repository and keeps its own path.
- The answer is whole or the read fails. More change requests than `codehost.list.most`, or one that closes more issues
  than that, fails `TooMany`. Narrow the filter if it does.

This is a read of its own, not a field of `ChangeRequest`, so reading change requests costs no more than before. On
GitHub it reads the issues a description names with a closing word and the ones a person linked.
