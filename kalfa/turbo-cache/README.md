# @kalfa/turbo-cache

Turborepo's remote cache as a Cloudflare Worker: the routes of turbo's Remote Cache API v8 that turbo calls, behind one bearer token, with each
artifact kept in an R2 bucket. Words: [GLOSSARY.md](./GLOSSARY.md).

It is private. Import `@kalfa/turbo-cache` for `serve`, the fetch handler over any bucket with R2's `put`, `get` and `head`. Import
`@kalfa/turbo-cache/cloudflare` for `TurboCache` and `layer({ bucket })`, which an app's own Alchemy Worker provides. The Layer brings the R2
bucket, the bucket's binding and the token's secret into the app's stack, the way Alchemy shares parts. The app keeps its own Worker and stack:

```ts
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as TurboCache from "@kalfa/turbo-cache/cloudflare";
import { Effect } from "effect";

export default Cloudflare.Worker(
  "TurboCache",
  { name: "my-turbo-cache", main: import.meta.url },
  Effect.gen(function* () {
    const cache = yield* TurboCache.TurboCache;

    return { fetch: cache.fetch };
  }).pipe(Effect.provide(TurboCache.layer({ bucket: "my-turbo-cache" }))),
);
```

This repo's Worker and stack are `fabrika/apps/turbo-cache`.

| Route                                  | What it does                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------- |
| `GET /v8/artifacts/:hash?slug=<team>`  | the artifact's bytes and its `x-artifact-*` headers; 404 when not kept                      |
| `HEAD /v8/artifacts/:hash?slug=<team>` | the same headers, no body                                                                   |
| `PUT /v8/artifacts/:hash?slug=<team>`  | keeps the body and the four `x-artifact-*` headers, 202                                     |
| `POST /v8/artifacts?slug=<team>`       | `{ "hashes": [...] }` in, each hash to `{ taskDurationMs, sha?, dirtyHash? }` or `null` out |
| `POST /v8/artifacts/events`            | taken and dropped                                                                           |
| `GET /v8/artifacts/status`             | `{ "status": "enabled" }`                                                                   |

turbo sends the team as `teamId` when it starts with `team_`, else as `slug`; either works. Every route needs `Authorization: Bearer <token>`. The
Worker holds only the token's SHA-256 (the secret `TURBO_TOKEN_SHA256`), so whoever deploys never needs the token itself. A wrong token is 401, a
name or header that cannot be kept is 400, anything else that is no route or no kept artifact is 404. Artifacts are kept as `<team>/<hash>` and
deleted after 30 days by the bucket's lifecycle rule.

## Runbook

### Make the token

The owner makes it on their own machine and keeps it out of every repo and chat. Only its hash goes to the deploy:

```sh
openssl rand -hex 32 > ~/turbo-token && chmod 600 ~/turbo-token
gh secret set TURBO_TOKEN < ~/turbo-token                         # in the repo whose CI reads the cache
printf %s "$(cat ~/turbo-token)" | sha256sum | cut -d' ' -f1      # the hash, safe to hand to whoever deploys
```

The token itself goes to each place that reads the cache: the Actions secret `TURBO_TOKEN`, and a cloud environment's network secret for the
cache's host.

### Deploy

From the app's folder (this repo's: `fabrika/apps/turbo-cache`), with a Cloudflare token that has Workers Scripts Edit, Workers R2 Storage Edit,
Account Settings Read and Secrets Store Edit on the one account. In a cloud session the proxy adds that token, so the value given here is a dummy:

```sh
CI=true NODE_USE_ENV_PROXY=1 CLOUDFLARE_API_TOKEN=dummy_dummy_dummy_dummy_dummy_dummy_0000 \
  TURBO_TOKEN_SHA256=<the hash> pnpm run deploy
```

`NODE_USE_ENV_PROXY=1` makes Node's `fetch` use the proxy. `CLOUDFLARE_ACCOUNT_ID` must be set too (it is, on this repo's cloud environment).
State lives in the account's Alchemy state store (the `alchemy-state-store` Worker, stack `turbo-cache`, stage `prod`), so it outlives the box.
A normal deploy passes no `--adopt`. The first deploy under the store finds no rows for the live Worker and bucket: run that one once as
`pnpm run deploy --adopt`, with `TURBO_TOKEN_SHA256` set as always. `CI=true` keeps the store's credentials file and URL out of the box and the
log. A cloud session needs host `alchemy-state-store.<account-subdomain>.workers.dev` on the environment's allowed hosts. With `--yes`, which the
script passes, a deploy may update the store Worker in place when Alchemy expects a newer store. Every deploy sets the secret from
`TURBO_TOKEN_SHA256`, so a deploy without the current hash locks out the current token.

### Rotate the token

1. Make a new token and set the Actions secret, as above.
2. Deploy with the new hash. From then on the old token gets 401.
3. Put the new token in each other place that reads the cache.

Between steps 1 and 2, CI's token does not match, so CI gets no cache hits; nothing fails.

### Check it

```sh
curl -s -o /dev/null -w '%{http_code}\n' -H 'Authorization: Bearer wrong' "https://<worker host>/v8/artifacts/status"   # 401
```

With the real token, `/v8/artifacts/status` answers `{"status":"enabled"}`. A cloud session needs the Worker's `workers.dev` host on the
environment's allowed hosts to reach it.

### A cloud box misses a few

On a cloud box, `turbo run test typecheck --affected` replays all but a handful, and a different handful each run. The Worker is not
the cause. The box's proxy answers each request with two headers, `Connection: close` and then `Connection: keep-alive`, and closes
the connection. turbo 2.11.13 builds in hyper 1.8.1, whose client lets the second header win, so it reuses the closed connection. That
request fails at once, and turbo counts a failed fetch as a miss without logging it, even at `-vvv`. hyper 1.12.0 keeps `close` once
it has seen it; the fix comes with a turbo release built on it. CI has no proxy and never sees this. The repro and the trace are on
https://github.com/kamp-us/tea-fabrika/issues/2695.
