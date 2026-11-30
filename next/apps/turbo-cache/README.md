# @kampus/turbo-cache

This repo's Turborepo remote cache: the Worker `tea-fabrika-turbo-cache` and the R2 bucket `tea-fabrika-turbo-cache`, declared and deployed through
Alchemy. `src/Server.ts` answers the routes turbo calls, `src/worker.ts` declares the Worker and bucket, and `alchemy.run.ts` is the stack.

| Route | What it does |
|---|---|
| `GET /v8/artifacts/:hash?slug=<team>` | the artifact's bytes and its `x-artifact-*` headers; 404 when not kept |
| `HEAD /v8/artifacts/:hash?slug=<team>` | the same headers, no body |
| `PUT /v8/artifacts/:hash?slug=<team>` | keeps the body and the four `x-artifact-*` headers, 202 |
| `POST /v8/artifacts?slug=<team>` | `{ "hashes": [...] }` in, each hash to `{ taskDurationMs, sha?, dirtyHash? }` or `null` out |
| `POST /v8/artifacts/events` | taken and dropped |
| `GET /v8/artifacts/status` | `{ "status": "enabled" }` |

turbo sends the team as `teamId` when it starts with `team_`, else as `slug`; either works. Every route needs `Authorization: Bearer <token>`. The
Worker holds only the token's SHA-256 (the secret `TURBO_TOKEN_SHA256`), so whoever deploys never needs the token itself. Artifacts are kept as
`<team>/<hash>` and deleted after 30 days by the bucket's lifecycle rule.

## Runbook

### Make the token

The owner makes it on their own machine and keeps it out of every repo and chat. Only its hash goes to the deploy:

```sh
openssl rand -hex 32 > ~/turbo-token && chmod 600 ~/turbo-token
printf %s "$(cat ~/turbo-token)" | sha256sum | cut -d' ' -f1    # the hash, safe to hand to whoever deploys
```

The token itself goes to each place that reads the cache: the Actions secret `TURBO_TOKEN`, and a cloud environment's network secret for the
cache's host.

### Deploy

From a cloud session with the Cloudflare token of [the rotate runbook](../../../.kalfa/runbooks/rotate-cloudflare-token.md) (its three permissions
are the ones Alchemy needs here), in this folder:

```sh
CI=true NODE_USE_ENV_PROXY=1 CLOUDFLARE_API_TOKEN=dummy_dummy_dummy_dummy_dummy_dummy_0000 \
  TURBO_TOKEN_SHA256=<the hash> pnpm run deploy
```

The proxy swaps the dummy for the real token. `NODE_USE_ENV_PROXY=1` makes Node's `fetch` use the proxy. `CLOUDFLARE_ACCOUNT_ID` is already set on
the environment. State is local and lost with the box, so the deploy passes `--adopt` and takes over the live Worker and bucket by name. Every deploy
sets the secret from `TURBO_TOKEN_SHA256`, so a deploy without the current hash locks out the current token. To rotate, make a new token, deploy with
its hash, then update each reader.

### Check it

```sh
curl -s -o /dev/null -w '%{http_code}\n' -H 'Authorization: Bearer wrong' "https://<worker host>/v8/artifacts/status"   # 401
```

With the real token, `/v8/artifacts/status` answers `{"status":"enabled"}`. The Worker's host is `tea-fabrika-turbo-cache.<account-subdomain>.workers.dev`;
a cloud session needs it on the environment's allowed hosts to reach it.
