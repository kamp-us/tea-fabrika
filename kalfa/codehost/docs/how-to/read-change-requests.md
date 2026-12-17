# How to read change requests

Use the `CodeHost` service and a `Read`: one change request by its id, or a repository's list that a filter passes.
The same code runs on any host's layer.

## Read one

```ts
import { ChangeRequest, CodeHost, Read, RepositoryPath } from "@kalfa/codehost";
import { Effect, Option, Schema } from "effect";

const repository = Schema.decodeSync(RepositoryPath.RepositoryPath)("acme/board");
const id = new ChangeRequest.ChangeRequestId({
  repository,
  number: ChangeRequest.ChangeNumber.make(7),
});

const program = Effect.gen(function* () {
  const host = yield* CodeHost.CodeHost;
  const found = yield* host.get(Read.Read.changeRequest(id)); // Option<ChangeRequest>
  if (Option.isNone(found)) return "no such change request";

  const each = found.value;
  switch (each._tag) {
    case "Merged":
      return `merged as ${each.mergedAs}`;
    case "Draft":
    case "Open":
    case "Closed":
      return `${each._tag}: ${each.title}`;
  }
});
```

None means the host has no change request of that number in that repository. Only a `Merged` one holds `mergedAs`.

## Read a list

Build a `ChangeRequest.Filter`. Each key you leave out lets everything through.

```ts
const live = new ChangeRequest.Filter({ states: ["Draft", "Open"] });
const list = host.get(Read.Read.changeRequests(repository, live)); // ReadonlyArray<ChangeRequest>, ordered by number
```

- `states`: the states to keep, at least one.
- `source`: a `SourceBranch`. It passes a change request from the same repository and branch name. A source whose
  repository is `Option.none()` passes change requests whose fork is gone and whose branch has the same name.
- `author`: an `Author`. `new Author.Account({ account })` passes that account, by its numeric id. `Author.ghost`
  passes change requests whose author the host no longer has.

A list longer than the `codehost.list.most` setting fails `TooMany`; it is never cut. If that happens, narrow the
filter, or raise the setting.

## Find the open change request from one branch

```ts
const fromBranch = new ChangeRequest.Filter({
  states: ["Draft", "Open"],
  source: new ChangeRequest.SourceBranch({ repository: Option.some(repository), name: branch }),
});
const [first] = yield * host.get(Read.Read.changeRequests(repository, fromBranch));
```

To open one when there is none, use `ChangeRequests.openOrFind`, as in
[How to open or close a change request](open-or-close-a-change-request.md).

## Handle a failed read

A read fails with one of four errors, and none of them means "empty":

```ts
const answer = host.get(Read.Read.changeRequests(repository, live)).pipe(
  Effect.catchTags({
    HostUnavailable: () => Effect.succeed("try again later"),
    HostRefused: (refused) => Effect.succeed(`the host said no: ${refused.reason}`),
    HostUnreadable: () => Effect.succeed("the host's answer could not be read"),
    TooMany: (tooMany) => Effect.succeed(`more than ${tooMany.most}`),
  }),
);
```

`HostRefused`'s `reason` is one plain word: [errors](../reference/errors.md) lists them all.
