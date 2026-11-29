# @kalfa/turbo-cache

Turborepo's remote cache as one small Cloudflare Worker and one R2 bucket, declared through Alchemy. It answers the routes of turbo's Remote Cache API
v8 that turbo calls (read from `crates/turborepo-api-client/src/lib.rs` and `crates/turborepo-cache/src/http.rs` in vercel/turborepo):

| Route | What it does |
|---|---|
| `GET /v8/artifacts/:hash?slug=<team>` | the artifact's bytes, with the `x-artifact-duration`, `x-artifact-tag`, `x-artifact-sha` and `x-artifact-dirty-hash` it was put with; 404 when not kept |
| `HEAD /v8/artifacts/:hash?slug=<team>` | the same headers, no body |
| `PUT /v8/artifacts/:hash?slug=<team>` | keeps the body and those four headers, 202 |
| `POST /v8/artifacts?slug=<team>` | the batch query: `{ "hashes": [...] }` in, each hash mapped to `{ "taskDurationMs": n, "sha"?, "dirtyHash"? }` or `null` out |
| `POST /v8/artifacts/events` | turbo's hit and miss events: taken and dropped |
| `GET /v8/artifacts/status` | `{ "status": "enabled" }` |

turbo sends the team as `teamId` when it starts with `team_`, else as `slug`; either works. Every route needs `Authorization: Bearer <token>`. The
Worker holds only the token's SHA-256 (the secret `TURBO_TOKEN_SHA256`), hashes the token a request shows, and compares the two hashes in constant
time with Effect's `Mac.timingSafeEqual`. So the token itself is never on Cloudflare, and the hash alone opens nothing. A wrong or missing token is
401, a hash, team, header or batch body that cannot be read is 400, a path that is no route is 404, and a method a route does not take is 405.
Artifacts live in the bucket as `<team>/<hash>` and are deleted after 30 days (or the `keptDays` a repo gives) by the bucket's own lifecycle rule.

The code: `src/Server.ts` is the HTTP face, `src/Artifacts.ts` the store protocol, `src/MemoryArtifacts.ts` the memory store, `src/cloudflare/` the R2
store and `deployment(names)`, which gives the bucket and the Worker under a repo's own names. The laws (`src/Server.test.ts`) run on the memory store
and on the R2 store over an in-memory bucket stand-in.

A repo deploys it from its own folder: a module that calls `deployment({ worker, bucket, main: import.meta.url })` and default-exports the Worker,
and an `alchemy.run.ts` that yields it. This repo's is `next/apps/turbo-cache`, with its runbook.
