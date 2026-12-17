# Plan: the Cloudflare gateway on the platform's own types, with no Alchemy (ticket 3222)

This is today's tooling: `kalfa/transport` only, nothing in `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/3222, so the pull request says `Closes #3222`. Every path is checked
against `origin/main` at `cd6b1d751`. Installed: effect 4.1.3, `@alchemy.run/cloudflare` and `alchemy` 2.0.0-beta.85,
`@cloudflare/workers-types` 5.20261027.1 (transport's own dev dependency), Node 26.

The decided design is [3187's answer](https://github.com/kamp-us/tea-fabrika/issues/3187#issuecomment-7403487946), item 3
(a mixed-in piece ships as functions the class calls) and item 4 (the laws stay on Alchemy test workers, which bind a
plain class), with [3184's answer](https://github.com/kamp-us/tea-fabrika/issues/3184#issuecomment-7402455700) (the
gateway is per-event handlers, not an Effect `Socket`). Decision 3196 is in open
https://github.com/kamp-us/tea-fabrika/pull/3196: kalfa's `/cloudflare` entries use the platform's own types and never
Alchemy. Sibling 3221 (the Ledger's object) is planned at the same time; this plan touches nothing in `kalfa/ledger`.

**Two calls under 80%, taken as leans:**

- **The test workers move to Alchemy's async style now, not after a failed try of the Effect style (75%).** 3187 item 4
  says: keep the Effect-style host if it can bind a plain class, else go async, as Fabrika does
  (`next/apps/fabrika/alchemy.run.ts:47-54`). The host here is ten lines of routing, and the class must be plain
  anyway (AC 2), so the Effect host buys nothing. Alchemy documents the async path for exactly this, a plain class
  bound by `Cloudflare.DurableObject("Name")` in `env` (`@alchemy.run/cloudflare/src/Workers/DurableObject.ts:1060-1103`).
  The doubt: 3187 asked to try the Effect style first. If the lead wants that try, it is one hour of the builder's
  time, and the laws do not change either way.
- **The test worker gets `cloudflare:workers` types from `"types": ["node", "@cloudflare/workers-types"]` in
  transport's tsconfig (70%).** That is Cloudflare's documented setup and libfabrika's
  (`next/packages/libfabrika/tsconfig.json:299`). The doubt: the platform's global `WebSocket`, `Request` and
  `Response` sit beside Node's in the same program. libfabrika lives with this, but transport's Node tests have not
  been checked against it. Fallback, if `turbo run typecheck --filter=@kalfa/transport` goes red only in Node files:
  drop the `types` entry and add one test-support declaration file that re-exports
  `CloudflareWorkersModule.DurableObject` from `@cloudflare/workers-types` as the module `cloudflare:workers`. Product
  code never uses the globals either way (law P4 below).

```text
The whole idea.
  Today:  Hibernation.ts calls Alchemy's Cloudflare.upgrade and types HeldSocket as four Effect calls of Alchemy's
          Cloudflare.WebSocket. Gateway.ts, held.ts and MemoryGateway.ts use Alchemy's WebSocketAttachmentError.
          The three test workers are Alchemy Effect-style Durable Objects.
  After:  HeldSocket = Pick<platform WebSocket, "send" | "close" | "serializeAttachment" | "deserializeAttachment">.
          Hibernation.layer(ctx) does new WebSocketPair(), ctx.acceptWebSocket(server), new Response(101, client).
          internal/attachment.ts is kalfa's one wrapper: the four raw calls become Effects, and every attachment
          failure is kalfa's own AttachmentError (encode, decode, missing, read, write).
          Gateway's four slots take the platform's raw socket, so a plain class passes its own `ws` straight in.
          An app's class: `extends DurableObject`, one ManagedRuntime field, four one-line methods.
          The stand-in's socket is a plain object with the platform's four sync calls, so the wrapper runs in both worlds.
          The gateway test workers are plain classes on Alchemy async workers. Alchemy stays a dev dependency only.
```

## How others do it

- **Cloudflare's own Hibernation API** is the shape: `ctx.acceptWebSocket(server)` in `fetch`, a `101` response that
  carries the client end, then `webSocketMessage`, `webSocketClose` and `webSocketError` on the class, per event; state
  that must outlive a sleep goes in `serializeAttachment` (16,384 bytes at most). Sources: [WebSockets best
  practices](https://developers.cloudflare.com/durable-objects/best-practices/websockets/), [state
  API](https://developers.cloudflare.com/durable-objects/api/state/), the installed types
  (`@cloudflare/workers-types/index.ts:700-709` for `acceptWebSocket`, `:3813-3814` for the attachment calls,
  `:3856` for `WebSocketPair`, `:2127` for `ResponseInit.webSocket`, `:16373-16392` for `DurableObject` and its slots).
- **Alchemy wraps the same four calls in 75 lines** (`@alchemy.run/cloudflare/src/Workers/WebSocket.ts:57-173`):
  `send` and `close` as `Effect.sync`, `setAttachment` as a schema encode then `serializeAttachment` in `Effect.try`,
  `getAttachment` as `deserializeAttachment` in `Effect.try`, null or undefined as `missing`, then a schema decode. Its
  error has five reasons (`encode`, `decode`, `missing`, `read`, `write`). Kalfa copies this behavior exactly, so every
  law that holds today holds after; only the error's owner changes.
- **Cloudflare's partyserver** (the Agents SDK's base) mixes into a class the same way and keeps its own metadata and
  the user's state in one attachment, under two keys, and skips sockets accepted outside it whose attachment lacks its
  key (`partykit/packages/partyserver/src/connection.ts`). Kalfa already does both: `State` beside the note in
  `internal/held.ts`, and a refused event for a stranger (G10).
- **Erlang/OTP and Cowboy:** a WebSocket handler is callbacks the runtime calls per event (`websocket_handle/2`,
  `websocket_info/2`), with state passed in and returned, never a loop the handler owns. `serve`'s three handlers are
  that shape already; this ticket does not change them.
- **Effect** says how non-Effect code runs Effect services: one `ManagedRuntime` built from a Layer, called from each
  entry point (`effect/AGENTS.md:270-274`, `effect/src/ManagedRuntime.ts:120`). A plain class's methods are entry
  points, so the class holds one runtime field. Fabrika's `Project` class does this today
  (`next/apps/fabrika/src/brain.ts:37-55`). Kalfa adds no runner of its own (decision 2602: standard tools first).
- **Our own pattern:** a platform object meets our code in one place and becomes our interface there
  (`.kalfa/patterns/effect-platform-wrapped-once.md`). `internal/attachment.ts` is that place for the socket.

## The shape

### Hibernation.ts (product; rewritten)

```ts
import type * as cf from "@cloudflare/workers-types";
import { Context, Effect, Layer } from "effect";

// The two platform globals the Layer uses, typed by the platform. No value is imported: in Node they are never touched.
declare const WebSocketPair: typeof cf.WebSocketPair;
declare const Response: typeof cf.Response;

/** What a gateway needs of a held socket: four calls of the platform's own socket. */
export type HeldSocket = Pick<
  cf.WebSocket,
  "send" | "close" | "serializeAttachment" | "deserializeAttachment"
>;

export class Hibernation extends Context.Service<
  Hibernation,
  { readonly upgrade: Effect.Effect<readonly [cf.Response, HeldSocket]> }
>()("@kalfa/transport/cloudflare/Hibernation") {
  /** The Cloudflare Layer, from the object's own `ctx`. One span, `transport.upgrade`, as today. */
  static readonly layer = (
    state: Pick<cf.DurableObjectState, "acceptWebSocket">,
  ): Layer.Layer<Hibernation> =>
    Layer.succeed(
      Hibernation,
      Hibernation.of({
        upgrade: Effect.sync(() => {
          const pair = new WebSocketPair();
          state.acceptWebSocket(pair[1]);
          return [new Response(null, { status: 101, webSocket: pair[0] }), pair[1]] as const;
        }).pipe(Effect.withSpan("transport.upgrade")),
      }),
    );
}
```

`Hibernation.layer` changes from a Layer value needing Alchemy's state to a function of `ctx`. A `ctx` that refuses
the socket (the platform's 32,768 limit) throws inside `Effect.sync`, so `upgrade` dies, as Alchemy's did. If oxlint
refuses the two `declare const` lines (shadowing a global), the builder reads them off `globalThis` once, typed the
same way; that is the one alternative, and it adds no cast.

### internal/attachment.ts (product; new)

```ts
// Sketch. Same behavior as Alchemy's fromWebSocket, line for line; only the error is ours.
export class AttachmentError extends Schema.TaggedError<AttachmentError, { readonly brand: unique symbol }>()(
  "AttachmentError",
  { reason: Schema.Literals(["encode", "decode", "missing", "read", "write"]), cause: Schema.optionalKey(Schema.Defect()) },
) {}

/** A held socket's four calls as Effects. */
export interface Attached {
  readonly send: (data: string | Uint8Array) => Effect.Effect<void>;           // Effect.sync: a throw is a defect
  readonly close: (code: number, reason: string) => Effect.Effect<void>;      // Effect.sync
  readonly getAttachment: <S extends Schema.Top>(schema: S) => Effect.Effect<S["Type"], AttachmentError, S["DecodingServices"]>;
  readonly setAttachment: <S extends Schema.Top>(schema: S, value: S["Type"]) => Effect.Effect<void, AttachmentError, S["EncodingServices"]>;
}

export const attach = (socket: HeldSocket): Attached => ({ ... });
```

- `getAttachment`: `deserializeAttachment()` in `Effect.try` (a throw is `read`); null or undefined is `missing`;
  anything else goes through `Schema.decodeUnknownEffect(schema)` (a refusal is `decode`). It reads when the Effect
  runs, never when it is made (today's "built before" M law).
- `setAttachment`: `Schema.encodeEffect(schema)(value)` (a refusal is `encode`), then `serializeAttachment(encoded)`
  in `Effect.try` (a throw is `write`; the platform keeps the value before).
- `AttachmentError` stays internal. The public error is still `NoteError`, which carries it as its hidden cause. The
  public word is "note"; the glossary's _Avoid_ "attachment" is about the note, and this error names the platform's
  own call, inside the package.

### internal/held.ts, Gateway.ts (product; types change, behavior does not)

- `held.ts`: `AttachedSocket = Pick<Attached, "getAttachment" | "setAttachment">`; `write` and `writeNote` fail with
  `AttachmentError`. Nothing else.
- `Gateway.ts`: no Alchemy import. The four slots keep their names and arity; their socket is `HeldSocket` (the
  platform's), and each slot calls `attach(socket)` once at its top and passes the `Attached` on. `upgrade` returns
  `Effect.Effect<cf.Response>`. `noteReason` takes `AttachmentError` (same mapping: `encode`, `write`, else
  `decode`). Every internal function that took `HeldSocket` takes `Attached`.

```ts
export class Gateway extends Context.Service<
  Gateway,
  {
    readonly upgrade: (options?: { readonly traceFrames?: boolean }) => Effect.Effect<cf.Response>;
    readonly webSocketMessage: (
      socket: HeldSocket,
      message: string | ArrayBuffer,
    ) => Effect.Effect<void>;
    readonly webSocketClose: (
      socket: HeldSocket,
      code: number,
      reason: string,
      wasClean: boolean,
    ) => Effect.Effect<void>;
    readonly webSocketError: (socket: HeldSocket, cause: unknown) => Effect.Effect<void>;
  }
>()("@kalfa/transport/cloudflare/Gateway") {}
```

### An app's class (README and the workerd test class; not product code)

```ts
import { Format } from "@kalfa/transport";
import { Gateway, Hibernation, serve } from "@kalfa/transport/cloudflare";
import { DurableObject } from "cloudflare:workers";
import { Layer, ManagedRuntime } from "effect";

const handlers = serve({ frame: (connection, text) => connection.send(text) });

export class Chat extends DurableObject<Env> {
  // Built on the first event of each wake; the platform drops it when the object sleeps.
  readonly gateway = ManagedRuntime.make(
    handlers.pipe(Layer.provide([Hibernation.layer(this.ctx), Format.layerJsonRpc])),
  );

  fetch(request: Request) {
    // the app routes and checks `request` first; Transport knows no route
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.upgrade()));
  }
  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketMessage(ws, message)));
  }
  webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean) {
    return this.gateway.runPromise(
      Gateway.use((gateway) => gateway.webSocketClose(ws, code, reason, wasClean)),
    );
  }
  webSocketError(ws: WebSocket, error: unknown) {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketError(ws, error)));
  }
}
```

The runtime is never disposed: the platform drops the whole instance at sleep, and the gateway's Layer holds no
resource (no fiber, no timer), as today.

### MemoryGateway.ts (product, `/cloudflare/memory`; the stand-in's socket goes raw)

- `held(accepted)` returns a `HeldSocket`: four **synchronous** calls, as the platform's are.
  - `send(data)`: throws `TypeError` once the server sent its Close frame; else writes to the `MemorySocket` end (an
    unbounded queue, so the write finishes at once).
  - `close(code, reason)`: today's logic, run at once; the later close event is still forked into the object's scope.
  - `serializeAttachment(value)`: `structuredClone`, then the 16,384-byte check on its JSON text; either failure
    throws (`DataCloneError` or `RangeError`) and keeps the value before.
  - `deserializeAttachment()`: a clone of what is kept, or `null` when nothing is.
- The stand-in captures its services once in `make` (`Effect.context()`) and runs the sync calls' Effects with
  `Effect.runSyncWith` / `Effect.runForkWith`, so a close's later event still runs under the test's tracer (the span
  laws read it).
- The encode and decode steps, and "null or undefined reads as missing", leave the stand-in: they are the wrapper's
  now, and the wrapper runs in both worlds.
- The stand-in's `upgrade` response: Node refuses `new Response(null, { status: 101 })` (undici allows 200 to 599), and
  no stand-in law reads the response (`connect` drops it). It returns a `200` empty `Response` cast once to
  `cf.Response`, with a comment saying why. This is the one cast the change adds.

### Package

- `package.json`: the peers are `effect` alone; `peerDependenciesMeta` goes. `@alchemy.run/cloudflare` and `alchemy`
  stay dev dependencies at `catalog:` (the test workers deploy through them, as 3196 says). `@cloudflare/workers-types`
  stays a dev dependency at an exact version, as ledger's P1 already holds (`kalfa/ledger/src/Package.test.ts:120-131`).
- `tsconfig.json`: `"types": ["node", "@cloudflare/workers-types"]` (the 70% call above).

## One value traced

A client connects, sends one frame, and the handler saves a note too big for the platform.

1. The client opens `ws://127.0.0.1:<port>/g-1/main`. The Worker's default `fetch` calls
   `env.GATES.getByName("g-1").fetch(request)`.
2. `GatewayGate.fetch` sees role `main` and runs `gateway.runPromise(Gateway.use((g) => g.upgrade(options)))`. The
   runtime builds the Layer: `fixtureGateway` on `serve`, with `Format.layerJsonRpc` and `Hibernation.layer(this.ctx)`.
3. `upgrade` checks the options, makes the id, runs `hibernation.upgrade`: `new WebSocketPair()`,
   `ctx.acceptWebSocket(pair[1])`, a `101` holding `pair[0]`. `attach(pair[1]).setAttachment(State, { id, traceFrames:
   true, closing: false, frames: 0 })` encodes and calls `serializeAttachment`. `open` runs. The class returns the 101.
4. Twelve idle seconds pass; workerd drops the instance. The client sends a frame. workerd builds a new `GatewayGate`
   (a fresh runtime field) and calls `webSocketMessage(ws, text)`. The class passes its own `ws` to the slot.
5. The slot runs `attach(ws)`, reads `State` (`deserializeAttachment`, then decode), takes the connection's lock,
   writes `frames: 1`, and runs `frame` in its `transport.serve` span.
6. The handler calls `connection.save(note)` with a note whose JSON is 20,000 bytes. `writeNote` encodes it, and
   `serializeAttachment` throws. The wrapper fails with `AttachmentError { reason: "write", cause }`, and the
   connection maps it to `NoteError { reason: "write", cause: Redacted(AttachmentError) }`. The attachment keeps
   `frames: 1` and the note before.
7. The fixture reports the `NoteError` on the `log` socket; the G law reads `write`, as it does on the stand-in, where
   step 6's throw is the stand-in's own `RangeError`.

## Laws

Every law runs on the stand-in on every pull request. The G and M suites also run on real workerd in
`GatewayLaws.integration.test.ts` and `PlatformLaws.integration.test.ts`, in CI only (they start workerd and bind a
port; the laptop never runs them). No stand-in can replace those two: their point is that the stand-in keeps what the
platform does.

| Law                                              | Kind                  | File                                                                             | What it holds                                                                                                                                                                                                                                                                                                                | Inputs                                                        | Plant (the wrong product code that turns it red)                                                                                                                                                                                                                   |
| ------------------------------------------------ | --------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| W1 (new)                                         | property              | `cloudflare/Attachment.test.ts`                                                  | Over a raw `HeldSocket` stand-in object, `attach` gives each class its outcome: a value that encodes and fits reads back equal; every failure is an `AttachmentError` (its `_tag`, and `Schema.is(AttachmentError)`) with the class's reason; a failed write keeps the value before; a read runs when the Effect runs        | (v1) to (v6), each from every draw                            | Read `null` as a value to decode (v4 red); map a `serializeAttachment` throw to `encode` (v3 red); fail with a plain `Error` (every refusal class red); read in `attach` instead of in the Effect (v1's "read after write" red)                                    |
| W2 (new)                                         | property              | `cloudflare/Attachment.test.ts`                                                  | `send` and `close` call the raw socket once each with the same arguments, and a throwing `send` is a defect, not a failure                                                                                                                                                                                                   | (s)                                                           | Wrap `send` in `Effect.try` (the defect check red); drop `reason` from `close`                                                                                                                                                                                     |
| M1 to M5 (amended)                               | property, both worlds | `PlatformLaws.test-support.ts`, `platform-gateway.test-support.ts`               | Today's laws, with each refusal reported as `{ refused, kalfa: true }` where `kalfa` is `Schema.is(AttachmentError)(error)`, in place of `alchemy: true`                                                                                                                                                                     | today's (r) and the attachment draws                          | Same as W1's third plant, now red on workerd too; a stand-in `serializeAttachment` with no size check (the `big` case red on the stand-in only, so the workerd run is what keeps the stand-in honest)                                                              |
| G1 to G12 (unchanged laws, new class on workerd) | property, both worlds | `GatewayLaws.test-support.ts`, run by `Gateway.test.ts` and the integration file | Today's laws; on workerd the gateway now sits in a plain `extends DurableObject` class bound by `Cloudflare.DurableObject("GatewayGate")`                                                                                                                                                                                    | today's                                                       | In the test class, call `upgrade` but not the slot in `webSocketMessage`: every frame law red on workerd. In `Gateway.ts`, skip `attach` in `webSocketClose` and read the raw `deserializeAttachment()` result as state: G10 and the close laws red                |
| Leak (amended)                                   | property              | `cloudflare/Leak.test.ts`                                                        | A `NoteError`'s hidden cause is kalfa's `AttachmentError`, and no rendering shows the note                                                                                                                                                                                                                                   | today's                                                       | Put the raw thrown error in the `NoteError` cause (the "kalfa's own error" check red)                                                                                                                                                                              |
| D4a (rewritten)                                  | type                  | `cloudflare/Gateway.types.test.ts`                                               | A plain class (`CloudflareWorkersModule.DurableObject`) calls the four slots from its own methods with its own `ws`; `cf.WebSocket` extends `HeldSocket`; `HeldSocket` equals `Pick<cf.WebSocket, 4 keys>`; a plain object with four sync calls fits; `Hibernation.layer` takes `ctx`; `upgrade` gives `Effect<cf.Response>` | no generator: types                                           | Type a slot's socket as `Attached` (the class's call with `ws` fails); give `upgrade` `HttpServerResponse` (the class's `fetch` return fails); widen `HeldSocket` to the whole `cf.WebSocket` (the plain-object line fails)                                        |
| D1, D3, D9, D10                                  | type                  | same file                                                                        | Unchanged                                                                                                                                                                                                                                                                                                                    | -                                                             | Unchanged                                                                                                                                                                                                                                                          |
| P1 (amended)                                     | scenario              | `Package.test.ts`                                                                | Peers are exactly `effect`; no `peerDependenciesMeta`; Alchemy's two packages are dev dependencies at `catalog:`; the platform's types a dev dependency at an exact version and no peer                                                                                                                                      | the manifest at head: no generator says what a manifest holds | Keep `alchemy` an optional peer; make the platform's types a range; put them in the dependencies                                                                                                                                                                   |
| P4 (new)                                         | scenario              | `Package.test.ts`                                                                | No product file under `src` (P2's `productFiles`) imports `@alchemy.run/*`, `alchemy` or `alchemy/*`, or `cloudflare:workers`; every import of `@cloudflare/workers-types` in a product file is `import type`; the README's code blocks name no Alchemy module                                                               | the files at head                                             | `import type { WebSocketAttachmentError } from "@alchemy.run/cloudflare"` back in `Gateway.ts`; `import * as cf from "@cloudflare/workers-types"` (a value import) in `Hibernation.ts`; `import { DurableObject } from "cloudflare:workers"` in `MemoryGateway.ts` |
| P3, E1                                           | scenario              | `Package.test.ts`                                                                | Unchanged: `/cloudflare` exports the same seven names, the error classes are still `FormatError`, `NoSharedVersion`, `NoteError`                                                                                                                                                                                             | -                                                             | Export `AttachmentError` from the index (both red)                                                                                                                                                                                                                 |
| K1 to K3                                         | property              | `Kept.test.ts`                                                                   | Unchanged; the recording attachment is typed `Pick<Attached, "getAttachment" \| "setAttachment">`                                                                                                                                                                                                                            | -                                                             | Unchanged                                                                                                                                                                                                                                                          |

P4 is a test, not an oxlint rule: the root `.oxlintrc.json` overrides restate the whole `no-restricted-imports` list per
file group (lines 290-430), and transport has no lint script of its own. A package law is about 25 lines beside P2,
which already walks the same product files. R0 (`Platform.integration.test.ts` and `platform-worker.test-support.ts`)
stays as it is: it probes platform facts through Alchemy's Effect API and imports no product code, so nothing this
ticket changes reaches it.

## Generators

All built on `../Transport.test-support.ts` (`word`, `between`, `wellFormedText`), which this ticket does not edit.

- **(v1)** a JSON value (word, number, nested record of words) through `Schema.Json`: encodes, fits, reads back equal;
  also read once by an Effect built before a second write and run after it.
- **(v2)** a value the write schema refuses (`n + 0.5` through `Schema.Int`): stops at the first check, `encode`.
- **(v3)** a value that encodes, then a raw socket whose `serializeAttachment` throws (both a clone failure, a
  function inside the value, and a size failure, `"x".repeat(16_385 + n)` through a size-checking stand-in): passes
  encode, reaches `write`, and the value before stays.
- **(v4)** a raw socket holding `null`, one holding `undefined`, one holding nothing: passes the read, reaches
  `missing`.
- **(v5)** a raw socket holding a non-null value the read schema refuses (a word through `Schema.Int`): passes the read
  and the missing check, reaches `decode`.
- **(v6)** a raw socket whose `deserializeAttachment` throws: reaches `read`.
- **(s)** a frame text (`wellFormedText`) or bytes, a close code (1000, or `between(3000, 4999)`) and a reason
  (`word`), and a raw socket whose `send` throws.

## Files

| File                                                                     | Change                                                                                                                                                                                                                          | Product lines expected |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/transport/src/cloudflare/internal/attachment.ts`                  | new: `AttachmentError`, `Attached`, `attach`                                                                                                                                                                                    | about 75               |
| `kalfa/transport/src/cloudflare/Hibernation.ts`                          | platform types, `layer(ctx)`, no Alchemy                                                                                                                                                                                        | about 55, rewritten    |
| `kalfa/transport/src/cloudflare/Gateway.ts`                              | no Alchemy; raw socket slots; `attach` at each slot; `cf.Response`                                                                                                                                                              | about 30 changed       |
| `kalfa/transport/src/cloudflare/internal/held.ts`                        | types and error swap                                                                                                                                                                                                            | about 10 changed       |
| `kalfa/transport/src/cloudflare/MemoryGateway.ts`                        | raw sync socket; captured services; no Alchemy                                                                                                                                                                                  | about 70 changed       |
| `kalfa/transport/src/cloudflare/index.ts`                                | doc comments on `Hibernation` and `HeldSocket`                                                                                                                                                                                  | about 5                |
| `kalfa/transport/package.json`                                           | peers: `effect` only                                                                                                                                                                                                            | about 12 removed       |
| `kalfa/transport/tsconfig.json`                                          | `types` entry                                                                                                                                                                                                                   | 1                      |
| `kalfa/transport/README.md`                                              | "The Cloudflare gateway": the plain class above, platform types, no Alchemy peers, compatibility date 2026-04-07 or later (3184 point 4: on an older date a client's close is seen as 1006, since the gateway does not echo it) | about 40 rewritten     |
| `kalfa/transport/GLOSSARY.md`                                            | **Held socket**                                                                                                                                                                                                                 | 3                      |
| `.changeset/kalfa-transport-plain-gateway.md`                            | `"@kalfa/transport": minor`, one paragraph                                                                                                                                                                                      | 0 (note)               |
| `kalfa/transport/src/cloudflare/Attachment.test.ts`                      | new: W1, W2                                                                                                                                                                                                                     | 0                      |
| `kalfa/transport/src/cloudflare/Gateway.types.test.ts`                   | D4a rewritten, Alchemy import gone                                                                                                                                                                                              | 0                      |
| `kalfa/transport/src/Package.test.ts`                                    | P1 amended, P4 new                                                                                                                                                                                                              | 0                      |
| `kalfa/transport/src/cloudflare/Leak.test.ts`                            | kalfa's error                                                                                                                                                                                                                   | 0                      |
| `kalfa/transport/src/Kept.test.ts`                                       | the recording attachment's type                                                                                                                                                                                                 | 0                      |
| `kalfa/transport/src/cloudflare/GatewayLaws.test-support.ts`             | `faulty` and `tampered` on the raw sync calls                                                                                                                                                                                   | 0                      |
| `kalfa/transport/src/cloudflare/platform-gateway.test-support.ts`        | `attach`, the `kalfa` key                                                                                                                                                                                                       | 0                      |
| `kalfa/transport/src/cloudflare/PlatformLaws.test-support.ts`            | `alchemy: true` becomes `kalfa: true`, and comments                                                                                                                                                                             | 0                      |
| `kalfa/transport/src/cloudflare/gateway-worker.test-support.ts`          | a plain `GatewayGate extends DurableObject` and a plain default `fetch`                                                                                                                                                         | 0                      |
| `kalfa/transport/src/cloudflare/platform-gateway-worker.test-support.ts` | the same, `PlatformGate`                                                                                                                                                                                                        | 0                      |
| `kalfa/transport/src/cloudflare/GatewayLaws.integration.test.ts`         | the stack deploys `Cloudflare.Worker("GatewayGateHost", { main, env: { GATES: Cloudflare.DurableObject("GatewayGate") }, dev, compatibility })`                                                                                 | 0                      |
| `kalfa/transport/src/cloudflare/PlatformLaws.integration.test.ts`        | the same for `PlatformGate`                                                                                                                                                                                                     | 0                      |

The workerd classes reach their `log` and `stranger` sockets with `this.ctx.getWebSockets("log")`,
`this.ctx.getTags(ws)` and a raw `WebSocketPair` accepted with a tag, in place of Alchemy's wrappers. The port moves
from the worker module's `process.env.GATEWAY_PORT` to the stack's `dev.port`, so the env juggling for it goes; the
`ALCHEMY_HOME` and `DO_NOT_TRACK` lines stay.

## Size

One pull request, about 250 product lines and 600 test lines changed, 4 to 6 agent hours.

1. **The platform seam and its laws.** `attachment.ts`, `Hibernation.ts`, `held.ts`, `Gateway.ts`, `MemoryGateway.ts`,
   `package.json`, `tsconfig.json`, every test and test-support file above, both workerd workers and both integration
   runners. It lands whole: the workers import `Hibernation`, so they must change in the same slice for typecheck to
   stay green. The lead's proof run takes the two integration files.
2. **The words.** README section, GLOSSARY entry, the Changesets note. Lands whole after slice 1.

## Glossary

**Held socket**:
The platform's own socket that a Durable Object accepted to sleep with; the gateway uses four of its calls (send, close,
and reading and writing its attachment) and nothing else.
_Avoid_: hibernatable socket, raw socket, server socket, WebSocket wrapper

## Unresolved questions

None for the owner. For the lead:

- Effect-style host try first, per 3187 item 4, or straight to async? (lean async, 75%)
- `.changeset/` has no config until 3198 lands; a hand-written note OK? (lean yes; the format is Changesets' own)

## Findings

- **The published types name `@cloudflare/workers-types`, a dev dependency only.** After this change
  `HeldSocket`, `Hibernation.layer` and `Gateway.upgrade` name `cf.*` types. A wrangler user who typed their project
  with `wrangler types` (global types, no `@cloudflare/workers-types` package) gets those as unresolved in our `.d.ts`.
  Ledger's P1 already holds the same shape (`kalfa/ledger/src/Package.test.ts:120-131`), so this is a question for
  https://github.com/kamp-us/tea-fabrika/issues/3206 (transport ready for npm): an optional peer, or kalfa's own
  structural types checked against the platform's by a type law. Not fixed here.
- **R0's probe still runs on Alchemy's Effect-style Durable Object** (`platform-worker.test-support.ts:9-10`). It proves
  platform facts and imports no product code, so it is left. If 3196 is read as "no Effect-style Alchemy object in
  kalfa at all", it is a small follow-up of its own.

## After the plan

- **M2 drops its clause "a socket's identity is new for each event".** A workerd run showed that real workerd hands the
  class the same `ws` object for every event of one wake; only Alchemy's wrapper made a new one. The gateway keys its
  lock on the attachment's id, never the object, and the stand-in still gives a new object per event, so G2's plant
  stays red on every pull request.
- **`cloudflare:workers` types come from the fallback**, `kalfa/transport/workers-module.test-support.d.ts`, the same
  `declare module` form as 3221. The `types` entry merged the platform's `WebSocket` with Node's, and the test workers'
  own `ws` no longer fit the slots.
- **The test workers went straight to the async style:** an Effect-style Alchemy Worker cannot host a plain class.
