# Read your first change request

In this tutorial we will write a small program that holds a code host in memory, reads one change request from it, lists
the open ones, and asks for a number the host does not have.

You need Node 26 or newer, pnpm, and a terminal.

## Make a folder for the program

The package is not on npm until its first release, so first we pack it from a checkout of its source repository, with
the three packages it depends on. In the checkout, run:

```sh
pnpm install
for p in codehost git config diagnostics; do pnpm --filter @kalfa/$p pack --pack-destination ~/kalfa-packs; done
```

Then make an empty folder and install the four archives with `effect`, their peer:

```sh
mkdir demo && cd demo
npm init -y
npm pkg set type=module
npm install ~/kalfa-packs/kalfa-codehost-0.0.0.tgz ~/kalfa-packs/kalfa-git-0.0.0.tgz \
  ~/kalfa-packs/kalfa-config-0.0.0.tgz ~/kalfa-packs/kalfa-diagnostics-0.0.0.tgz effect@4.1.3
npm install --save-dev tsx
```

Today the archive holds the package's TypeScript source, and Node does not run TypeScript inside `node_modules`, so we
run the program with `tsx`.

## Read one change request

Make a file named `host.ts` with this text:

```ts
import { Author, ChangeRequest, CodeHost, HostAccount, Read, RepositoryPath, Settings } from "@kalfa/codehost";
import * as MemoryHost from "@kalfa/codehost/memory";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Effect, Option, Result, Schema } from "effect";

const repository = Schema.decodeSync(RepositoryPath.RepositoryPath)("acme/board");
const main = Schema.decodeSync(Ref.BranchName)("main");
const ada = new HostAccount.HostAccount({ id: HostAccount.AccountId.make(7), name: "ada" });

// The fields of a change request from a branch of the same repository into main.
const fields = (number: number, branch: string, title: string) => ({
  id: new ChangeRequest.ChangeRequestId({ repository, number: ChangeRequest.ChangeNumber.make(number) }),
  source: new ChangeRequest.SourceBranch({
    repository: Option.some(repository),
    name: Schema.decodeSync(Ref.BranchName)(branch),
  }),
  target: main,
  newest: Schema.decodeSync(CommitId)(String(number).repeat(40)),
  title,
  description: "",
  author: new Author.Account({ account: ada }),
});

const fixTypo = new ChangeRequest.Open(fields(1, "fix-typo", "Fix a typo"));
const newPage = new ChangeRequest.Draft(fields(2, "new-page", "Add a page"));

// A host with the two change requests.
const seeded = Result.getOrThrow(
  Result.flatMap(MemoryHost.add(MemoryHost.empty, fixTypo), (host) => MemoryHost.add(host, newPage)),
);

const settings: Settings.Values = { most: Settings.Most.make(500) };

const program = Effect.gen(function* () {
  const host = yield* CodeHost.CodeHost;

  const one = yield* host.get(Read.Read.changeRequest(fixTypo.id));
  console.log(Option.map(one, (each) => `${each._tag}: ${each.title}`));
});

Effect.runPromise(program.pipe(Effect.provide(MemoryHost.layer(seeded, settings))));
```

`seeded` is a host that holds two change requests: an open one and a draft. `settings` is the one value every read
takes, the most items a list may hold. `program` asks the `CodeHost` service for change request 1, and the memory
host's layer gives that service.

Run it:

```sh
npx tsx host.ts
```

It prints:

```
{ _id: 'Option', _tag: 'Some', value: 'Open: Fix a typo' }
```

A read of one change request answers an `Option`: the host may not have it.

## List the open change requests

Now we ask for a list. Add these lines at the end of `program`, after the `console.log` line:

```ts
  const filter = new ChangeRequest.Filter({ states: ["Open"] });
  const open = yield* host.get(Read.Read.changeRequests(repository, filter));
  console.log(open.map((each) => each.id.number));
```

The filter passes only change requests in the `Open` state, so the draft stays out.

Run it again:

```sh
npx tsx host.ts
```

One more line appears:

```
[ 1 ]
```

Drop the filter's `states`, as `new ChangeRequest.Filter({})`, and the list is `[ 1, 2 ]`, ordered by number.

## Ask for a number the host does not have

Add these lines at the end of `program`:

```ts
  const absent = new ChangeRequest.ChangeRequestId({ repository, number: ChangeRequest.ChangeNumber.make(99) });
  console.log(yield* host.get(Read.Read.changeRequest(absent)));
```

Run it once more:

```sh
npx tsx host.ts
```

The last line is:

```
{ _id: 'Option', _tag: 'None' }
```

The host has no change request 99, so the answer is none. That is not a failure: a read fails only when the host could
not answer, said no, or answered something the package cannot read.

## What we did

We built a host in memory, read one change request, listed the open ones with a filter, and saw an absent one come back
as none. A program written this way runs on GitHub unchanged: swap `MemoryHost.layer` for `CodeHostGitHub.layer`, as
[How to connect to GitHub](../how-to/connect-to-github.md) shows.
