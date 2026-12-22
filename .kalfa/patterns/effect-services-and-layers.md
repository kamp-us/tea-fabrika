---
where: "Effect services and the hosts that compose them"
when: "Adding a service or its Layer, deciding which file a Layer or adapter goes in, or giving an object class its runtime"
---

# A service file holds its contract; each Layer is a sibling file, composed once at the edge

[GitHub's service contract sits apart from GitHubLive, which hosts choose at composition time](../../kalfa/github/src/GitHub.ts). The Fabrika examples and audit findings below describe the [retired sources](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/).

```mermaid
flowchart LR
  caller["a file that yields Ledger"] --> contract["ledger/Ledger.ts: the contract"]
  sql["ledger/LedgerSql.ts: layer"] --> contract
  remote["ledger/LedgerRemote.ts: layer"] --> contract
  sql --> referee["ledger/Referee.ts: the contract"]
  sql --> refereeSql["ledger/RefereeSql.ts: layer"]
  refereeSql --> referee
  refereeSql --> store["ledger/internal/ledgerStore.ts: SQL"]
  transactionSql["ledger/LedgerTransactionSql.ts: layer"] --> transaction["ledger/LedgerTransaction.ts: the contract"]
  transactionSql --> store
  sql --> pages["ledger/internal/ledgerPages.ts"]
  remote --> pages
  remote --> trace["ledger/internal/ledgerTrace.ts"]
  runtime["cloudflare/runtime.ts"] -- "LedgerSql.layer / LedgerRemote.layer" --> sql
  runtime --> remote
  runtime -- "RefereeSql.layer / LedgerTransactionSql.layer" --> refereeSql
  runtime --> transactionSql
  brain["Project (Durable Object class)"] -- "projectRuntime: two ManagedRuntimes" --> runtime
```

```ts
// fabrika/packages/libfabrika/src/ledger/Ledger.ts:81-94: the contract, its type written out (doc comments cut).
export class Ledger extends Context.Service<
  Ledger,
  {
    readonly append: (
      stream: string,
      id: string,
      line: Line,
    ) => Effect.Effect<Appended, LedgerError>;
    readonly read: (stream: string, after: Rev) => Stream.Stream<Entry, LedgerError>;
    readonly wait: (stream: string, after: Rev) => Effect.Effect<Waited, LedgerError>;
  }
>()("@kampus/libfabrika/ledger/Ledger") {}

// fabrika/packages/libfabrika/src/ledger/LedgerSql.ts:23-35: one implementation, a sibling file.
export const layer = (
  sql: Sql,
  caller: { readonly reader: string },
): Layer.Layer<Ledger, never, Doorbell> =>
  Layer.effect(
    Ledger,
    Effect.gen(function* () {
      const referee = yield* Referee;
      return {
        append: referee.append,
        read: (stream, after) => pages(after, (from) => referee.read(stream, from, caller.reader)),
        wait: (stream, after) => referee.wait(stream, after, caller.reader),
      };
    }),
  ).pipe(Layer.provide(RefereeSql.layer(sql)));

// fabrika/packages/libfabrika/src/cloudflare/runtime.ts:904-909 and :2455: callers read each by its module.
const ledgerLayer = Layer.mergeAll(
  LedgerSql.layer(sql, { reader: `project:${name}` }),
  LedgerTransactionSql.layer(sql),
  RefereeSql.layer(sql),
  LedgerStreamsSql.layer(sql),
).pipe(Layer.provideMerge(ProjectQuotas.project(sql, `brain:${name}`, input)), Layer.provide(bell));
const ledger = LedgerRemote.layer(stub, { reader: saved.id });
```

A service is a class that extends `Context.Service`, with its type written out. Its file holds the
contract and nothing that runs: the class, its own error, and the types and small ports it speaks
in. `fabrika/packages/libfabrika/src/ledger/Ledger.ts` is the model: `LedgerError` (`:24-34`), the
`Doorbell` port (`:48-51`), the `LedgerCalls` platform port (`:64-68`) and `Ledger` (`:81-94`).
It imports `Effect`, `Stream`, `Rev` and the log types as types only (`:8-10`), so a browser bundle
of it holds `effect` and this one file, never `Referee` or the SQL store.

Each Layer is its own sibling file, named for the service and the variant, exporting `layer`, as
Effect writes `NodeFileSystem.layer`. `LedgerSql.layer` (`ledger/LedgerSql.ts:23`) yields `Referee`
and provides `RefereeSql.layer(sql)`. `RefereeSql.layer` (`ledger/RefereeSql.ts:42`) and
`LedgerTransactionSql.layer` (`ledger/LedgerTransactionSql.ts:18`) each build the store on the same
`Sql` with the `Doorbell` they yield, as their static layers did. `LedgerRemote.layer` (`ledger/LedgerRemote.ts:23`) wraps a
Promise stub at the service boundary, so no caller sees a Promise. Code both layers share sits under
`internal/`: `pages` (`ledger/internal/ledgerPages.ts:9`) and the span keys `STREAM` and `tag`
(`ledger/internal/ledgerTrace.ts:5-8`). A Layer asks for what it needs with `yield*` and is
composed with `Layer.provide` and `Layer.mergeAll`. The whole graph is provided once, at the edge:
on workerd, each Project object holds what `projectRuntime` returns (`fabrika/apps/fabrika/src/brain.ts:38`).
The app's `projectRuntime` (`fabrika/apps/fabrika/src/runtime.ts:39`) passes its checked settings
read to libfabrika's (`fabrika/packages/libfabrika/src/cloudflare/runtime.ts:2364`), which makes two
runtimes with `SettingsRuntime.runtime`, each one `ManagedRuntime` (`cloudflare/SettingsRuntime.ts:52-57`):
a small one for the settings calls (`runtime.ts:2372`) and the full one (`:2394`). The object's
RPC methods run through `settingsWire` on the full one's context (`brain.ts:39`,
`cloudflare/runtime.ts:317-326`). On Node,
`NodeRuntime.runMain` (`fabrika/apps/fabrika/grant.ts:133`); in a tab, `BrowserRuntime.runMain`,
re-exported by `@kampus/tuval/browser` (`fabrika/apps/fabrika/src/entry/browser.tsx:31`).

Rules:

- **Define with `Context.Service`.** Never `Context.Tag` or `GenericTag`.
  The key is the package, the source file's path without its extension, then `.Name` when the
  service is named otherwise than its file: `@kampus/libfabrika/ledger/Ledger`,
  `@kampus/libfabrika/ledger/Ledger.Doorbell`, `@kampus/libfabrika/Id.Generator` (Effect's own
  advice, `node_modules/effect/AGENTS.md`, "Context.Service", which
  has `fabrika/` follow). Moving the file
  changes the key. No lint checks the key today.
- **Write the service's type out.** The contract is the type, so it is never inferred from an
  implementation: no `make` option and no `Effect.Success<ReturnType<...>>` shape.
- **No static member on a service class.** Not a layer, not a `make`, not a helper: the class body
  holds nothing static. No lint holds this today (see "Holds it"). A layer is
  a sibling file read through its module: `import * as LedgerSql from "./LedgerSql.ts"`, then
  `LedgerSql.layer(...)`. A memory or test layer is a sibling too.
- **A platform's adapter lives in its platform's folder.** `cloudflareSql`, which turns a Durable
  Object's storage into our `Sql`, is `fabrika/packages/libfabrika/src/cloudflare/CloudflareSql.ts:3`.
- **Compose, never build.** No `Layer.build` then `Context.get` then `Effect.provideContext` on each
  call: that is what `Layer.provide` does. A service that needs another captures it once with
  `yield*` in its own Layer (`ledger/LedgerSql.ts:27`).
- **Never provide inside a layer body.** A layer lists what it needs in its type and yields it. An
  `Effect.provide(X.layer(...))` inside the `Effect.gen` hides the need and builds the dependency
  where the caller cannot replace it. `LedgerSql.layer` yields `Referee` in the body (`:27`) and
  composes `RefereeSql.layer(sql)` outside it, on the returned Layer (`:35`): the body only asks,
  and the wiring is one `Layer.provide` a reader sees at the end. Effect's own cluster code does the same: `entityManager`'s `make` takes its
  `storage` in its options and the caller picks it
  (`effect/src/cluster/internal/entityManager.ts:141-150`).
- **A needed service is in the type, never found at run time.** `Effect.serviceOption(X)` is for a
  service that is truly optional. One that a path needs goes in the layer's requirements, so a
  missing one is a type error, not an `Effect.die` or an `Option.getOrThrow` deep in a call.
- **Ordered setup is `Layer.unwrap`.** When a Layer depends on a value read first (settings, a
  saved descriptor), read it in an Effect and return the Layer from it
  (`fabrika/packages/libfabrika/src/cloudflare/runtime.ts:2374`,
  `ai-docs/src/01_effect/03_services/20_layer-unwrap.ts`).
- **Config at the edge.** On workerd the platform's config is a binding, so `env.INSTANCE` is
  decoded once with Schema (`settings`, `fabrika/packages/libfabrika/src/cloudflare/runtime.ts:200`). On Node it is `Config`; never mix
  `process.env.X ??` with `Config` on one line.
- **A resource lives in a Layer.** `Effect.acquireRelease` inside `Layer.effect`, so teardown runs
  when the runtime is disposed (`ai-docs/src/01_effect/05_resources/10_acquire-release.ts`).
- **The object class stays thin.** Every method is one call into the object's runtime:
  `this.runtime.runPromise(...)` (`fabrika/apps/fabrika/src/brain.ts:49-51`), or
  `Effect.runPromise` of an Effect the runtime already provided (`this.owner.settingsStart`,
  `:41-43`). A bare `Effect.runPromise` of unprovided work gets none of the runtime's Layers,
  tracer included. An object already
  on Alchemy's Effect form has no method of its own: its class is one bridge line, as
  `export class Connection extends Bridge("Connection") {}` and `export class Process extends
  Bridge("Process") {}` in `fabrika/apps/fabrika/src/brain.ts`, and its Layer is a sibling file read
  through its module, as `ConnectionObject.layer({ input })` and `ProcessObject.layer({ programs,
  input })` (`fabrika/packages/libfabrika/src/cloudflare/ConnectionObject.ts`, `ProcessObject.ts`),
  made in the app's `runtime.ts` with its checked read of the setting and provided once in its
  `objects.ts`. Each Layer builds its service with `ObjectService.make`, which builds on the first
  call and tries a failed build again. Each Layer returns an Effect for
  each slot and call of the contract in `cloudflare/objects.ts`, and Alchemy's bridge runs them.

## Where it applies

Use the service and layer split when a caller chooses between implementations. Stops at tea: a program's state lives in its tea machine;
a service is what the host gives that machine.

## Services in the retired tree

`Ledger` (ticket 702, slice 1), `Referee` and `LedgerTransaction` (ticket 723, slice 3) are
converted alongside ClientManager (ticket 731) so far. The rest still carry static members, and
each module moves in its own slice. Read by hand on 2026-11-30 over `fabrika/packages/libfabrika/src/`
outside tests: 26 static members on classes that extend `Context.Service`, 20 static layers and
6 `static make`. `static sign` at `access/SessionManager.ts:205` sits on a class that extends
`Schema.Opaque`, so it is not a service class and stays. All paths are under
`fabrika/packages/libfabrika/src/`:

| Module       | Count | Where                                                                                          |
| ------------ | ----- | ---------------------------------------------------------------------------------------------- |
| top          | 1     | `Id.ts:303`                                                                                    |
| `access`     | 1     | `SessionManager.ts:280`                                                                        |
| `gateway`    | 1     | `Gateway.ts:2284`                                                                              |
| `presence`   | 1     | `Connections.ts:67`                                                                            |
| `processes`  | 3     | `Mailbox.ts:208`, `ProcessIdGenerator.ts:25`, `ProcessManager.ts:182`                          |
| `runtime`    | 6     | `Entry.ts:123`, `:240`, `ProcessStore.ts:156`, `RecoveryStore.ts:406`, `Runner.ts:569`, `:579` |
| `telemetry`  | 6     | `Archive.ts:79`, `:94`, `Records.ts:500`, `:504`, `:509`, `Sink.ts:406`                        |
| `cloudflare` | 7     | `connection.ts:108`, `platform.ts:109`, `:177`, `:213`, `:246`, `:272`, `:302` (`static make`) |

`platform.ts` goes when the Alchemy port (ticket 502) deletes it. The Node adapter,
`fabrika/packages/libfabrika/src/ledger/NodeSqlite.ts`, still sits in `ledger/`; slice 2 moves it. New
code follows this doc now.

`Layer.build` is still used in product code, among others at `cloudflare/runtime.ts:816`, `:964`
and `:2468`, `cloudflare/connection.ts:146`, `cloudflare/fetch.ts:36`, `cloudflare/quotas.ts:35`
and `node/dev/dev-recording.ts:55` (ticket 442).

A layer still provides inside its own body in `fabrika/packages/libfabrika/src/runtime/Runner.ts:639`
and `:654`: `Replies` and `Watchers` are built from `RepliesSql.layer(...)` and
`WatchersSql.layer(...)` with `Effect.provide` in the body, so they are missing from the layer's
requirements (`Runner.layer`, `:569`). The same file finds `SessionManager` at run time with
`Effect.serviceOption` (`:657`), then `Effect.die` (`:1976`) or `Option.getOrThrow` (`:1981`) when a
caused write needs it. `runtime/Built.ts:37` provides `Digest.layerWebCrypto` inside `hash`
(`:35`), the same shape at function size.

## Why it is not obvious

`node_modules/effect/AGENTS.md` teaches a static layer on the service class as the default. Written
that way, importing the `Ledger` tag also loaded `Referee` and the 451-line SQL store, and
`Ledger.ts` and `Referee.ts` imported each other. Bundled alone for a browser, the contract file
loaded 255 modules and kept 82 before this split; it loads 248 and keeps 66 after, with no
libfabrika file but itself. The build step's unminified chunk, region comments included, went from
624,432 to 460,076 bytes (ticket 702, rolldown 1.2.13). The plan's own count, taken another way,
was 469,820 before and 278,245 for the contract in memory.

`Referee.ts` and `LedgerTransaction.ts` had the same cost: each imported the store for its static
layer, and `Referee.ts` re-exported the span helpers. Bundled alone for a browser, each loaded 256
modules and kept 80, among them `ledgerStore.ts` and `ledgerTrace.ts`. As contracts each loads 248
and keeps 15, with no libfabrika file but itself (ticket 723, rolldown 1.2.13, measured with the
bundle exam's load hook and output module list).

`Layer.build` plus `provideContext` works and passes every law, and it looks like control. It costs
in reading: each call site must remember to provide, and a forgotten one is a missing-service defect
at run time, not a type error.

ClientManager keeps Founder, Written and its explicit service type in
`fabrika/packages/libfabrika/src/access/ClientManager.ts:74`. Its ledger implementation is
`access/ClientManagerLedger.ts:118`, consumed as `ClientManagerLedger.layer(founder)`.
Building captures Ledger without writing; founding, replay and write spans retain their timing.
Gateway imports the sibling only as a type for its founder argument.

Ticket 731's direct browser contract bundle loads **259** modules and keeps **79**, matching
the approved sketch, against the plan's baseline **265/86** (Rolldown 1.2.13).
The bundle exam inspects both loaded and kept ids for ClientManagerLedger, AccessFold,
Referee, RefereeSql, LedgerTransactionSql and ledgerStore.

## Holds it

- Bundle exam: `pinned: contract only Ledger reaches no store` in
  `fabrika/apps/fabrika/src/exam/deps.integration.test.ts:365` bundles `Ledger.ts` alone and fails if any Ledger layer,
  helper, `Referee` or the store is loaded or kept.
- Type test: `fabrika/packages/libfabrika/src/ledger/Ledger.types.test.ts` holds the written-out
  service type, both layer types and the absence of `Ledger.sql` and `Ledger.remote`.
- Package exports: `fabrika/packages/libfabrika/package.json:20` maps `./ledger/internal/*` to
  `null`, so no other package can import a ledger module's `internal/`.
- Layer lint: `layer-rules.json` lets `fabrika-ledger` import only `fabrika-telemetry`, `fabrika-shared`
  and `fabrika-vitest`, so `ledger/` cannot import `cloudflare/` (`pnpm lint:layers`).
- No oxlint rule holds this doc today. The root `.oxlintrc.json` loads no JS plugin, so none of
  `@kalfa/quality`'s rules run here, `no-context-tag` and `no-effect-run-outside-edge` among them
  (`kalfa/quality/src/oxlint/index.ts`). No rule anywhere refuses a static member on a service
  class or checks a service key: a static on a `Context.Service` class passes lint.

## Decision

0095: a service file holds only its
contract, which departs from
`node_modules/effect/AGENTS.md`'s static layer; an object class stays
thin. Credit: kamp-us/phoenix's
[effect-context-service.md](https://github.com/kamp-us/phoenix/blob/4802776ad4911ac025ecfbf7bc49f6c17e13e2bb/.kalfa/patterns/effect-context-service.md)
(class form, wrap a Promise client at the service boundary) and
[effect-layer-composition.md](https://github.com/kamp-us/phoenix/blob/4802776ad4911ac025ecfbf7bc49f6c17e13e2bb/.kalfa/patterns/effect-layer-composition.md)
(`provide` against `provideMerge`, never build a Layer per call, one runtime built at init).

> Derived from `effect@4.1.3`; re-verify on pin bump.
