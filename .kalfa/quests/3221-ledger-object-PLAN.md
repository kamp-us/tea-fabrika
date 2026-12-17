# Plan: the Ledger's object on cloudflare:workers, a class factory with no Alchemy (ticket 3221)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3221. Today's tooling: `kalfa/ledger`, with the one app that uses
its Cloudflare entry, `fabrikalfa/`. Not `next/`.

## Doubts first

1. **fabrikalfa is in scope, by force.** `fabrikalfa/src/worker.ts:16` imports `layer`, `serve`, `stub` and `Calls`
   from `@kalfa/ledger/cloudflare` and runs them in an Alchemy Effect-style class. Every change the ticket asks for
   breaks that file's types, so `turbo run typecheck --affected` fails unless fabrikalfa changes in the same pull
   request. The plan keeps fabrikalfa on Alchemy (0110 lets apps deploy through Alchemy) and changes about 40 of its
   lines: its `Records` class serves `serve`'s promises through Alchemy's bridge, and its stub reaches the native
   namespace. Merging deploys nothing; the next hand deploy (`.kalfa/runbooks/deploy-fabrikalfa.md`) carries it. Sure: 85%.
2. **The admissions argument.** The decided spelling is `LedgerObject(settings, admissions)`, but an admission is a
   tag whose service comes from a layer, and a class has nowhere else to get it. Call (chief of staff, 70%): one
   record, `LedgerObject(settings, { list: [Quota], layer: quota })`, not a third argument, so a list and its layer
   cannot be passed apart or mismatched. The types tie `layer` to the list's tags. The owner sees it in the README; it
   is an API shape, not a decision, so it is no blocking question.

## The answer in five lines

- `@kalfa/ledger/cloudflare` drops Alchemy. It gains `LedgerObject(settings?, admissions?)` (admissions is `{ list, layer }`), a class an app
  extends, exports and binds as a SQLite Durable Object. The class has the four calls and nothing else.
- `layer(storage, settings?, admissions?)` takes the platform's `DurableObjectStorage` as `/sqlite`'s `layer` takes its
  `Database`. The adapter becomes the research's two lines (`sql.exec(...).toArray()`, `transactionSync`).
- `serve` stays and now gives promises: `append` and `wait` answer a promise of the wire's JSON, `read` and `streams`
  a promise of a **byte** `ReadableStream` (`type: "bytes"`) of JSON lines. Each call record carries an optional W3C
  `traceparent`, so the object's spans stay children of the stub's.
- `stub(namespace, name)` keeps its shape; it lifts the promises with `Effect.tryPromise` and the byte streams with
  `Stream.fromReadableStream`, `decodeText` and `splitLines`.
- The workerd test workers move to Alchemy's async style (plain modules bound with `Cloudflare.DurableObject("Name")`
  in `env`), because an Effect-style Worker cannot host a plain class (found below). The Alchemy patch's
  `transactionSync` hunk is then used by nothing, and it is dropped.

## Look first: what was read

- `AGENTS.md`, the ticket, its three decided answers (3187, 3182, 3188), the map 3179, the order 3193, and decision
  0110 on `origin/umut/adr-0110-plain-cloudflare`
  (`.kalfa/decisions/0110-kalfa-packages-reach-cloudflare-through-the-platform.md`). Decisions 0076 and 0090; pattern
  `.kalfa/patterns/effect-platform-wrapped-once.md`; runbook `deploy-fabrikalfa.md`; the research
  `.kalfa/research/ledger-plain-durable-object.md`; the 2088 plan `.kalfa/quests/kalfa-ledger-2088-PLAN.md`.
- Code on main (`cd6b1d751`): every file in `kalfa/ledger/src/cloudflare/`, `kalfa/ledger/README.md` (The Ledger on
  Cloudflare), `GLOSSARY.md`, `package.json`, `Package.test.ts`; `fabrikalfa/src/worker.ts`, `LedgerWriter.test.ts`,
  `grant-worker.test-support.ts`; `kalfa/github/src/Login.integration.test.ts` (a plain module Worker under Alchemy);
  `next/apps/fabrika/src/brain.ts:37` and `alchemy.run.ts:40-54` (a plain class bound in `env`).
- Versions in `pnpm-lock.yaml`: `@alchemy.run/cloudflare` and `alchemy` `2.0.0-beta.85` (patched), `effect` `4.1.3`
  (patched), `@cloudflare/workers-types` `5.20261027.1` for the ledger.

### What the source says that the decided answers did not know

1. **An Effect-style Alchemy Worker cannot host a plain class.** Its bundle entry is a generated module that imports
   only the main file's default export and exports one bridge class per Alchemy class
   (`@alchemy.run/cloudflare` `src/Workers/Sources/Rolldown.ts`, `makeEffectVirtualEntry`, lines 412 to 470). A plain
   `export class LedgerLaws ...` in the main file is never exported from the bundle, so workerd has no class for the
   binding. So the 3187 answer's fallback holds: the test workers move to the async style, as Fabrika's brain and
   `kalfa/github`'s login worker are. The async form bundles `main` as it is (`entry.kind: "external"`), keeping its
   named exports, and `Cloudflare.DurableObject("Name")` in `env` binds a SQLite class by default (`DurableObject.ts`
   `storage` default `"sqlite"`; `WorkerProvider.ts:3152` writes `new_sqlite_classes`). Sure: 85%. 3222 should know
   this too.
2. **Workers RPC carries only byte streams.** "Only byte-oriented streams (streams with an underlying byte source of
   `type: "bytes"`) are supported" (https://developers.cloudflare.com/workers/runtime-apis/rpc/, section ReadableStream).
   Effect's `Stream.toReadableStream*` makes a default stream, not a byte stream (`effect/src/Stream.ts:20166`, its
   options take only `strategy` and `signal`). So the ledger makes its own byte stream (`internal/lines.ts` below). This
   answers the research's one open point.
3. **Alchemy's bridge passes a non-Stream success through untouched.** `handleRpcExit` returns `exit.value` as it is
   unless it is an Effect `Stream` (`src/Workers/WorkerBridge.ts:465-488`). So an Alchemy class whose method answers
   `Effect<ReadableStream<Uint8Array>>` sends the native byte stream, the same wire the plain class sends. That is what
   lets fabrikalfa keep its Alchemy class and use the new stub.
4. **Alchemy's `DurableObjectState` has `raw`**, the native state (`src/Workers/DurableObjectState.ts:48-50`), so
   fabrikalfa hands `layer` the native storage.
5. **Nothing else reaches the patch's `transactionSync`.** Every other `transactionSync` in the repo is on native
   storage or a stand-in (`next/packages/libfabrika/src/cloudflare/CloudflareSql.ts:5`, `packages/fabrika/src/host/*`,
   the `next/` tests). After this change the ledger's probe worker is native too, so the hunk has no user.
6. **The build is synchronous.** `SqliteLedger.layer` and `Provider.ready` make a `SubscriptionRef` and run `sql.exec`;
   the one `Effect.yieldNow` is inside `wait` (`internal/provider.ts:881`), not the build. So the class can build in
   its constructor with `Effect.runSyncExit`.

## How others do it

- **Erlang/OTP.** A library that owns a process whole ships the process and takes only configuration: an app starts
  `mnesia` or a `supervisor` with child specs and writes none of its loop. A behaviour (`gen_server`) is the other
  kind, where the app writes callbacks. 0110's split is the same: the Ledger's object is the first kind (a class the
  app only names), Transport's gateway the second (functions the app's class calls).
- **Cloudflare.** The Agents SDK ships a base class an app extends and binds (`class MyAgent extends Agent<Env>`, then
  `[[durable_objects.bindings]] class_name = "MyAgent"` and `new_sqlite_classes`,
  https://developers.cloudflare.com/agents/harnesses/think/). A class factory adds the settings, which a base class can
  only take from `env`.
- **Effect.** `RpcServer` takes a group and its handlers' layer and gives a layer; the app never writes the loop.
  `LedgerObject(settings, { list, layer })` is the same pair, a list of tags and the layer that gives them.
- **This repo.** `next/packages/libfabrika/src/ledger/LedgerRemote.ts:24-26` wraps a Durable Object stub's promise once,
  with one marked `Effect.tryPromise` edge (pattern `effect-platform-wrapped-once`). The stub does the same.
- **Helpers reused, none new from npm:** `Stream.fromReadableStream`, `Stream.decodeText`, `Stream.splitLines`,
  `Stream.encodeText`, `HttpTraceContext.toHeaders` and `HttpTraceContext.w3c` (`effect/http`), all in `effect` 4.1.3.
  The byte stream is ~40 lines of our own, since nothing installed makes a `type: "bytes"` stream from an Effect stream.

## The shape

Sketches; names are the code's.

```ts
// kalfa/ledger/src/cloudflare/LedgerObject.ts (sketch)
import type * as cf from "@cloudflare/workers-types"; // types only; also brings the `cloudflare:workers` declaration

/** What the ledger reaches of the object's storage: the two calls of the research. */
export type Storage = Pick<cf.DurableObjectStorage, "sql" | "transactionSync">;

export const layer: <const Admissions extends ReadonlyArray<AnyAdmission> = readonly []>(
  storage: Storage,
  settings?: Settings,
  admissions?: Admissions,
) => Layer.Layer<Ledger | RemoteLedger, StorageFailed, Admissions[number]["Identifier"]>;

/** What a Ledger object answers over the platform's call: data in, a promise out. No step, no function (0090). */
export interface Calls {
  readonly append: (call: typeof AppendCall.Encoded) => Promise<unknown>; // the encoded Appended
  readonly read: (call: typeof ReadCall.Encoded) => Promise<ReadableStream<Uint8Array>>; // a byte stream of Line JSON lines
  readonly wait: (call: typeof WaitCall.Encoded) => Promise<unknown>; // the encoded Waited
  readonly streams: (call: typeof StreamsCall.Encoded) => Promise<ReadableStream<Uint8Array>>; // Name JSON lines
}

/** The four calls, run in the context `serve` was built in (the ledger and its tracer). */
export const serve: Effect.Effect<Calls, never, RemoteLedger>; // = serveTurning(TURN)

/** A list of admissions with the layer that gives their services: one value, so the two cannot be mismatched. */
export interface Admissions<List extends ReadonlyArray<AnyAdmission>> {
  readonly list: List;
  readonly layer: Layer.Layer<List[number]["Identifier"]>;
}

/** The class an app extends: `export class WorkspaceLedger extends LedgerObject(settings, { list: [Quota], layer: quota }) {}` */
export const LedgerObject: <const List extends ReadonlyArray<AnyAdmission> = readonly []>(
  settings?: Settings,
  admissions?: Admissions<List>,
) => LedgerClass;

/** A Durable Object class whose instances answer the four calls and have no other public member. */
export type LedgerClass = new (ctx: cf.DurableObjectState, env: unknown) => cf.DurableObject & Calls;
```

```ts
// kalfa/ledger/src/cloudflare/internal/object.ts (sketch): the one file that imports cloudflare:workers
import { DurableObject } from "cloudflare:workers";

/** What a class builds from its object: the settings and the admissions with their layer. */
export interface Chosen {
  readonly settings: Settings;
  readonly admissions: Admissions<ReadonlyArray<AnyAdmission>>;
}

/** A Ledger object class; `choose` runs once per object. `LedgerObject` is `objectClass(() => chosen)`. */
export const objectClass = (choose: (ctx: cf.DurableObjectState) => Chosen): LedgerClass =>
  class extends DurableObject {
    readonly #calls: Calls;

    constructor(ctx: cf.DurableObjectState, env: unknown) {
      super(ctx, env);
      // Built at once, for the object's life: a bad setting throws here, so the object refuses to start (as C6 holds).
      this.#calls = started(ctx.storage, choose(ctx)); // Effect.runSyncExit of build + serve; a failed Exit throws its squashed cause
    }

    append(call: typeof AppendCall.Encoded) {
      return this.#calls.append(call);
    }
    read(call: typeof ReadCall.Encoded) {
      return this.#calls.read(call);
    }
    wait(call: typeof WaitCall.Encoded) {
      return this.#calls.wait(call);
    }
    streams(call: typeof StreamsCall.Encoded) {
      return this.#calls.streams(call);
    }
  };
```

`objectClass` is internal so the workerd fixture can pick settings by object name (its suites draw limits); every app
uses `LedgerObject`. The methods are prototype methods, since Workers RPC calls a class's methods, not instance fields.

```ts
// kalfa/ledger/src/cloudflare/internal/wire.ts: each call record gains one optional key
export const AppendCall = Schema.Struct({ ...today, traceparent: Schema.optionalKey(Schema.String) });
// ReadCall, WaitCall, StreamsCall the same. A traceparent that does not parse is ignored, never a defect.

// kalfa/ledger/src/cloudflare/internal/lines.ts (sketch)
/** An Effect stream of wire values as a byte stream of JSON lines, `type: "bytes"`, run in `context` as its reader pulls. */
export const byteLines: <A>(values: Stream.Stream<A>, context: Context.Context<never>) => ReadableStream<Uint8Array>;
/** A byte stream of JSON lines as wire values: a line that is no JSON fails `NotJson`, a broken body `BodyBroke`. */
export const valuesOf: (body: ReadableStream<Uint8Array>) => Stream.Stream<unknown, NotJson | BodyBroke>;
```

```ts
// kalfa/ledger/src/cloudflare/Stub.ts: the namespace it takes (sketch). Answers are `unknown`, since the stub decodes
// all of them, so a native DurableObjectNamespace of an app's LedgerObject class fits as it is.
type Reached = { readonly [K in keyof Calls]: (call: Parameters<Calls[K]>[0]) => PromiseLike<unknown> };
export const stub: (namespace: { readonly getByName: (name: string) => Reached }, name: string) => Layer.Layer<RemoteLedger>;
```

The stub's failure mapping, replacing `lost`'s `RpcDecodeError` test:

| What happened                                                            | Error                                        |
| ------------------------------------------------------------------------ | -------------------------------------------- |
| The promise rejected (object gone, refused to start, call broke)         | `Unreachable`                                |
| `read` or `streams` answered something that is no `ReadableStream`       | `BadRow`                                     |
| The byte stream errored after some lines                                 | `Unreachable`, after the lines already given |
| A line that is no JSON                                                   | `BadRow`                                     |
| A value that the wire's schema does not decode, or is no possible answer | `BadRow` (as today)                          |

fabrikalfa, after (sketch, `fabrikalfa/src/worker.ts`):

```ts
export class Records extends Cloudflare.DurableObject<Records, Served>()("FabrikalfaLedger") {}
// Served: each of the four calls as an Effect, since Alchemy's bridge runs Effects. read's success is the byte stream,
// which the bridge sends as it is (finding 3).

export const RecordsLive = Records.make(
  Effect.succeed(
    Effect.gen(function* () {
      const state = yield* Cloudflare.DurableObjectState;
      const built = yield* Layer.buildWithScope(
        ledgerLayer(state.raw.storage),
        yield* Scope.make(),
      ).pipe(Effect.orDie);
      const calls = yield* ledgerCalls.pipe(Effect.provide(built));

      return {
        // oxlint-disable-next-line fabrika/no-promises -- edge: kalfa's object answers promises; Alchemy's bridge runs Effects
        append: (call) => Effect.promise(() => calls.append(call)),
        // ... read, wait, streams the same
      };
    }),
  ),
);

// In program: the binding is still declared by `yield* Records.from(Fabrikalfa)`, and the stub reaches the native
// namespace in the Worker's env, read when a call is made (it is undefined while Alchemy plans).
const ledger = wrap(stub({ getByName: (name) => nativeLedgers(env).getByName(name) }, LEDGER));
```

## One value traced: an append from a program's object

1. Program code calls `ledger.append("program/p1/journal", "takeover-7", entry, { expectedRevision: 3 })` on the
   `RemoteLedger` from `stub(env.WORKSPACE_LEDGER, "ws-1")`.
2. The stub opens span `ledger.append` (client), runs checks 1 to 7 (no size), and builds
   `{ stream, id, type, body: "<json>", metadata: "{}", expectedRevision: 3, traceparent: "00-<trace>-<span>-01" }`.
3. `Effect.tryPromise(() => namespace.getByName("ws-1").append(record))` (one marked edge). workerd clones the record
   and calls `WorkspaceLedger.prototype.append` on object `ws-1`.
4. The class forwards to `#calls.append`, built in the constructor. `serve` decodes the record, parents its fiber on the
   `traceparent`, parses the body, and runs `ledger.append` on the SQLite ledger over `ctx.storage`: checks,
   `transactionSync` around the admissions and the keep, `sql.exec(...).toArray()` for each statement.
5. The head is at 4, so the Ledger fails `RevisionConflict { expected: 3, actual: 4 }`. `serve` writes the `Exit` with
   `Appended` (`Schema.toCodecJson`) and resolves the promise with that JSON. Nothing threw.
6. workerd clones the JSON back. The stub decodes it with `Appended`, finds it possible (one fail reason), and fails
   with the `RevisionConflict`. Its span ends with `error.type` `RevisionConflict`. The caller reads again (0090).

A read differs at step 5: `serve` returns `byteLines(lines(ledger.read(...)), context)`, a `type: "bytes"` stream of
`JSON.stringify(Line) + "\n"`, which workerd streams with flow control. The stub reads it through `valuesOf`, decodes
each line with `Line`, and ends the stream with the last line's failure if it is one.

## Generators

Ids (a) to (h) are the 2088 plan's, kept with their names; changed ones say how. New ones start at (i).

- **(a) every answer the wire can carry.** Unchanged.
- **(b) answers that do not decode.** Unchanged, plus: a `read` or `streams` answer that is no `ReadableStream` (`{}`,
  `42`, an array of lines, `null`), which passes the promise and reaches the stub's stream check.
- **(c) a call that breaks on its way.** Now native: a promise that rejects before the object (`Error("the object is
  gone")`); a class whose constructor throws; a read body that errors after 0, 1 and 5 lines; a line that is no JSON.
  Alchemy's `RpcCallError`, `RpcDecodeError` and stream marker go away.
- **(d) a caller's input past the types.** Unchanged.
- **(e) two callers at one head.** Unchanged.
- **(f) a storage that throws.** Unchanged, on the native stand-in.
- **(g) settings around the row limit.** Unchanged, now also handed to `LedgerObject(...)`: the class's constructor
  must throw for each bad one.
- **(h) waits that end in a turn or never.** Unchanged.
- **(i) a call's trace context.** No current span; a current span (its traceparent written); a record with a
  `traceparent` that is not W3C (`""`, `"00-xyz"`, a 1 KB string), sent past the types, which passes the wire's decode
  and reaches the parent step.
- **(j) chunk edges of a byte body.** The JSON lines of (a), cut into chunks at drawn byte offsets: a line split in two,
  several lines in one chunk, a 2-, 3- and 4-byte UTF-8 character split across chunks, one byte per chunk, and one chunk
  for the whole body. Each passes `fromReadableStream` and reaches the text decode and line split.
- **(k) the factory's arguments.** No settings; drawn valid settings; (g)'s bad ones; admissions `{ list: [] }`;
  `[A]` and `[A, B]` as `{ list, layer }`; `[A, A]` (a tag twice, which must die when the object starts, naming the key, as the
  layer's check does). Built by hand around drawn limits.
- **(l) what the class sends.** For each of the four calls, the value the class answers: the promise's value for
  `append` and `wait`, and for `read` and `streams` a stream the stand-in checks the way RPC does (a
  `getReader({ mode: "byob" })` succeeds only on a byte stream), drawn over (a)'s answers.

## Laws

Node laws run on every pull request: `Storage.test-support.ts` is the platform's storage over `node:sqlite` (native, no
Alchemy wrapper), `Channel.test-support.ts` is a native object call (the record cloned with `structuredClone`, the class
method run, a byte-stream check on a returned stream, which is then handed over as RPC transfers it), and
`workers.test-support.ts` is the `cloudflare:workers` stand-in Vitest aliases in Node (a `DurableObject` base that keeps
`ctx` and `env`). workerd laws are `*.integration.test.ts`, run in CI only, never on the laptop.

| Law                    | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                | Kind                                                             | Inputs                                             | Plant (the wrong product rule that turns it red)                                                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1                     | No file under `kalfa/ledger/src/` that is not a test or test support imports `@alchemy.run/*` or `alchemy*`.                                                                                                                                                                                                                                                                                                                                 | lint (an `.oxlintrc.json` override with `no-restricted-imports`) | none: a rule                                       | `import type * as Cloudflare from "@alchemy.run/cloudflare"` back in `LedgerObject.ts`.                                                                                                                   |
| P1 (amended)           | The manifest: peers are `effect` (required), `@effect/vitest`, `vitest`, `better-sqlite3` (optional), and nothing of Alchemy; Alchemy's two packages stay dev dependencies only; `@cloudflare/workers-types` stays a dev dependency only.                                                                                                                                                                                                    | test                                                             | scenario: one manifest                             | Leave `alchemy` an optional peer.                                                                                                                                                                         |
| C1 (amended)           | `stub` gives `Layer<RemoteLedger>`; `Calls` is the four keys, each taking JSON and answering a `Promise`; an instance of `LedgerObject(...)` has the four calls and no other public member; `LedgerObject(s, { list: [A], layer: layerOfB })` does not compile; `cf.DurableObjectNamespace<WorkspaceLedger>` fits `stub`'s first parameter.                                                                                                  | type                                                             | a type is one value                                | Add `transaction(step)` to the class; type `layer` as `Layer.Layer<any>`; make `getByName` answer `Calls` with typed answers that the native stub type does not meet.                                     |
| F1                     | The class `LedgerObject(settings)` on the stand-in storage, reached through the native channel by `stub`, passes `suite`, `waits` and `streams`; `LedgerObject(settings, { list, layer })` passes `admissions` (its object-side check, through the class's own build).                                                                                                                                                                       | test                                                             | the suites' own generators and (k), 100 runs       | Forward the class's `read` to `#calls.streams`; build the class without `layer`, so an admitted object dies.                                                                                              |
| F2                     | For each of (g)'s bad settings and (k)'s tag twice, `new (LedgerObject(...))(ctx, {})` throws, naming `limits.bytes` or the key, and the stand-in shows no `exec` ran (no table made); for good ones, the constructor makes the table once and a second construction over the same storage keeps its rows.                                                                                                                                   | test                                                             | (g), (k), 100 runs                                 | Build on the first call, not in the constructor (the bad object starts); drop the row-limit check from `layer`.                                                                                           |
| F3                     | Every answer of the class is what RPC carries: `append` and `wait` resolve to a structured-clone JSON value equal to the wire's encoding; `read` and `streams` resolve to a byte stream (`type: "bytes"`) whose bytes are the wire's lines, `JSON.stringify(v) + "\n"`, in order.                                                                                                                                                            | test                                                             | (l), 100 runs                                      | Build the body with `Stream.toReadableStreamWith` (a default stream: the byob check fails); end lines with no `"\n"`.                                                                                     |
| O1 to O6 (amended)     | Today's laws on `layer(standIn.storage, ...)`: the suites, a storage that throws, admissions in the append, the row limit, answers as data, the encoding check. Only the setup changes: no `objectServices`.                                                                                                                                                                                                                                 | test                                                             | (f), (g), the suites' own                          | As today, with O1's plant "send `BEGIN` through `exec`" and O2's "rethrow the platform's throw as a new `Error` in the adapter".                                                                          |
| S1 to S6, S8 (amended) | Today's stub laws over the native channel. S3 adds (b)'s non-stream read answer as `BadRow`; S4 is (c) native: a rejection is `Unreachable`, a body that breaks after n lines gives the n entries then `Unreachable`, a line that is no JSON is `BadRow`.                                                                                                                                                                                    | test                                                             | (a) to (e), (h), as today                          | S3: hand a non-stream read answer to `Stream.fromReadableStream` (a defect, not `BadRow`). S4: map a broken body to `BadRow`; drop the lines before the break.                                            |
| S7 (amended)           | Each stub call ends one client span as today, and the Ledger object's own `ledger.append` span is that span's child, through the record's `traceparent`; with no current span no `traceparent` is sent; a `traceparent` that does not parse leaves the object's span a root and the call answers as usual.                                                                                                                                   | test                                                             | (i), (a), 50 runs                                  | Leave `traceparent` out of the record (no child); decode it with a strict schema (a bad one dies the call).                                                                                               |
| S9                     | A read and a list give the same values whatever the chunk edges of the body.                                                                                                                                                                                                                                                                                                                                                                 | test                                                             | (j), 200 runs                                      | Decode each chunk with its own `TextDecoder().decode(chunk)` (a split character turns into U+FFFD, so a line is no JSON or an entry changes); parse each chunk as one line.                               |
| C2 to C7 (amended)     | Today's workerd laws, on plain classes in an async-style Worker: the suites through the stub inside workerd (C2), two callers at one head (C3), junk and a thrower (C4), a step and an admission (C5), the row limit (C6), issue 1876's failing classes (C7).                                                                                                                                                                                | integration                                                      | as today                                           | C2: return Effect's default `ReadableStream` from `serve` (workerd refuses to send it; every read fails `Unreachable`). C5: `transaction: (body) => body()` in the adapter. C6: drop the row-limit check. |
| C8                     | On workerd, a class written as an app writes it, `export class LedgerFactoryLaws extends LedgerObject(defaults, { list: [Quota], layer: quota }) {}`, bound in `env`, answers an append, a read, a wait and a list through `stub` from another object, refuses an admitted entry as `AdmissionRefused` with its key; and `export class LedgerOverLimit extends LedgerObject({ limits: { bytes: ROW_LIMIT + 1 } }) {}` answers `Unreachable`. | integration                                                      | scenario: the two classes are fixed by the fixture | Make the class's methods instance fields (`append = (call) => ...`): workerd exposes no such member over RPC, so the call fails `Unreachable`.                                                            |
| R1 to R4               | The probes, unchanged in what they measure, now on a plain-module probe Worker with its own two-line native adapter. Not plantable: they measure the platform.                                                                                                                                                                                                                                                                               | integration                                                      | as today                                           | none                                                                                                                                                                                                      |
| FA1                    | fabrikalfa's own laws stay green: W1 to W3 in `LedgerWriter.test.ts` (Node: `serve` handed to `stub` through a namespace of its promises), and `grant.integration.test.ts` and `worker.integration.test.ts` on workerd, whose `/ledger` route reads every entry through the stub over the native namespace from an Alchemy-bridged `Records`.                                                                                                | test and integration                                             | as today                                           | In `RecordsLive`, answer `read` as `Stream.fromReadableStream(...)` (Alchemy's bridge then wraps it in its own envelope, and the stub fails `BadRow`).                                                    |

Why the workerd laws need workerd: whether Workers RPC sends this byte stream, calls an inherited prototype method of a
class from a factory, and resets an object whose constructor throws, are facts of workerd. F3 and the channel check the
byte-stream rule in Node; C2 and C8 prove workerd agrees.

## Files

| File                                                                                                                       | Change                                                                                                                                                                                           | Product lines expected |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `kalfa/ledger/src/cloudflare/LedgerObject.ts`                                                                              | `layer(storage, ...)`, `Calls` as promises, `serve` building promise calls over its captured context, `traceparent` parent, `LedgerObject` and `LedgerClass`; no Alchemy import                  | ~+70 / -30             |
| `kalfa/ledger/src/cloudflare/internal/object.ts`                                                                           | new: `objectClass`, `started`, the only `cloudflare:workers` import                                                                                                                              | ~+60                   |
| `kalfa/ledger/src/cloudflare/internal/lines.ts`                                                                            | new: `byteLines`, `valuesOf`                                                                                                                                                                     | ~+60                   |
| `kalfa/ledger/src/cloudflare/internal/storage.ts`                                                                          | the two-line native adapter; `thrownOf` and `runSyncExitWith` go                                                                                                                                 | ~+10 / -30             |
| `kalfa/ledger/src/cloudflare/internal/wire.ts`                                                                             | optional `traceparent` on the four calls                                                                                                                                                         | ~+5                    |
| `kalfa/ledger/src/cloudflare/Stub.ts`                                                                                      | promises and byte streams, the error table above, `traceparent`                                                                                                                                  | ~+50 / -25             |
| `kalfa/ledger/src/cloudflare/index.ts`                                                                                     | exports `LedgerObject`, `LedgerClass`, `Storage`; doc points at 0110, not 0018                                                                                                                   | ~+5 / -5               |
| `kalfa/ledger/package.json`                                                                                                | drop Alchemy's two peers and their meta; keep them as dev dependencies                                                                                                                           | ~-12                   |
| `kalfa/ledger/vitest.config.ts`                                                                                            | `mergeConfig(base, { resolve: { alias: { "cloudflare:workers": <stand-in> } } })`                                                                                                                | ~+8                    |
| `kalfa/ledger/README.md`, `GLOSSARY.md`                                                                                    | the Cloudflare section rewritten (the wrangler binding, the class, the factory's arguments, the stub over `env`); the opening's Alchemy peer sentence goes                                       | docs                   |
| `.oxlintrc.json`                                                                                                           | L1's override                                                                                                                                                                                    | ~+12                   |
| `.changeset/ledger-object-class.md`                                                                                        | the note, `"@kalfa/ledger": minor`                                                                                                                                                               | docs                   |
| `kalfa/ledger/src/cloudflare/*.test-support.ts`, `*.test.ts`, `*.integration.test.ts`                                      | stand-ins native; channel native; workers stand-in new; the two workers as plain modules; `deploy.test-support.ts` takes an async-style Worker with `env` bindings; C1, P1, F1 to F3, S7, S9, C8 | tests                  |
| `fabrikalfa/src/worker.ts`                                                                                                 | `RecordsLive` over `state.raw.storage` and `Effect.promise` edges; stub over the native namespace                                                                                                | ~+25 / -10             |
| `fabrikalfa/src/grant-worker.test-support.ts`, `LedgerWriter.test.ts`, `vitest.config.ts`, a `cloudflare:workers` stand-in | the same stub change; the alias                                                                                                                                                                  | tests                  |
| `patches/@alchemy.run__cloudflare@2.0.0-beta.85.patch`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`                            | drop the two `DurableObjectStorage` hunks and their comment lines; the lock's patch hash moves                                                                                                   | ~-20                   |

## Size

About 280 product lines in `kalfa/ledger`, 35 in fabrikalfa, and 1,200 to 1,500 test lines moved or new. Four to six
agent hours. Slices, each landing whole on the branch (one pull request):

1. **Native storage and `layer(storage, ...)`.** Storage stand-in native, adapter two lines, O1 to O6 green; fabrikalfa
   passes `state.raw.storage`. The rest still compiles because `Calls` has not moved yet.
2. **Promise calls, byte lines and the stub.** `Calls`, `serve`, `lines.ts`, `Stub.ts`, `traceparent`; the native
   channel; S1 to S9, F3; fabrikalfa's `RecordsLive` edges and native namespace, W1 to W3.
3. **The class factory.** `internal/object.ts`, `LedgerObject`, the `cloudflare:workers` stand-in and alias in both
   packages; C1, F1, F2; L1 and P1; the package's Alchemy peers go.
4. **workerd.** Both test workers as plain modules, `deploy.test-support.ts` on the async form; C2 to C8 and R1 to R4
   in the proof run; fabrikalfa's two integration files.
5. **Drop the patch hunk; docs.** Patch, workspace comment, lock; README, glossary, changeset.

## Words

`kalfa/ledger/GLOSSARY.md`, **Ledger object**: the definition gains "made from the class `LedgerObject` gives, which an
app extends and binds", and its _Avoid_ line drops "ledger class (the class is the app's)", now false, for "ledger
class (say Ledger object; the class is `LedgerObject`'s)". No new word: `Calls`, `LedgerObject` and the byte stream are
code names.

## Calls made here

- Test workers go straight to the async style, not a try of the Effect style first: the source shows the Effect entry
  cannot export a plain class (finding 1). Sure: 85%.
- `traceparent` on the call record, not a dropped parent link: the research names both; this keeps S7 and the
  README's promise, and fabrikalfa's traces stay joined now that Alchemy's extra argument is gone. Costs ~15 lines.
  Sure: 80%.
- The class builds in its constructor with `Effect.runSyncExit`, not `blockConcurrencyWhile`: the build is synchronous
  (finding 6) and F2 proves it in Node; a thrown constructor is how the object refuses to start. If a later build step
  turns async, switch to `ctx.blockConcurrencyWhile`. Sure: 75%.
- The admission layer takes no requirements and cannot fail (`Layer.Layer<Ids>`): an app that needs more builds it
  first. Sure: 70%; see doubt 2.
- Node loads the entry through a Vitest alias of `cloudflare:workers` in each package's own config (0098), not a
  second entry point (0110: one entry per package). Sure: 80%.
- The patch hunk is dropped in this pull request, since its comment would be false and it has no user (finding 5). Sure:
  75%. If 3222 touches the same patch file first, rebase over it.
- The changeset note is written in Changesets' format though Changesets is not set up yet (3198 open): `changeset
  init` later keeps existing notes. Sure: 85%.

## Findings

- `.kalfa/research/ledger-plain-durable-object.md` cites `@cloudflare/workers-types` `5.20261109.1`; the ledger installs
  `5.20261027.1` (`kalfa/ledger/package.json:51`, both versions are in `pnpm-lock.yaml:2916-2919`). The cited lines may
  differ in the ledger's copy.
- After this change, the Ledger object's own spans go to whatever tracer the class's context has, which on a plain class
  is Effect's default: nothing leaves the object. Under Alchemy the bridge gave a tracer. An app on wrangler sees only
  the stub's spans. A way to hand the class a tracer layer is not in this ticket; it fits a follow-up or the readiness
  ticket 3205.

## What this plan cannot tell us

- Nothing was built or run. Finding 1 is read from Alchemy's generator, not tried; C2 proves the async form works.
- Whether workerd's RPC calls a prototype method inherited from a class a factory returned is not checked in docs;
  C8 proves it.
- Whether the native `DurableObjectNamespace<T>`'s stub type fits `stub`'s parameter without a cast; C1 checks it. If it
  does not, the parameter's answers loosen further, never a cast in product code.
- How much a byte stream of one line per entry costs against Alchemy's envelope; nothing was measured.

## Unresolved questions

Both answered by the chief of staff on the ticket: admissions are one record `{ list, layer }` (70%); fabrikalfa's
worker changes in this pull request (90%), and the next hand deploy carries it.
