---
where: "Effect code in Kalfa and its callers"
when: "Writing an error class, a `catch:` or `mapError`, or a handler for a failure"
---

# An error keeps its cause and is caught by its tag

[Configuration keeps the underlying cause at its error boundary](../../kalfa/config/src/internal/error.ts). The Fabrika examples and audit findings below describe the [retired sources](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/).

```mermaid
flowchart LR
  call["a ledger call fails"] -- "mapError: (cause) =>" --> error["ProcessHistoryError {reason: BadRow {cause}}"]
  error --> union["E channel: ProcessHistoryError | ..."]
  union -- "Effect.catchReason" --> reply["a reply value"]
  union -- "not caught" --> span["the span's failure, cause included"]
```

```ts
// A cause every caller has is required.
// fabrika/packages/libfabrika/src/processes/ProcessHistory.ts:26, :34 and :42-44
export class BadRow extends Schema.TaggedError<BadRow>()("BadRow", { cause: Schema.Defect() }) {}
export class Storage extends Schema.TaggedError<Storage>()("Storage", { cause: Schema.Defect() }) {}
export class ProcessHistoryError extends Schema.TaggedError<ProcessHistoryError>()("ProcessHistoryError", {
  reason: Schema.Union([Unreachable, BadRow, Storage]),
}) {}

// fabrika/packages/libfabrika/src/processes/ProcessHistoryLedger.ts:17: one helper makes it.
const badRow = (cause: unknown) => new ProcessHistoryError({ reason: new BadRow({ cause }) });

// A cause that may be missing is Schema.optional, never Schema.optionalKey.
// fabrika/packages/libfabrika/src/ledger/Ledger.ts:32-36
reason: Schema.Literals(["unreachable", "bad_row", "storage", "refused", "crypto"]),
message: Schema.optional(Schema.String),
cause: Schema.optional(Schema.Defect()),

// fabrika/packages/libfabrika/src/cloudflare/runtime.ts:508: a call with no cause to pass.
Effect.catchDefect(() => Effect.fail(new LedgerError({ reason: "storage" }))),

// A reason caught by its tag. fabrika/packages/libfabrika/src/node/repositories/Sources.ts:167
Effect.catchReason("RepositoriesError", "MissingPath", () => Effect.succeed(null)),
```

An error is a `Schema.TaggedError`. When it wraps a failure from below (a rejected Promise, a
`SchemaError`, a throw in a SQLite callback), it has a `cause` field, and every `catch` and
`mapError` that builds it passes the cause on. A handler catches by tag with `Effect.catchTag`,
`Effect.catchTags` or `Effect.catchReason`, on an error union the type spells out.

The cause is written in one of two forms, as the Effect library writes it:

| Every caller has a cause?                | The field                                                                                                                                                                                                                                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| yes                                      | `cause: Schema.Defect()`                                                                                                                                                                                                                                                                 |
| no, some call has none                   | `cause: Schema.optional(Schema.Defect())`                                                                                                                                                                                                                                                |
| in `kalfa/`, the cause may quote a value | `cause: Hidden.Cause` from `@kalfa/diagnostics/Hidden`, or `Schema.optional(Hidden.Cause)`; never `Schema.Redacted`, whose JSON form writes the value (laws H1 to H5, `kalfa/diagnostics/src/Hidden.test.ts`, hold `Hidden.Cause` itself; no check refuses `Schema.Redacted` on a cause) |

Never `Schema.optionalKey` on a cause. In the installed `effect` 4.1.2, `node_modules/effect/src`
writes the optional form 16 times (`workers/WorkerError.ts:46`, `socket/Socket.ts:451`), the
required form 12 times (`sql/SqlError.ts:21`) and `optionalKey` around a `Schema.Defect()` never.
`Schema.optional` is `optionalKey` with `undefined` added (`node_modules/effect/src/Schema.ts:2434`).
With `exactOptionalPropertyTypes` on (`kalfa/quality/tsconfig.base.json:8`), that is what lets
`new X({ reason, cause })` compile when `cause` may be `undefined`. Ordinary optional fields are
another rule: `Schema.optionalKey` stays their default.

Effect's own example error carries the cause (`node_modules/effect/AGENTS.md`, "Context.Service",
and `ai-docs/src/01_effect/03_services/20_layer-unwrap.ts`,
`catch: (cause) => new MessageStoreError({cause})`).
[clanka](https://github.com/Effectful-Tech/clanka/blob/44eb97a4eff8ae00bcf18750b387fe5a98cd191c/src/CodexAuth.ts#L50-L59),
a library by an Effect maintainer, does it on every boundary error
([`CopilotAuth.ts:47-52`](https://github.com/Effectful-Tech/clanka/blob/44eb97a4eff8ae00bcf18750b387fe5a98cd191c/src/CopilotAuth.ts#L47-L52),
[`ExaSearch.ts:46-47`](https://github.com/Effectful-Tech/clanka/blob/44eb97a4eff8ae00bcf18750b387fe5a98cd191c/src/ExaSearch.ts#L46-L47)),
and catches by tag ([`Agent.ts:613`](https://github.com/Effectful-Tech/clanka/blob/44eb97a4eff8ae00bcf18750b387fe5a98cd191c/src/Agent.ts#L613))
or by reason ([`AgentTools.ts:698-700`](https://github.com/Effectful-Tech/clanka/blob/44eb97a4eff8ae00bcf18750b387fe5a98cd191c/src/AgentTools.ts#L698-L700)).

Rules:

- **Keep the cause.** `catch: (cause) => new X({..., cause})`,
  `Effect.mapError((cause) => new X({..., cause}))`. A callback with no parameter throws the reason
  away. The cause does not go in a span tag: it rides in the span's failure. A real one:
  `Effect.mapError((cause) => new TasksError({ reason: "storage", cause }))`
  (`fabrika/packages/libfabrika/src/tasks/TasksLedger.ts:189`).
- **A wrapper's cause is its reason.** An error that holds its inner failure in `reason` (a union of tagged errors) writes
  `override readonly cause = this.reason` in its body. A `Schema.TaggedError` passes a field named `cause` to the JavaScript `Error`
  constructor, and Effect's printer follows `error.cause` and nothing else (`node_modules/effect/src/internal/effect.ts:355-358`), so a
  wrapper with no such line prints as its tag alone, and so does the exception a failed span records (`OtlpTracer` builds it with the
  same printer). Effect's own wrappers write the line: `sql/SqlError.ts:441`, `ai/AiError.ts:1689`, `ai/McpClientError.ts:306`,
  `graphql/GraphQLClientError.ts:476`. The owner ruled it for every kalfa `<Package>Unavailable` error on 2026-11-22 (ticket 2018, ask
  R1b), and a wrapper of refusals does the same (`ChatRefused` in `kalfa/ledger/src/Ledger.test-support.ts`). The line is
  typed as the reason, so `error.cause._tag` reads without a cast, and the wire is unchanged: `cause` is no schema field. One
  exception: `GitHubError` (`kalfa/github/src/GitHub.ts`) keeps no cause, because its reason holds GitHub's text and the caller's
  input, and its approved law C9 (`kalfa/github/src/GitHub.test.ts:1116`) holds that nothing under `reason` reaches a span.
- **Pick the cause's form from the call sites.** Read every place that makes the error. If each
  one has a cause, the field is required. If one has none, it is `Schema.optional`. Never
  `Schema.optionalKey`.
- **Catch by tag.** `catchTag` / `catchTags`, never `catchIf(e instanceof X)`. The real use is
  `Effect.catchTag("PlatformError", ...)` (`fabrika/packages/libfabrika/src/node/settings/Load.ts:53`).
- **Never `instanceof` on a Schema class.** In a handler, `catchTag`. In a guard, `Schema.is(X)`
  (`node_modules/effect/src/Schema.ts:1461`), as `fabrika/packages/libfabrika/src/gateway/Gateway.ts:102`
  does. Effect's checker names this `instanceOfSchema`.
- **Read a typed error out of a `Cause` with `Cause.findError`,** never `Cause.squash` then
  `instanceof`. `findError` returns a `Result` of the first typed error `E`
  (`node_modules/effect/src/Cause.ts:971`; `Cause.findErrorOption`, `:997`, gives an `Option`).
  `squash` picks one value, a failure, else a defect, else a made-up `Error`, and Effect's own doc
  calls it lossy (`Cause.ts:860-889`). `squash` stays only where a span names one error's class
  (`fabrika/packages/libfabrika/src/telemetry/Trace.ts:335`).
- **Never widen to `unknown`.** A helper takes `Effect.Effect<A, E | NotGranted>`, not
  `Effect.Effect<A, unknown>`. Once the type is `unknown`, `catchTag` cannot be written, and
  `instanceof` is all that is left.
- **Fail by yielding.** `return yield* new X(...)`, never `throw` inside `Effect.gen`. A throw stays only inside a sync SQLite transaction, where it
  is how the transaction rolls back, and is caught into a typed error at the Effect border.
- **The key is `reason`** (`fabrika/packages/libfabrika/src/ledger/Ledger.ts:32`).
- **A family of cases** is one service error whose `reason` is a union of tagged errors, handled with
  `Effect.catchReason` (`ai-docs/src/01_effect/04_errors/20_reason-errors.ts`).
  `ProcessHistoryError` and `RepositoriesError`
  (`fabrika/packages/libfabrika/src/repositories/Repositories.ts:109-110`) have that shape. Older
  errors such as `LedgerError` still hold a string literal `reason`, which `catchReason` cannot
  reach.

## Where it applies

Effect error classes and handlers. Stops at the edge where a platform hands us an
untyped value (a user's program that threw, `ProgramDown`): that value is the cause, kept as a
`Defect`, never re-tagged by guesswork.

## Findings in the retired tree

A regex count on main `a16c31d54`, in `fabrika/` product code (tests and test support left out), so a
size, not a list:

- 12 causes are `Schema.optionalKey(Schema.Defect())`, for example
  `fabrika/packages/libfabrika/src/client/Journal.ts:58` and `fabrika/apps/fabrika/dev.ts:22`. Each
  becomes required or `Schema.optional` once its call sites are read. The other causes are
  58 required and 14 `Schema.optional`.
- 27 `mapError(() =>` and 80 `catch: () =>`, `catch: fail` or `catch: unreachable`.
- 13 `catchIf` calls, some with an `instanceof` guard.

## Why it is not obvious

`mapError(() => new LedgerError({reason: "bad_row"}))` compiles, passes every law and reads clean.
What it loses shows only when someone debugs a live failure and the span says `bad_row` and nothing
else. `instanceof` on a Schema class is correct JavaScript too, so the compiler takes it; it only stops
working once the error type has been widened, which is why the two slips travel together. Only Effect's checker flags it, and only where a package turns `instanceOfSchema` on. And
`Schema.optionalKey` on a cause reads like the default for any optional key, which it is for other
fields, but the library never writes it there, and it makes every call that may have no cause
spread the field in by hand. The repo wants errors as data with their facts, and a dropped
cause is a dropped fact.

## Holds it

Lint is plain oxlint with its recommended rules (`package.json:14`, `.oxlintrc.json`), so no lint rule holds any
of this. What does:

- **Not Effect's checker any more.** `turbo run typecheck` runs it at Effect's own defaults
  (`kalfa/quality/tsconfig.base.json`, spec 3649). There `preferSchemaTaggedError` and `instanceOfSchema` are off, and
  `errorPayloadShadowsName` and `tryCatchInEffectGen` are suggestions, which never fail `tsc`. So `tsc` no longer
  refuses `Data.TaggedError`, a shadowing payload, `instanceof` on a Schema class or a `try/catch` inside `Effect.gen`.
  `anyUnknownInErrorContext` is off.
- **Laws, one per wrapper.** A package that wraps a failure proves the cause line with a law that reads the span, for
  example U1 in `kalfa/git/src/Unavailable.test.ts` and the error-cause suites in
  `fabrika/packages/libfabrika/src/node/ErrorCause.test.ts`. `GitHubError` is the one wrapper with no cause, and C9
  holds that.
- **Review,** for the rest: a dropped cause (`mapError(() =>`), `Schema.optionalKey` on a cause, a `throw` inside
  `Effect.gen`, `Cause.squash` then `instanceof`, and a wrapper with no cause line. No tool checks these. `fabrika/`
  has wrappers with no cause line today: `GatewayError`, `LedgerStreamsError` and `RepositoriesError`.

## Decision

Effect's own modules and shapes come first.
Credit: kamp-us/phoenix's [effect-errors.md](https://github.com/kamp-us/phoenix/blob/4802776ad4911ac025ecfbf7bc49f6c17e13e2bb/.kalfa/patterns/effect-errors.md)
and [effect-error-operators.md](https://github.com/kamp-us/phoenix/blob/4802776ad4911ac025ecfbf7bc49f6c17e13e2bb/.kalfa/patterns/effect-error-operators.md)
(`catchTag` over `catch`, `cause: Schema.Defect()` on infra errors, no `instanceof` chains), rethought
for Effect 4.1.2 and for errors that cross object boundaries as data.

> Derived from `effect@4.1.2`; re-verify on pin bump.
