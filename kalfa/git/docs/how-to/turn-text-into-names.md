# How to turn outside text into commit ids, branches and paths

Every call takes branded values, so a plain `string` from a request, a flag or a file is a type error until it is
checked. Check it once, where it comes in.

## Read each name with its constructor

```ts
import * as CommitId from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import * as Tree from "@kalfa/git/Tree";
import { Effect, Option, Schema } from "effect";

// Text from outside: a request body, a flag, a file.
const input = {
  sha: "d944ba0024149807151b00b4f819c9d16f454bc1",
  branch: "feature/login",
  path: "config/app.toml",
};

const names = Effect.gen(function* () {
  const parent = yield* Effect.fromResult(CommitId.from(input.sha)); // fails BadCommitId { text }
  const branch = yield* Effect.fromResult(Ref.branch(input.branch)); // fails BadBranchName { text }
  const ref = Ref.toRef(branch); // "refs/heads/feature/login"
  const path = yield* Schema.decodeUnknownEffect(Tree.Path)(input.path); // fails a SchemaError
  return { parent, branch, ref, path };
});
```

`CommitId.from`, `Ref.from` and `Ref.branch` answer a `Result`, so they also work outside an Effect. A commit id must be
40 lowercase hex digits: `CommitId.from("D944BA00")` fails with `BadCommitId { text: "D944BA00" }`. `Tree.Path` has no
constructor of its own; decode it with its schema.

## Go between a branch and its ref

`Ref.toRef(branch)` puts `refs/heads/` in front. `Ref.fromRef(ref)` takes it off, and answers none for a ref outside
`refs/heads/`:

```ts
const backToBranch = Ref.fromRef(Ref.toRef(Schema.decodeSync(Ref.BranchName)("main"))); // Option.some("main")
const outside = Option.flatMap(Option.getSuccess(Ref.from("refs/tags/v1")), Ref.fromRef); // Option.none()
```

## Decode inside a schema

The names are schemas, so a request schema can hold them and decode everything at once:

```ts
const Ask = Schema.Struct({ parent: CommitId.CommitId, branch: Ref.BranchName, path: Tree.Path });
```

See [values](../reference/values.md) for the rules each name checks.
