# Plan: fabrikalfa logs in as the GitHub App and records every grant and permission decision (ticket 2667)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2667. Map: https://github.com/kamp-us/tea-fabrika/issues/2659 and its
settled comment https://github.com/kamp-us/tea-fabrika/issues/2659#issuecomment-7267715146. Branch
`fabrikalfa/app-login-grants`.

**Version:** neither `next/` nor today's version. All product code is in `fabrikalfa/`. kalfa packages are used through
their public entry points only; nothing under `kalfa/` changes. Two root config files get one entry each (files table).

```ts
// The whole idea. A sketch, not compiled.
// POST /grants, Authorization: Bearer <asker's token>, {"repository":"kamp-us/tea-fabrika","actions":["read"]}
//
// 1. The token's SHA-256 names the asker ("owner"), or 401 and nothing happens.
// 2. gives = AccessGrants.gives(asked)                      // GitHub: ["open"] -> ["open","close"] (decision 0104)
// 3. for each action in gives: May<action>.check("asker:owner", "repository:kamp-us/tea-fabrika")
//       -> one Decided record each, allowed or refused, kept BEFORE anything else happens
//    any refused -> 403 { records }, no key read, no GitHub request
// 4. MayFetch.check("app:fabrikalfa", "secret:github/app-key") -> Decided record; then the key, through Secrets
// 5. GitHubLive App login (auth-app) with the key -> AccessGrants.grant(ask), the ask's proof filled ONLY here:
//       Effect.provideService(Checked, { object, actions: <the actions whose check passed> })
// 6. Granted (or GrantFailed) record, kept; the route answers 200 { records }. The token is dropped, never shown.
```

## Doubts, read these first

- **This pull request builds the ask route's sign-in, for grants only (70%).** The ticket's first "Done when" needs the
  deployed Worker to get a grant, and every record must say who asked. The map's settled answer for "who asked" is a
  bearer token per asker on a POST route (settled comment, item 1; ticket 2668's comment). So this plan builds that
  sign-in now, with one route, `POST /grants`, and 2668 adds its comment route beside it on the same sign-in. The
  other way: a cron trigger asks as the app itself, with no token. It is smaller, but its records name no real asker
  and nothing can show the record without a read route (2671). If the lead or the owner wants the route to wait for
  2668, the grant program and all its laws stay; only slice 3 moves.
- **The settings reach the Worker as a snapshot taken at deploy (65%, unproved).** The owner settled that who holds
  which relation lives in the app's settings file, read through `@kalfa/config` (settled comment, item 3). A Worker
  cannot read files, so `alchemy.run.ts` (Node, at deploy) starts the group from the file, takes its first snapshot,
  and hands the JSON to the Worker's Init as the `Config` value `FABRIKALFA_SETTINGS`, which Alchemy binds at deploy
  (as it binds `FABRIKALFA_COMMIT`). The Worker starts the group with `SettingGroup.layerFromSnapshots`, the API
  `@kalfa/config` made for "a process that cannot read files". Unproved: that a `ConfigProvider` provided around
  `yield* Worker` in the stack is the one Alchemy's deploy-time `Config` interceptor reads. The build proves it first
  with H6 (slice 1). If it is not, the fallback is the deploy script setting `FABRIKALFA_SETTINGS` from a small
  `node` step that prints the snapshot, and the build reads Alchemy's `Runtime.ts` interceptor before choosing.
- **The memory relationship store in product code needs a lint carve-out (75%).** `.oxlintrc.json` bans
  `@kalfa/permissions/memory` outside tests, citing decision 0025 (relationships live on the ledger). The owner's later
  ruling for fabrikalfa says relationships come from the settings file and are handed to the store at start, and no
  ledger-backed store exists. So `fabrikalfa/src/` gets an override that allows it, with the ruling as its why. The
  lead may prefer to ask the owner; see Findings.
- **The Worker moves to the class form (80%).** Binding the app's Ledger Durable Object follows the one working shape
  in the repo, `kalfa/ledger/src/cloudflare/ledger-worker.test-support.ts` (`class Host extends Cloudflare.Worker<...>`,
  `Ledgers.from(Host)`, `Host.make(...)`). Today's `src/worker.ts` uses the function form. The build switches and keeps
  H6 and H7 green.

## What is settled, and what it decides here

- **0101, 0103:** fabrikalfa reaches GitHub only through kalfa's interfaces; the App logs in with `@octokit/auth-app`
  inside `@kalfa/github`; the key is fetched from Secrets as a value, behind the app's Permissions guard, and handed to
  the login. The check and the record belong at the grant step.
- **0104:** the check runs on `AccessGrants.gives(asked)`, every action of it; the proof carries
  `{ object, actions }`, and the codehost core dies before asking the host unless `actions` covers `gives`.
- **0057:** Secrets reads only a proof's `object`; a `Permission` class's proof fits a `Secret`'s fetch key as it is.
- **0025:** one ReBAC model, a typed check, a sealed proof a step cannot compile without. Rows on the ledger is
  overruled for fabrikalfa for now by the settled comment, item 3 (doubt 3).
- **0047, 0048, kalfa/AGENTS.md:** the app joins Layers at the top; packages record nothing; the app records
  (map, "Set while filing").
- **0098:** the folder owns its settings file, tests and config.
- **Map, decision 4:** a record for each grant and each permission decision, allowed and refused: who asked, for what,
  the result, never the token, the key or the JWT.
- **Ticket's spike comment:** the key the owner installs is PKCS#8 (`@kalfa/github`'s `Login.App` says so too).
- **Ledger glossary:** "who wrote it is a slot of its metadata" (a **Stamp**). Who _asked_ is not who wrote: the app
  writes every record. So the asker goes in the record's body, as a field of the fact. This answers the ledger lane's
  question on the ticket (90%).

### What the code already gives, read on main

| Piece                                                                             | Where                                                                                      | What this plan uses                                                  |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `AccessGrant.ask`, `Ask<I>`, `Proof`, `AccessGrants.gives/grant`                  | `kalfa/codehost/src/AccessGrant.ts`                                                        | the ask, the proof key `I`, the core's die-before-asking check       |
| `CodeHostGitHub.grants(settings)`, GitHub's `gives`                               | `kalfa/codehost/src/github/CodeHostGitHub.ts`, `Permissions.ts`                            | the GitHub adapter: installation lookup, narrowed token, bot account |
| `Login.App({ appId, key })`, `GitHubLive.layer({ login, settings })`              | `kalfa/github/src/Login.ts`, `GitHubLive.ts`                                               | the App login over Effect's `HttpClient`; checks `GET /app` at build |
| `GitHubTest.answer/refuse`, `Answer { route, reply(request) }`                    | `kalfa/github/src/TestGitHub.ts`                                                           | GitHub's answers in the laws                                         |
| `Model.make`, `Relation.many`, `Permission<Self>()`, `check`, `provide`, `Denied` | `kalfa/permissions/src/*`                                                                  | the app's model and its checks                                       |
| `@kalfa/permissions/memory` `layer(model, relationships)`                         | `kalfa/permissions/src/MemoryStore.ts`                                                     | the store, seeded from settings                                      |
| `Secret.make(name, { fetch })`, `Secrets.layer`, `SecretsSettings.routes`         | `kalfa/secrets/src/*`                                                                      | the App key, routed to the Cloudflare store                          |
| `@kalfa/secrets/cloudflare` `store`, `layer({ env, version })`                    | `kalfa/secrets/src/CloudflareStore.ts`                                                     | reads `GITHUB_APP_KEY` from the Worker's env                         |
| `@kalfa/secrets/ledger` `layer`                                                   | `kalfa/secrets/src/LedgerSlots.ts`                                                         | Secrets' own `Fetched` facts on the ledger                           |
| `@kalfa/ledger/cloudflare` `layer`, `serve`, `stub`                               | `kalfa/ledger/src/cloudflare/*` (PR https://github.com/kamp-us/tea-fabrika/pull/2831)      | the app's Ledger object and its stub                                 |
| `SettingGroup.make/layer/snapshots/layerFromSnapshots`, `Setting.fileOnly`        | `kalfa/config/src/SettingGroup.ts`, `Declaration.ts`                                       | the settings file, carried to the Worker                             |
| `Cloudflare.WorkerEnvironment`, `Cloudflare.Workers.VersionMetadata()`            | `@alchemy.run/cloudflare` 2.0.0-beta.85 (`Workers/WorkerRuntime.ts`, `VersionMetadata.ts`) | the env and the Worker version for the Cloudflare store              |
| Secrets set outside Alchemy survive a deploy                                      | `@alchemy.run/cloudflare` `Workers/WorkerProvider.ts` (the `removedSecretNames` comment)   | the owner sets the key with Wrangler                                 |
| bearer token, SHA-256 held, constant-time compare                                 | `kalfa/turbo-cache/src/Server.ts` (`Mac.timingSafeEqual`)                                  | the asker sign-in                                                    |

Versions in `pnpm-lock.yaml`: effect 4.1.3, alchemy and `@alchemy.run/cloudflare` 2.0.0-beta.85.

## How others do it

- **GitHub's own App flow** (GitHub docs, "Authenticating as a GitHub App installation" and "Create an installation
  access token for an app"; from memory, not fetched): sign a JWT with the App key (RS256, `iss` the App id, ten
  minutes at most), then `POST /app/installations/{id}/access_tokens` with `repositories` and `permissions` to narrow
  the token. `@kalfa/github` and `@kalfa/codehost/github` already do exactly this; the app only joins them.
- **Zanzibar and SpiceDB** (Zanzibar paper, 2019; SpiceDB `CheckPermission`, `CheckBulkPermissions`; from memory): one
  check per (object, permission, subject); a set of checks is many checks. We run one check per action in `gives`.
  Neither records decisions: the caller does. So the app records them.
- **Audit logs** (AWS CloudTrail records denied calls with `errorCode: AccessDenied` beside allowed ones; GitHub's
  audit log entries carry `actor`, `action`, `repo`, `created_at`; from memory): every decision, refused ones
  included, is an entry with who, what, on what and the result. Our `Decided` record is that shape. Stripe's
  canonical log lines (wide events) say one wide line per request: the route's answer is that wide view, the records
  are the per-fact lines the board (2671) will show.
- **A value only the checker can make** (Elm's opaque types: a module exports the type and not its constructor,
  elm-lang.org guide "Opaque types"; Alexis King, "Parse, don't validate", 2019; the object-capability model; from
  memory): the proof key is a class no other module can name, and the only code that provides it runs right after the
  checks. Effect's own way to make a step uncompilable without a capability is a requirement in `R`, which is what
  `AccessGrant.Ask<I>` already uses.
- **Erlang/OTP:** a secret stays inside the one process that uses it, and others get results (OTP's `crypto` and `ssh`
  keep key handles, never hand the key out). Ours: the key lives only inside one ask's scope (the login Layer is built
  and released per ask) and never reaches a record, a span or the answer.
- **Bearer tokens:** RFC 6750; the server keeps only the SHA-256 and compares in constant time, as
  `kalfa/turbo-cache` does in this repo.

## The shape

### Settings: one group, one file, carried to the Worker

```ts
// fabrikalfa/src/Settings.ts. A sketch.
import { Setting, SettingGroup } from "@kalfa/config";
import * as GitHubSettings from "@kalfa/github/Settings";
import { Settings as CodeHostSettings } from "@kalfa/codehost";
import { SecretsSettings } from "@kalfa/secrets";

/** An asker's name: a lowercase word with single hyphens, as `owner`. */
export const AskerName = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u)).pipe(Schema.brand("fabrikalfa/AskerName"));

/** One asker: its name, and the Worker secret that holds its token's SHA-256 as hex. */
export const Asker = Schema.Struct({ name: AskerName, "token-sha256": BindingName /* @kalfa/secrets/cloudflare */ });

// Every app setting is repo-file-only: a deploy reads only the committed file, and a change is a reviewed pull request.
export const appId = Setting.make("github-app.id", Schema.Int.check(Schema.isGreaterThan(0))).pipe(
  Setting.withDescription("The fabrikalfa GitHub App's id, from its settings page. Not secret."),
  Setting.files(["repo"]), Setting.fileOnly);          // required: no default, the start stops without it
export const askers = Setting.make("askers", Schema.Array(Asker).check(/* names unique */)).pipe(...);
export const relationships = Setting.make("relationships", Schema.Array(Schema.Struct({
  subject: Schema.String, relation: Schema.String, object: Schema.String }))).pipe(...);
// The model's own check of each row is the memory store's, at Init: a bad row stops the deploy.

export const group = SettingGroup.make("fabrikalfa", [
  appId, askers, relationships,
  ...GitHubSettings.all, ...CodeHostSettings.all, ...SecretsSettings.all,
] as const);
```

```toml
# fabrikalfa/.fabrikalfa/fabrikalfa.toml. A sketch; key spelling follows @kalfa/config's codec.
[github-app]
# id = <the App id>   # the lead writes the App id here. It is not secret. The start stops while it is missing.

[[askers]]
name = "owner"
token-sha256 = "ASKER_OWNER_SHA256"

[[relationships]] # the owner may read this repository
subject = "asker:owner"
relation = "reader"
object = "repository:kamp-us/tea-fabrika"

[[relationships]] # the app may fetch its own key
subject = "app:fabrikalfa"
relation = "fetcher"
object = "secret:github/app-key"

[[secrets.routes]]
name = "github/app-key"
store = "cloudflare"
item = "GITHUB_APP_KEY"
```

```ts
// fabrikalfa/alchemy.run.ts at deploy (Node). A sketch: the build proves the ConfigProvider reaches Init (doubt 2).
const snapshot = yield* Stream.runHead(SettingGroup.snapshots(Settings.group)).pipe(
  Effect.provide(SettingGroup.layer(Settings.group, { repo: <this folder> })), Effect.provide(Digest.layerWebCrypto));
const worker = yield* Worker.pipe(Effect.provide(withSettings(JSON.stringify(snapshot))));  // FABRIKALFA_SETTINGS

// fabrikalfa/src/worker.ts Init (deploy and run time). A sketch.
const text = yield* Config.String("FABRIKALFA_SETTINGS");
const settings = SettingGroup.layerFromSnapshots(Settings.group, Stream.make(JSON.parse(text)))
  .pipe(Layer.provide(Digest.layerWebCrypto));
```

Why a snapshot, not constants in code: the owner settled "settings file, read through `@kalfa/config`", and
`layerFromSnapshots` is that package's own answer for a process that cannot read files. Cost: the snapshot is bound as
a Worker secret (Alchemy binds every Init `Config` read as one), so the dashboard hides public text; the commit is
already bound that way. The `secrets.routes`, `github.*` and `codehost.*` settings ride along, so every package value
the Worker uses is checked at deploy.

### The model and its checks

```ts
// fabrikalfa/src/Model.ts. A sketch. One relation per action, so "may open but not close" is a row (decision 0104's case).
export const model = Model.make("fabrikalfa")
  .type("asker", {})
  .type("app", {})
  .type("repository", {
    relations: {
      reader: Relation.many(["asker"]),
      pusher: Relation.many(["asker"]),
      opener: Relation.many(["asker"]),
      closer: Relation.many(["asker"]),
      checker: Relation.many(["asker"]),
      commenter: Relation.many(["asker"]),
      ruler: Relation.many(["asker"]),
      setter: Relation.many(["asker"]),
    },
    permissions: {
      read: (r) => r.union("reader"),
      push: (r) => r.union("pusher"),
      open: (r) => r.union("opener"),
      close: (r) => r.union("closer"),
      postCheck: (r) => r.union("checker"),
      comment: (r) => r.union("commenter"),
      putRefRule: (r) => r.union("ruler"),
      putHostSettings: (r) => r.union("setter"),
    },
  })
  .type("secret", {
    relations: { fetcher: Relation.many(["app"]) },
    permissions: { fetch: (r) => r.union("fetcher") },
  });

export class MayRead extends Permission<MayRead>()("fabrikalfa/MayRead", {
  model,
  on: "repository",
  permission: "read",
}) {}
// ... MayPush, MayOpen, MayClose, MayPostCheck, MayComment, MayPutRefRule, MayPutHostSettings
export class MayFetch extends Permission<MayFetch>()("fabrikalfa/MayFetch", {
  model,
  on: "secret",
  permission: "fetch",
}) {}

/** Each action's check. A `Record<Action, ...>`, so a ninth action does not compile until it has one. */
export const may: { readonly [A in Action]: ActionCheck } = {
  read: MayRead,
  push: MayPush /* ... */,
};
```

Calls, each the codehost or permissions note's own words: relations have no `change` (no run-time writes; the keep
settings job adds them, map item 3). Who fetches the key is the app (`app:fabrikalfa`), not the asker (70%): the key
logs the app in, whoever asked; the record of that check still carries the asker, since the fetch is part of that
ask. The other way, every asker a `fetcher`, doubles each asker's rows and says nothing more.

### Records: declared once, reused by the bot's writes

```ts
// fabrikalfa/src/Record.ts. A sketch.
/** One ask's id: 128 random bits as 32 hex digits, drawn once per ask; every record of the ask is a child of it. */
export const AskId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u)).pipe(Schema.brand("fabrikalfa/AskId"));

/** What every record has: who asked, which ask, and when, on the app's clock. */
const fields = { asker: AskerName, ask: AskId, at: Schema.DateTimeUtc };

export class Decided extends Schema.TaggedClass<Decided, { readonly brand: unique symbol }>()("Decided", {
  ...fields,
  for: Schema.Struct({ subject: Schema.String, permission: Schema.String, object: Schema.String }),
  result: Schema.Literals(["allowed", "refused"]),
}) {}

export class Granted extends Schema.TaggedClass<Granted, { readonly brand: unique symbol }>()("Granted", {
  ...fields,
  for: Schema.Struct({ repository: RepositoryPath, actions: AccessGrant.Actions }),
  given: AccessGrant.Given,                                    // account, repository, gives, actions, expires: no secret
}) {}

export class GrantFailed extends Schema.TaggedClass<GrantFailed, { readonly brand: unique symbol }>()("GrantFailed", {
  ...fields,
  for: Schema.Struct({ repository: RepositoryPath, actions: AccessGrant.Actions }),
  reason: Schema.Literals([
    "repositories", "narrower", "wider", "expired",           // GrantRefused's own reasons
    "host_unavailable", "host_refused", "host_unreadable",    // the three host failures
    "key_missing", "login",                                   // no key in the store; the App login failed
  ]),
}) {}

export const Record = Schema.Union([Decided, Granted, GrantFailed]);

/** The one stream every record goes to, in order: the board reads it (2671). */
export const STREAM = "fabrikalfa/records";

/** Keeps one record under `child(<kind>-<n>, ask)`, its type its tag, its body its JSON encoding, no metadata. */
export const keep: (record: Record, id: EntryId) => Effect.Effect<void, Failure | Refusal, RemoteLedger>;
```

Calls: one stream (85%), since the board shows one feed and the ledger orders it; per-asker streams can be derived.
A record is kept before the step it records runs, and a failed keep stops the ask (record wide: never an unrecorded
grant, 90%). An ask with no known asker (401) or an unreadable body (400) writes nothing: there is no "who" (85%). The
bot's writes (2668 to 2670) add their own classes to `Record` with the same three fields.

### The grant: the proof only the guard can fill

```ts
// fabrikalfa/src/Grant.ts. A sketch.
import { AccessGrant, type RepositoryPath } from "@kalfa/codehost";
// oxlint-disable-next-line no-restricted-imports -- edge: the one module that joins the grant adapter (X1)
import * as CodeHostGitHub from "@kalfa/codehost/github";

/** The key of the proof a grant needs. NOT exported: no other module can name it, so no other module can fill it. */
class Checked extends Context.Service<Checked, AccessGrant.Proof>()("fabrikalfa/Grant/Checked") {}

/** The App's key: fetched only with MayFetch's proof (decision 0057), from the store its route names. */
const AppKey = Secret.make("github/app-key", { fetch: MayFetch });

export type Outcome = Data.TaggedEnum<{
  Granted: { readonly records: ReadonlyArray<Record> };
  Refused: { readonly records: ReadonlyArray<Record> };
  Failed: { readonly records: ReadonlyArray<Record> };
}>;

/** The only export that asks for a grant. It never hands the grant out in this ticket; 2668 adds a step that runs with it. */
export const grant = (
  asker: AskerName, repository: RepositoryPath, actions: readonly [Action, ...Array<Action>],
): Effect.Effect<Outcome, Failure | Refusal | PermissionsUnavailable,
  RemoteLedger | RelationshipStore | Secrets | HttpClient.HttpClient | Grants.Settings> =>
  Effect.gen(function* () {
    const ask = AccessGrant.ask(repository, actions, { proof: Checked });     // Ask<Checked>, never leaves this module
    const gives = CodeHostGitHub.gives(ask.actions);                          // sketch: read through the service, below
    // 1. Every action in gives, checked and kept, refused ones included.
    const decided = yield* Effect.forEach(gives, (action) => checkAndKeep(asker, may[action], ask.object, action));
    if (decided.some((each) => each.result === "refused")) return Outcome.Refused(...);
    // 2. The key, behind its own check.
    const fetchProof = yield* checkAndKeepFetch(asker);                       // app:fabrikalfa on secret:github/app-key
    const key = yield* MayFetch.provide(fetchProof)(AppKey);
    // 3. The App login for this ask only, and the grant. The proof's actions are the PASSED checks, never `gives`.
    const proof: AccessGrant.Proof = { object: ask.object, actions: passed(decided) };
    const given = yield* AccessGrant.AccessGrants.use((grants) => grants.grant(ask)).pipe(
      Effect.provideService(Checked, proof),                                  // the one place Checked is provided
      Effect.provide(CodeHostGitHub.grants(settings.grant)),
      Effect.provide(GitHubLive.layer({ login: Login.App.make({ appId: settings.appId, key }), settings: settings.github })),
      Effect.result,
    );
    // 4. Granted or GrantFailed, kept; the AccessGrant (and its secret) goes out of scope here.
  });
```

`gives` is read from the `AccessGrants` service once the login layer is built (its `gives` field), not imported from
codehost's internals; the sketch's step 1 runs inside that service's scope, before any request, since `gives` makes no
request. The build orders the layers so the App login's `GET /app` check runs only after the checks pass: the layer
is built lazily, after step 2. If the build finds `GET /app` must run first to read `gives`, it builds the service
over a `GitHub` that fails every call (no request can leave), reads `gives`, and builds the real one after the checks.

**How the types make "only the guard fills the proof" so**, and what holds it where types cannot:

1. `AccessGrants.grant(ask)` has `Checked` in its requirements (`Ask<Checked>`, `AccessGrant.ts`). A program that does
   not provide it does not compile where the Worker's handler type closes over its needs (T1).
2. `Checked` is a class `Grant.ts` does not export. No other module can write `Effect.provideService(Checked, ...)` or
   make an `Ask<Checked>`: the name is not in scope, and a class's identity is its own type (T1's import line).
3. Inside `Grant.ts`, the one `provideService(Checked, ...)` builds `actions` from the list of passed checks. An action
   in `gives` whose check was skipped is not in `actions`, so the codehost core dies before asking GitHub
   (`AccessGrant.ts`, "does not allow ... which the host gives"). That part is held at run time by the core and by G2's
   plant, not by a type: the set `gives` is only known at run time.
4. Code outside `Grant.ts` that makes its own key and its own `AccessGrants` would compile. A lint rule closes that
   door: in `fabrikalfa/src/`, `@kalfa/codehost/github` and `AccessGrant` from `@kalfa/codehost` are banned imports,
   and `Grant.ts` carries the one `edge:` exception (X1).
5. The key: `AppKey` needs `MayFetch`'s proof in its requirements (`Secret<N, A, MayFetch>`), and only
   `MayFetch.check` mints one (`Proof.ts`, sealed by a `WeakMap`); `MayFetch.provide` dies on any other value.

### The route

```ts
// fabrikalfa/src/Ask.ts. A sketch.
// POST /grants: the bearer token's SHA-256 against each asker's Worker secret, compared in constant time.
//   no or unknown token, or an asker whose secret is unset or empty -> 401, nothing recorded, nothing asked
//   body not { repository: RepositoryPath, actions: NonEmpty<Action> } -> 400, nothing recorded
//   Refused -> 403, Granted -> 200, Failed -> 502 (host) or 503 (ledger, store); body { records } as Record's JSON
//   any other method on /grants -> 405 with allow: POST
export const serve: Effect.Effect<HttpServerResponse, never, HttpServerRequest | Cloudflare.WorkerEnvironment | ...>;
```

The asker hashes are read from the Worker's env at request time (`WorkerEnvironment`), by the binding name settings
give, never through an Init `Config` read, so a deploy never needs them (75%). They are verifiers, not credentials:
the token stays with the asker. The route's answer is the wide view of one ask; the owner step pastes it into the pull
request.

### `worker.ts`

```ts
// A sketch, class form (doubt 4).
export class Records extends Cloudflare.DurableObject<Records, Calls>()("FabrikalfaLedger") {}
export class Fabrikalfa extends Cloudflare.Worker<Fabrikalfa, Env, Records>()("Fabrikalfa") {}

export default Fabrikalfa.make({ name: "fabrikalfa", main: import.meta.url, compatibility: { date: "2026-10-12" } },
  Effect.gen(function* () {
    const commit = yield* Config.schema(Commit, "FABRIKALFA_COMMIT");
    const settings = /* layerFromSnapshots, above */;
    const ledger = stub(yield* Records.from(Fabrikalfa), "fabrikalfa");
    const version = yield* Cloudflare.Workers.VersionMetadata();
    // relationships: Memory.layer(model, settings.relationships) -- built here, so a bad row stops the deploy
    return { fetch: route({ "/health": serve(commit), "/grants": Ask.serve }) /* provided: settings, ledger,
      relationships, Secrets.layer({ stores: [CloudflareStore.store], declared: [AppKey], settings }),
      SecretsLedger.layer, CloudflareStore.layer({ env, version }), FetchHttpClient.layer */ };
  }));
// The Ledger object: Records.make(...) builds @kalfa/ledger/cloudflare's `layer()` once and answers with `serve`.
```

Health keeps its own laws: `/health` is matched first, `/grants` second, and any other path is still Health's 404.

## One value, traced

Settings: `asker:owner` holds `reader` and `opener` on `repository:kamp-us/tea-fabrika`, not `closer`;
`app:fabrikalfa` holds `fetcher` on `secret:github/app-key`.

1. `POST /grants`, token T, body `{"repository":"kamp-us/tea-fabrika","actions":["open"]}`. SHA-256(T) equals the value
   of `ASKER_OWNER_SHA256`: the asker is `owner`. An ask id A is drawn.
2. `gives(["open"])` on GitHub is `["open","close"]` (both are `pull_requests: write`).
3. `MayOpen.check("asker:owner", "repository:kamp-us/tea-fabrika")` passes: kept
   `Decided { asker: "owner", ask: A, for: { subject: "asker:owner", permission: "open", object: "repository:..." }, result: "allowed" }`
   under `decided-1/A` on `fabrikalfa/records`.
4. `MayClose.check(...)` is `Denied`: kept `Decided { ..., permission: "close", result: "refused" }` under `decided-2/A`.
5. A refusal: no key check, no key read, no GitHub request. Answer `403 { records: [<3>, <4>] }`.

Same asker, `{"actions":["read"]}`: `gives` is `["read"]`; `MayRead` passes (`decided-1/A`); `MayFetch` for
`app:fabrikalfa` passes (`decided-2/A`); Secrets reads `GITHUB_APP_KEY` and keeps its own `Fetched` on
`secrets/uses/github/app-key`; `GitHubLive` logs in (`GET /app` with the JWT); codehost asks
`GET /repos/kamp-us/tea-fabrika/installation`, `POST /app/installations/<id>/access_tokens` with
`{ repositories: ["tea-fabrika"], permissions: { contents, pull_requests, issues, checks, statuses: "read" } }`, then
`GET /users/<slug>[bot]` with the new token; the answer checks out; kept
`Granted { ..., for: { repository, actions: ["read"] }, given: { account, repository, gives: ["read"], actions: ["read"], expires } }`
under `granted/A`. Answer `200 { records: [...] }`. The token goes out of scope with the ask.

## Laws

Every Node law runs the real modules: `Grant.grant` and `Ask.serve` over the memory permissions store from drawn
settings, `@kalfa/ledger/memory` as the `RemoteLedger` (wrapped where a law makes it fail), Secrets with the real
Cloudflare store over a plain env object and a drawn Worker version id, `GitHubLive.layer` with `Login.App` and a
throwaway key, and an `HttpClient` stand-in (`github-wire.test-support.ts`) that carries each request to answers made
with `@kalfa/github/test` (`GitHubTest.answer`, `GitHubTest.refuse`), records what it saw, and checks each JWT with the
key's public half. So auth-app really signs, in every law. Generators are Effect Arbitraries with a fixed seed, as
`Health.test.ts` does.

| Id     | Kind        | Law                                                                                                                                                                                                                                                                                                                                                                                                                                       | Generated from              | Plant (wrong product rule that turns it red)                                                                               |
| ------ | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| S1     | test        | A drawn valid settings file, started with `SettingGroup.layer`, snapshotted, written as JSON and started again with `layerFromSnapshots`, gives the same values and origins                                                                                                                                                                                                                                                               | (m+)                        | Init starts a group that leaves out `relationships`, or parses the snapshot into another group                             |
| S2     | test        | A settings file with no `github-app.id`, an id of 0 or less, two askers of one name, or an asker name that is not a word, stops the start with a `SettingsError` naming the setting; a relationship row the model refuses throws at the store's layer naming the row                                                                                                                                                                      | (m)                         | give `github-app.id` a default; drop the unique-names check                                                                |
| R1     | test        | Every record kind round-trips through a ledger entry: encoded body, appended, read back, decoded equal; no record's encoding has a key named `secret`, `token`, `key` or `jwt` at any depth                                                                                                                                                                                                                                               | (a)(b)(h)                   | add the AccessGrant whole to `Granted`                                                                                     |
| A1     | test        | A request with no `authorization`, a scheme other than `Bearer`, a token one byte off, an unknown token, or a known asker whose env secret is unset or empty, answers 401, keeps no record, reads no relationship and sends no request                                                                                                                                                                                                    | (t)(u)                      | treat an unset hash as matching an empty token; compare only the first 32 hex digits                                       |
| A2     | test        | A body that is not JSON, an empty `actions`, an unknown action, or a repository that is no path answers 400 and keeps nothing; `GET /grants` answers 405 with `allow: POST`; `/health` still answers as H1 to H5 say                                                                                                                                                                                                                      | (w)                         | default `actions` to `["read"]`; route `/grants` before `/health` by prefix                                                |
| G1     | test        | An asker who holds every relation for `gives(asked)`: one `Decided` allowed per action of `gives`, in `ACTIONS` order, then one for the fetch, then one `Granted` whose `given.gives` is `gives` and whose `given.repository` is the asked one; all on `fabrikalfa/records` under children of one ask id; answer 200                                                                                                                      | (a)(b)(r)                   | build the proof with `actions: ask.actions` (open asks die in the core); keep `Granted` before the grant answers           |
| G2     | test        | An asker who lacks an asked action, or holds every asked action but lacks a partner `gives` adds (opener without closer, ruler without setter): a `Decided` per action of `gives` with the missing ones refused, no fetch decision, no `Fetched`, no request seen by the stand-in, no `Granted`; answer 403                                                                                                                               | (c)(d)                      | check `ask.actions` instead of `gives` (class (c) gets a grant); stop recording after the first refusal                    |
| G3     | test        | When the ledger fails or refuses the k-th append of an ask, nothing after it runs: no request after a failed decision record, no grant answer returned after a failed `Granted` keep; answer 503; the records before k are kept                                                                                                                                                                                                           | (f)                         | keep records with `Effect.forkDaemon` after the step; ignore a failed keep                                                 |
| G4     | test        | A host that refuses (installation 404, token 422), fails (5xx past `github.longest-wait` of 0), or answers too little, another repository or another letter case: one `GrantFailed` with the reason, after the decisions; answer 502                                                                                                                                                                                                      | (h)                         | keep nothing on a failure; map every failure to `host_refused`                                                             |
| G5     | test        | No secret anywhere: across every span (a test tracer), every log line (a test logger), every kept ledger entry, every answer body and header, and every failure's `Cause.pretty`, there is no 16-character window of the key's base64 body, no installation token the fake gave, no JWT the stand-in saw, and no bearer token                                                                                                             | (k), crossed with (b)(c)(h) | put `Redacted.value(grant.secret)` in `Granted`; log the request's `authorization`; annotate the span with the key         |
| G6     | test        | When `app:fabrikalfa` lacks `fetcher` on the key, every action check passes and is kept, then a refused fetch `Decided` is kept; no key is read, no request is sent; answer 403                                                                                                                                                                                                                                                           | (s)                         | fetch the key before its check (`AppKey` with a hand-made proof: does not compile, T1), or skip keeping the fetch decision |
| G7     | test        | Every JWT the stand-in saw verifies with the drawn key's public half, its `iss` is the settings' App id, and it is sent only on the App's routes; the token request names exactly the asked repository                                                                                                                                                                                                                                    | (k)(b)                      | build `Login.App` from a constant id; ask without `repositories`                                                           |
| G8     | test        | When `GITHUB_APP_KEY` is unset or empty: `GrantFailed` `key_missing` after the decisions, no request; a key that is PKCS#1 text: `GrantFailed` `login`, and the message holds no key text                                                                                                                                                                                                                                                 | (k)                         | fall back to an empty key; put the login failure's message in the record                                                   |
| T1     | type        | `Grant.types.test.ts`: `import { Checked }` from `./Grant.ts` is an error; a program that asks `AccessGrants` with its own key keeps `AccessGrants` in its needs and is refused as the Worker's handler; `AppKey` run with no `MayFetch.provide` keeps `MayFetch` in its needs; `grant`'s type is the one above                                                                                                                           | none: types                 | export `Checked`; widen the handler's needs to `any`; give `grant` `R = never` with a provided proof                       |
| X1     | lint        | In `fabrikalfa/src/`, importing `@kalfa/codehost/github`, or `AccessGrant` from `@kalfa/codehost`, fails `pnpm lint`, except the one `edge:` line in `Grant.ts`                                                                                                                                                                                                                                                                           | none: lint                  | import `AccessGrant` in `worker.ts`                                                                                        |
| W1     | integration | In workerd (a test-support Worker built by Alchemy's local dev, as the ledger and GitHub packages do): a throwaway PKCS#8 key and an asker hash in its env, the app's real `Records` Ledger object and Cloudflare store, and the stand-in for GitHub. `POST /grants` with an allowed ask answers 200 with `Decided` and `Granted` records, the Ledger object holds them, and the JWT the stand-in saw verifies with the key's public half | (k)(b) one draw             | make the Worker bind a literal key; skip the `Granted` keep                                                                |
| W2     | integration | The same Worker: a refused ask answers 403, the Ledger object holds the refused `Decided`, and the stand-in saw no request                                                                                                                                                                                                                                                                                                                | (c) one draw                | as G2                                                                                                                      |
| W3     | integration | Over W1 and W2's answers and the Ledger object's whole stream, G5's scan finds no key window, token, JWT or bearer token                                                                                                                                                                                                                                                                                                                  | (k)                         | as G5                                                                                                                      |
| H6, H7 | integration | The existing laws of the real stack stay green with the settings snapshot, the Ledger object and the version binding                                                                                                                                                                                                                                                                                                                      | (a) as today                | doubt 2's carry fails; the Ledger class is not bound                                                                       |

W1 to W3 start workerd and bind a port, so they are `*.integration.test.ts`, run in CI and in a cloud session, never
on the laptop. Why no stand-in will do for them: the Ledger object's object calls, the Cloudflare store's env read
and auth-app's WebCrypto signing in workerd with no Node compatibility are only real there. One draw per run, a fixed
seed and no shrinking, as `worker.integration.test.ts` does. The GitHub stand-in is the same in workerd as in Node:
the test-support Worker provides it as the `HttpClient` where the real Worker provides `FetchHttpClient.layer`.

## Generators

- **(a)** Asker names: lowercase words with single hyphens; one to three askers.
- **(b)** Asks: a repository path from a small set (this repo included) and a non-empty set of the eight actions,
  repeats allowed in the input.
- **(r)** Relationship sets where the asker holds the relation for every action of `gives(asked)`, plus unrelated rows
  for other askers and repositories, and the app's `fetcher` row.
- **(c)** Passes every check on the asked actions and reaches the `gives` check: the ask holds `open` or `putRefRule`,
  the asker holds every asked relation but not the partner's (`closer` or `setter`).
- **(d)** The asker lacks one asked action outright, or holds it on another repository (exact text: another path, or
  the same path in another letter case).
- **(s)** Passes every action check and reaches the fetch check: the app's `fetcher` row is missing, or on another
  secret.
- **(t)** Bearer inputs that reach the hash compare: a token one byte off a known one, a known token with a space
  around it, another scheme, no header, an unknown token.
- **(u)** A known asker's token whose env secret is unset, empty, or not 64 hex digits.
- **(w)** Bodies that are not an ask: not JSON, JSON of another shape, `actions: []`, an unknown action, a repository
  with no `/` or two.
- **(h)** GitHub answers that fail after a good login: installation 404, token 422, a 5xx with `longest-wait` 0, a token
  answer narrower than asked, one naming another repository, one naming the asked path in another letter case.
- **(f)** A `RemoteLedger` wrapper over the memory ledger that answers `Unreachable` or refuses (`TooBig`) at the k-th
  append, k drawn from 1 to the ask's record count.
- **(k)** Secrets: a throwaway RSA 2048 key pair made with WebCrypto in the test, its private half as PKCS#8 PEM (and,
  for G8, as PKCS#1 PEM made with Node's `crypto.KeyObject.export`); an installation token text the fake gives; a
  bearer token of 32 random bytes as hex.
- **(m)** Settings files: valid ones from (a)(r) with a drawn App id (m+); broken ones: id missing, 0 or negative, two
  askers of one name, a bad asker name, a relationship whose relation the model lacks or whose subject type the
  relation does not list.

## Files

| File                                                                                                       | What changes                                                                                                               | Product lines expected |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `fabrikalfa/.fabrikalfa/fabrikalfa.toml`                                                                   | new: askers, relationships, secret route, the App id slot                                                                  | 25                     |
| `fabrikalfa/src/Settings.ts`                                                                               | new: the group, `AskerName`, `Asker`                                                                                       | 80                     |
| `fabrikalfa/src/Model.ts`                                                                                  | new: the model, nine permission classes, `may`                                                                             | 70                     |
| `fabrikalfa/src/Record.ts`                                                                                 | new: `AskId`, `Decided`, `Granted`, `GrantFailed`, `Record`, `STREAM`, `keep`                                              | 100                    |
| `fabrikalfa/src/Grant.ts`                                                                                  | new: `Checked` (private), `AppKey`, `grant`, `Outcome`                                                                     | 160                    |
| `fabrikalfa/src/Ask.ts`                                                                                    | new: `POST /grants`, sign-in, decode, answer                                                                               | 120                    |
| `fabrikalfa/src/worker.ts`                                                                                 | class form, `Records` Ledger object, layers, route table                                                                   | 80 (from 26)           |
| `fabrikalfa/alchemy.run.ts`                                                                                | settings snapshot at deploy                                                                                                | 25                     |
| `fabrikalfa/package.json`                                                                                  | dependencies: `@kalfa/codehost`, `@kalfa/github`, `@kalfa/permissions`, `@kalfa/secrets`, `@kalfa/ledger`, `@kalfa/config` | 6                      |
| `fabrikalfa/GLOSSARY.md`                                                                                   | the words below                                                                                                            | 25                     |
| `.oxlintrc.json`                                                                                           | one override for `fabrikalfa/src/**`: the root paths minus `@kalfa/permissions/memory`, plus X1's two bans, with the why   | 30                     |
| `boundary-rules.json`                                                                                      | a `fabrikalfa` row and its library type, only if `pnpm lint:boundaries` fails without one                                  | 0 to 8                 |
| `.kalfa/runbooks/deploy-fabrikalfa.md`                                                                     | one line in step 4: `GITHUB_APP_KEY` and asker hashes are set with Wrangler and survive a deploy                           | 3                      |
| `fabrikalfa/src/github-wire.test-support.ts`                                                               | new: the `HttpClient` stand-in carrying `GitHubTest` answers, JWT check                                                    | test                   |
| `fabrikalfa/src/laws.test-support.ts`                                                                      | new: generators, the world (stores, ledger wrapper, tracer, logger)                                                        | test                   |
| `fabrikalfa/src/Settings.test.ts`, `Record.test.ts`, `Ask.test.ts`, `Grant.test.ts`, `Grant.types.test.ts` | S1 S2, R1, A1 A2, G1 to G8, T1                                                                                             | test                   |
| `fabrikalfa/src/grant-worker.test-support.ts`, `grant.integration.test.ts`                                 | W1 to W3                                                                                                                   | test                   |

About 840 product lines. Every new kalfa import is a public entry point: `@kalfa/codehost`, `@kalfa/codehost/github`,
`@kalfa/github`, `@kalfa/github/live`, `@kalfa/github/Settings`, `@kalfa/github/test` (tests), `@kalfa/permissions`,
`@kalfa/permissions/memory`, `@kalfa/secrets`, `@kalfa/secrets/cloudflare`, `@kalfa/secrets/ledger`, `@kalfa/ledger`,
`@kalfa/ledger/cloudflare`, `@kalfa/ledger/memory` (tests), `@kalfa/config`.

"Is this a setting?" for each new choice: the App id, the askers, the relationships and the secret route are settings
(above). The stream name, the route path and the record shapes are not: a change to them breaks the board's reads and
old records, so they are code (90%).

## Size

1. **Settings and their carry.** `Settings.ts`, the TOML, the snapshot in `alchemy.run.ts`, the Init read, the class
   form of `worker.ts`. S1, S2, and H6 and H7 green (run H6 first: it proves doubt 2). Lands whole: the Worker deploys
   with its settings and answers `/health` as before. About 2 agent hours.
2. **The grant.** `Model.ts`, `Record.ts`, the `Records` Ledger object, `Grant.ts`, the stand-in, the `.oxlintrc.json`
   override. R1, G1 to G8, T1, X1. Lands whole: the program exists and is proven in Node, with no route yet. About 4
   agent hours.
3. **The route.** `Ask.ts`, the route table, the test-support Worker. A1, A2, W1 to W3. Lands whole: the deployed Worker
   can be asked. About 3 agent hours.
4. **Words and the owner step.** `GLOSSARY.md`, the runbook line; then the lead deploys the branch's head (runbook steps
   1 to 3) and asks the owner for the step below, and the owner's answer goes into the pull request.

## Glossary words for `fabrikalfa/GLOSSARY.md`

**Asker**:
A name a bearer token stands for, such as `owner`: who asked for something the bot does. The Worker keeps only each
token's SHA-256. Tying an asker to Identity's people waits for a later job.
_Avoid_: user, caller, client, principal, requester

**Record**:
One fact fabrikalfa keeps on its ledger stream about something asked of it: a permission decision, a grant, and later
each write. It says who asked, for what, and the result, and never a token, key or JWT. The Ledger calls it an entry.
_Avoid_: audit event, log line, event, entry (the Ledger's word for any kept item)

**Ask id**:
The id one ask's records share: each record is kept under a child of it.
_Avoid_: request id, correlation id, trace id

**Grant route**:
`POST /grants` on the fabrikalfa Worker: an asker asks for an access grant, and the answer is the ask's records.
The grant itself is never shown.
_Avoid_: token endpoint, login route

## Owner step (exact)

Done by the owner, on the owner's own machine, once the lead has deployed this branch's head (runbook steps 1 to 3)
and the laws are green. No agent sees the key, the token or the JWT. Names are the ones the code reads.

1. **The App id** (the lead does this, not the owner): write it into `fabrikalfa/.fabrikalfa/fabrikalfa.toml` as
   `[github-app]` `id = <id>`, from the App's settings page. It is not secret.
2. **Check the App's permissions** on its settings page: Repository permissions Contents, Pull requests, Issues,
   Checks and Commit statuses at Read or higher, and the App installed on `kamp-us/tea-fabrika`.
3. **Convert the key once** (GitHub hands out PKCS#1; the Worker takes only PKCS#8):

   ```sh
   openssl pkcs8 -topk8 -nocrypt -in <app-key>.pem -out <app-key>.pkcs8.pem
   ```

4. **Put the key into the Worker** as the secret `GITHUB_APP_KEY`:

   ```sh
   npx wrangler secret put GITHUB_APP_KEY --name fabrikalfa < <app-key>.pkcs8.pem
   ```

   Then delete `<app-key>.pkcs8.pem`.

5. **Make the asker token and put its hash in** as the secret `ASKER_OWNER_SHA256` (keep the token in a password
   manager; the Worker never holds it):

   ```sh
   openssl rand -hex 32 > <owner-token>
   printf %s "$(cat <owner-token>)" | shasum -a 256 | cut -d' ' -f1 | npx wrangler secret put ASKER_OWNER_SHA256 --name fabrikalfa
   ```

6. **Ask for a grant**, and paste the answer into the pull request (it holds no secret; it names the bot's account id,
   the repository, the actions and the expiry):

   ```sh
   curl -s -X POST https://fabrikalfa.<account-subdomain>.workers.dev/grants \
     -H "authorization: Bearer $(cat <owner-token>)" -H 'content-type: application/json' \
     -d '{"repository":"kamp-us/tea-fabrika","actions":["read"]}'
   ```

   A good answer is `200` with two `Decided` records (read, and the key fetch) and one `Granted`. Write
   `<account-subdomain>` in the pull request, never the real one.

7. **Ask for one the owner may not have**, for the refused record:

   ```sh
   curl -s -X POST https://fabrikalfa.<account-subdomain>.workers.dev/grants \
     -H "authorization: Bearer $(cat <owner-token>)" -H 'content-type: application/json' \
     -d '{"repository":"kamp-us/tea-fabrika","actions":["open"]}'
   ```

   A good answer is `403` with a refused `Decided` (the settings give `owner` no `opener` or `closer`).

## Open questions

Calls the lead can confirm or send on (none is the owner's alone):

- Grant route in this pull request, not 2668? (70%)
- Settings snapshot bound at deploy as `FABRIKALFA_SETTINGS`? (65%, H6 proves)
- Lint override lets `fabrikalfa/src` import `@kalfa/permissions/memory`? (75%)
- App, not asker, is the key's fetcher? (70%)
- One records stream `fabrikalfa/records`? (85%)
- Asker hashes read from env per request, not via Secrets? (75%)

## What this plan cannot tell us

- Whether Alchemy's deploy-time `Config` interceptor reads a `ConfigProvider` provided inside the stack (doubt 2):
  only a deploy shows it.
- Whether the real App's installation answers exactly the read permissions asked: if it was installed with fewer,
  GitHub answers 422 and the owner step's first ask gets `GrantFailed host_refused`. The record says so; the fix is the
  App's settings, not code.
- The laws run auth-app against a stand-in, not GitHub. The only real GitHub check is the owner's step 6.

## Findings

- **`Ask.proof` hands out the proof key.** `kalfa/codehost/src/AccessGrant.ts` has a public getter `get proof()` on
  `Ask`. Anyone holding an `Ask<I>` can `Effect.provideService(ask.proof, { object, actions })` with no check, and it
  compiles. Only `make` in the same file reads it, through `yield* ask.proof`. This plan keeps every `Ask` inside
  `Grant.ts`, so fabrikalfa is not open to it, but another app would be. A fix is the codehost package's: read the
  `#proof` field inside the module and drop the getter.
- **The memory store's lint ban contradicts the owner's ruling for fabrikalfa.** `.oxlintrc.json` bans
  `@kalfa/permissions/memory` outside tests, citing decision 0025; the settled comment on
  https://github.com/kamp-us/tea-fabrika/issues/2659 hands fabrikalfa's settings rows to the store at start, and
  `@kalfa/permissions` has no other store. Either decision 0025 gets a line for the app's settings-held rows, or a
  ledger-backed store becomes a ticket.
- **`@kalfa/github/test` has no fake below the login.** `TestGitHub.layer` replaces the whole `GitHub` service, so no
  caller can run the real App login over it; the package's own W1 and W2 use the internal `logIn`. This plan carries
  `GitHubTest` answers through an `HttpClient` stand-in in the app's tests. A public `TestGitHub.client(answers)`
  (an `HttpClient` layer) would serve every caller.
- **`fabrikalfa` has no row in `boundary-rules.json`.** It was fine with no kalfa imports; this pull request adds them,
  and whether the boundary pass needs a row is unknown until `pnpm lint:boundaries` runs (files table).
