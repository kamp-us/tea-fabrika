# Plan: ticket 3206, @kalfa/transport is ready for npm

Ticket https://github.com/kamp-us/tea-fabrika/issues/3206 and its two comments. Version: today's tooling (`kalfa/`).
Decided design: lines 1 to 10 of the readiness bar (https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696)
and the bar's three notes from diagnostics, markdown and git (3181's later comments). The pattern is ticket 3199
(https://github.com/kamp-us/tea-fabrika/pull/3240, plan `3199-diagnostics-ready-PLAN.md`, on this branch), with what
the markdown lane adds (https://github.com/kamp-us/tea-fabrika/pull/3285: MIT `LICENSE`, `"license": "MIT"`) and what
the git lane adds (https://github.com/kamp-us/tea-fabrika/pull/3286: an object `entry` when an export name is not a
file name). This plan copies them and says only where transport differs. Stacked on `umut/t3199-diagnostics-ready`, so
the tsdown, publint and attw catalog pins and the `peers` catalog are already on the base.

Tried in the worktree and reverted, every claim marked **tried**: tsdown 0.23.8 (rolldown 1.3.4), publint 0.3.25,
`@arethetypeswrong/core` 0.18.5, effect 4.2.0, typescript 7.0.2, `@cloudflare/workers-types` 5.20261027.1. The trial
config ran tsdown from diagnostics' install against transport's folder, with the manifest edited in place and put back.

```ts
// The recipe for transport (tried): 3199's, with an object entry (the git lane's), because two export names are not
// file names. kalfa/transport/tsdown.config.ts
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  // The package's public face. Each key is an export path under dist/, so `memory` and `cloudflare/memory` keep their
  // names though their files are MemorySocket.ts and MemoryGateway.ts; `devExports` writes both export maps from them.
  entry: {
    index: "src/index.ts",
    memory: "src/MemorySocket.ts",
    "cloudflare/index": "src/cloudflare/index.ts",
    "cloudflare/memory": "src/cloudflare/MemoryGateway.ts",
    Settings: "src/Settings.ts",
  },
  // No Node built-in is exempt, so a `node:` import fails the build. The Cloudflare half reaches the platform through
  // its globals (`WebSocketPair`, `Response`) and imports no `cloudflare:*` module, so neither half needs a block of its own.
  platform: "neutral",
  unbundle: true,
  sourcemap: true,
  dts: { sourcemap: true },
  // `neverBundle` keeps every package import as written, so `onlyImport` sees a dev dependency instead of a copy of
  // it in `dist/node_modules/`.
  deps: {
    neverBundle: true,
    onlyImport: Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }),
  },
  // Rewrites `publishConfig.exports` from the entries on every build, so the tarball's `exports` name `dist/` only.
  exports: { devExports: true },
  publint: { level: "error" },
  attw: { level: "error" },
});
```

## The answer

- **The build forces the platform-types call, and the call is: `@cloudflare/workers-types` becomes a peer.** With
  3199's recipe as is, the build fails (tried, T1): `@cloudflare/workers-types is imported in cloudflare/Gateway.d.ts`
  and `in cloudflare/Hibernation.d.ts`. That is the ticket's comment, now caught by the build. As a peer, the build is
  clean and publint and attw pass (T2). A required peer, not an optional one: npm and pnpm install a required peer for
  the user, so a user who types their Worker with `wrangler types` still gets the package our `.d.ts` imports. Own
  structural types were tried and lose more (doubt 1).
- **A new type law, W1, checks the user the comment worried about.** A small Worker, type-checked with the platform's
  global types and no Node, mounts the gateway: its `ctx` goes into `Hibernation.layer`, `upgrade`'s response is what
  its `fetch` returns, and its `ws` fits a slot. Tried green, and red on a planted wrong return and on a planted Node
  global in `Gateway.ts` (T10 to T12). It also closes 3199's "Node globals" gap for every file the Cloudflare half
  reaches.
- **Every entry is `neutral`, in one block; no `cloudflare:*` import passes `onlyImport`.** No shipped file imports a
  `cloudflare:*` module today (P4 holds that), and a planted one fails the build (T9). No `node:` import, no Node
  global. No `tsconfig.build.json`: the type step builds clean on the package's own tsconfig (T3).
- **`@kalfa/config` is being readied in https://github.com/kamp-us/tea-fabrika/pull/3302 (review: merge-ready), so
  transport keeps depending on it and lands after it.** Published transport would name `@kalfa/config` at a version
  npm does not have if it lands first. Nothing in the release setup catches that (Findings 2), so the merge order is the
  guard: 3240, then 3302, then this.
- **Alchemy stays as two dev dependencies, and the low-end run is not blocked.** Only the `*.integration.test.ts`
  files load Alchemy, by `import()` inside the test; the unit run never does. Transport's unit tests ran green in
  `kalfa/effect-peers/4.2.0`: 26 files, 122 tests (T13). Transport joins that list here.
- **No tsdown patch.** The `.d.ts` files import `effect`, `@kalfa/diagnostics`, `@kalfa/config` and
  `@cloudflare/workers-types` by their own names; no `@types/x` package is involved, so markdown's patch does nothing for
  transport. Nothing to copy, and no clash whichever lands first.
- **No publish list to edit.** 3198 (https://github.com/kamp-us/tea-fabrika/pull/3297) publishes every kalfa package
  that is not `private` (`changeset publish` in `publish.yaml`) and makes a test release of each (`pkg-pr-new publish
  --pnpm './kalfa/*'` in `check.yaml`, which skips a private package). Dropping `private: true` is this pull request's
  whole part.

## Doubts first

Each is my call under 80%. The lead can flip one without touching the rest.

1. **A required peer on `@cloudflare/workers-types`, over own structural types (70%).** The two ways the ticket names,
   and a third:
   - **Peer (picked).** The `.d.ts` keeps naming the platform's exact types. The cost: a browser user of the root entry
     also gets the types package installed (types only; TypeScript loads no global from it unless their tsconfig asks).
     A user with an old `@cloudflare/workers-types` 4.x gets npm's peer conflict. Cloudflare's own `partyserver`
     0.5.10 does exactly this: a required peer, `^4.20260424.1 || ^5.20260703.1`.
   - **Optional peer.** The same, but npm does not install it. A user on `wrangler types` alone then sees our imports
     unresolved, and with `skipLibCheck` (the common setting) every platform type in our API is silently `any`. That is
     the comment's failure, kept.
   - **Own structural types (tried, reverted).** `HeldSocket` and the `ctx` slice as kalfa's own interfaces work: the
     platform's `WebSocket`, `DurableObjectState` and `WebSocketRequestResponsePair` fit them (tried). The response is
     the problem: `upgrade` must give what the user's `fetch` returns, so it has to be the global `Response`. In this
     package's own type check the global `Response` is Node's, so `tsc` failed in four places (tried): the mount law D4a
     and D13, and both test workers' `fetch`. Each needs a cast or a second type check to say what a user sees, and the
     inputs would drift from the platform with nothing but W1 to notice.
   - **Global names, as Cloudflare's own libraries write their `.d.ts`** (`@cloudflare/workers-oauth-provider` 1.4.0
     names `ExecutionContext`, `Request` and `Response` with no import, and has the types as a dev dependency only).
     That needs the Cloudflare half's source type-checked under the platform's globals, which ticket 3222 found clashes
     with Node's (`workers-module.test-support.d.ts`'s comment). Not tried further.

   If the lead flips to optional: one `peerDependenciesMeta` entry, and the README says to install the types.

2. **The peer range is every 5.x, `^5.20260703.1` (75%).** The types the API names (`WebSocket`'s four calls,
   `acceptWebSocket`, `getWebSockets`, `setWebSocketAutoResponse`, `Response`) are older than 5.x, whose first release
   is 5.20260703.1 (npm). Only the dev pin, 5.20261027.1, is checked here (W1, D4a). A narrower `^5.20261027.1` is safer
   to promise but makes npm refuse an install beside any older 5.x. Not adding 4.x: never checked. It goes in
   `catalogs.peers` (decision 0051), next to effect's range.
3. **W1 is worth a second tsconfig and a second `tsc` in `typecheck` (70%).** It is the only check that runs the
   published types the way the first outside user (a Worker deployed with wrangler) types their code. Cost: one config
   file, one fixture file of about 30 lines outside `src/`, and one more `tsc` run of a few files. The lead can drop
   slice 3 and the rest stands; doubt 1's pick then rests on T14 alone.
4. **The license holder is kamp-us (75%).** The bar's note after 3285, and 3285 and 3286, write `Copyright (c) 2026
   kamp-us`. https://github.com/kamp-us/tea-fabrika/pull/3302 writes `the kalfa contributors`, in config's `LICENSE` and
   in diagnostics' (Findings 3). Transport copies kamp-us. If the lead settles on the other holder before this lands,
   it is one line here.

## What I read

- **Ticket, bar and the pattern.** 3206 and both comments; 3181's answer and its three notes; 3199's and 3203's plans;
  3179 (the map); 3200's comments and https://github.com/kamp-us/tea-fabrika/pull/3302's diff against this base; the
  git lane's `tsdown.config.ts`; 3198's ticket and https://github.com/kamp-us/tea-fabrika/pull/3297's
  `publish.yaml`, `check.yaml`, `.changeset/config.json` and its two repo tests; 3205's comments (the ledger has the same
  platform-types question and copies this answer).
- **Decisions.** [1712](../decisions/1712-kalfa-is-small-libraries-usable-alone.md),
  [0051](../decisions/0051-every-version-lives-in-the-catalog.md),
  [2563](../decisions/2563-each-package-owns-its-own-parts.md),
  [3196](../decisions/3196-kalfa-packages-reach-cloudflare-through-the-platform.md). `rg -il` over decisions, glossaries,
  patterns and runbooks for "workers-types", "optional peer", "peerDependencies", "wrangler types", "structural type"
  and "licen": the one hit (1715, "optional peer") is about adapters as entry points and does not settle this.
- **The package.** `package.json`, `tsconfig.json`, `vitest.config.ts`, `workers-module.test-support.d.ts`, every
  shipped file's imports, `src/Package.test.ts`, `src/cloudflare/Gateway.types.test.ts`, the test workers' `fetch`,
  `README.md`, `docs/tutorials/first-values.md`, `docs/how-to/mount-the-gateway.md`, and the transport notes already
  in `.changeset/` (`kalfa-transport-ping.md`, `kalfa-transport-plain-gateway.md`).
- **The low-end run.** `kalfa/effect-peers/4.2.0/package.json`, `src/Run.ts` (unit tests only; `effect`,
  `@effect/vitest` and `@effect/platform-node` resolved from the folder) and `src/LowEnd.ts` (`check` reads only
  effect's family from `catalogs.peers`, so a workers-types range there changes nothing).
- **3223** (https://github.com/kamp-us/tea-fabrika/pull/3263, about to land): its whole diff for transport, below.

## How others do it

- **Cloudflare's own packages, read from npm.** `partyserver` 0.5.10: `peerDependencies` `{ "@cloudflare/workers-types":
  "^4.20260424.1 || ^5.20260703.1" }`, required, and its `.d.ts` imports `cloudflare:workers` and names
  `DurableObjectState` as a global. `@cloudflare/workers-oauth-provider` 1.4.0: the types as a dev dependency only, and
  a `.d.ts` that names globals. `agents` 0.35.0: no types peer at all.
- **Effect** ships `src/`, maps with `sourcesContent`, and `license: MIT`; it has no platform peer, so it says nothing
  on this.
- **demlik**, our base: exact pins for dependencies, `^` ranges for peers in `catalogs.peers`. Followed: the
  workspace dependencies pack as exact versions, the two peers as ranges.
- **npm and pnpm install a required peer** (npm 7 and later; pnpm's `auto-install-peers`, on by default). An optional
  peer is checked only when present. This is what makes the required peer fix the `wrangler types` user. I did not
  re-read Cloudflare's TypeScript docs for this plan; that they now steer users to `wrangler types` is from memory.

## What the trial proved

| #   | What was tried                                                                                                                                                                       | Result                                                                                                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | The recipe, five keyed entries, manifest without `private`, effect at `catalog:peers`                                                                                                | exit 1: `@cloudflare/workers-types is imported in cloudflare/Gateway.d.ts` and `in cloudflare/Hibernation.d.ts`. No other finding: `@kalfa/config`, `@kalfa/diagnostics/Hidden` and `effect/*` subpaths pass. `MemoryGateway.d.ts` names no platform type.                                                 |
| T2  | T1 with `@cloudflare/workers-types` as a peer                                                                                                                                        | exit 0; `✔ [attw] No problems found`, `✔ [publint] No issues found`. 63 files.                                                                                                                                                                                                                             |
| T3  | T2 on the package's own `tsconfig.json`, no build tsconfig                                                                                                                           | exit 0, the same. No TS4023 (the git lane's reason for one).                                                                                                                                                                                                                                               |
| T4  | Imports in `dist/`                                                                                                                                                                   | `effect`, `effect/socket`, `effect/crypto/SecureRandom`, `effect/http/Headers`, `effect/http/HttpTraceContext`, `@kalfa/config`, `@kalfa/diagnostics/Hidden`, and `@cloudflare/workers-types` (types only, two `.d.ts`).                                                                                   |
| T5  | Written `publishConfig.exports` and the packed manifest                                                                                                                              | `.`, `./cloudflare`, `./cloudflare/memory`, `./memory`, `./Settings`, `./package.json`, each at `./dist/<key>.js`; dependencies packed as `0.0.0` (today's version of both); peers `effect: ^4.2.0` and the types range. tsdown sorts the `exports` keys, so `./memory` moves below `./cloudflare/memory`. |
| T6  | `pnpm pack` (scripts off), tarball read                                                                                                                                              | `README.md`, `package.json`, `dist/` (with `dist/_virtual/_rolldown/runtime.js`, Findings 5), `docs/` (24 files), and 21 `src/` files: every non-test source, `internal/` and `cloudflare/internal/` included. No test or test-support file.                                                               |
| T7  | Each map's `sources`, inside the built `dist/`                                                                                                                                       | all 29 resolve to a file under `src/`.                                                                                                                                                                                                                                                                     |
| T8  | Plant: `export { memoryWorld } from "./GatewayLaws.test-support.ts"` in `MemoryGateway.ts`                                                                                           | exit 1: `@effect/vitest is imported in cloudflare/GatewayLaws.test-support.d.ts`, plus `node:http`, `node:net`, `@effect/platform-node`. The bar's test-support gap is closed here, because transport's test-support files import test tools.                                                              |
| T9  | Plant: `import { DurableObject } from "cloudflare:workers"` exported from `cloudflare/index.ts`                                                                                      | exit 1: `cloudflare:workers is imported in cloudflare/index.d.ts` and `in cloudflare/index.js`.                                                                                                                                                                                                            |
| T10 | Plant: `node:fs` imported and exported through `cloudflare/index.ts`                                                                                                                 | exit 1: `node:fs is imported in cloudflare/Hibernation.js`. The same import in `Hibernation.ts` with no entry reaching it builds clean: tree-shaking drops it from `dist/`.                                                                                                                                |
| T11 | Plant: `export type { Stage } from "alchemy"` in `Hibernation.ts`                                                                                                                    | exit 1: `alchemy is imported in cloudflare/Hibernation.d.ts`.                                                                                                                                                                                                                                              |
| T12 | Plant: `process.env` in `Settings.ts`                                                                                                                                                | **exit 0**: the bar's known Node-globals gap. W1 closes it for the Cloudflare half (T16).                                                                                                                                                                                                                  |
| T13 | `@kalfa/transport` added to `kalfa/effect-peers/4.2.0`'s dev dependencies (manifest and link by hand), its project run                                                               | 26 files, 122 tests pass, 35 s. No Alchemy loaded.                                                                                                                                                                                                                                                         |
| T14 | Type check: the module `@cloudflare/workers-types` against the same package loaded as globals                                                                                        | `cf.Response` fits the global `Response`; the global `WebSocket` fits `cf.WebSocket`; the global `DurableObjectState` fits the `Pick` the Layer asks for.                                                                                                                                                  |
| T15 | W1's sketch: a `DurableObject` class typed by the platform's globals alone (`types: ["@cloudflare/workers-types"]`, `lib: ["ES2023"]`, no Node), importing `src/cloudflare/index.ts` | `tsc` exit 0. A planted method returning `upgrade()`'s result as `Promise<URL>` fails: `Type 'Promise<Response>' is not assignable to type 'Promise<URL>'`.                                                                                                                                                |
| T16 | T15 with `export const t = (x: Buffer) => process.env[x.toString()]` planted in `Gateway.ts`                                                                                         | exit 1: `'Buffer' refers to a value, but is being used as a type here.` The package's own `tsc` passes it.                                                                                                                                                                                                 |
| T17 | Own structural types (doubt 1), in `Hibernation.ts`, `Gateway.ts`, `MemoryGateway.ts`                                                                                                | the platform's three types fit them; `tsc` failed on D4a, D13 and both test workers' `fetch` (Node's `Response` is not `cf.Response`). Reverted.                                                                                                                                                           |

3199's T11 to T17 (a missing `types` file, `default` first, `dist` out of `files`, `devExports`, `pnpm pack` running
`prepack`) were not run again; the builder runs B2's and B3's plants as evidence.

### The bar, line by line, for this package

| Line                        | Met by                                                                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 1, effect peer              | `effect: "catalog:peers"`, packs as `^4.2.0`; transport joins `kalfa/effect-peers/4.2.0` (T13).                                         |
| 2, test libraries           | No shipped entry imports vitest or `@effect/vitest`; T8 fails the build when one does.                                                  |
| 3, source ships             | `files` below; T6, T7.                                                                                                                  |
| 4, tsdown                   | The recipe; T1 to T11. The type a `.d.ts` imports is a peer (T1, T2).                                                                   |
| 5, runtime                  | `neutral` for all five entries, one block; `engines.node` goes. No Node import (T10) and, for the Cloudflare half, no Node global (W1). |
| 6, `/test` entries          | None. `./memory` and `./cloudflare/memory` are fakes, like diagnostics' `TestDiagnostics`, and ship.                                    |
| 7, pnpm only                | No guard; `prepack` is `tsdown`.                                                                                                        |
| 8, manifest tests go        | P1 and P1b deleted.                                                                                                                     |
| 9, no pack-and-install test | None. W1 type-checks `src/`, never a tarball.                                                                                           |
| 10, pkg.pr.new              | Dropping `private: true` lists it (3198).                                                                                               |

The ticket's own lines: no `@alchemy.run/*` in `dependencies` or `peerDependencies` (as written; no law keeps it after
P1 goes, but P4 keeps every shipped file from importing Alchemy, so one there would be dead); the README names the entry
points (its table already does); the pull request ends with the owner's two steps (below).

## The shape

### `kalfa/transport/package.json`

```jsonc
// Sketch of the result. tsdown writes `publishConfig.exports` and sorts both export maps (T5); commit them as written.
{
  "name": "@kalfa/transport",
  "version": "0.0.0",
  "type": "module",
  "license": "MIT",
  "description": "(unchanged)",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/kamp-us/tea-fabrika.git",
    "directory": "kalfa/transport",
  },
  "scripts": {
    "build": "tsdown",
    "prepack": "tsdown",
    "test": "vitest run --exclude '**/*.{integration,visual,repo}.test.*'",
    "test:integration": "vitest run integration.test",
    "test:visual": "(unchanged)",
    "typecheck": "tsc --noEmit -p . && tsc --noEmit -p tsconfig.worker.json",
  },
  "files": ["dist", "docs", "src", "!src/**/*.test.ts", "!src/**/*.test-support.ts"],
  "exports": {
    ".": "./src/index.ts",
    "./cloudflare": "./src/cloudflare/index.ts",
    "./cloudflare/memory": "./src/cloudflare/MemoryGateway.ts",
    "./memory": "./src/MemorySocket.ts",
    "./Settings": "./src/Settings.ts",
    "./package.json": "./package.json",
  },
  "publishConfig": {
    "exports": {
      ".": "./dist/index.js",
      "./cloudflare": "./dist/cloudflare/index.js",
      "./cloudflare/memory": "./dist/cloudflare/memory.js",
      "./memory": "./dist/memory.js",
      "./Settings": "./dist/Settings.js",
      "./package.json": "./package.json",
    },
    "access": "public",
  },
  "dependencies": {
    "@kalfa/config": "workspace:*",
    "@kalfa/diagnostics": "workspace:*",
  },
  "peerDependencies": {
    "@cloudflare/workers-types": "catalog:peers",
    "effect": "catalog:peers",
  },
  "devDependencies": {
    "@alchemy.run/cloudflare": "catalog:",
    "@arethetypeswrong/core": "catalog:",
    "@cloudflare/workers-types": "catalog:",
    "@effect/platform-browser": "catalog:",
    "@effect/platform-node": "catalog:",
    "@effect/vitest": "catalog:",
    "@kalfa/quality": "workspace:*",
    "@types/node": "catalog:",
    "alchemy": "catalog:",
    "effect": "catalog:",
    "playwright": "catalog:",
    "publint": "catalog:",
    "rolldown": "catalog:",
    "tsdown": "catalog:",
    "typescript": "catalog:",
    "vitest": "catalog:",
  },
}
```

- **Gone:** `private`, `engines`.
- **New:** `license`, `repository`, `files`, `publishConfig`, `build`, `prepack`, the second `tsc` in `typecheck`, the
  types peer, three build tools as dev dependencies.
- **`@cloudflare/workers-types` moves to `catalog:`** in the dev dependencies (0051; today it is a literal
  `5.20261027.1`). The other three manifests that pin it literally are Findings 1.
- **The workspace dependencies stay `workspace:*`.** pnpm packs each as that package's version; Changesets' version
  pull request sets the versions before any publish.

### The catalog (`pnpm-workspace.yaml`)

```yaml
catalog:
  # The platform's types: the Cloudflare half of @kalfa/transport and the tests that type its workers.
  "@cloudflare/workers-types": 5.20261027.1

catalogs:
  peers:
    # (the existing comment, plus:) The platform's types are a peer of a package whose published `.d.ts` names them:
    # every 5.x, the major its types are checked on.
    "@cloudflare/workers-types": ^5.20260703.1
```

`kalfa/effect-peers`' `check` reads only `effect`, `@effect/vitest` and `vitest` from `peers`, so the new key changes
none of its drifts (read, not tried).

### `kalfa/transport/LICENSE`

The SPDX MIT text, holder line `Copyright (c) 2026 kamp-us`, as 3285's. Transport has no "no file names this repo"
law, so no `readable` arm is needed (diagnostics' and markdown's have one).

### `kalfa/transport/src/Package.test.ts`

| Law                                                                                                                                                    | Fate        | Why                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | --------------------------------------------------------------------------------------------- |
| P1 (one peer, Alchemy as dev dependencies, the types exact and no peer, the export list, each export a file)                                           | **Deleted** | Bar line 8. It also fails on the new peer. publint and attw check that each export is a file. |
| P1b (the dependencies are exactly diagnostics and config, no other repo or tea package)                                                                | **Deleted** | Bar line 8's "dependency-list test", as 3199 deleted D11 and 3203 deleted P1.                 |
| P3, E1 (the entries' names and error classes)                                                                                                          | Stay        | The public API, not the manifest.                                                             |
| P2 (`has` nowhere), P4 (no Alchemy or `cloudflare:workers` import; the platform's types by `import type` only), P5 (only `Settings.ts` imports config) | Stay        | Source rules, not the manifest. P4's "a product file names the platform's types" still holds. |

With P1 and P1b go `import manifest`, `QUALITY`, `devOnly`, `Manifest`, `OTHERS`, `EXPORTS`, `ALCHEMY`, `DIAGNOSTICS`
and `OWN`. `CONFIG` and `WORKERS_TYPES` stay (P5, P4). The header comment drops P1, P1b and the "names no other package"
sentence, and says, as diagnostics' does, that the build holds what the package publishes.

### W1: the platform's own types, no Node (doubt 3)

```ts
// Sketch: kalfa/transport/test/worker-mount.ts, checked by `tsc -p tsconfig.worker.json` and nothing else.
// W1. A Worker typed by the platform's global types alone, as `wrangler types` types one, mounts the gateway: its own
// `ctx`, its own `ws`, and a `fetch` that returns what `upgrade` gives. No Node types are loaded, so a Node global in any
// source file this reaches fails here too.
import { DurableObject } from "cloudflare:workers";
import { Layer, ManagedRuntime } from "effect";

import { Gateway, Hibernation } from "../src/cloudflare/index.ts";
import { Format } from "../src/index.ts";

declare const handlers: Layer.Layer<Gateway, never, Hibernation>;

export class Chat extends DurableObject {
  readonly gateway = ManagedRuntime.make(
    handlers.pipe(Layer.provide([Hibernation.layer(this.ctx), Format.layerJsonRpc])),
  );

  override fetch(_request: Request): Promise<Response> {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.upgrade()));
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketMessage(ws, message)));
  }

  override webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ): Promise<void> {
    return this.gateway.runPromise(
      Gateway.use((gateway) => gateway.webSocketClose(ws, code, reason, wasClean)),
    );
  }

  override webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketError(ws, error)));
  }
}
```

```jsonc
// Sketch: kalfa/transport/tsconfig.worker.json. The base's strict settings, the platform's globals in place of Node's.
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "lib": ["ES2023"], "types": ["@cloudflare/workers-types"], "plugins": [] },
  "include": ["test/worker-mount.ts"],
}
```

- **Why outside `src/`:** under the package's own tsconfig, the global `Response` is Node's, so this file fails there
  (T17's failures are the same kind). `test/` is outside `tsconfig.json`'s `include`, outside `files`, and matches the
  dead-code pass's `test-directory` pattern (`node-kinds.json`). The builder runs `pnpm lint` to confirm `lint:dead`
  accepts it; if it does not, the file becomes `test/worker-mount.test-support.ts`.
- **`plugins: []`** keeps the Effect language service's rules to the main check; whether the base's plugin list must be
  emptied is the builder's to find (T15 ran without it).
- After 3223, `Hibernation.layer` also asks for `getWebSockets`; the platform's `ctx` has it, so W1 holds unchanged.

### `kalfa/effect-peers/4.2.0/package.json`

`"@kalfa/transport": "workspace:*"` joins the dev dependencies (the ticket's second comment; 3197's
`PeerNotRunAtLowEnd` is red without it once the peer is `catalog:peers`). The run adds 35 s of transport's unit tests on
every pull request that reaches transport, as 3197 designed for each published package.

### README, tutorial and how-to

- README "Install": drop "Use Node 26 or newer", "4.1.3 today", the "not on npm yet" paragraph and its `sh` block, and
  the "archive holds the package's TypeScript source" paragraph. It becomes, in the README's words: `effect` `^4.2.0`
  and `@cloudflare/workers-types` 5.x are peers, and npm and pnpm install a peer for you; the package imports no Node
  module, and its build checks that; `npm install @kalfa/transport effect @effect/platform-node`. Keep the
  compatibility-date line. The entry-points table stays as it is.
- `docs/tutorials/first-values.md`: the pack steps become `npm install @kalfa/transport effect` and `npm install
  --save-dev tsx`; the sentence "Today the transport archive holds the package's TypeScript source ..." becomes "We run
  the program with `tsx`." Keep "Node 26 or newer" (it runs the tutorial's own `.ts` file, as 3203 kept its line).
- `docs/how-to/mount-the-gateway.md`'s "You need a Worker project with `@cloudflare/workers-types`" stays true; add "(it
  is a peer, so npm installs it)" only if the docs lane has not rewritten it by then.

### The Changesets note

`.changeset/kalfa-transport-first-release.md`:

```md
---
"@kalfa/transport": minor
---

First release: typed values over an Effect socket, a socket pair in memory, the Cloudflare gateway and its stand-in, and
the transport settings. `@cloudflare/workers-types` is now a peer, since the Cloudflare half's types name it.
```

Two transport notes already wait in `.changeset/` (ping, plain gateway), and 3223 adds a third; all are `minor`, so the
first version is `0.1.0`, with each note a line of its changelog. `kalfa-transport-plain-gateway.md` says "`effect` is
the one peer", which this note corrects in the same release; it is left as written.

### Against 3223 (https://github.com/kamp-us/tea-fabrika/pull/3263), which lands first

| File                                                                          | 3223 does                                             | This does                                                  | When this rebases                                                                                                        |
| ----------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `src/Package.test.ts`                                                         | P3's list gains `Tag` and `Target`; its plant comment | deletes P1, P1b, their helpers, the header's lines on them | Different hunks. Keep 3223's P3.                                                                                         |
| `README.md`                                                                   | the "How-to guides" bullet                            | the "Install" section                                      | Different hunks.                                                                                                         |
| `src/cloudflare/Hibernation.ts`, `Gateway.ts`, `MemoryGateway.ts`, `index.ts` | push, tags, `find`, `getWebSockets`                   | untouched                                                  | No conflict. Rebuild: `Tag` and `Target` are values, and their files import only `effect` and the package's own modules. |
| `docs/`                                                                       | how-to and reference pages                            | the tutorial's install lines (and maybe one how-to line)   | No shared file.                                                                                                          |
| `.changeset/`                                                                 | `kalfa-transport-gateway-push.md`                     | `kalfa-transport-first-release.md`                         | Both kept.                                                                                                               |
| `.oxlintrc.json`                                                              | a `max-lines` count                                   | untouched                                                  | No conflict.                                                                                                             |

The builder takes main into the branch once 3223 lands, then runs the build, W1 and the package's tests again.

### Merge order and `@kalfa/config`

https://github.com/kamp-us/tea-fabrika/pull/3240 (diagnostics, this branch's base), then
https://github.com/kamp-us/tea-fabrika/pull/3302 (config, its review merge-ready), then 3223, then this. If this landed
before 3302, the publish job would ship transport naming `@kalfa/config@<version>` that npm does not have, and its test
release on pkg.pr.new would name one it never made. The builder keeps the pull request a draft until 3302 has merged,
and says so at the top of its body. Restacking onto 3302's branch would only move the same wait, so the base stays
3199's.

## One value traced through

1. A builder runs `pnpm pack` in `kalfa/transport`. `prepack` runs tsdown. `onlyImport` is `@kalfa/config`,
   `@kalfa/diagnostics`, `@cloudflare/workers-types` and `effect`, read from the manifest.
2. `Hibernation.ts` says `import type * as cf from "@cloudflare/workers-types"`. The import is erased from
   `dist/cloudflare/Hibernation.js` and kept in `Hibernation.d.ts`, where `HeldSocket` and `Hibernation.layer`'s `state`
   name `cf.WebSocket` and `cf.DurableObjectState`. `neverBundle` keeps it an import; `onlyImport` finds it among the
   peers; the build passes (T2). Without the peer it fails naming both files (T1).
3. publint and attw read the tarball pnpm packs: clean. pnpm writes `effect: ^4.2.0` and `@cloudflare/workers-types:
   ^5.20260703.1` as peers, the two workspace packages at their versions, and leaves the tests out (T5, T6).
4. A user on a Worker runs `npm install @kalfa/transport effect`. npm installs the two kalfa packages and both peers.
   Their tsconfig loads the platform's globals from `wrangler types`. Their class passes `this.ctx` to
   `Hibernation.layer`: the global `DurableObjectState` fits the `Pick` from the module copy (T14). Their `fetch`
   returns `upgrade()`'s `cf.Response`, which fits the global `Response` (T14, T15). W1 is that class, checked on every
   `typecheck`.

## Laws

The publish shape is held by the build (bar lines 8 and 9). No law takes generated inputs: each reads the package's own
files at head, and no generated value says what a package ships or how a type fits.

| Law          | Kind                                 | What it says                                                                                                                                                                  | Plant that turns it red                                                                                                                                                                                                                                         |
| ------------ | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1           | build (`pnpm pack`)                  | A built `.js` or `.d.ts` imports only the package's own dependencies and peers.                                                                                               | Drop the types peer (T1); `node:fs` through an entry (T10); a type export from `alchemy` (T11); a test-support export from `MemoryGateway.ts` (T8); `cloudflare:workers` from `cloudflare/index.ts` (T9).                                                       |
| B2           | build                                | Published `exports` point at files that exist, `types` first.                                                                                                                 | 3199's T11 and T13 plants.                                                                                                                                                                                                                                      |
| B3           | build                                | Published `exports` point at `dist/` only.                                                                                                                                    | 3199's T15 plant.                                                                                                                                                                                                                                               |
| W1           | type (`tsc -p tsconfig.worker.json`) | A Worker typed by the platform's globals alone mounts the gateway: `ctx` in, `ws` in each slot, `upgrade`'s response out of `fetch`; no source it reaches uses a Node global. | `(x: Buffer) => process.env[...]` in `Gateway.ts` (T16); give `HeldSocket` a fifth call the platform's socket lacks, such as `ping(): void` (red at the slots; untried). W1 checks that the platform's types fit, not that they are exact; D13 holds exactness. |
| D4a, D13     | type                                 | Unchanged: the mount under this package's own check, and the exact slice the Layer asks for.                                                                                  | As today.                                                                                                                                                                                                                                                       |
| P2 to P5, E1 | test                                 | Unchanged.                                                                                                                                                                    | As today.                                                                                                                                                                                                                                                       |
| LE9          | test (3197's)                        | Every package that peers effect from `catalog:peers` is in the low-end run.                                                                                                   | Leave transport out of `kalfa/effect-peers/4.2.0` (red: `PeerNotRunAtLowEnd`).                                                                                                                                                                                  |
| T            | type                                 | `tsdown.config.ts` type-checks under the package's own `tsc`.                                                                                                                 | Read `pkg.dependencies` straight from the JSON import (TS2551, 3199's T18).                                                                                                                                                                                     |

No law holds the export names after P1 goes. An array `entry` would write `./MemorySocket` and `./MemoryGateway` with
every check green (the git lane's note); only the manifest diff shows it. Findings 6.

## Files

| File                                                          | Change                                                        | Product lines expected             |
| ------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------- |
| `kalfa/transport/tsdown.config.ts`                            | New, the recipe                                               | about 30                           |
| `kalfa/transport/package.json`                                | As sketched; `publishConfig.exports` written by tsdown        | 0 (config, about 40 lines changed) |
| `kalfa/transport/LICENSE`                                     | New, MIT, kamp-us                                             | 0 (21 lines of text)               |
| `kalfa/transport/tsconfig.json`                               | `include` gains `tsdown.config.ts`                            | 0 (1 line)                         |
| `kalfa/transport/tsconfig.worker.json`                        | New, W1's check                                               | 0 (about 6)                        |
| `kalfa/transport/test/worker-mount.ts`                        | New, W1                                                       | 0 (about 30, a type law)           |
| `kalfa/transport/src/Package.test.ts`                         | P1, P1b and their helpers out; header                         | 0 (about 90 out, 3 in)             |
| `kalfa/transport/README.md`, `docs/tutorials/first-values.md` | Install lines                                                 | 0                                  |
| `kalfa/effect-peers/4.2.0/package.json`                       | `@kalfa/transport` joins                                      | 0 (1 line)                         |
| `pnpm-workspace.yaml`                                         | The types in `catalog` and in `catalogs.peers`, with comments | 0 (about 5)                        |
| `pnpm-lock.yaml`                                              | From `pnpm install`                                           | 0                                  |
| `.changeset/kalfa-transport-first-release.md`                 | New                                                           | 0                                  |

No product code changes: `src/` is untouched but for `Package.test.ts`.

## Size

1. **The build swap (about 1.5 agent hours).** The catalog lines, the manifest, `pnpm install`, `tsdown.config.ts`,
   `LICENSE`, the tsconfig include, P1 and P1b out. Run `pnpm build`, `pnpm pack`, read the tarball, and run B1's five
   plants, B2's and B3's for the evidence. Lands whole: the package builds, packs and tests green.
2. **The low-end run (about 0.25 agent hours).** The one manifest line, `pnpm install`, the folder's tests and LE9.
3. **W1 (about 0.75 agent hours), if doubt 3 holds.** `tsconfig.worker.json`, `test/worker-mount.ts`, the `typecheck`
   script; its plants; `pnpm lint` for `lint:dead`.
4. **Release notes and docs (about 0.5 agent hours).** The Changesets note, the README's install section, the tutorial's
   install lines.
5. **After 3223 lands.** Take main in, then slices 1 and 3's checks again.
6. **Before the pull request leaves draft.** 3302 has merged. Comment on 3181 for the next packages (the ledger first):
   a platform type a published `.d.ts` names is a required peer; W1's shape; no build tsconfig was needed; a
   test-support export is caught here because transport's test support imports test tools (T8).

The pull request ends with:

> **Owner's first release of `@kalfa/transport`**
>
> 1. Hand publish, once 3198 has merged, `@kalfa/diagnostics` and `@kalfa/config` are on npm, and the version pull
>    request has made `0.1.0`: from a clean checkout of that main commit, `pnpm install --frozen-lockfile`, then in
>    `kalfa/transport` run `pnpm publish` (npm login with 2FA; `access` is in the manifest).
> 2. Within the same days, on npmjs.com, add the trusted publisher for `@kalfa/transport`: this repository and 3198's
>    publish workflow file. A new entry expires if it has not published within 2 days. Until it is set, a CI publish of
>    this package fails with 403.

### Handoff for 3198

Nothing new in the lists: transport is one more package without `private: true`. Two things its plan may want: a
published package that depends on a private one ships broken and nothing catches it (Findings 2), and the CI build
should fail when the build leaves `package.json` changed (Findings 6, the git lane's note).

## Words

No new word. "Published package" is already in `kalfa/GLOSSARY.md`.

## What this cannot tell us

- W1 stands in for `wrangler types` with `@cloudflare/workers-types` loaded as globals. `wrangler types` writes its own
  file from the runtime, and making one runs workerd, which this Mac does not run. A user's file at another date may
  differ in a type we name. The first outside user's own type check is the real one.
- Only 5.20261027.1 of the types is checked; the peer range promises every 5.x (doubt 2).
- T13 ran on effect 4.2.0, which is both the pin and the low end today, so it proves the run's wiring, not a second
  copy of effect. When the pin moves past 4.2, the run is what shows it.
- No install from a tarball was run (bar line 9). attw resolves types; it does not run code.
- Whether npm's ERESOLVE fires for a user with a 4.x types package was read, not tried.

## Open questions

None for the owner. Each call is above with how sure I am; the lead picks among doubts 1 to 4.

## Findings

1. **`@cloudflare/workers-types` is pinned outside the catalog in four manifests** (`kalfa/ledger`, `kalfa/transport`,
   `next/packages/libfabrika`, `next/apps/fabrika`, each `5.20261027.1`), against decision 0051. Transport moves to
   `catalog:` here; the ledger's readiness ticket (3205) can take its own; `next/`'s two are a one-line change each.
2. **Nothing stops a published kalfa package from depending on a private one.** pnpm packs `workspace:*` as the
   version whether or not that package is published, and neither 3198's repo tests nor tsdown's checks look. Transport
   meets it with `@kalfa/config`. A repo law in 3198's `release.repo.test.ts` ("every workspace dependency of a package
   that is not private is not private") would hold it; today only merge order does.
3. **The two open lanes write different license holders for the same file.** https://github.com/kamp-us/tea-fabrika/pull/3285
   and https://github.com/kamp-us/tea-fabrika/pull/3286 write `kamp-us`; https://github.com/kamp-us/tea-fabrika/pull/3302
   writes `the kalfa contributors`, in config's `LICENSE` and in diagnostics'. 3285 and 3302 both add
   `kalfa/diagnostics/LICENSE`, so the second to land conflicts there anyway; the lead picks one holder before then.
4. **3223 adds a transport Changesets note while transport is still private.** With 3198's `privatePackages: { version:
   false }`, a note naming a private package may stop `changeset version` until this lands. Read, not tried; if it
   bites, landing this before the next version pull request clears it.
5. **`dist/_virtual/_rolldown/runtime.js` ships.** `export * as Transport` in `index.ts` makes rolldown emit a small
   namespace helper (`__exportAll`) that `dist/Transport.js` imports. It imports nothing and publint and attw pass; noted
   so nobody is surprised by the folder.
6. **The export names have no check once P1 goes.** As the git lane found, an array `entry` writes wrong export names
   with every check green. A CI step that fails when `pnpm build` leaves `package.json` changed (3198) would catch it
   in every published package at once.
