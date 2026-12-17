Approved by the lead agent

# Plan: `fabrikalfa/`, the app's folder, its Worker and its stack, deployed from a cloud session (ticket 2666)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2666. Map: https://github.com/kamp-us/tea-fabrika/issues/2659 and its
settled comment https://github.com/kamp-us/tea-fabrika/issues/2659#issuecomment-7267715146. Branch `fabrikalfa/app-folder`.

**Version:** neither `next/` nor today's version. `fabrikalfa/` is a new top-level folder (map, decision 1). Nothing under
`next/`, `packages/`, `programs/`, `apps/` or `kalfa/` changes, except the one-line entries named in the files table.

```ts
// The whole idea. A sketch, not compiled.
// fabrikalfa/src/Health.ts: the one route, a plain Effect over the request, as kalfa/turbo-cache's `serve` is.
export const Commit = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)).pipe(Schema.brand("Commit"));
export const serve = (commit: Commit) => /* GET|HEAD /health -> 200 {"status":"up","commit":"<commit>"}; other method -> 405; other path -> 404 */;

// fabrikalfa/src/worker.ts: the app's own Worker. The commit is a Config read in Init, so Alchemy binds it at deploy.
export const Worker = Cloudflare.Worker("Fabrikalfa", { name: "fabrikalfa", main: import.meta.url, compatibility: { date: "2026-10-12" } },
  Effect.gen(function* () {
    const commit = yield* Config.schema(Commit, "FABRIKALFA_COMMIT");
    return { fetch: serve(commit) };
  }));

// fabrikalfa/package.json: the deploy names the commit itself, so no deploy can leave it out.
//   "deploy": "FABRIKALFA_COMMIT=$(git rev-parse HEAD) alchemy deploy alchemy.run.ts --stage prod --adopt --yes"
```

## Doubts, read these first

- **State does not outlive the container in this plan (70% this is the right call for now).** Alchemy's only durable
  store that runs on Cloudflare needs Secrets Store access, and the cloud token has none (below). So this pull request
  keeps state local and deploys with `--adopt`, exactly as `next/apps/turbo-cache` does, and the runbook says so
  plainly. The ticket asks where state is kept "so it outlives the container"; this plan answers "it is not kept, and
  here is why that is safe for this stack today". If the owner adds one token permission, the switch is one line
  (`state: Cloudflare.state()`), done in this pull request if the answer comes before the deploy, else its own ticket.
  This is the one owner question.
- **The local-runtime law has not run (75%).** It copies the one working pattern in the repo,
  `kalfa/transport/src/cloudflare/Platform.integration.test.ts`, which deploys a stack with Alchemy's `deploy(... dev:
  true)` and calls the Worker in workerd. Two things are unproved for our Worker: that the stack output's `url` is the
  local URL in dev, and that an Init `Config` read is bound in dev as it is in a real deploy. The build runs that law
  first. If either fails, it reads the installed source for Alchemy's own answer before anything else; a proved Alchemy
  gap is patched with `pnpm patch` and filed upstream the same day (design reference, "Never wait on upstream").

## What is settled, and what it decides here

- **Where** (map decision 1): a new top-level `fabrikalfa/` folder in `pnpm-workspace.yaml`, its own Alchemy stack,
  shared parts as Alchemy Layers (PR https://github.com/kamp-us/tea-fabrika/pull/2651), deployed from a cloud session
  (PR https://github.com/kamp-us/tea-fabrika/pull/2644).
- **0098, each package owns its parts:** the folder owns its `package.json`, `tsconfig.json`, `vitest.config.ts`,
  scripts and tests. A root file gains a row only where the repo has no per-package mechanism yet and a check fails
  without it (issues 2544 and 2501 are still open). See the files table.
- **0100 and the owner's rule:** each tool's defaults, no new scripts, wrappers or guards, no stubs. The deploy is
  Alchemy's own `alchemy deploy` in the package's `deploy` script, as turbo-cache's is.
- **0047:** an app's own Worker, stack, settings and Layers are the app's, not kalfa's. Nothing here goes into `kalfa/`.
- **0101, 0102, 0103:** job 1 is "act as the bot"; before it, "the app must be deployable from a cloud session" (0101,
  Consequences). This ticket is that step and nothing more.
- **0018** (Cloudflare only through Alchemy) is written for `next/`. Its principle fits here too, so the local test
  runs the Worker through Alchemy's local dev, never through raw Miniflare (design reference: "a stated principle
  covers every case it fits").
- **Glossary:** `.kalfa/glossary/fabrikalfa/GLOSSARY.md` says it "moves beside its code" once the app has a folder.

### What the folder is shaped for, not built here

| Later ticket                                       | What it adds                                                                                | Where it plugs in                                                                                                                                      |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| https://github.com/kamp-us/tea-fabrika/issues/2667 | App login, the Ledger's Durable Object, grant and permission records, the Permissions model | Layers provided to the Worker's Init effect in `src/worker.ts`, as turbo-cache provides `TurboCache.layer`; the model in the app's code (`Model.make`) |
| 2667 (settled comment, item 3)                     | The settings file: who holds which relation, read through `@kalfa/config`                   | A file in `fabrikalfa/`, read at start                                                                                                                 |
| https://github.com/kamp-us/tea-fabrika/issues/2668 | `POST` ask route behind one bearer token per asker                                          | A second route beside `/health` in the Worker's fetch                                                                                                  |
| https://github.com/kamp-us/tea-fabrika/issues/2671 | The board's read-only route behind its own token                                            | A third route                                                                                                                                          |
| 2669, 2670                                         | Open and close a pull request, push a commit                                                | Through `@kalfa/codehost`, from the ask route                                                                                                          |

None of these is stubbed now: no empty Layer, no placeholder route, no settings file.

## How others do it

- **A health route that names the build.** Spring Boot Actuator answers `GET /actuator/health` with `{"status":"UP"}`,
  and `/actuator/info` carries `git.commit.id`, written into the build from git at build time. Kubernetes probes a
  plain `GET /healthz` (now `/livez` and `/readyz`). From memory, not fetched. We take one route, `/health`, with both
  facts, since the ticket asks for one route.
- **The commit comes from the deploy as an environment value.** Vercel sets `VERCEL_GIT_COMMIT_SHA` and Heroku
  `SOURCE_VERSION` for the build to read. From memory, not fetched. Ours: the deploy script reads
  `git rev-parse HEAD` and hands it to Alchemy as `FABRIKALFA_COMMIT`.
- **HTTP's rules for the methods.** RFC 9110 section 9.1: a general-purpose server must support `GET` and `HEAD`;
  section 15.5.6: a 405 carries an `Allow` header. RFC 9111 section 5.2.2.5: `no-store`, so no cache ever shows an old
  commit. From memory, not fetched.
- **Elm and OTP.** Elm hands a program its flags at `init`; nothing reads a global later. The commit is the Worker's
  flag: read once in Init, handed to `serve`. OTP's release handling names each release by version; the commit is
  ours.
- **Alchemy's own way, read in the installed 2.0.0-beta.85:**
  - A `Config` read in a Worker's Init is bound at deploy, from the deploying shell's environment, as `secret_text`
    (`alchemy/src/Runtime.ts:83-101`, `@alchemy.run/cloudflare/src/Workers/Worker.ts:850-878`). turbo-cache reads
    `TURBO_TOKEN_SHA256` the same way (`kalfa/turbo-cache/src/TurboCache.ts`), proven live by PR 2651.
  - A literal string in the Worker's `env` prop becomes `plain_text` (`WorkerProvider.ts:2445-2484`). We do not use
    it: `src/worker.ts` is also the bundle's entry (`main: import.meta.url`), so a value computed there would run
    `git` inside the Worker. The Init `Config` read is the one shape Alchemy gives to carry a deploy-shell value in.
    Cost: the commit shows as a secret in Cloudflare's dashboard; the route says it in plain anyway.
  - Secrets set outside Alchemy (dashboard, `wrangler secret put`) survive a deploy (`WorkerProvider.ts:4058-4063`).
    That matters for 2667's owner step.
  - Durable Object migration tags are read from the live script's settings, not from local state
    (`WorkerProvider.ts:3419-3432`), so `--adopt` on empty state does not break 2667's Durable Object.
  - The local runtime: `deploy({ stack, stage: "local", dev: true, scope })` with `localState()` runs the Worker in
    workerd through `@alchemy.run/cloudflare-runtime` (used by `kalfa/transport/src/cloudflare/Platform.integration.test.ts:93-160`).
    Its integration leg passes on main's full run with no Cloudflare secret (for example
    https://github.com/kamp-us/tea-fabrika/actions/runs/46347451064; read from the run's conclusion, not its log).

### Where Alchemy's state can live, against the token

The token has Workers Scripts Edit, Account Settings Read and Workers R2 Storage Edit
(`.kalfa/runbooks/rotate-cloudflare-token.md`). Read in the installed source:

| Store                                                                                            | Where state lives                                                                                                    | Works with today's token?                                                                                                                                    | Outlives the container?      |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| `Alchemy.localState()` (`alchemy/src/State/LocalState.ts`)                                       | `.alchemy/state` in the folder, gitignored                                                                           | yes                                                                                                                                                          | no                           |
| `Cloudflare.state()` (`@alchemy.run/cloudflare/src/StateStore/State.ts`, `Token.ts`, `Store.ts`) | a Durable Object in an `alchemy-state-store` Worker, AES-encrypted; its token and key in the account's Secrets Store | **no**: it creates and lists the Secrets Store (`Token.ts:12`, `State.ts:597-605`), and a fresh container gets its token back only through the Secrets Store | yes                          |
| `makeBucketState` (`alchemy/src/State/BucketState.ts`)                                           | objects in a bucket, with a lease made of conditional writes                                                         | no backend is shipped for R2 in the installed packages; R2's conditional writes go through its S3 API, which needs S3 keys                                   | yes, if we wrote the backend |
| `makeHttpStateStore` (`alchemy/src/State/HttpStateStore.ts`)                                     | any server speaking `StateApi`                                                                                       | only with a server we would run; `Cloudflare.state()` is that server                                                                                         | yes                          |
| `localState()` committed to git                                                                  | the repo                                                                                                             | no: state holds bound values, and this repo is public                                                                                                        | yes                          |

**Call:** `localState()` and `--adopt`, as turbo-cache does. Why: it is the only store that works with today's token
and needs no code of ours; adopt takes the Worker over by its name on each deploy. What it loses, said in the runbook:
a resource removed from the stack is not deleted (state never knew it), `alchemy destroy` from a new container finds
nothing, and two sessions deploying at once are not kept apart. With one Worker and no other resource, none of these
bites yet. A `BucketState` backend over R2 would be custom tooling where a store already exists, so it is out
(owner's rule). **The durable answer is `Cloudflare.state()`, and it waits on one owner step: add Account, Secrets
Store, Edit to the cloud token.** That is the open question.

## The shape

```ts
// fabrikalfa/src/Health.ts. A sketch, not compiled. Names are the plan's; the Effect calls were checked in effect 4.1.3's
// dist types (Schema.isPattern, Schema.brand, Config.schema, HttpServerResponse.jsonUnsafe and empty).
import { Effect, Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

/** A commit id as `git rev-parse HEAD` prints it in this repo (SHA-1): 40 lowercase hex characters, nothing around them. */
export const Commit = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)).pipe(
  Schema.brand("Commit"),
);
export type Commit = typeof Commit.Type;

/** What `/health` answers. */
export const Health = Schema.Struct({ status: Schema.Literal("up"), commit: Commit });

/** The Worker's fetch handler: `/health` and nothing else. */
export const serve = (
  commit: Commit,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest
> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    // The path alone: a query string does not change the route.
    if (pathOf(request) !== "/health") return HttpServerResponse.empty({ status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD")
      return HttpServerResponse.empty({ status: 405, headers: { allow: "GET, HEAD" } });
    // HEAD: the same status and headers, no body.
    return; /* 200, content-type application/json, cache-control no-store, body {"status":"up","commit":commit} */
  });
```

- The route logic is a plain function over a request, like `kalfa/turbo-cache/src/Server.ts`'s `serve`, so its laws
  run on Node with no workerd. Effect's `HttpRouter` (`effect/http/HttpRouter`) was looked at; with one route it adds a
  `Scope` and a `Layer` to the Worker's fetch for nothing. 2668 can move to it when a second route comes (80%).
- `fabrikalfa/src/worker.ts`: `Cloudflare.Worker("Fabrikalfa", { name: "fabrikalfa", main: import.meta.url,
  compatibility: { date: "2026-10-12" } }, Init)`, where Init reads `Config.schema(Commit, "FABRIKALFA_COMMIT")` and
  answers `{ fetch: serve(commit) }`. Default export, with turbo-cache's `oxlint-disable-next-line
  import/no-default-export -- edge: ...` line and reason.
- `fabrikalfa/alchemy.run.ts`: `Alchemy.Stack("fabrikalfa", { providers: Cloudflare.providers(), state:
  Alchemy.localState() }, ...)`, returning `{ url: worker.url }`. Its head comment says state is local and why, as
  turbo-cache's does.
- An invalid or missing commit fails the deploy with a `ConfigError` before any upload, so a Worker that cannot say its
  commit is never deployed.

**Is this a setting?** The Worker's name, stage and compatibility date are deploy facts of this one app, in its stack
file, as turbo-cache keeps them; the app's settings file comes with 2667 and holds who may do what. The commit is not a
setting: it is read from git on every deploy.

## One value traced through

1. On a clean `main` checkout, `git rev-parse HEAD` prints `4f1c…` (40 hex). `pnpm run deploy` in `fabrikalfa/`
   runs `FABRIKALFA_COMMIT=4f1c… alchemy deploy alchemy.run.ts --stage prod --adopt --yes`.
2. Alchemy plans the stack. The Worker's Init yields `Config.schema(Commit, "FABRIKALFA_COMMIT")`; the value decodes
   as a `Commit` and is bound on the Worker as `secret_text` `FABRIKALFA_COMMIT`.
3. Alchemy bundles `src/worker.ts`, uploads the Worker `fabrikalfa`, and prints its `workers.dev` URL.
4. In workerd, Init runs again and reads the bound value back through Alchemy's config provider: `commit = 4f1c…`.
5. `GET https://fabrikalfa.<account-subdomain>.workers.dev/health` reaches `serve(commit)`: path `/health`, method
   `GET`, so 200 with `{"status":"up","commit":"4f1c…"}`, `cache-control: no-store`.
6. The runbook compares that `commit` with `git rev-parse HEAD`: equal.

## Generators

Each is an Effect `Arbitrary` with a fixed seed, as `kalfa/turbo-cache/src/Server.test.ts` builds them.

- `(a)` a commit: 40 characters drawn from `0123456789abcdef`.
- `(b)` hex of the wrong length: 0 to 39 or 41 to 64 characters from the same alphabet; 64 (a SHA-256 id) always in.
- `(c)` 40 characters with at least one outside `[0-9a-f]`: an uppercase `A`-`F`, a `g`-`z`, or a symbol.
- `(d)` a commit from `(a)` with a space, tab or newline before or after it: right characters, right core length,
  reaches the anchors.
- `(e)` a path that is not `/health`: random paths, always including `/`, `/health/`, `/health/x`, `/healthz`,
  `/Health` and `/api/health`, which a prefix or case-blind match would take.
- `(f)` a method other than `GET` and `HEAD`: `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`.
- `(g)` a query string on `/health`: zero to three random `key=value` pairs.

## Laws

| Id  | Law                                                                                                                                                                          | Kind                                                                                                                                                                          | Inputs                                                                              | Plant (wrong product rule that turns it red)                                                                                           |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | `GET /health` answers 200, `content-type: application/json`, `cache-control: no-store`, and a body that decodes as `Health` with `commit` equal to the one handed to `serve` | test, `src/Health.test.ts`                                                                                                                                                    | `(a)` × `(g)`                                                                       | `serve` answers `commit.slice(0, 7)`; or drops `no-store`; or matches the full URL (with query) instead of the path, so `(g)` gets 404 |
| H2  | `HEAD /health` answers H1's status and headers, with an empty body                                                                                                           | test                                                                                                                                                                          | `(a)`, `(g)`                                                                        | `HEAD` falls into the 405 branch                                                                                                       |
| H3  | any other method on `/health` answers 405 with `allow: GET, HEAD` and no commit in the body                                                                                  | test                                                                                                                                                                          | `(a)`, `(f)`                                                                        | the method is not checked, so `POST` gets 200                                                                                          |
| H4  | any other path answers 404 with no commit in the body                                                                                                                        | test                                                                                                                                                                          | `(a)`, `(e)`                                                                        | the route matches `startsWith("/health")` or lowercases the path, so `/healthz` or `/Health` gets 200                                  |
| H5  | `Commit` decodes every `(a)` and refuses every `(b)`, `(c)` and `(d)`                                                                                                        | test                                                                                                                                                                          | `(a)`, `(b)`, `(c)`, `(d)`                                                          | the pattern loses an anchor (`/[0-9a-f]{40}/`, so `(d)` and the long `(b)` pass) or gains the `i` flag (`(c)` with `A`-`F` passes)     |
| H6  | the real stack, deployed by Alchemy's local dev into workerd with `FABRIKALFA_COMMIT` set to one drawn commit, answers `GET <url>/health` with that commit                   | test, `src/worker.integration.test.ts`: starts workerd and binds a port, so it runs in CI (main's full run, the lead's proof run) and in a cloud session, never on the laptop | one `(a)` per run: each draw is a workerd start, and one start fits the test's time | `src/worker.ts` hands `serve` a literal commit instead of the Config read                                                              |
| H7  | the same local deploy with `FABRIKALFA_COMMIT` unset, and again with one `(c)`, fails with a `ConfigError` and starts no Worker                                              | test, same file                                                                                                                                                               | unset, one `(c)`                                                                    | the Config read gets `Config.withDefault("unknown")`, or reads `Config.String` without the schema                                      |
| H8  | the folder passes format, oxlint, layers, boundaries, dead code and the runbook check                                                                                        | lint, `pnpm lint`                                                                                                                                                             | the repo                                                                            | (each check's own plants)                                                                                                              |
| H9  | the folder type-checks with Effect's language service                                                                                                                        | type, `pnpm typecheck`                                                                                                                                                        | the repo                                                                            | (tsc's own)                                                                                                                            |

H6 and H7 deploy the real `alchemy.run.ts` default export, not a stack written in the test, so they test what ships.
They follow `kalfa/transport/src/cloudflare/Platform.integration.test.ts`: a temporary `ALCHEMY_HOME` and `.alchemy`,
`DO_NOT_TRACK=1`, the environment set and restored in one `acquireRelease`, `alchemy` and the stack imported only after
the environment is set, `AlchemyContext` with `dev: true, adopt: false`, `localState()`, a non-interactive
`Interaction`, and a 120-second layer timeout. The URL comes from the deploy's stack output `url`. If that is not the
local URL in dev, the build reads `LocalWorkerProvider.ts` for where Alchemy says it (it logs `Started in … → <url>`)
before anything else, and says what it found in the pull request. No stand-in replaces H6: its point is that workerd,
Alchemy's bundle and Alchemy's config binding carry the commit end to end.

**Real-run proof (the ticket's done-when, not a law):** the runbook run once from the cloud session: the deployed
`/health` answers `{"status":"up","commit":"<the deployed HEAD>"}`, shown in the pull request with the account
subdomain replaced by `<account-subdomain>`.

## Files

| File                                        | What                                                                                                                                                                                                                                                                                                                                                                                                               | Product lines expected |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `fabrikalfa/package.json`                   | `@kampus/fabrikalfa`, private, `type: module`; scripts `deploy` (above), `test` (`vitest run --exclude '**/*.{integration,visual,repo}.test.*'`), `test:integration` (`vitest run integration.test`), `typecheck` (`tsc --noEmit -p .`); deps `@alchemy.run/cloudflare`, `alchemy`, `effect` (catalog); devDeps `@effect/platform-node`, `@effect/vitest`, `@kalfa/quality`, `@types/node`, `typescript`, `vitest` | 30                     |
| `fabrikalfa/tsconfig.json`                  | extends `../tsconfig.base.json`, Effect language service overrides as turbo-cache's, `erasableSyntaxOnly`, `types: ["node"]`                                                                                                                                                                                                                                                                                       | 25                     |
| `fabrikalfa/vitest.config.ts`               | `export default base` from `@kalfa/quality/vitest`                                                                                                                                                                                                                                                                                                                                                                 | 3                      |
| `fabrikalfa/alchemy.run.ts`                 | the stack, head comment on local state                                                                                                                                                                                                                                                                                                                                                                             | 20                     |
| `fabrikalfa/src/Health.ts`                  | `Commit`, `Health`, `serve`                                                                                                                                                                                                                                                                                                                                                                                        | 50                     |
| `fabrikalfa/src/worker.ts`                  | the Worker                                                                                                                                                                                                                                                                                                                                                                                                         | 25                     |
| `fabrikalfa/src/Health.test.ts`             | H1 to H5                                                                                                                                                                                                                                                                                                                                                                                                           | 130 (test)             |
| `fabrikalfa/src/worker.integration.test.ts` | H6, H7                                                                                                                                                                                                                                                                                                                                                                                                             | 120 (test)             |
| `fabrikalfa/GLOSSARY.md`                    | `git mv` from `.kalfa/glossary/fabrikalfa/GLOSSARY.md`; its "lives here until" sentence goes; one new term (below)                                                                                                                                                                                                                                                                                                 | 6                      |
| `.kalfa/glossary/GLOSSARY-MAP.md`           | the fabrikalfa line links `../../fabrikalfa/GLOSSARY.md` and drops "its file moves beside the app's code once that has a folder"                                                                                                                                                                                                                                                                                   | 3                      |
| `.kalfa/runbooks/deploy-fabrikalfa.md`      | the runbook (below), with `summary` frontmatter                                                                                                                                                                                                                                                                                                                                                                    | 70                     |
| `pnpm-workspace.yaml`                       | `- fabrikalfa` with a one-line comment: the app, neither `next/` nor today's version                                                                                                                                                                                                                                                                                                                               | 2                      |
| `pnpm-lock.yaml`                            | the new importer, from `pnpm install`                                                                                                                                                                                                                                                                                                                                                                              | generated              |
| `vitest.config.ts` (root)                   | `fabrikalfa` added to the projects glob, so `pnpm exec vitest run fabrikalfa/...` from the root uses the package's config                                                                                                                                                                                                                                                                                          | 1                      |
| `boundary-rules.json`                       | only if `pnpm lint:boundaries` fails without it: a `fabrikalfa` type importing nothing, and `"fabrikalfa": "fabrikalfa"`, as PR 2651 added turbo-cache's (0098 says a root file grows only where no per-package mechanism exists; issue 2501 will move it)                                                                                                                                                         | 0 or 4                 |
| `README.md`                                 | one bullet in "What is in this repository": `fabrikalfa/`, the app that runs this repo's own work on Cloudflare, neither `next/` nor today's version, with its runbook                                                                                                                                                                                                                                             | 2                      |
| `AGENTS.md`                                 | one sentence after "Two versions": `fabrikalfa/` is the app that runs this repo's own work (decision 0101), neither version; its words are in `fabrikalfa/GLOSSARY.md`                                                                                                                                                                                                                                             | 1                      |

No `kalfa/*` package changes. The lockfile, `pnpm-workspace.yaml` and the root `vitest.config.ts` are shared with other
lanes, so a conflict there is settled by rebasing and rerunning `pnpm install`, never by hand-editing the lockfile.

### The runbook, `.kalfa/runbooks/deploy-fabrikalfa.md`

Written as it is run for real, the first time (kalfa.toml: "written the first time its operation is done for real").
Its steps:

1. **Before.** A clean checkout (`git status --porcelain` prints nothing) at the commit to deploy, normally `main`
   after a merge. `git rev-parse HEAD` is what the Worker will say.
2. **Deploy.** From `fabrikalfa/`, in a cloud session (the proxy adds the token for `api.cloudflare.com`, so the token
   given is a dummy, as `kalfa/turbo-cache/README.md` and the token runbook say):
   `CI=true NODE_USE_ENV_PROXY=1 CLOUDFLARE_API_TOKEN=dummy_dummy_dummy_dummy_dummy_dummy_0000 pnpm run deploy`.
   `CLOUDFLARE_ACCOUNT_ID` is set on the cloud environment.
3. **Check.** `curl -s https://fabrikalfa.<account-subdomain>.workers.dev/health` answers `{"status":"up","commit":…}`
   and the commit equals step 1's. A cloud session reaches that host only once it is on the environment's allowed hosts
   (the token runbook's last paragraph); the session asks for it through the environment's approval prompt, and the
   owner says yes or no there.
4. **Where the state is.** In `fabrikalfa/.alchemy/state`, gitignored, gone with the container. Each deploy starts with
   none and `--adopt` takes the Worker over by its name. What that loses (the three lines in the state table's call).
   Durable Object migrations are read from Cloudflare, not from state, so later tickets' objects are safe. To keep state
   between containers: the token needs Secrets Store Edit, then `state: Cloudflare.state()`.
5. **Never print** the account id or subdomain in a public place.

## New words, for `fabrikalfa/GLOSSARY.md`

**Health check**:
`GET /health` on the fabrikalfa Worker: it answers that the Worker is up and the commit it runs. It is read-only and
needs no token.
_Avoid_: ping, status route, version route

## Size

1. **The folder and the route.** `package.json`, `tsconfig.json`, `vitest.config.ts`, `src/Health.ts`,
   `src/Health.test.ts` (H1 to H5), the workspace line, the root projects glob, the lockfile. Lands whole: the package
   tests pass and nothing deploys yet. About 2 agent hours.
2. **The Worker and the stack.** `src/worker.ts`, `alchemy.run.ts`, `src/worker.integration.test.ts` (H6, H7), the
   boundary row if lint asks. H6 runs first, before H7 is written (the second doubt). About 2 to 3 agent hours.
3. **Words and pointers.** The glossary move and its term, the map line, the README and AGENTS lines. About half an
   hour.
4. **The runbook, run for real.** Deploy from the cloud session, ask for the host on the allowed list, check
   `/health`, write the runbook from what ran, put the redacted answer in the pull request. About 1 agent hour, plus
   the owner's yes on the allowed host.

Then `pnpm format`, `pnpm lint`, the package's tests, `turbo run test --affected`, `pnpm check` and `pnpm typecheck`.

## What this cannot tell us

- Whether H6's pattern works for our Worker until it runs (second doubt).
- Whether `--adopt` on empty state stays safe once 2667 adds a Durable Object and secrets; the source says yes for
  migrations and for hand-set secrets, but nothing has run it.
- How Alchemy's Cloudflare state store behaves from a cloud session; it was read, not run, because the token cannot
  reach it.
- The HTTP and industry citations above are from memory, not fetched.

## Open questions

1. Add "Account, Secrets Store, Edit" to cloud Cloudflare token, so Alchemy keeps fabrikalfa's state on Cloudflare
   (`Cloudflare.state()`)? Lean: yes (70%). Why: the ticket wants state that lasts, and 2667 onward add a Durable
   Object, secrets and more deploys from several sessions, where lost state means orphaned resources and no lock
   between two deploys. Cost: one more permission on a token that deploys Workers, the token runbook's table gains a
   row, and Alchemy puts one `alchemy-state-store` Worker and a Secrets Store on the account. Until then this plan
   ships with local state and `--adopt`, which works today.

## Findings

- **README's repository list names only today's version.** `README.md:207-240` ("What is in this repository") lists
  `packages/`, `programs/`, `apps/` and `fixtures/`, and says nothing of `next/` or `kalfa/`, which AGENTS.md calls
  what we build. This plan adds only the `fabrikalfa/` bullet.
- **A tool's output file is tracked at the root.** `pr758-typecheck.out` is in git (`git ls-files` lists it, last
  touched by 5f2c49f) and holds a typecheck run's log, starting `$ sh scripts/typecheck.sh`.
- **The root Vitest config is a central list of package folders.** `vitest.config.ts`'s `projects` names folder globs
  (`{kalfa,next/packages,next/programs,next/apps}/*/vitest.config.ts`), the shape 0098 says a root file should not
  hold. This plan adds one name to it because no per-package way exists yet; a convention-only glob is its own ticket.
- **turbo-cache's runbook lives in a package README.** `kalfa/turbo-cache/README.md` "## Runbook" holds deploy and
  rotate steps, while `.kalfa/kalfa.toml` puts runbooks in `.kalfa/runbooks/`. It may be on purpose, since a kalfa
  package is usable alone (0047); noted, not judged.
