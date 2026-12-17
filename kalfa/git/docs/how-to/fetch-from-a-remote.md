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
- `FetchFailed { url, code, stderr }`: git could not fetch, including a missing or wrong credential.
- `HistoryTooShort`: this repository is shallow, or the remote's history is cut.
- `TooMany` past `limits.refs`, `RefNotCommit` for a remote ref at a tag, and `TimedOut` past `limits.remote`.

A failed fetch adds no commit.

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
