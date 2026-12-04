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

Use Node 26 or newer. The package needs `effect` as a peer, at the version it is built with, 4.1.3 today. It depends on
`@kalfa/git`, `@kalfa/config` and `@kalfa/diagnostics`. The `/github` entry point also needs `@kalfa/github`, an
optional peer. `vitest` and `@effect/vitest` are optional peers, needed only by `/test`.

```sh
npm install @kalfa/codehost effect@4.1.3
npm install @kalfa/github # only for @kalfa/codehost/github
```

It is not on npm yet. Until its first release, pack it with its three dependencies from a checkout of its source
repository, and install the archives:

```sh
pnpm install
for p in codehost git config diagnostics; do pnpm --filter @kalfa/$p pack --pack-destination ~/kalfa-packs; done
npm install ~/kalfa-packs/kalfa-codehost-0.0.0.tgz ~/kalfa-packs/kalfa-git-0.0.0.tgz \
  ~/kalfa-packs/kalfa-config-0.0.0.tgz ~/kalfa-packs/kalfa-diagnostics-0.0.0.tgz effect@4.1.3
```

For `/github`, also build and pack `@kalfa/github` as its own docs say, and install that archive too.

The archive holds the package's TypeScript source today. Node does not run TypeScript inside `node_modules`, so run your
program through a tool that compiles it, such as `tsx` or a bundler.

## Entry points meant for outside use

| Import | What it gives |
|---|---|
| `@kalfa/codehost` | The services (`CodeHost` and one writer for each kind of write), `Read` and `Write`, `AccessGrant`, `ChangeRequests`, the values, the errors and the settings. |
| `@kalfa/codehost/memory` | A host held in memory, with controls to seed and change it, for your tests. |
| `@kalfa/codehost/github` | The host over `@kalfa/github`'s client: with the client's own login, or with one access grant. |

`@kalfa/codehost/test` holds the laws every host adapter passes. It is for an adapter's author, not meant for outside
use, and will leave the published entry points before the first release: use `/memory` as your fake instead.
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
