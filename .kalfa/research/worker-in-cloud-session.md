---
summary: Whether a Claude Code cloud session can run a Cloudflare Worker with a Durable Object locally (wrangler, workerd, Alchemy's dev mode), run its tests (vitest with Cloudflare's plugin, or Alchemy's test helper), and deploy it; which hosts, keys and tools each needs; tried for real in a cloud session on 2026-11-29, every claim cited
---

# Can a cloud session run, test and deploy a Worker through Alchemy?

Question ([issue 2612](https://github.com/kamp-us/tea-fabrika/issues/2612)): fabrikalfa is planned as a Cloudflare Worker
with a Durable Object, run the same way locally and in the cloud through Alchemy. Agents now work from Claude Code cloud
sessions: a Linux container whose outbound HTTPS goes through a proxy with a host allowlist. Can such a session run the
Worker locally, run its tests, and deploy it? What does each need, and what fails?

Tried on 2026-11-29 in one cloud session (Linux x86_64, Node 26.13.0), in a scratch folder outside the repo, plus runs
of the repo's own tests in `next/`. "Tried" below means I ran it and saw the result. "From source" means I read the
installed package's code but did not run that path. A line marked "my reading" is mine, not a source's claim.

## The short answer

1. **Run locally: yes, works today, no key and no Cloudflare host needed.** Both `wrangler dev` and `alchemy dev`
   started a Worker with one Durable Object, and `curl` got the right answers (count 1, 2, then 1 for a new name).
   Tried.
2. **Run tests: yes, works today, no key needed.** Cloudflare's vitest plugin passed 2 of 2 tests inside workerd, on
   vitest 4.1 and on vitest 5.1. Alchemy's own vitest helper in local mode (`dev: true`) passed 1 of 1. The repo's own
   Alchemy and workerd tests in `next/` pass here too. Tried.
3. **Deploy: no, not as the session stands.** The proxy refuses `api.cloudflare.com`, `dash.cloudflare.com` and
   `workers.cloudflare.com` (HTTP 403). A deploy also needs a Cloudflare API token, which the session does not have.
   With the host allowed and a token saved as a network secret, it should work, but I did not test that (the brief
   said not to). From source and from the proxy's refusals.

How sure: about 95% for 1 and 2 (seen working). About 70% that deploy works once the host and token are in place: the
doubt is whether the proxy's token injection fits how Alchemy and wrangler send the token, and which other hosts a
real deploy touches. One real deploy with a throwaway token would settle it.

## 1. Running the Worker locally

### What I ran

A tiny Worker: `fetch` reads a name from the path, calls a Durable Object named after it, and the object adds one to a
number in its storage.

- **wrangler 4.169.1** (`wrangler dev`, config in `wrangler.jsonc` with one `durable_objects` binding and a
  `new_sqlite_classes` migration). It started in about 15 seconds and served `count=1`, `count=2`, `count=1`. Tried.
- **Alchemy 2.0.0-beta.87** (`alchemy dev --no-input`), the same Worker written as `Cloudflare.Worker` and
  `Cloudflare.DurableObject` with `Cloudflare.DurableObjectState`, in the shape of Alchemy's own
  [`cloudflare-email` example](https://github.com/alchemy-run/alchemy/blob/449ba5c01d34686a6ecf0c3438007ee238b58ecc/examples/cloudflare-email/src/Api.ts),
  with `Alchemy.localState()`. It started workerd in about 6 seconds at `http://localhost:1337` and served the same
  answers. Tried.

Neither needed a Cloudflare account, key or login.

### Tools

- **Node** (26.13.0 is already in the image) and npm or pnpm. The public npm registry is reachable by default.
- **workerd** comes as a prebuilt binary in the optional package `@cloudflare/workerd-linux-64`. npm 11 skipped
  workerd's install script ("not yet covered by allowScripts") and the binary still ran, because the platform package
  carries it. Tried. The repo's pnpm settings already allow workerd's build (`pnpm-workspace.yaml`, `workerd: true`).
- **Alchemy needs `@effect/platform-node`** next to it. Without it the CLI stops with "could not load the required peer
  dependency". Tried.

### What fails, and why it does not matter

- **wrangler's `Request.cf` fetch.** wrangler tries to download `https://workers.cloudflare.com/cf.json` (the sample
  `request.cf` data; the URL is in miniflare's code) and the proxy refuses it. wrangler prints a warning and uses a
  default placeholder. Only code that reads `request.cf` (country, colo and similar) would see fake values. Tried.
- **Alchemy's telemetry.** `alchemy dev` sends traces and metrics to `otel.alchemy.run`, which this session cannot
  reach (DNS fails), so it logs a long warning every minute. It does not stop the Worker. Setting `DO_NOT_TRACK=1` or
  `ALCHEMY_TELEMETRY_DISABLED=1` turns it off
  ([Attributes.ts](https://github.com/alchemy-run/alchemy/blob/449ba5c01d34686a6ecf0c3438007ee238b58ecc/packages/alchemy/src/Telemetry/Attributes.ts));
  my test run with `DO_NOT_TRACK=1` showed no such warning. The repo's own tests already set `DO_NOT_TRACK`
  (for example `next/apps/fabrika/src/brain-life.integration.test.ts`). Tried.
- **Docs hosts are blocked too.** `alchemy.run` (and its `llms.txt`) and `developers.cloudflare.com` both answer 403.
  An agent cannot read those docs from the session. GitHub's raw files and a `git clone` of the public Alchemy repo do
  work, so the examples and source are the readable docs. Tried.
- **`localhost` is fine.** The proxy's `no_proxy` list holds `localhost` and `127.0.0.1`, so `curl` to the local Worker
  does not go through the proxy. Tried.

## 2. Running the tests

### Cloudflare's vitest plugin

- `@cloudflare/vitest-pool-workers` is **deprecated**. Its README says it "has been renamed to
  `@cloudflare/vitest-plugin`" and gets no more updates
  ([npm](https://www.npmjs.com/package/@cloudflare/vitest-pool-workers)). New work should use
  [`@cloudflare/vitest-plugin`](https://www.npmjs.com/package/@cloudflare/vitest-plugin) (1.10.1 today). From source.
- The plugin's config is `plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })]`. Its peer range
  is `vitest ^4.1.0 || ^5.0.0`, so it fits the repo's vitest 5.1.2. From the package.
- Two tests ran inside workerd: one calls the Worker through `exports.default.fetch` (from `cloudflare:workers`), one
  uses `runInDurableObject` from `cloudflare:test` to read the object's storage. **2 of 2 passed on vitest 4.1.12, and
  again on vitest 5.1.2.** About 1 second of test time. Tried.
- It needs a `wrangler.jsonc`, which an Alchemy project does not have (Alchemy writes its own config). My reading: for
  an Alchemy Worker, the plugin would need a small hand-kept wrangler config for tests, a second description of the
  same Worker. That is a design cost, not a cloud-session problem.

### Alchemy's own test helper

- `@alchemy.run/test/Vitest` gives `Test.make({ providers, state, dev: true })`. With `dev: true`, "resources like
  Cloudflare Workers run locally via workerd"
  ([Core.ts](https://github.com/alchemy-run/alchemy/blob/449ba5c01d34686a6ecf0c3438007ee238b58ecc/packages/alchemy-test/src/Core.ts)).
  `ALCHEMY_TEST_DEV=1` forces a whole suite into local mode. From source.
- My test deployed the stack locally in `beforeAll`, called the Worker over HTTP twice and checked `count=1` then
  `count=2`. **1 of 1 passed, in about 10 seconds.** Tried.
- It needs **vitest 5** (peer `vitest ^5.0.4`). npm refused to install it next to vitest 4. Tried.
- Alchemy's own examples run their tests with `bun test` and deploy to the real cloud by default
  ([cloudflare-durable-object-sql test](https://github.com/alchemy-run/alchemy/blob/449ba5c01d34686a6ecf0c3438007ee238b58ecc/examples/cloudflare-durable-object-sql/test/integ.test.ts)).
  Only `dev: true` keeps a test local. From source.

### The repo's own tests in `next/`

The repo already runs Workers on workerd through Alchemy's local runtime: `next/packages/libfabrika` depends on
`alchemy`, `@alchemy.run/cloudflare` and `@alchemy.run/cloudflare-runtime` (all 2.0.0-beta.85, with a local patch on
the runtime listed in `pnpm-workspace.yaml`), and `next/packages/libfabrika/src/node/dev/dev.ts` drives
`RuntimeLifecycle` from `@alchemy.run/cloudflare-runtime`. Nothing in the repo uses wrangler or the Cloudflare vitest
plugin, and nothing deploys: `CLOUDFLARE_API_TOKEN` appears only in tests that delete it from the environment.

The `.integration.` tests are allowed in a cloud session: `vitest.hostrun.ts` lets them start when
`CLAUDE_CODE_REMOTE=true` on Linux, and this session sets it. I ran three of them here:

| Test file | Result |
|---|---|
| `next/packages/libfabrika/src/node/dev/dev.laws.integration.test.ts` | 5 of 5 passed, 4.7 s (uses stand-ins, no workerd) |
| `next/apps/fabrika/src/exam/twin.integration.test.ts` | 84 of 84 passed, 6.7 s (reads source, no workerd) |
| `next/apps/fabrika/src/brain-life.integration.test.ts` | 5 of 5 passed, 56 s (starts the local brain on a real workerd) |

pnpm printed "node_modules are out of sync with your lockfile" before each run. The tests still passed. My reading:
the session's install is a little behind `main`; `pnpm install --frozen-lockfile` would fix it.

## 3. Deploying

Not tried, as the brief asked. What it needs, from source and from the proxy:

- **A Cloudflare API token and the account ID.** Alchemy's Cloudflare provider reads `CLOUDFLARE_API_TOKEN` (or the
  older `CLOUDFLARE_API_KEY` with `CLOUDFLARE_EMAIL`), `CLOUDFLARE_ACCOUNT_ID`, and an optional
  `CLOUDFLARE_API_BASE_URL` (from `@distilled.cloud/cloudflare`'s `src/credentials.ts`, a dependency of
  [`@alchemy.run/cloudflare`](https://www.npmjs.com/package/@alchemy.run/cloudflare)). It can also use an Alchemy
  profile with an OAuth login (`alchemy profile edit --add Cloudflare`, per the
  [example's README](https://github.com/alchemy-run/alchemy/blob/449ba5c01d34686a6ecf0c3438007ee238b58ecc/examples/cloudflare-durable-object-sql/README.md)),
  but that login is a device flow on `dash.cloudflare.com`, meant for a person at a browser. wrangler reads the same
  `CLOUDFLARE_API_TOKEN`. From source.
- **The host `api.cloudflare.com`.** Alchemy's API base URL is `https://api.cloudflare.com/client/v4`. The proxy refuses
  it today (403). Tried.
- **The Worker's own URL**, if the session should call the deployed Worker: a `*.workers.dev` name or a custom domain.
  The environment allowlist takes exact host names only, no wildcards, so each Worker's host must be listed by name.
  From the environment tools' rules.
- **Where Alchemy keeps state.** With `Alchemy.localState()` the state lives in `.alchemy/` in the working folder, and a
  cloud session's container is thrown away, so a later session would not know what was deployed. Alchemy's examples
  that deploy for real use `Cloudflare.state()`, which keeps state in Cloudflare
  ([cloudflare-email `alchemy.run.ts`](https://github.com/alchemy-run/alchemy/blob/449ba5c01d34686a6ecf0c3438007ee238b58ecc/examples/cloudflare-email/alchemy.run.ts)).
  My reading: a cloud session that deploys needs that remote state, or state kept somewhere that outlives the container.
- **`alchemy plan` works offline** with local state: it printed "1 to create, 1 binding changes" with no key and no
  Cloudflare host. Tried.

How a session would get the token: the session's credential tool saves a key as a network secret for one host, and the
proxy adds it to requests to that host, which also allows the host. The tool's notes say to give the CLI a dummy token
in the same format, which the proxy replaces. Alchemy and wrangler send the token as `Authorization: Bearer`, which is
the form the tool expects. My reading, not tested.

What this costs, roughly: one environment change (allow `api.cloudflare.com`, plus any Worker host to call), one saved
token scoped to Workers and Durable Objects on one account, and a choice of where Alchemy's state lives.

## What this cannot tell us

- No real deploy ran, so I do not know every host a deploy touches (for example the workers.dev subdomain check or
  asset uploads), or whether the proxy's token injection works with Alchemy's client.
- I tried one Worker with one Durable Object using storage get and put. I did not try Durable Object SQL, alarms,
  WebSockets, D1, R2 or Workers with assets.
- I tried Alchemy 2.0.0-beta.87; the repo pins 2.0.0-beta.85 with a patch. Alchemy v2 is in beta and its README warns of
  breaking changes.
- `alchemy dev` uses port 1337 by default. Two sessions in one container, or two dev runs, may clash. I did not test it.
- One session, one day. The proxy's allowlist is per environment, so another environment may allow more or less.

## Sources

Alchemy (repo at commit 449ba5c, read through a `git clone`; npm packages at 2.0.0-beta.87)

- [Alchemy README](https://github.com/alchemy-run/alchemy/blob/449ba5c01d34686a6ecf0c3438007ee238b58ecc/README.md)
- [examples/cloudflare-email](https://github.com/alchemy-run/alchemy/tree/449ba5c01d34686a6ecf0c3438007ee238b58ecc/examples/cloudflare-email)
  and [examples/cloudflare-durable-object-sql](https://github.com/alchemy-run/alchemy/tree/449ba5c01d34686a6ecf0c3438007ee238b58ecc/examples/cloudflare-durable-object-sql)
- [packages/alchemy-test/src/Core.ts](https://github.com/alchemy-run/alchemy/blob/449ba5c01d34686a6ecf0c3438007ee238b58ecc/packages/alchemy-test/src/Core.ts)
  and [Vitest.ts](https://github.com/alchemy-run/alchemy/blob/449ba5c01d34686a6ecf0c3438007ee238b58ecc/packages/alchemy-test/src/Vitest.ts)
- [packages/alchemy/src/Telemetry/Attributes.ts](https://github.com/alchemy-run/alchemy/blob/449ba5c01d34686a6ecf0c3438007ee238b58ecc/packages/alchemy/src/Telemetry/Attributes.ts)
- [packages/cloudflare/src/Credentials.ts](https://github.com/alchemy-run/alchemy/blob/449ba5c01d34686a6ecf0c3438007ee238b58ecc/packages/cloudflare/src/Credentials.ts)
- [`@alchemy.run/cloudflare` on npm](https://www.npmjs.com/package/@alchemy.run/cloudflare), whose dependency
  `@distilled.cloud/cloudflare` holds `src/credentials.ts`

Cloudflare (npm packages; `developers.cloudflare.com` was not reachable from the session)

- [`@cloudflare/vitest-plugin`](https://www.npmjs.com/package/@cloudflare/vitest-plugin) 1.10.1, its README and
  `types/cloudflare-test.d.ts`
- [`@cloudflare/vitest-pool-workers`](https://www.npmjs.com/package/@cloudflare/vitest-pool-workers) 0.23.0, its
  deprecation note
- [`wrangler`](https://www.npmjs.com/package/wrangler) 4.169.1 (`wrangler-dist/cli.js`, `getAuthFromEnv`) and
  [`miniflare`](https://www.npmjs.com/package/miniflare) (the `cf.json` URL)
- [Workers Vitest integration docs](https://developers.cloudflare.com/workers/testing/vitest-integration/), linked from
  the plugin's README, not read

This repo

- `next/packages/libfabrika/package.json`, `next/packages/libfabrika/src/node/dev/dev.ts`
- `vitest.hostrun.ts` (which machines may start `.integration.` tests)
- `pnpm-workspace.yaml` (the Alchemy and workerd pins and patch)
