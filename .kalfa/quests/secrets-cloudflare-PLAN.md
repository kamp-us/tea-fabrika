Approved by the lead agent

# Plan: ticket 2106, `@kalfa/secrets/cloudflare`, a store that fetches from a Worker's secrets

This is the kalfa packages (`kalfa/`): neither `next/` nor today's frozen version. It plans one pull request for
https://github.com/kamp-us/tea-fabrika/issues/2106, as its "Amended 2026-11-30" note reads, which wins over the text
below it. The ticket is on job 1's path (map https://github.com/kamp-us/tea-fabrika/issues/2659): the app reads the
GitHub App's key and the TURN key from Worker secrets. The owner's bar is complete and production-ready for those two
reads: no stub, no stopgap. Every path and line below was read at head `2aaeaa6`.

```ts
import * as SecretsCloudflare from "@kalfa/secrets/cloudflare";
// The whole idea, a sketch. The app's Worker hands its env and its running version to the store once.
import { env } from "cloudflare:workers";

const AppKey = Secret.make("github/app-key", { fetch: MayFetchSecret }); // a secret, not a signing key
Secrets.layer({ stores: [SecretsCloudflare.store], declared: [AppKey, TurnKey], settings }).pipe(
  Layer.provide(SecretsCloudflare.layer({ env, version: env.CF_VERSION_METADATA })),
);

// route: name = "github/app-key", store = "cloudflare", item = "GITHUB_APP_KEY"
yield * AppKey.pipe(MayFetchSecret.guard(subject, AppKey.object));
// Redacted<string> labeled "github/app-key"; Fetched { name, store: "cloudflare", version: <the Worker version's id> }
```

## Doubts, at the top

Each call below is mine to make inside a settled note; each is under or near 80%, so the lead sees it first.

1. **A fetch's version is the running Worker version's id** (80%). Cloudflare keeps no version per secret, but every
   secret change makes a new Worker version, and the `version_metadata` binding gives the running one's id. So the
   app must declare that binding. Why: it is the only label Cloudflare gives that changes when the value does, and it
   passes the store law "every put makes a new version". Cost: one more binding on the app's Worker, and a code-only
   deploy also shows a new version for an unchanged key. Rejected: a fixed text (fails law M1b, and the ledger cannot
   tell a rotation), a hash of the value (the README forbids it: a ledger would hold something to test a guess
   against), the store's own counter (resets in each isolate).
2. **"Imports no kalfa package" is held by a row in `layer-rules.json`** (75%), like the row `kalfa-config-cli`
   already carves `kalfa/config/src/Cli*.ts` out of its package. Why: it is the existing tool's own config, it catches
   a relative path into another package too, and PR https://github.com/kamp-us/tea-fabrika/pull/2639 just made
   `.oxlintrc.json` plain on purpose. The design reference names oxlint's `no-restricted-imports` first; that would
   put an override back into the file the owner emptied. If the lead prefers it, it is the same plant either way.
3. **A binding that is not text reads as `Missing absent`** (75%). A KV binding, a JSON variable or the version
   binding itself at the item is no Worker secret, and nothing in the core's three reasons fits better: `kind` means
   "a signing key is there". Cost: the person sees "absent" for a name that holds something else. The README says so.
4. **An item is an ASCII JavaScript identifier** (75%). Cloudflare's config docs say a binding "must be a valid
   JavaScript variable name". Refusing at start catches the likeliest slip, a secret's name (`github/app-key`) pasted
   where the binding's name goes. Not checked: whether Cloudflare refuses non-ASCII or reserved words for secrets. A
   name we accept and Cloudflare never has only reads `absent`.

## Searched first

- `rg -il "cloudflare|worker secret|secret binding|version_metadata"` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks` and `kalfa/`: hits are decision 0048 (each adapter is an entry point named for
  what it adapts to, a vendor SDK is an optional peer), `.kalfa/glossary/fabrikalfa/GLOSSARY.md` (the app is a Worker)
  and patterns about Durable Objects and the platform. None settles how a store reads a Worker's env.
- Decision 0103 (`.kalfa/decisions/0103-*.md`): the App key is fetched as a value and handed to `@octokit/auth-app`;
  Secrets' `sign` is off the login path.
- The protocol, https://github.com/kamp-us/tea-fabrika/issues/1752#issuecomment-7059929815: `/cloudflare` is
  "Cloudflare's secrets; holds", imports no kalfa package; `/env` is the separate store "through Effect's
  `ConfigProvider`". So this store does not read through `Config`.
- `kalfa/secrets/README.md`, `kalfa/secrets/GLOSSARY.md`, and the source: `src/Store.ts` (the ports, `Store.make`),
  `src/MemoryStore.ts` (the one store built, with its `Contents` service), `src/StoreTest.ts` (the laws every store
  passes, `suite(name, subject, options)`), `src/internal/start.ts` (the start check), `src/Package.test.ts` (P1).
- How `kalfa/turbo-cache` reads a Worker binding: `src/TurboCache.ts` reads its secret with
  `Config.String("TURBO_TOKEN_SHA256")`. That works because Alchemy's Worker bridge installs a `ConfigProvider` over
  the Worker's env (`@alchemy.run/cloudflare` 2.0.0-beta.85, `src/Workers/WorkerBridge.ts:293-309`). It is the `/env`
  way, not this store's.

## Versions read

From `pnpm-workspace.yaml`'s catalog: `effect` 4.1.3, `@alchemy.run/cloudflare` and `alchemy` 2.0.0-beta.85. This
store adds no dependency: it types the env as `object` and needs no Cloudflare SDK or types package.

What Alchemy does with a Worker secret, read in its installed source (`@alchemy.run/cloudflare/src/Workers/`):

- `WorkerProvider.ts:2429-2438` and `:2475-2480`: a `Redacted` in a Worker's `env` uploads as a `secret_text`
  binding with its raw text, so a deployed Worker's env holds plain text either way.
- `WorkerProvider.ts:4058-4064`: a deploy deletes only secrets an earlier Alchemy deploy uploaded. "Secrets set
  outside Alchemy (`wrangler secret put`, the dashboard) are left alone." So the owner's hand-set App key survives
  the app's deploys.
- `VersionMetadata.ts:13-17`: the runtime value of a `version_metadata` binding is `{ id, tag, timestamp }`, declared
  on a Worker as `env: { CF_VERSION_METADATA: Cloudflare.Workers.VersionMetadata() }` (`:63-66`).

## How others do it

- **Cloudflare.** "Secrets are a type of binding that allow you to attach encrypted text values to your Worker." A
  Worker reads one on the `env` passed to its handler, or anywhere by `import { env } from "cloudflare:workers"`.
  "To your Worker, there is no difference between an environment variable and a secret." Sources: cloudflare-docs at
  `e910d8f` (2026-11-29), `src/content/docs/workers/configuration/secrets.mdx` and
  `src/content/partials/workers/env_and_secrets.mdx`. developers.cloudflare.com itself is blocked from this session,
  so I read the docs' own source on GitHub.
- **Elm and Erlang/OTP.** Elm hands what the outside world knows to `init` as flags; OTP reads an application's
  environment with `application:get_env`. Both take the host's values once, at start, from the host. The store does
  the same: the app hands it the Worker's env and version once, as a Layer, and the store reads from that.
- **Effect.** A dependency the runtime gives is a service provided by a Layer; that is how the memory store gets its
  `Contents` (`src/MemoryStore.ts:25`), and how Alchemy gives `WorkerEnvironment` (`WorkerRuntime.ts:12`).
- **Searched for a helper:** Effect has nothing for a Worker's env; Alchemy's `WorkerConfigProvider` is the `/env`
  path. A plain property read is all the store needs, so no helper.

## Does Cloudflare keep secret versions? (for the lead to post on the ticket)

**No, not per secret.** A secret lives inside each Worker version, and that version's id is the only label for it.

- "A version captures the complete state of your Worker at a point in time: its bundled code, static assets,
  bindings, and compatibility settings. Each version has a unique ID." A secret is a binding.
- "Cloudflare creates a new version every time you upload code or change a Worker's settings or secrets. Versions
  are kept for 30 days", and past that the 100 newest and any deployed one are kept.
- "`wrangler secret put` creates a new version of the Worker and deploys it immediately."
  `wrangler versions secret put` makes the version without deploying it, for gradual rollouts.
- A value cannot be read back: it "will be hidden in Wrangler and the dashboard".
- The `version_metadata` binding gives the running version's `id`, `tag` and `timestamp` inside the Worker.
- Not stated, and not tried: whether a rollback to an older version brings back that version's secret values. "A
  version captures bindings" says it should. The account-level Secrets Store's docs name no versions of a secret
  either.

Sources, all in cloudflare-docs at `e910d8f`: `workers/versions-and-deployments/index.mdx` (Versions, Version
retention), `workers/configuration/secrets.mdx`, `workers/versions-and-deployments/rollbacks.mdx`,
`workers/runtime-apis/bindings/version-metadata.mdx`, `secrets-store/`.

What it means here: `/cloudflare` gives each fetch the running Worker version's id as its version (doubt 1). A
rotation shows in the ledger as a new version from the first fetch after it.

## The shape

One new file, `kalfa/secrets/src/CloudflareStore.ts`, exported as `@kalfa/secrets/cloudflare`. A sketch:

```ts
/**
 * The Cloudflare store, the `@kalfa/secrets/cloudflare` entry point: it reads a Worker's secrets on the env of the
 * Worker version that runs. It only holds: it signs nothing, so a route of any signing key to it stops the start.
 * It imports no other kalfa package.
 */
import { Context, Effect, Layer, Redacted, Schema } from "effect";

import * as Name from "./Name.ts";
import * as Store from "./Store.ts";

/** A Worker binding's name, as Cloudflare's config asks: a JavaScript identifier, in ASCII. */
export const BindingName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z_$][A-Za-z0-9_$]*$/u),
).pipe(Schema.brand("@kalfa/secrets/cloudflare/BindingName"));

/** The Worker version that runs: its env, and its id, which is the version of every secret on that env. */
export class WorkerVersion extends Context.Service<
  WorkerVersion,
  { readonly env: object; readonly version: typeof Name.Version.Type }
>()("@kalfa/secrets/cloudflare/WorkerVersion") {}

/**
 * The running Worker version, from the env and the `version_metadata` binding the runtime gives. A version id that
 * `Version` refuses is a broken runtime, so the build dies.
 */
export const layer = (worker: {
  readonly env: object;
  readonly version: { readonly id: string };
}): Layer.Layer<WorkerVersion> =>
  Layer.sync(WorkerVersion, () => ({
    env: worker.env,
    version: Name.Version.make(worker.version.id),
  }));

/** What is at a binding: a non-empty text is a secret's value; anything else, the empty text included, is none. */
export const store = Store.make({
  id: "cloudflare",
  item: BindingName,
  place: "memory", // a Worker secret sits in the isolate's memory; this store has no `signs`, so no route meets it
  holds: {
    read: (item, name) =>
      WorkerVersion.use(({ env, version }) =>
        Effect.sync(() => {
          // Reflect.get, not hasOwn: `import { env }` may be a proxy. No prototype property is a text, so
          // `toString` or `__proto__` can never read as a value.
          const value: unknown = Reflect.get(env, item);

          return typeof value === "string" && value !== ""
            ? new Store.Found({ value: { value: Redacted.make(value, { label: name }), version } })
            : new Store.Missing({ reason: "absent" });
        }),
      ),
  },
});
```

What the core already does, unchanged, and why this file needs nothing for it:

- **A signing key routed here is `RouteRefused`.** `src/internal/start.ts:94-96`: a declaration with an `algorithm`
  (both `SigningKey.given` and `SigningKey.make`) routed to a store with no `signs` fails with reason `port`, port
  `signs`, before any store is asked. The store simply has no `signs`.
- **The span.** The core runs each fetch in `secrets.fetch` with name, store and version (`src/internal/use.ts`).
  The store adds no span and no attribute.
- **A read that throws.** `Effect.sync` turns a throw into a defect, and the core makes the fetch die with a `StoreFailed`
  with a hidden cause (README, "A fetch"). The store holds no `StoreFailed` of its own: reading a property cannot fail
  any other way.
- **Nothing kept.** Each fetch reads the env again. The env itself is the store.

What the app does (ticket https://github.com/kamp-us/tea-fabrika/issues/2667, not this one): declare
`CF_VERSION_METADATA` on its Worker, provide `SecretsCloudflare.layer`, route `github/app-key` and
`transport/turn-key`. The owner sets the key with `wrangler secret put GITHUB_APP_KEY` or the dashboard; no agent
sees it (map decision 3).

## One value traced: the App key, from the owner's hand to `auth-app`

1. The owner runs `wrangler secret put GITHUB_APP_KEY` and pastes the PEM. Cloudflare makes Worker version `v8`
   (id `0b1e…`, a UUID) and deploys it. New isolates start; old ones finish their requests.
2. In a new isolate, `env.GITHUB_APP_KEY` is the PEM text and `env.CF_VERSION_METADATA.id` is `0b1e…`.
3. The app's start builds `SecretsCloudflare.layer({ env, version: env.CF_VERSION_METADATA })`: `0b1e…` decodes as
   a `Version`.
4. `Secrets.layer` checks `github/app-key`: its route names `cloudflare`, which is listed; `GITHUB_APP_KEY` decodes
   as a `BindingName`; the declaration is a secret and the store has `holds`. Routed.
5. A fetch: the guard's proof names `secret:github/app-key`; the core opens span `secrets.fetch` and asks
   `holds.read(GITHUB_APP_KEY, "github/app-key")`.
6. `Reflect.get` gives the PEM, a non-empty text: `Found` with `Redacted(pem, label "github/app-key")` and version
   `0b1e…`.
7. The core records `Fetched { name: "github/app-key", store: "cloudflare", version: "0b1e…" }`, ends the span with
   those three attributes, then gives the `Redacted`. The app hands it to `@kalfa/github`'s App login
   (https://github.com/kamp-us/tea-fabrika/issues/2661).
8. Three ways it goes wrong: the route's item says `github/app-key` (the secret's name, pasted by mistake): the start
   stops with `RouteRefused` reason `item`. The binding was never set: `SecretMissing` reason `absent`. Someone routes
   a `SigningKey.given("github/app-key", …)` here: the start stops with `RouteRefused` port `signs`.
9. The owner rotates: a new Worker version, id `5c2d…`. Fetches in new isolates record `5c2d…`; the ledger shows
   when the key changed.

## Generators

Each id is named in some law's plant below.

- **(p) binding names the item takes:** drawn ASCII identifiers, 1 to 64 characters, first of `[A-Za-z_$]`, the rest
  of `[A-Za-z0-9_$]`, always reaching an upper-snake one (`GITHUB_APP_KEY`), a lower one and one starting with `$`
  or `_`.
- **(q) items the item check refuses:** a drawn identifier with one of `- / . :` or a space put inside it; one that
  starts with a digit; the empty text; one with a letter past ASCII (`é`, `ı`); and `github/app-key`. Each is routed
  from a declared secret to the listed `cloudflare` store, so it passes the name and store checks and reaches the item
  decode.
- **(r) what the env holds at a valid binding:** each value class of `Secrets.test-support.ts`'s `valueClasses`
  (`c`, `d`, `e`: plain text, 64 KiB, a PEM); the empty text; nothing (no key); and things that are not text: a
  number, `true`, `null`, a plain object (a JSON variable), an array, a function, and an object with a `get` method
  (a KV or Secrets Store binding).
- **(s) names on `Object.prototype`, absent from the env:** `toString`, `constructor`, `__proto__`,
  `hasOwnProperty`, `valueOf`, `isPrototypeOf`. Each is a valid `BindingName`, so it passes the item check and
  reaches the text check.
- **(t) version ids:** drawn UUIDs (taken), and the empty text and a 129-character text (refused by `Version`).
- **(u) an env that throws:** an object whose getter for the item throws an error that quotes a drawn value.
- **(v) signing keys routed here:** `SigningKey.given` once with each of `Signature.all`, and `SigningKey.make` (a
  generated key), each under a drawn name, routed to `cloudflare` with a valid item.

## Laws

All are in `kalfa/secrets/src/CloudflareStore.test.ts` unless named, run in Node on every pull request. The stand-in
for a Worker is a plain object and a version id. Why that will do: Cloudflare documents a secret as a text property of
`env` ("To your Worker, there is no difference between an environment variable and a secret"), and the store reads
nothing else. No real Worker runs here; the first real read is the app's deploy in ticket 2667.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                | Kind                              | Inputs                                                              | Plant that turns it red                                                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| C1, the store laws: `StoreTest.suite("cloudflare", …)` passes. The runner's `empty` is a Worker with an empty env; each `put` or `remove` makes a new Worker version, a new env and a new id, as Cloudflare does                                                                                                                                                                                                                                   | test                              | the suite's own generators, 200 runs                                | give every read one fixed version; trim the value; hand the value out as plain text (the suite's own plants, plus these)      |
| C2, the item: `BindingName` takes every (p) and refuses every (q); through `Secrets.layer`, a (q) item stops the start with `RouteRefused` reason `item`, store `cloudflare`, naming the secret                                                                                                                                                                                                                                                    | test                              | (p), (q)                                                            | allow `-` in the pattern; allow a leading digit; drop the ASCII limit; use `Schema.NonEmptyString`                            |
| C3, what a read gives: a (r) text is `Found`, exactly that text, hidden, labeled with the asked name (never the item); the empty text, nothing, and every non-text (r) is `Missing absent`; every (s) name is `Missing absent`; no answer's rendering shows any part of a (r) non-text value                                                                                                                                                       | test                              | (r), (s)                                                            | answer `String(value)` for a non-text; check `item in env` and answer what is there; label with the item; treat `""` as found |
| C4, the version: a `Found`'s version is the Worker version's id, the same on every read of one Worker version; `layer` builds for every (t) UUID and dies for the empty and the 129-character id                                                                                                                                                                                                                                                   | test                              | (t)                                                                 | count reads for the version; use the `tag` for the version; skip the decode in `layer`                                        |
| C5, a throwing env: a fetch over a (u) env dies with the core's `StoreFailed` (`src/internal/use.ts:38`), and no rendering of the exit, its cause or its span shows the quoted value                                                                                                                                                                                                                                                               | test                              | (u)                                                                 | catch the throw in `read` and answer `Found` with the error's message; catch it and answer `Missing` (hides a broken env)     |
| C6, the TURN key: `transport/turn-key`, declared with `Secret.make` (a secret, not a signing key), routed to `cloudflare` item `TURN_KEY`, fetches the text put there, records one `Fetched` with name, store `cloudflare` and the Worker version's id, and ends one span `secrets.fetch` with `kalfa.secrets.name`, `kalfa.secrets.store` and `kalfa.secrets.version` and no other kalfa attribute; neither the fact nor the span holds the value | test                              | value classes `c` and `e` of (r)                                    | add a span `secrets.cloudflare.read` in the store; annotate the current span with the item; record version `1`                |
| C7, the App key: `github/app-key`, declared with `Secret.make`, routed to item `GITHUB_APP_KEY` holding a PEM, fetches it byte for byte, trailing newline included, with the same fact and span as C6                                                                                                                                                                                                                                              | test                              | value class `e` of (r), a drawn PEM body                            | trim the value; read `GITHUB_APP_KEY` from `globalThis` in place of the env                                                   |
| C8, no signing here: every (v) declaration routed to `cloudflare` stops the start with `RouteRefused` reason `port`, port `signs`, store `cloudflare`, and the store's env is never read                                                                                                                                                                                                                                                           | test                              | (v)                                                                 | export `Store.signingFromHeld(store)` as `store`; give the store a `signs` port that answers `Missing`                        |
| C9, imports: `CloudflareStore.ts` imports no other package of this repository, by name or by a relative path                                                                                                                                                                                                                                                                                                                                       | lint (`pnpm lint`, `lint:layers`) | the source                                                          | add `import * as Hidden from "@kalfa/diagnostics/Hidden"`; add `import "../../config/src/index.ts"`: each red, then undone    |
| C10, the manifest: P1 in `src/Package.test.ts` lists `"./cloudflare": "./src/CloudflareStore.ts"` among the exports, each to a file that exists, and the dependencies stay the same two                                                                                                                                                                                                                                                            | test                              | the manifest at head; no generated input says what a manifest holds | drop `./cloudflare` from the exports; point it at `MemoryStore.ts`; add an Alchemy dependency                                 |

C9's lint is a new row in `layer-rules.json`, written above `kalfa-secrets`, the shape of `kalfa-config-cli`:

```json
{
  "name": "kalfa-secrets-cloudflare",
  "layer": 3,
  "paths": ["kalfa/secrets/src/CloudflareStore*.ts"],
  "imports": ["kalfa-secrets"]
}
```

Layer 3 because a row at layer 2 beside `kalfa-secrets` is "sideways" to it, so the file could not import `Store.ts`
(code-graph's `ruleBroken`, installed `@demlik/code-graph` 0.15.0). The glob takes the test file in too, so its import
of `CloudflareStore.ts` is not upward. No other file may import `CloudflareStore.ts`: `index.ts` does not re-export it,
and `Package.test.ts` reads the manifest by path only.

## Files

| File                                        | Kind  | Product lines expected   | What                                                                                                                                                                                                                                       |
| ------------------------------------------- | ----- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `kalfa/secrets/src/CloudflareStore.ts`      | build | 70                       | new: `BindingName`, `WorkerVersion`, `layer`, `store`                                                                                                                                                                                      |
| `kalfa/secrets/src/CloudflareStore.test.ts` | laws  | 0 (about 300 test lines) | new: C1 to C8, with the stand-in Worker and generators (p) to (v)                                                                                                                                                                          |
| `kalfa/secrets/src/Package.test.ts`         | laws  | 0                        | P1's export list and its plant comment gain `./cloudflare` (C10)                                                                                                                                                                           |
| `kalfa/secrets/package.json`                | build | 1                        | `"./cloudflare": "./src/CloudflareStore.ts"`                                                                                                                                                                                               |
| `layer-rules.json`                          | lint  | 6                        | the C9 row                                                                                                                                                                                                                                 |
| `kalfa/secrets/README.md`                   | docs  | 40                       | new section "The Cloudflare store": wiring, the route, the owner's `wrangler secret put`, the version, what reads `absent`, that a plain variable of that name reads the same as a secret; the opening paragraph names the new entry point |
| `kalfa/secrets/GLOSSARY.md`                 | docs  | 6                        | two words, below                                                                                                                                                                                                                           |

## Size

1. One slice, landing whole: the files above. About 125 product and docs lines and 300 test lines, about 2 to 3
   agent hours.

## New words, for `kalfa/secrets/GLOSSARY.md`

**Worker secret**:
A secret set on one Cloudflare Worker, which the Worker reads on its env by the secret's binding name. The Cloudflare
store's item is that name. A person sets it with Wrangler or the dashboard, and nobody can read it back there.
Cloudflare calls each env entry a binding; that is the platform's word, never a route.
_Avoid_: Cloudflare secret (reads as the account's Secrets Store), env var, Worker variable

**Worker version**:
One upload of a Cloudflare Worker, with its code and its secrets. Changing a Worker secret makes a new one, so its id
is the version of every value on that Worker's env.
_Avoid_: deployment (that picks which versions serve), release, revision

## Calls taken

- The entry point is `/cloudflare`, file `CloudflareStore.ts`, beside `MemoryStore.ts` (decision 0048; the
  protocol's table).
- The store reads a Worker's env, not `Config`: the protocol gives `Config` to `/env`.
- The env and the version come in through one service, `WorkerVersion`, because one isolate has one of each and they
  always belong together. The app wires it in one line from what the runtime hands it.
- No Cloudflare types package: `object` is all the store needs, and it keeps `/cloudflare` free of a vendor SDK
  (decision 0048 makes one an optional peer; none is needed).
- No `index.ts` export: an app that uses Cloudflare imports the entry point, as it does `/memory`.
- `place` is `memory` (70%; it decides nothing, since a store without `signs` never meets the place check).

## What this cannot tell us

- Nothing runs in a real Worker in this pull request. That the Workers runtime gives a secret as a text on `env`, and
  the version id on `CF_VERSION_METADATA`, comes from Cloudflare's docs; the app's deploy (ticket 2667) is the first
  proof.
- Whether `import { env } from "cloudflare:workers"` is a proxy was not checked. The store uses `Reflect.get` so either
  works.
- Whether Cloudflare refuses a secret named with non-ASCII letters or a reserved word was not checked (doubt 4).
- A plain text variable with the item's name reads the same as a secret. The Worker cannot tell them apart, and
  Cloudflare refuses both under one name in one version, so the risk is only a person who put the key in a variable.
- Whether a rollback restores older secret values was not tried.
- Whether `auth-app` takes the PEM as Cloudflare hands it back (PKCS#1 or PKCS#8) is the spike's question,
  https://github.com/kamp-us/tea-fabrika/issues/2660, not this store's.
- Cloudflare caps a variable at 5 KB; a 4096-bit RSA PEM is about 3.3 KB, so it fits. The store laws use a 64 KiB
  value, which the stand-in takes and Cloudflare would not.

## Open questions

None for the owner. The four doubts at the top are the lead's to approve or send back.

## Findings

Outside this ticket, each with proof, none fixed here.

1. **`kalfa/secrets/README.md:113` claims a lint rule that is gone.** It says `effect/crypto` is reached "in
   `src/Signer.ts` only, through a lint rule". PR https://github.com/kamp-us/tea-fabrika/pull/2639 (commit `20d91b9`)
   cut `.oxlintrc.json` to four ignore globs and deleted the bans and `fabrika/no-redacted-value`
   (`git show 20d91b9 -- .oxlintrc.json`). Nothing now keeps `effect/crypto` or `Redacted.value` in one file.
2. **`kalfa/ledger/oxlint.config.ts` is never read.** `lint:oxlint` runs `oxlint --deny-warnings
   --disable-nested-config` (root `package.json:14`), so a package's nested config is skipped.
   `.kalfa/patterns/package-lint-config.md` still describes that flow and `oxlint-plugins/`, which no longer exists.
