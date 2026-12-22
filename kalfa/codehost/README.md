# @kalfa/codehost

Read and write a code host, such as GitHub, with Effect, in the host's own words and none of one host's names. Read
change requests, reviews, checks, issues, issue comments and host settings. Make a commit on a branch with no clone,
comment, open and close change requests, post checks, and ask for a short-lived access grant. A host held in memory
answers every call for your tests, and a host over GitHub answers them for real. A call never guesses: it fails with a
typed error instead.

```ts
import { ChangeRequest, CodeHost, Read } from "@kalfa/codehost";
import { Effect } from "effect";

const program = Effect.gen(function* () {
  const host = yield* CodeHost.CodeHost;
  const one = yield* host.get(Read.Read.changeRequest(id)); // Option<ChangeRequest>
  const live = yield* host.get(
    Read.Read.changeRequests(repository, new ChangeRequest.Filter({ states: ["Draft", "Open"] })),
  ); // ReadonlyArray<ChangeRequest>, ordered by number
  return { one, live };
}); // Effect<..., HostUnavailable | HostRefused | HostUnreadable | TooMany, CodeHost>
```

## Install

```sh
npm install @kalfa/codehost effect
npm install @kalfa/github # only for @kalfa/codehost/github and @kalfa/codehost/github/webhook
```

The package needs `effect` as a peer, 4.2 or newer. It depends on `@kalfa/git`, `@kalfa/config` and
`@kalfa/diagnostics`. The `/github` and `/github/webhook` entry points also need `@kalfa/github`, an optional peer that only they use.
If your own code imports from `@kalfa/git` or `@kalfa/config`, as the docs' examples do, install that package too.
The package imports no Node module, and its build checks that.

The archive holds the built JavaScript, its types, and the source its maps point into.

## Entry points meant for outside use

| Import                           | What it gives                                                                                                                                                  |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kalfa/codehost`                | The services (`CodeHost` and one writer for each kind of write), `Read` and `Write`, `AccessGrant`, `ChangeRequests`, the values, the errors and the settings. |
| `@kalfa/codehost/memory`         | A host held in memory, with controls to seed and change it, for your tests.                                                                                    |
| `@kalfa/codehost/github`         | The host over `@kalfa/github`'s client: with the client's own login, or with one access grant.                                                                 |
| `@kalfa/codehost/github/webhook` | For an app that receives GitHub's webhooks: the events a watch wakes on, and what one checked delivery describes. No layer and no grant.                       |
| `@kalfa/codehost/local`          | A host kept on one computer: branches and patch sets in Git, change requests, reviews and checks in one SQLite file the app hands it.                          |

`internal/` and test files are private. `@kalfa/codehost/package.json` is exported for tools that read the manifest.

## Documentation

- [Tutorial](docs/tutorials/index.md): hold a host in memory, read a change request, list the open ones, and see an
  absent one come back as none.
- [How-to guides](docs/how-to/index.md): read change requests, reviews and checks, issues and issue comments page by
  page, closing issues and host settings; test on the memory host; make a commit, comment, open and close, post a check, record every write;
  ask for an access grant; connect to GitHub.
- [Reference](docs/reference/index.md): every read, write, value, error, setting and span of the entry points above,
  the memory host's controls, and every route the GitHub host sends.
- [Explanation](docs/explanation/index.md): why one contract for every host, what the GitHub adapter does beyond one
  request, why a grant needs a proof, and why the context is a trusted line.

The words the package uses are in [GLOSSARY.md](GLOSSARY.md).
