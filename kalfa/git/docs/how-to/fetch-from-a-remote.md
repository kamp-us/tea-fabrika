# How to fetch from a remote

`fetch` reads a remote's refs and adds their commits to the repository. It moves no ref of yours: you read what it
answers and move refs yourself.

## Fetch by name or by URL

```ts
import * as Credentials from "@kalfa/git/Credentials";
import * as Ref from "@kalfa/git/Ref";
import * as Remote from "@kalfa/git/Remote";
import * as Repository from "@kalfa/git/Repository";
import { Config, Effect, Layer, Option, Schema } from "effect";

const fetchMain = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  const under = Schema.decodeSync(Ref.RefName)("refs/heads/main");
  const origin = Remote.named(Schema.decodeSync(Remote.Name)("origin"));
  const [main] = yield* repo.fetch({ remote: origin, under }); // [] when the remote holds no such ref
  return main;
});

// Or by URL, with no name in the config.
const byUrl = Remote.url(Schema.decodeSync(Remote.Url)("https://git.example.test/team/app.git"));
```

`under` names a ref and everything below it: `refs/heads` fetches every branch. A named remote's URL is read from the
repository's config exactly, and must be one `Remote.Url` takes: `https`, `file://`, an absolute path, or `http` to
`127.0.0.1` or `[::1]` only. See [`Remote`](../reference/remote-and-credentials.md#what-url-takes).

## Give it credentials

A fetch needs a `Credentials` service. For a remote that needs none, a local path, a public repository or a memory
remote, provide `Credentials.none`:

```ts
fetchMain.pipe(Effect.provide(Credentials.none));
```

For a private remote, write a layer that answers each URL. This one gives a token from the environment to one host only:

```ts
const TokenCredentials = Layer.effect(Credentials.Credentials)(
  Effect.gen(function* () {
    const token = yield* Config.Redacted("GIT_TOKEN");
    return {
      ask: (url: Remote.Url) =>
        URL.canParse(url) && new URL(url).host === "git.example.test"
          ? Effect.succeed(
              Option.some(
                new Credentials.Credential({ username: "x-access-token", password: token }),
              ),
            )
          : Effect.succeed(Option.none()),
    };
  }),
);
```

The service is asked once per fetch, with the URL git will use. Fail with `NoCredential { url }` when you cannot give one.
The git adapter hands the credential to git for that one transfer and keeps it out of every command line, log and
failure.

## Read what can fail

- `NoSuchRemote`: the config has no remote of that name.
- `BadRemoteUrl`: the named remote has several URLs, or one `Remote.Url` refuses.
- `FetchFailed { url, code, stderr }`: git could not fetch, including a missing or wrong credential, or a strict fetch
  brought an object git refuses.
- `HistoryTooShort`: this repository is shallow, or the remote's history is cut.
- `TooMany` past `limits.refs`, `RefNotCommit` for a remote ref at a tag, and `TimedOut` past `limits.remote`.

A failed fetch adds no commit.

## Fetch a bundle you do not trust

An absolute path is a remote, and a bundle file is one. Read its header first, since a fetch says nothing of what else the
bundle holds, and then fetch with `strict`, so git checks every object before any is added:

```ts
import * as Bundle from "@kalfa/git/Bundle";
import type { CommitId } from "@kalfa/git/CommitId";

const work = Schema.decodeSync(Ref.RefName)("refs/heads/work");

class OtherBase extends Schema.TaggedError<OtherBase>()("OtherBase", { needs: Schema.String }) {}

const take = (path: Remote.Url, start: Uint8Array, base: CommitId) =>
  Effect.gen(function* () {
    const header = yield* Effect.fromResult(Bundle.header(start, work)); // BadHeader for any other shape
    if (header.needs !== base) return yield* new OtherBase({ needs: header.needs });
    const repo = yield* Repository.Repository;
    return yield* repo.fetch({ remote: Remote.url(path), under: work, strict: true });
  });
```

A bundle on another base fails with an error of your own, since `[]` from `fetch` means the remote holds no such ref.

`start` is the first part of the file, with a size you choose. Keep the file where the program that made it cannot change
it, since the fetch reads it again. See [`Bundle`](../reference/bundle.md) for what a header
may hold, and [`fetch`](../reference/repository.md#fetch) for what strict checks
and what it does not bound.

## Fetch in a test

The memory adapter fetches from other memory stores. Give its layer a `Remotes` value that names each remote and maps
its URL to a store:

```ts
import * as MemoryRepository from "@kalfa/git/memory";

const originUrl = Schema.decodeSync(Remote.Url)("https://git.example.test/team/app.git");
const remotes: MemoryRepository.Remotes = {
  names: new Map([[Schema.decodeSync(Remote.Name)("origin"), originUrl]]),
  stores: new Map([[originUrl, Effect.succeed(remoteStore)]]),
};

MemoryRepository.layer(store, settings, remotes);
```

`remoteStore` is a store you seeded, as in [How to test against a repository in memory](test-with-a-memory-store.md).
It is read as it is at each fetch.
