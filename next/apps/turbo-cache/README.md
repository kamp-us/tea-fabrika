# @kampus/turbo-cache

This repo's Turborepo remote cache: the Worker `tea-fabrika-turbo-cache` and the R2 bucket `tea-fabrika-turbo-cache`, built from `@kalfa/turbo-cache`
(`deployment` in `kalfa/turbo-cache/src/cloudflare/Worker.ts`; that package's README lists the routes). `src/worker.ts` names them and
`alchemy.run.ts` is the stack. This folder holds only what is this repo's own: the names, the stack and the runbook. The names stay as first deployed,
so `--adopt` takes over the live Worker and bucket.

## Runbook

Nothing here holds a secret value. The token is made and kept by its owner; only its hash goes to Cloudflare.

### Deploy

From a shell that can reach `api.cloudflare.com` with the deploy token, in this folder:

```sh
CI=true \
NODE_USE_ENV_PROXY=1 \
CLOUDFLARE_ACCOUNT_ID=<the account id> \
CLOUDFLARE_API_TOKEN=<the deploy token> \
TURBO_TOKEN_SHA256=<the token's SHA-256, hex> \
pnpm run deploy
```

`pnpm run deploy` is `alchemy deploy alchemy.run.ts --stage prod --adopt --yes`. State is local (`.alchemy/`, ignored by git), so a deploy from a fresh
box takes over the existing Worker `tea-fabrika-turbo-cache` and bucket `tea-fabrika-turbo-cache` by name (`--adopt`). The deploy prints the Worker's
`workers.dev` URL, which goes in `CI_CONFIG` as `turbo_api`. It was first deployed on 2026-11-28 (Pacific), from `kalfa/turbo-cache` before the stack
moved here with the same stack name, stage, logical ids and resource names.

`NODE_USE_ENV_PROXY=1` makes Node's `fetch` use `HTTPS_PROXY`. Without it, a deploy from a cloud box behind a proxy fails
with `ENOTFOUND`. It is harmless where no proxy is set.

The deploy token is an account API token with these permissions, read from what Alchemy 2.0.0-beta.85 calls for the resources here
(`@alchemy.run/cloudflare/src/Workers/WorkerProvider.ts`, `src/R2/Bucket.ts`, `src/Auth/AuthProvider.ts`):

| Permission | Why |
|---|---|
| Account, Workers Scripts, Edit | upload the script and its secret, turn on its `workers.dev` route, read the account's subdomain |
| Account, Workers R2 Storage, Edit | create the bucket and set its lifecycle rule |
| Account, Account Settings, Read | read the account |

Alchemy's Cloudflare state store (`Cloudflare.state()`), which would keep state between boxes, is not used: it deploys its own Worker with a Durable
Object and keeps its key in Secrets Store, so it would also need Account, Secrets Store, Edit.

### Make the token and set it

The owner makes the token on their own machine and never sends it anywhere but GitHub:

```sh
openssl rand -hex 32 > ~/turbo-token            # the token; keep it out of every repo and chat
chmod 600 ~/turbo-token
gh secret set TURBO_TOKEN --repo kamp-us/tea-fabrika < ~/turbo-token
printf %s "$(cat ~/turbo-token)" | sha256sum | cut -d' ' -f1    # the hash: the only thing that goes to Cloudflare
```

To put a new hash on the Worker, deploy again with it (the one command):

```sh
CI=true NODE_USE_ENV_PROXY=1 CLOUDFLARE_ACCOUNT_ID=<id> CLOUDFLARE_API_TOKEN=<token> TURBO_TOKEN_SHA256=<new hash> pnpm run deploy
```

### What CI and the boxes set

CI (`.github/workflows/check.yaml`, owned by another pull request) sets:

| Variable | Value | From |
|---|---|---|
| `TURBO_API` | the Worker's URL | the `CI_CONFIG` repository variable, key `turbo_api` |
| `TURBO_TEAM` | `tea-fabrika` | the `CI_CONFIG` repository variable, key `turbo_team` |
| `TURBO_TOKEN` | the token | the Actions secret `TURBO_TOKEN` |

CI writes to the cache. Agent boxes and the laptop read only: they also set `TURBO_REMOTE_CACHE_READ_ONLY=1`. Read-only is honored by the client, so
anyone with the token could still write. Fork pull requests get no secrets, so they run with no remote cache. When the cache is down, a lookup is a
miss, not a red check.

### Rotate

1. Make a new token and set the GitHub secret, as above.
2. Deploy with the new hash. From then on the old token gets 401.
3. Give the new token to each other place that reads the cache (a box's network secret, the laptop's keychain).

Between steps 1 and 2, CI's token does not match, so CI runs with no cache hits; nothing fails.

### Check it

```sh
curl -s -o /dev/null -w '%{http_code}\n' -I -H 'Authorization: Bearer wrong' "$TURBO_API/v8/artifacts/0123456789abcdef?slug=tea-fabrika"   # 401
```

With the real token, `GET /v8/artifacts/status` answers `{"status":"enabled"}`, and a `HEAD` of a hash never put answers 404.
