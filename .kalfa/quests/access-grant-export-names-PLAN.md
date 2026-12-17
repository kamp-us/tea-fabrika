# Plan: pin `AccessGrant.ts`'s export names (ticket 2919)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2919. Version: today's tooling, `kalfa/codehost` (not `next/`).

**The answer.** Add one line to T7 in `kalfa/codehost/src/AccessGrant.types.test.ts` that says the module's value
exports are exactly its thirteen names today. Any new export, of any shape, changes that list, so `tsc` goes red
and someone has to look. Keep `ProofReaders`: it catches a case the name list cannot (an existing name retyped
into a reader). No product file changes.

## What is there now

- `kalfa/codehost/src/AccessGrant.ts` (on main at 759da92) exports these values, checked by importing the
  module under Node 26 and listing `Object.keys`:
  `ACTIONS AccessGrant AccessGrants Action Actions Answered Ask Asked Given ask exactly make object`.
  The type-only exports (`Proof`, `AskAttributes`, `Answer`, `Give`, `Gives`) are not values, so they are not in
  `keyof typeof AccessGrant` and carry nothing at run time.
- The proof key reader is `let readProof` (line 84), module-scoped, set in `Ask`'s `static` block, never exported.
- T7 already pins `keyof AccessGrant.Ask<StandInProof>` (the four public fields), `keyof typeof AccessGrant.Ask`
  (`"prototype" | "make"`), and `ProofReaders` is `never`. `ProofReaders` is a mapped type over
  `keyof typeof AccessGrant` that keeps a name only if its value is exactly
  `(ask: Ask<StandInProof>) => Context.Key<StandInProof, Proof>`. Its own doc comment already says the three
  shapes in the ticket stay green.
- The 2888 plan (`.kalfa/quests/2888-ask-proof-private-PLAN.md`, Laws section) put the reader check in T7 rather
  than K3 on purpose, and named this ticket as the stronger pin to come, after ticket 2890 (now closed, landed in
  https://github.com/kamp-us/tea-fabrika/pull/2916). 2890's change is on main, so today's names are the ones to pin.
- Open lanes: https://github.com/kamp-us/tea-fabrika/pull/2926 edits `AccessGrant.ts` (freezes an ask) and
  `AccessGrant.test.ts`, and adds no export; its diff leaves every `export` line alone. PR
  https://github.com/kamp-us/tea-fabrika/pull/2924's plan says it stays out of `AccessGrant*`. Ticket 2889 is in
  `@kalfa/github/test`. None of them touch `AccessGrant.types.test.ts`.

## How others do it

- **Elm** writes a module's public names as a list: `module AccessGrant exposing (Ask, ask, make, ...)`. A name
  not on the list is private; adding one is an edit to that one line, so it is always deliberate
  (https://guide.elm-lang.org/webapps/modules, "Exposing").
- **Erlang/OTP** does the same with `-export([ask/3, make/2]).` (https://www.erlang.org/doc/system/modules.html,
  "Module Attributes"). A function not listed cannot be called from outside.
- **TypeScript has no exposing list**, so the industry pins the public names after the fact. Microsoft's API
  Extractor writes an `*.api.md` report of every export and fails CI when it changes
  (https://api-extractor.com/pages/overview/demo_api_report/). Our repo does the same, smaller, with one line:
  `kalfa/quality/src/vitest/index.types.test.ts` V2 (`expectTypeOf<keyof typeof Vitest>().toEqualTypeOf<...>()`)
  and, at run time, `kalfa/codehost/src/Package.test.ts` K3 (`Object.keys(module)` per entry point, and the
  internal write file "no reader").

So the known way is a written list of names that the compiler checks. That is this plan.

## Lint, type or test?

Type. A lint rule would need a custom oxlint rule for one file; the compiler already knows the export names. A
run-time `Object.keys` line in K3 would work too, and K3 already does it for `internal/write.ts`. I pick T7
because the ticket asks for a types law, T7 already holds every proof-key law, and the brief keeps this lane in
the types file (sure: 85%; K3 is the fallback if the reviewer wants every export list in one place).

## The shape

Added to `grantTypes` in T7, just above the `ProofReaders` line (a sketch; the builder may wrap it as `oxfmt` wants):

```ts
// The module's values, by name: a new export of any shape changes this list, so it needs a deliberate look. Type-only exports carry nothing at run
// time and are not in it.
expectTypeOf<keyof typeof AccessGrant>().toEqualTypeOf<
  | "ACTIONS"
  | "AccessGrant"
  | "AccessGrants"
  | "Action"
  | "Actions"
  | "Answered"
  | "Ask"
  | "Asked"
  | "Given"
  | "ask"
  | "exactly"
  | "make"
  | "object"
>();
expectTypeOf<ProofReaders>().toEqualTypeOf<never>();
```

`ProofReaders` stays as it is. Its doc comment is rewritten to say what each check covers:

```ts
/**
 * The module's exports that are a function from an ask to its proof key: there must be none. The name list above catches a new export of any
 * shape; this catches an existing name retyped into a reader, such as `exactly` made `<I>(ask: Ask<I>) => readProof(ask)`.
 */
```

The T7 plant comment gains the three exports from the ticket and the retype, and the `it` title gains "the module
exports exactly its thirteen names".

### Why keep `ProofReaders`

The name list sees names, not types. If someone changes the body and type of an existing export, say
`export const exactly = <I>(ask: Ask<I>) => readProof(ask)`, the name list stays green and `ProofReaders` goes
red. Dropping it would make T7 weaker for that case, so it stays. The name list is strictly stronger for any new
export: every one of the ticket's three shapes adds a name.

## One value traced

1. Someone adds `export const parts = <I>(ask: Ask<I>) => ({ key: readProof(ask) })` to `AccessGrant.ts`.
2. `keyof typeof AccessGrant` becomes the thirteen names plus `"parts"`.
3. `toEqualTypeOf<...thirteen...>()` no longer matches; `expectTypeOf`'s signature takes a mismatch message type
   instead of no argument, so the call is a compile error.
4. `pnpm exec turbo run typecheck --filter=@kalfa/codehost` (and the root `typecheck`) fails on that line of T7.
   `ProofReaders` stays `never` for `parts`, as its comment says; the name line is what catches it.

## Laws

| Law                                                                                                                 | Kind | Generated inputs                                                       | Plant (product change that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **T7, added line**: `keyof typeof AccessGrant` is exactly the thirteen names above                                  | type | No: `tsc` checks a module's names, which are one fixed value, not data | Add to `AccessGrant.ts` any of: `export const parts = <I>(ask: Ask<I>) => ({ key: readProof(ask) })`; `export const keyFor = (ask: Ask<unknown>): Context.Key<unknown, Proof> => readProof(ask)`; `export const internals = { read: <I>(ask: Ask<I>) => readProof(ask) }`; `export let readProof` in place of `let readProof`; `export default readProof`; `export * from` a new file holding a reader. Each adds a name, red. Also red: drop or rename any of the thirteen |
| **T7, `ProofReaders` kept**: no export is a function from `Ask<StandInProof>` to `Context.Key<StandInProof, Proof>` | type | No, same reason                                                        | Retype an existing name: `export const exactly = <I>(ask: Ask<I>) => readProof(ask)` (or `make`). The name line stays green; this one goes red. (G-laws in `AccessGrant.test.ts` that call `exactly` as `Gives` would also break, but that is not the law that names the leak)                                                                                                                                                                                              |
| **T7's other lines** stay as they are                                                                               | type | No                                                                     | As today (T7's plant comment)                                                                                                                                                                                                                                                                                                                                                                                                                                               |

No `## Generators`: the only law input is the module's export list, and no class of input reaches a different
branch.

The builder checks each plant once by hand: make the edit in `AccessGrant.ts`, run
`nice -n 15 pnpm exec turbo run typecheck --filter=@kalfa/codehost`, see T7's line fail, undo. No plant is
committed.

## Files

| File                                           | Role  | Product lines expected   | Change                                                                                                  |
| ---------------------------------------------- | ----- | ------------------------ | ------------------------------------------------------------------------------------------------------- |
| `kalfa/codehost/src/AccessGrant.types.test.ts` | tests | 0 (about +18 test lines) | The name line in T7; `ProofReaders`'s doc comment rewritten; T7's plant comment and `it` title extended |

No change to `AccessGrant.ts`, `AccessGrant.test.ts` (PR 2926's lane), `Package.test.ts`, README or glossary.

## Size

1. One slice, lands whole: the T7 edit above. About 20 lines in one test file, under an agent hour. Checks:
   `pnpm format`, `nice -n 15 pnpm exec vitest run kalfa/codehost/src/AccessGrant.types.test.ts`,
   `nice -n 15 pnpm exec turbo run test typecheck --affected`, `pnpm lint`, `pnpm check`.

Merge order: if PR 2926 lands first, nothing changes here (it adds no export). If a later lane adds an export to
`AccessGrant.ts`, it must add the name to this line in the same pull request; that is the point of the law.

## Glossary

No new domain word. "Export names" is TypeScript's own term and stays out of `kalfa/codehost/GLOSSARY.md`.

## Findings

- **A member added to an existing export is not pinned.** `readProof` is module-scoped, so any class body in
  `AccessGrant.ts` can reach it. `static key = readProof` on `AccessGrant`, `Given`, `Asked` or `AccessGrants`, or an
  expando property on a function export (`object.read = readProof`, which TypeScript types as a member of
  `typeof object`), keeps both the name line and `ProofReaders` green. Only `Ask`'s statics are pinned today
  (`keyof typeof AccessGrant.Ask`). Pinning `keyof typeof` of the `Schema.Class` and `Context.Service` exports
  would pin Effect's own statics, which change with Effect versions, so it is not a one-line fix. Like the ticket's
  shapes, it needs someone to write a leak on purpose. Worth its own ticket if the lead wants it; not fixed here.

## Calls

- Put the law in T7, not K3: ticket asks for a types law, T7 holds the proof-key laws, brief keeps the lane in this
  file. Sure: 85%.
- Keep `ProofReaders` beside the name line: it is the only check on a retyped existing export. Sure: 95%.
- Pin value exports only: type-only exports cannot carry the key at run time, and `keyof typeof` cannot see them
  anyway. Sure: 95%.

## Unresolved questions

None for the owner.
