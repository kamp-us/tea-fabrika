# How to watch a read

Use `GitHub.watch` when your program should hear about each change to one GET's answer while it listens, such as a
pull request's state or a run's status. It gives a `Stream`: the first answer at once, then each answer that differs
from the one before.

## Declare the route with only the fields you follow

`watch` compares decoded answers, so declare only the fields whose change matters to you. A field the Schema leaves out
never makes a change.

```ts
import * as GitHub from "@kalfa/github";
import { Schema } from "effect";

export const GetPull = GitHub.route("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
  success: Schema.Struct({ state: Schema.Literals(["open", "closed"]), merged: Schema.Boolean }),
});
```

Only one GET with a declared `success` compiles. A route that may answer with no body, such as one with a `204`
beside its `200`, gives an `Option`.

## Watch it and take what you need

```ts
import { Stream } from "effect";

// Stream<{ state: "open" | "closed"; merged: boolean }, GitHubError | RateLimited, GitHub.GitHub>
const pull = GitHub.watch(GetPull, {
  params: { owner: "octocat", repo: "Hello-World", pull_number: 1 },
});

// Stop at the first answer that says it merged.
const merged = pull.pipe(
  Stream.takeUntil((each) => each.merged),
  Stream.runLast,
);
```

The watch reads only while it is pulled. `Stream.take`, `Stream.takeUntil` or interrupting the fiber that runs it ends
it, and nothing more is sent.

## Set how often it reads

The watch waits `github.poll-interval` (30 seconds) between reads. Give `every` to set it for one watch:

```ts
const often = GitHub.watch(
  GetPull,
  { params: { owner: "octocat", repo: "Hello-World", pull_number: 1 } },
  {
    every: "1 minute",
  },
);
```

The wait starts when the last read ends and the consumer pulls again, so reads never overlap. An interval that is not
above zero and finite dies before anything is sent.

On the live Layer each read after the first goes with the tag of the last answer. When nothing changed, GitHub answers
`304 Not Modified`, which does not count against its primary rate limit, and the watch reads the answer it remembered.

## Read a failure

A read that fails ends the watch with the same error `call` gives: `GitHubError` (a 4xx, a 5xx, no answer, an answer
that does not decode) or `RateLimited`. The answers given before stay given. To keep watching after a failure, decide
it yourself, for example with `Stream.retry` and a `Schedule`.

## See also

- [`watch` in the reference](../reference/GitHub.md#watch), for every rule of the interval, the comparison and the spans.
- [How to test code that calls GitHub](./test-a-caller.md#test-a-watch), to change an answer while a watch runs.
