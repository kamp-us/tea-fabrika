---
where: "Cloudflare programs and Ledger adapters"
when: "Comparing the retired implementation with the current Kalfa guides"
---

# A Durable Object works inside a wake, saves state for later, and sleeps

[Read Program's current runner guide for saved progress across Durable Object wakes](../../kalfa/program/docs/explanation/about-the-cloudflare-runner.md). The Fabrika examples and audit findings below describe the [retired sources](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/).

```mermaid
sequenceDiagram
  participant Runner
  participant WatchersSql
  participant SQL as Process storage
  participant Publish as Project Publish
  Runner->>WatchersSql: open(client, whole)
  WatchersSql->>SQL: transaction: load, open Msg, save
  WatchersSql->>Publish: deliver whole
  Note over Runner,SQL: Sleep discards runner memory; storage survives
  Runner->>WatchersSql: publish(patch) after wake
  WatchersSql->>SQL: load saved membership
  WatchersSql->>Publish: deliver to each held client
  Publish-->>WatchersSql: sent, gone, or unknown failure
  WatchersSql->>SQL: transaction: end Msg for confirmed gone
```

```ts
// fabrika/packages/libfabrika/src/runtime/WatchersSql.ts:13
const stored = <A>(f: () => A) =>
  Effect.try({
    try: f,
    catch: (cause) =>
      Schema.is(WatchersError)(cause)
        ? cause
        : new WatchersError({ reason: new Storage({ cause }) }),
  });
```

This pattern describes `fabrika/`. A wake handles a call, socket event or alarm and returns.
The platform can discard JavaScript memory between calls. Later work therefore uses saved state,
not a waiting fiber.

## Process-owned membership

`WatchersSql` reads one versioned row per registered name from `process_watchers`
(`fabrika/packages/libfabrika/src/runtime/WatchersSql.ts:19`). The row holds build, name and the
membership machine's state. Invalid bytes or a future version fail as `BadRow`; they are never
replaced by an empty fallback. Storage exceptions pass through `stored` into the service's typed
error channel. The machine owns both `empty` and `watching`, refresh order, uniqueness and the
1,024-client bound (`fabrika/packages/libfabrika/src/runtime/internal/watchers.ts:13`).

Opening steps and saves in a synchronous transaction before sending the whole view. Fanout loads
membership afresh, so a newly built runner sends the next patch without another open. All remote
calls occur outside the SQL transaction. No finalizer deletes membership
(`fabrika/packages/libfabrika/src/runtime/WatchersSql.ts:81`).

`Publish` looks up the Project route and calls the existing Connection notification
(`fabrika/packages/libfabrika/src/cloudflare/Publish.ts:10`). A missing route gives `gone`, and the
membership machine removes that client on the next publish. A failed RPC or malformed reply is
unknown and keeps the watch; fanout continues to other clients
(`fabrika/packages/libfabrika/src/cloudflare/WatcherManagerRemote.ts:10`). In slice 1, a normal notify
return is `sent` even if no socket matched. This is neither acknowledged delivery nor a rendered
view. Process monitors and their `DOWN` messages remain separate.

## Other state that outlives a wake

The Process alarm saves `wake` before setting the platform alarm and reads it in the alarm handler
(`fabrika/packages/libfabrika/src/cloudflare/runtime.ts:1341`, `:1399`). No interval is needed for that
wait. The platform hands the alarm to the Process object's Layer through Alchemy's `alarm` slot
(`fabrika/packages/libfabrika/src/cloudflare/ProcessObject.ts`). The Layer builds the service on the
first call that needs it and starts no timer or fiber of its own, so an idle Process object sleeps. The Connection accepts hibernatable sockets, installs an automatic ping response, and keeps
identity in attachments (`fabrika/packages/libfabrika/src/cloudflare/connection.ts:247`). The socket
cache is rebuilt by decoding those attachments (`connection.ts:45`). Alchemy wraps the platform's
socket anew for each event, so the Connection's Layer hands the service the platform socket inside
the wrapper, the one the cache is keyed by (`cloudflare/ConnectionObject.ts`). That Layer starts
no timer and no fiber, and builds the service only when a slot or call arrives.

The Process alarm handler still propagates a failed due call without catch-and-re-arm
(`cloudflare/runtime.ts:1399`). The `alarm` slot's type has no failure, so the Layer lets that
failure die: the bridge rejects, and the platform delivers the alarm again. Catching it there would
answer done and lose the wake.

## Where it applies

Durable Objects in `fabrika/`, especially Process view delivery and Connection socket state. Node-only
work may keep fibers alive. Reconnect catch-up remains necessary for a lost notification; durable
membership preserves recipients, not delivery receipts.

## Why it is not obvious

A memory Set works across calls in a Node test but disappears on object sleep. Deterministic laws
must close the first runner's scope and reopen its database and every layer before publishing
(`fabrika/packages/libfabrika/src/runtime/RunnerWatchersTest.ts:135`). The real browser scenario waits
past the local idle interval ([the idle scenario](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/apps/fabrika/e2e/instance.visual.test.ts#L404-L434)); that scenario needs the
host or CI and cannot prove production eviction timing.

> Derived from `@demlik/tea@0.25.0` and `effect@4.1.2`; re-verify on pin bump.
