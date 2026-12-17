Plancheck-Version: 3

# Plan: @kalfa/ledger, admissions inside the append (ticket 2085)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2085, on job 1's map (https://github.com/kamp-us/tea-fabrika/issues/2659).
Its blockers landed: 2083 (a transaction, https://github.com/kamp-us/tea-fabrika/pull/2673) and 2084 (stamps,
https://github.com/kamp-us/tea-fabrika/pull/2691). This pull request adds one small module, `LedgerAdmission` (the type a
package's admission gives), one internal file that runs a list of admissions for any provider, and the memory ledger's
use of it: `MemoryLedger.layer(settings, admissions)`. One pull request: about 150 product lines, and it lands whole.

Words: `kalfa/ledger/GLOSSARY.md` (admission, append, transaction, step, entry, new entry, stream, slot, refusal) and the
Shared names, `kalfa/GLOSSARY.md` (tag). "Admission" is the Ledger's word only; CI says "seating"
(https://github.com/kamp-us/tea-fabrika/issues/2672, closed).

```ts
import { child, EntryId, EntryName, Ledger, LedgerAdmission } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
// The whole idea, a sketch. Calls named here were read in Effect 4.1.3; nothing was type-checked.
import { Context, Effect, Layer, Result } from "effect";

// A package (or the app) declares its admission: a plain Effect tag whose service is { admit }.
class Quota extends Context.Service<Quota, LedgerAdmission.LedgerAdmission>()("app/Quota") {}

// Its layer, plain Effect: admit is synchronous, gets the entry on its way in and the transaction's handle.
const quota = Layer.succeed(
  Quota,
  Quota.of({
    admit: (entry, tx) => {
      if (!entry.stream.startsWith("bot/")) return Result.void;
      if (tx.head("quota/bot").revision >= 100) return Result.fail("the bot used its 100 actions");
      const charged = tx.append("quota/bot", child(EntryName.make("charge"), entry.id), {
        type: "Charged",
        body: { stream: entry.stream },
      }); // runs no admission; kept only with the entry
      return Result.isFailure(charged)
        ? Result.fail(`the charge was refused: ${charged.failure._tag}`)
        : Result.void;
    },
  }),
);

// The app hands the provider's layer its list, in its order (decision 0078).
const ledger = MemoryLedger.layer(defaults, [Identity, Permissions, Presence, Quota]).pipe(
  // Layer<Ledger, never, Identity | ... | Quota>
  Layer.provide(quota) /* ...each package's own layer */,
);

// The 101st bot append fails as AdmissionRefused { admission: "app/Quota", reason: "the bot used its 100 actions" }
// and keeps nothing; the 100th keeps the entry and its charge together.
```

## Doubts

Each is a call this plan takes and builds on, under 80% sure, with what would settle it. Review answers each.

- **D1. An admission gets the entry without its place (75%).** Decision 0078's sketch says `admit(entry: Entry, tx)`.
  An `Entry` holds `revision`, `position` and `arrivedAt`, and an admission runs before the entry has a place: what it
  appends (a charge) is placed first, and Permissions' check must fold the relationships as they stand without this
  change (decision 0078: "the first holder passes only when the object has no holder yet"). So `admit` gets an
  `Incoming`: the stream, id, type, body and metadata the entry will be kept with, read back from the checked text. No
  admission named so far (Identity's signature, Permissions, the presence line, a quota) reads a revision or a position.
  Datomic's transaction functions work the same way: they see the database before the transaction (recalled, not looked
  up). What settles it: the first package admission's plan (Identity's or Permissions'); if one needs the place, the
  entry's place can be handed after the charges are placed, at the cost of reserving a position.
- **D2. An admission may not append to the stream it is admitting (75%).** Such an append throws an `Error` naming the
  stream, so the admission dies (R10). The other way, deciding the entry again after the admission's appends, turns an
  expected revision into a conflict the ledger made itself, and a writer that reads and retries meets it every time,
  since the refusal undoes the charge that caused it. No named admission writes to the stream it admits: charges go to
  their own stream. What settles it: a package that needs it, which brings its own case.
- **D3. A step that catches an admission's refusal still fails (78%).** Inside a step, the refusal is thrown out of
  `tx.append` as the `AdmissionRefused` itself, so a step that does not catch it fails through 2083's path for a thrown
  refusal. A step that catches it cannot keep going: the transaction is marked refused, every later call of the handle
  throws, and the transaction fails with that refusal whatever the step then does. The ticket says "a refusal undoes the
  whole transaction" and that the `Result` inside carries only `BadEntry`, `TooBig` and `IdReused`; this is the one way
  both hold even for a step that catches everything. What settles it: the first step that wants to try an append and go
  on without it, which would need a decision first (0078 point 3 says no).

## Searched first

- The ticket whole, and its one comment. Its parents: 1764's protocol line (`LedgerAdmission`: "a tag plus a Layer with
  one synchronous `admit(entry)`, run inside the append's transaction so a quota charge commits with the entry") and its
  comment 7075232884 pointing to 1865; the owner's answers on 1764's gaps (comment 7084116974: the step stays
  synchronous, and 0078's admissions keep running inside the synchronous append); 1865's resolution (comment 7075232206:
  "How the list is spelled in Effect (one tag holding a list, or a tag per admission) is the build plan's").
- Decisions 0047, 0075, 0078 and 0090, whole. `rg -il "admission|admit"` and `rg -il "candidate"` over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`, `.kalfa/research` and every
  `kalfa/*/GLOSSARY.md`: every hit read. 0076 (a far append passes the app's admission like any other; admission code
  runs inside the Ledger's object), 0081 (Program's admission check on a kill), 0052, 0061 and 0009 mention it in passing
  and change nothing here. "Candidate" is Delivery's word (change candidate), so this plan does not use it.
- Issue 2433 (open doubt: `AdmissionRefused.reason` is text, to be settled by this plan) and 2672 (the word).
- The 2083 and 2084 plans whole (`.kalfa/quests/kalfa-ledger-2083-PLAN.md`, `kalfa-ledger-2084-PLAN.md`), and 2086's
  diff and plan on `origin/fabrikalfa/kalfa-ledger-2086-wait` (`git diff origin/main...origin/fabrikalfa/kalfa-ledger-2086-wait`).
- The code at main: every file under `kalfa/ledger/src/`, the README, the glossary. `AdmissionRefused` exists in
  `src/Errors.ts` (`{ admission: Schema.String, reason: Schema.String }`) and is in `Refusal` and `REFUSAL_TAGS`.
- Installed versions in `pnpm-lock.yaml`: `effect` 4.1.3 (patched; nothing here leans on the patch), `@effect/vitest`
  4.1.3. Read in `effect/src`: `Result.ts` (`isResult`, `void`, `try`), `Context.ts` (`Key.key`, `getUnsafe`, `omit`),
  and `node_modules/effect/AGENTS.md`.

## How others do it

- **Datomic transaction functions** (recalled, not looked up): a function runs inside the transaction on the database
  as it stood before, may add more data, and throws to abort; what it adds commits with the transaction or not at all.
  That is `admit(entry, tx)` with a charge, and D1's "before" view.
- **PostgreSQL BEFORE triggers and CHECK constraints** (recalled): every one must pass, they run in a fixed order
  (triggers by name), the first error aborts the whole statement and the transaction, and a trigger's own writes roll
  back with it. The order changes only which error comes back, as 0078 says.
- **Firestore security rules** (recalled): every write is judged against the stored data and the incoming one, and all
  rules must allow it. A direct client write passes the same rules, as 0078's every-entry line says.
- **Erlang/OTP `mnesia:transaction/1`** (recalled): `mnesia:abort(Reason)` undoes everything and the caller gets
  `{aborted, Reason}` with the reason as plain data. `AdmissionRefused { admission, reason }` is that answer, named.
- **Effect** (read in 4.1.3): a service is a `Context.Service` class and its implementation a `Layer`; a list of
  services is read from the context when a layer is built, as 2084's `wrap(...tags)` does with `Context.getUnsafe`. Kept
  as is: an admission is a plain `Context.Service<Self, LedgerAdmission>`, so no tag maker of our own is needed (2084
  needed `LedgerMiddleware.Service` only for its static `slot`; an admission has no static).
- **Elm**: no storage of its own; nothing to take.
- **EventStoreDB/KurrentDB** and **NATS JetStream** have no admission inside the append (recalled); they guard writes
  with accounts and ACLs outside it. Nothing to take.

## The shape

### Types

```ts
// kalfa/ledger/src/LedgerAdmission.ts, new. A sketch.
import type { Context, Result } from "effect";

import type { Entry } from "./Entry.ts";
import type { Transaction } from "./Ledger.ts";

/** An entry on its way in: what it will be kept with, before the Ledger gives it a place. What an admission is asked about. */
export type Incoming = Pick<Entry, "stream" | "id" | "type" | "body" | "metadata">;

/** One admission's rule: synchronous, inside the append's transaction. `Result.void` lets the entry in; a failure refuses it, with its reason as text. */
export type Admit = (entry: Incoming, tx: Transaction) => Result.Result<void, string>;

/** What an admission's tag gives. A package declares `class Quota extends Context.Service<Quota, LedgerAdmission>()("app/Quota") {}`. */
export interface LedgerAdmission {
  readonly admit: Admit;
}

/** Any admission a provider's layer takes. Its `key` is the admission's name in `AdmissionRefused`. */
export interface AnyAdmission extends Context.Key<unknown, LedgerAdmission> {}
```

```ts
// kalfa/ledger/src/MemoryLedger.ts, the layer's new signature. A sketch.
export const layer = <const Admissions extends ReadonlyArray<AnyAdmission> = readonly []>(
  settings: Settings = defaults,
  admissions: Admissions = [] as unknown as Admissions,   // the build picks the spelling of the default; it adds no cast if a overload reads better
): Layer.Layer<Ledger, never, Admissions[number]["Identifier"]>
```

Calls, each with the note it follows:

- **The list is a second parameter of the provider's layer** (90%): the ticket ("an app hands the Ledger's layer a list
  of admissions") and 1865 ("one tag holding a list, or a tag per admission is the build plan's"). A tag per admission
  makes a forgotten admission's layer a compile error, as a forgotten stamp layer is (2084's H2); one tag holding a list
  would hide which package is missing. `layer()` and `layer(settings)` stay as they are, with an empty list.
- **The admission's name is its tag's `key`** (90%). `AdmissionRefused.admission` is that text; a package keys its tag
  as 2086 keys `RemoteLedger` (`"@kalfa/<package>/<file>.<Name>"`).
- **`reason` stays text** (85%), which settles https://github.com/kamp-us/tea-fabrika/issues/2433. The `Refusal` union is
  a schema in the core, which imports no package (0047), so a tagged reason would have to be one shape every package
  shares, and a refusal already names whose rule it was. A package that wants a code word makes its reason that word.
  The README says a reason is short text a person reads and holds no body or metadata, as no refusal does.
- **No tag maker and no layer helper** (85%): `Context.Service`, `Layer.succeed` and `Layer.effect` are the tools, and
  `admit` is a plain function with nothing per call to merge (it runs where the log is, not in the caller's fiber).
- **`admit` answers a `Result`, never throws to refuse** (85%): decision 0078's sketch. Anything thrown is the
  package's defect.

### Where admissions sit in one append

The README's steps, with the new ones in bold. Steps 1 to 10 do not change.

1. to 8. `Checks.check`: the stream, the id, the entry, the type, the body, the metadata, the expected revision, the size
   (`BadEntry`, `TooBig`). No admission runs on an entry these refuse.
2. and 10. `Checks.decide` on the log as it is: a resend answers the first `Placed`, a reused id is `IdReused`, a moved
   head is `RevisionConflict`. No admission runs for any of them, so nothing is charged twice (0078 point 1), and a
   writer that must read again hears it before any rule spends work on an entry that cannot be kept.
3. **The admissions, in the app's order, on the log as it is without this entry.** Each gets its own copy of the
   `Incoming` and a handle that works only while its `admit` runs. Its reads see the log with the earlier admissions'
   appends of this append; its appends run steps 1 to 10 and no admission. An append to the stream being admitted
   throws (D2). The first refusal stops: no later admission runs, and the append fails as `AdmissionRefused` with that
   admission's key and reason, keeping nothing, the earlier charges included.
4. **The entry is kept** at the revision step 10 found (no admission touched its stream) and the position after the
   last one, so the charges sit just before it in the log.

An empty list skips step 11 entirely, so the memory ledger with no admission answers and keeps exactly what it does today.

### The shared part, for 2087 and 2088

```ts
// kalfa/ledger/src/internal/admissions.ts, new. A sketch. Pure but for the admissions' own code; never throws.
export interface Held { readonly name: string; readonly admit: Admit }

/** Reads each admission from the layer's context, in order. A tag given twice dies here, naming its key. */
export const hold: <A extends ReadonlyArray<AnyAdmission>>(admissions: A) =>
  Effect.Effect<ReadonlyArray<Held>, never, A[number]["Identifier"]>

/** The entry an admission sees, read back from the checked text, so no admission can change what is kept or what the next one sees. */
export const incoming: (checked: Checks.Checked) => Incoming

/** An admission that broke: it threw, answered no Result, or appended to the stream it admits. The provider dies with `defect`. */
export class Broke extends Data.TaggedClass("Broke")<{ readonly defect: Error }> {}

/**
 * Step 11: each admission in order, each with a handle `open` makes for it and closes after. The first refusal answers AdmissionRefused; a throw,
 * a Promise, an Effect or any other answer that is no Result answers Broke naming the admission. The provider keeps its draft only on success.
 */
export const run: (
  held: ReadonlyArray<Held>,
  checked: Checks.Checked,
  open: () => { readonly tx: Transaction; readonly close: () => void },
) => Result.Result<void, AdmissionRefused | Broke>
```

A provider takes the list as the memory ledger does: its layer has the same second parameter, calls `hold` once when it
is built, and in each append calls `run` between `decide` and its keep, with an `open` that makes a handle over its own
draft (2087: a savepoint in its SQLite transaction; 2088: the same, inside the object's `transactionSync`). The draft and
its undo stay the provider's, as the keep already is. The guard "no append to the stream being admitted" lives in the
handle `run` wraps around `open`'s, so no provider writes it.

### The memory ledger

```ts
// kalfa/ledger/src/MemoryLedger.ts, the changed parts. A sketch.

// The handle a step has today, taken out of `run` so a plain append's admissions get one over a draft too. Unchanged in behavior.
const handle = (cell: Draft, now: number, settings: Settings): { tx: Transaction; close: () => void }

// One append's decision, admissions and keep, on the state it read: what the plain append's `Ref.modify` and a step's `tx.append` both call.
const enter = (state, checked, now): readonly [Result<Answer, IdReused | RevisionConflict | AdmissionRefused | Broke>, State] => {
  const [first, kept] = place(state, checked, now)             // steps 9, 10 and the keep, as today
  if (held.length === 0 || Result.isFailure(first) || first.success.answer === "resent") return [first, kept]
  const cell = { draft: state, kept: 0 }
  const admitted = Admissions.run(held, checked, () => handle(cell, now, settings))
  if (Result.isFailure(admitted)) return [admitted, state]     // nothing kept, the charges included
  return place(cell.draft, checked, now)                       // the entry after the charges
}
```

1. `layer(settings, admissions)` calls `Admissions.hold(admissions)` once at build. `enter` is a closure in the layer, so
   the plain append's line changes one word: `Ref.modify(state, (current) => enter(current, checked.success, now))`.
2. The plain append runs `enter` inside `gate.during`, as a transaction runs its step, so an admission that calls the
   ledger it runs in (through `Effect.runSync`) dies, and the append around it dies keeping nothing.
3. After the modify: `AdmissionRefused` sets `error.type` and `kalfa.ledger.admission` and fails with it; `Broke` sets
   `error.type` `_OTHER` and dies with its defect.
4. In `run`, the step's `tx.append` goes through `enter` on the draft. A refusal marks the transaction refused, closes the
   handle, and throws the `AdmissionRefused`; a `Broke` marks it broken and throws its defect. When the step ends, a
   marked transaction fails with the refusal (or dies with the defect) and keeps nothing, whatever the step did (D3).
   The admissions' own handle is `handle`'s plain one, so their appends run no admission (R5).
5. `messaging.batch.message_count` on a transaction counts every entry it kept, charges included: they are entries.

### Spans

No new span. An admission makes none, and its appends make no `ledger.append` span (2083's rule for appends inside a
step). A refused append's `ledger.append` span sets `error.type` `AdmissionRefused` and `kalfa.ledger.admission` (the
key), ends failed, and has no answer, revision or position. A refused transaction's `ledger.transaction` span sets the
same two. The reason goes into no span and no log line (85%): it is a package's text, the refusal carries it to the
caller, and the ledger cannot vouch that it holds no content. T8's generators make no admission, so T8 is unchanged.

### Sequencing with 2086

2086 (https://github.com/kamp-us/tea-fabrika/pull/2690) is open in the same files. This plan keeps each shared edit to a
few separable lines, so whichever lands second rebases by hand in minutes:

| File                                              | 2086 changes                                                                                       | This plan changes                                                                                                                                                                                                                                                             |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MemoryLedger.ts`                                 | imports, `Ref` to `SubscriptionRef`, the layer's type and `Layer.effectContext`, `wait`, `streams` | one import line; the layer's signature line; one word in the append's modify line; three lines after it; `run`'s call gains `held` (the line beside 2086's modify line, the one real conflict); `run` and the new `handle`/`enter` above the layer, which 2086 does not touch |
| `internal/spans.ts`                               | `prefix`, `streamCount` at the end of `Attribute`; two starts                                      | `admission` placed after `answer`, away from 2086's lines                                                                                                                                                                                                                     |
| `internal/checks.ts`                              | `isText`, `isName`                                                                                 | nothing                                                                                                                                                                                                                                                                       |
| `Ledger.ts`                                       | `RemoteLedger`                                                                                     | nothing                                                                                                                                                                                                                                                                       |
| `index.ts`                                        | the doc comment                                                                                    | one export line at the end                                                                                                                                                                                                                                                    |
| `LedgerTest.ts`                                   | new suites, `Subject` widened                                                                      | `admissions` and `admissionSpans` appended at the end, with their own `AdmissionSubject`; one new import statement from a new support file                                                                                                                                    |
| `MemoryLedger.test.ts`, `Package.test.ts`, README | appended lines, E1 amended, new sections                                                           | appended lines, a new E2 (E1 untouched), a new README section after "Stamps" and the step list                                                                                                                                                                                |

Once both land, a memory build gives one service under `Ledger` and `RemoteLedger`, so a far append runs the same list
(decision 0076 point 4). No law of this plan needs `RemoteLedger`; 2088's stub runs `admissions` through its own subject.

## One value traced: a bot's 100th and 101st comments

1. The app's ledger is the opening block's, with `wrap(AskerStamp)` around it (2084). The quota stream holds 99 charges.
2. The route appends `CommentPosted` to `bot/actions` under id `comment-100`. The stamp fills `asker` on the caller's side.
3. The memory ledger's `append` opens `ledger.append`; `check` passes steps 1 to 8 on the stamped entry; inside the
   modify, `place` finds no such id and no expected revision: `Fresh` at revision 100.
4. `Admissions.run` runs Identity, Permissions and Presence (each passes; Identity reads `metadata.identity`, which the
   ledger never does), then Quota: `tx.head("quota/bot")` is revision 99, so it appends `charge:comment-100` to
   `quota/bot` through the plain handle (steps 1 to 10, no admission) and answers `Result.void`.
5. `place(draft)` keeps the comment at revision 100, position after the charge. One modify: both kept, or neither.
6. The span says `answer placed`, revision 100, and no admission.
7. The route resends `comment-100` after a lost answer: step 9 answers the first `Placed`; no admission runs, no second
   charge.
8. `comment-101`: Quota sees revision 100 and answers `Result.fail("the bot used its 100 actions")`. The append fails as
   `AdmissionRefused { admission: "app/Quota", reason: "the bot used its 100 actions" }`, nothing is kept, and the span
   holds `error.type AdmissionRefused` and `kalfa.ledger.admission app/Quota`.
9. In a transaction that appends `comment-101` and then an audit line: the step's `tx.append` throws the refusal; the step
   catches it and appends the audit line anyway; that call throws, and the transaction fails with the refusal, keeping
   nothing.

## Generators

Every generator is an Effect `Arbitrary` in a new `kalfa/ledger/src/Admissions.test-support.ts` (2086 adds its own
support files the same way), reusing `Ledger.test-support.ts`'s bodies, slots, shapes, sizes, histories, steps and
secrets. Each law applies, to each drawn value, one value made for every class it names, so every class is reached in
every run. A class aimed at one guard passes every guard before it. The test admissions are made there with
`Context.Service<_, LedgerAdmission>`: `Pass` (lets in, records each `Incoming`), `Refuse` (refuses entries of drawn
types, with a drawn reason), `Charge` (appends a charge to `quota/<n>`, then passes or refuses past a drawn count),
`Reader` (refuses when `read`, `get` or `head` of a drawn stream shows a `Block` entry), `Scribbler`, `Broken` and
`Reentrant`. Each records its calls in a test service the law reads after the run.

- `admitted`: (a) 1 to 20 good appends over 1 to 4 streams, each entry passing steps 1 to 10, under a list of 0 to 4
  drawn admissions of `Pass`, `Refuse`, `Charge` and `Reader`, in a drawn order; (b) the empty list, and the twin of each
  run on a ledger built with no list.
- `orders`: (c) two `Charge` admissions, each charging then one refusing, run in both orders on the same history.
- `skipped`: (d) slice 2's resends (same, JSON-equal body, stale `expectedRevision`) and reused ids, under `Charge`;
  (e) a fresh id with a stale `expectedRevision`; (f) every class of slice 2's `shapes` and `sizes` (each bad part, a
  getter that throws, a Proxy, the limit and one byte over).
- `metadata`: (g) one entry sent with metadata left out, `{}`, random slots, a direct-shaped identity slot
  (`{ identity: { _tag: "direct", ... } }`), a stamped-shaped one, and through `wrap(Left)` with the `left` slot forged.
- `steps`: (h) 2083's `steps` with 1 to 5 `tx.append`s under the list of (a), refusing on the k-th; a step that catches
  the throw and returns; one that catches it and calls `read`, `head` and `append` again; one that throws after an
  admitted append with its charge; a `Reader` that must see the step's earlier appends.
- `broken`: (i) an `admit` that throws an `Error`, throws a `Refusal`, answers a `Promise`, an `Effect`, `undefined` or a
  plain object, keeps its handle and calls it after it returned, appends to the stream it admits, and calls the ledger
  through `Effect.runSync`; each on a plain append and on a step's second `tx.append`; (j) a list holding one tag twice.
- `scribbles`: (k) an admission that changes its `Incoming`'s body and metadata in place (`scribble` from the support),
  followed by a `Pass` that records what it saw.
- `spansOut`: (l) appends and transactions kept, refused by an admission, broken by one, and resent, under the list of
  (a), with the tracer held in memory.
- `secretFlows`: (y) a generated secret in a body and in a slot, on an append an admission refuses, one it lets in with a
  charge, and inside a transaction that fails by refusal; looked for as is, JSON-escaped, base64, base64url and
  `encodeURIComponent`, with slice 1's `needles` and `showsAny`.

No law waits on real time: the clock is `TestClock`.

## Laws

Run caps: every property law runs 100 to 300 runs, in memory, under `it.effect`, as a row says. The tests step reports
any law over 10 s and lowers its runs, never its classes. Laws in `LedgerTest.ts` run through `MemoryLedger.test.ts`'s
calls. Ids are `R`, new to the package (2086 uses G, N, W, S4, S5, T12).

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Kind (lint, type or test?) | Generator                                                                                              | Plant                                                                                                                                                                                                                                                                                                                  | Where                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| R1, the shapes: `Admit` is exactly `(entry: Incoming, tx: Transaction) => Result<void, string>`; `keyof Incoming` is exactly `stream \| id \| type \| body \| metadata`; `keyof LedgerAdmission` is `admit`; an `admit` answering an `Effect` or a `Promise` is no `LedgerAdmission`; `MemoryLedger.layer(s, [A, B])` is `Layer<Ledger, never, A \| B>` and `layer()` and `layer(s)` are `Layer<Ledger>`; `Transaction["append"]`'s error is still `BadEntry \| TooBig \| IdReused`                          | type                       | type                                                                                                   | type `admit`'s answer as `Result<void, Refusal>`: red; give `Incoming` a `revision`: red; type the layer's requirement as `never`: red; add `AdmissionRefused` to `tx.append`'s error: red                                                                                                                             | kalfa/ledger/src/LedgerAdmission.types.test.ts        |
| R2, a missing admission does not compile: a program on `layer(defaults, [Quota])` without Quota's layer is no `Effect<_, _, never>` (`@ts-expect-error` on `Effect.runSync`), and with it it is                                                                                                                                                                                                                                                                                                              | type                       | type                                                                                                   | type `hold`'s requirement as `never`: red                                                                                                                                                                                                                                                                              | kalfa/ledger/src/LedgerAdmission.types.test.ts        |
| R3, every admission must pass, in order: over (a), each append is kept exactly when every admission lets it in; a refused one fails as `AdmissionRefused` with the first refusing admission's key and reason in list order, and no later admission was called; each admission called saw an `Incoming` equal to what was kept (or would have been); the empty list of (b) answers and keeps exactly what the twin with no list does. 300 runs                                                                | test                       | Effect Arbitrary: admitted                                                                             | run every admission and answer the last refusal: (a) red; run the list reversed: (a) red; skip step 11 when the list has one admission: (a) red; hand `admit` the caller's entry, not the checked one: (a) red                                                                                                         | kalfa/ledger/src/LedgerTest.ts                        |
| R4, a refusal undoes everything, and a charge commits with its entry: for (c), both orders keep nothing and leave the log as it was, and only the reason differs; over (a), an admitted append keeps its entry and every charge of its admissions, the charges at the positions just before the entry; a later plain append takes the position it would have had if the refused append had never run. 300 runs                                                                                               | test                       | Effect Arbitrary: orders, admitted                                                                     | keep the draft of the admissions before the refusal: (c) red; place the entry before the charges: (a) red; keep the charges and drop the entry on refusal: (c) red                                                                                                                                                     | kalfa/ledger/src/LedgerTest.ts                        |
| R5, an admission's append runs no admission: over (a), each admission is called once per append that reaches step 11, never for a charge, also when another admission would refuse the charge's stream                                                                                                                                                                                                                                                                                                       | test                       | Effect Arbitrary: admitted                                                                             | route the admissions' handle's `append` through `enter`: (a) red, the counts grow                                                                                                                                                                                                                                      | kalfa/ledger/src/LedgerTest.ts                        |
| R6, the id and the checks come first: for (d), (e) and (f), the append answers what the twin with no list answers (the first `Placed`, `IdReused`, `RevisionConflict`, `BadEntry` naming its part, `TooBig` with its counts), no admission is called, and no charge is kept. 300 runs                                                                                                                                                                                                                        | test                       | Effect Arbitrary: skipped                                                                              | run step 11 before `decide`: (d) red, a resend is charged; run it before the expected revision: (e) red; run it before `check`: (f) red, a getter entry reaches `admit`                                                                                                                                                | kalfa/ledger/src/LedgerTest.ts                        |
| R7, every admission runs on every entry, and reads its slots as kept: for (g), every class is admitted by the same calls, the direct-shaped one included, and each `Incoming`'s metadata is what the entry is kept with, so through `wrap(Left)` the `left` slot is the stamp's and never the forgery                                                                                                                                                                                                        | test                       | Effect Arbitrary: metadata                                                                             | skip step 11 when `metadata.identity._tag` is `"direct"`: (g) red; hand `admit` metadata `{}`: (g) red                                                                                                                                                                                                                 | kalfa/ledger/src/LedgerTest.ts                        |
| R8, inside a step: for (h), an admission's refusal fails the transaction with that `AdmissionRefused` and keeps nothing (the step's earlier appends and every charge), also when the step caught it and returned; every handle call after the refusal throws an `Error`; no `tx.append` `Result` holds `AdmissionRefused`; an admitted `tx.append` keeps its charges with the step's appends; a step that throws after one keeps neither; a `Reader` inside a step sees the step's earlier appends. 300 runs | test                       | Effect Arbitrary: steps                                                                                | answer the refusal as `tx.append`'s `Result`: (h) red; keep the draft when the step caught the refusal and returned: (h) red; run a step's admissions on the state from before the step: (h) red, the `Reader` misses                                                                                                  | kalfa/ledger/src/LedgerTest.ts                        |
| R9, the admission's handle: over (a) and (h), an admission's `read`, `get` and `head` see the log without the entry it admits and with the earlier admissions' charges of this append; it gets its own handle, and a call after its `admit` returned throws an `Error` naming the call                                                                                                                                                                                                                       | test                       | Effect Arbitrary: admitted, steps                                                                      | put the entry in the draft before step 11: (a) red, `get` of its own id is some; give every admission the first admission's handle over the state before any charge: (a) red                                                                                                                                           | kalfa/ledger/src/LedgerTest.ts                        |
| R10, a broken admission fails loudly and keeps nothing: each case of (i) dies with a defect that names the admission's key, on a plain append and inside a step (the transaction dies too, also when the step catches), and keeps nothing; a thrown `Refusal` dies too, since an admission refuses by its answer; (j) dies when the layer is built, naming the key. 200 runs                                                                                                                                 | test                       | Effect Arbitrary: broken                                                                               | catch a throw and treat it as a pass: (i) red; treat any truthy answer as a pass: (i) red; drop the stream guard: (i) red, the entry is kept after the admission's own entry; drop the duplicate check: (j) red; leave the plain append's admissions outside `gate.during`: (i) red, the inner append is kept and lost | kalfa/ledger/src/LedgerTest.ts                        |
| R11, an admission cannot change what is kept or what the next sees: for (k), the kept entry and the next admission's `Incoming` are as sent, whatever the scribbler did                                                                                                                                                                                                                                                                                                                                      | test                       | Effect Arbitrary: scribbles                                                                            | hand every admission one parsed `Incoming`: (k) red; keep the entry from the `Incoming`: (k) red                                                                                                                                                                                                                       | kalfa/ledger/src/LedgerTest.ts                        |
| R12, spans: for (l), a refused append ends exactly one `ledger.append` span, failed, with `error.type` `AdmissionRefused` and `kalfa.ledger.admission` the key and no answer, revision or position; a refused transaction's one `ledger.transaction` span has the same two; a broken one has `_OTHER`; a kept or resent call has no `kalfa.ledger.admission`; no admission and no charge makes a span; a transaction's `messaging.batch.message_count` counts its charges. 300 runs                          | test                       | Effect Arbitrary: spansOut                                                                             | wrap each `admit` in `Effect.withSpan`: (l) red; set the admission's key on every append span: (l) red; leave the charges out of the batch count: (l) red                                                                                                                                                              | kalfa/ledger/src/LedgerTest.ts (`admissionSpans`)     |
| R13, [secrets] no body or metadata: for every flow of (y), no span name, attribute, event, log line at any level, or text of the refusal (`Cause.pretty`, `String`, `JSON.stringify`, `Inspectable.format`, every text reachable from its own properties) holds the secret in any form. 300 runs                                                                                                                                                                                                             | test                       | Effect Arbitrary: secretFlows                                                                          | put the refused entry's type and body in `reason` from the ledger's side: (y) red; `Effect.logDebug` the `Incoming`: (y) red; annotate the span with the reason: (y) red when the test's reason quotes the body                                                                                                        | kalfa/ledger/src/LedgerTest.ts (`admissionSpans`)     |
| M1 (amended), the memory ledger passes `admissions` and `admissionSpans`                                                                                                                                                                                                                                                                                                                                                                                                                                     | test                       | scenario: one call of each on the memory ledger; the suites carry the generated laws                   | make the memory ledger ignore its list: red through this call (R3)                                                                                                                                                                                                                                                     | kalfa/ledger/src/MemoryLedger.test.ts                 |
| M3, one admission that lets everything in changes nothing: the memory ledger built with `[Pass]` passes `suite` and `transactions` whole, at 100 runs                                                                                                                                                                                                                                                                                                                                                        | test                       | scenario: two calls on the memory ledger with a passing admission; the suites carry the generated laws | place the entry twice when the list is not empty: red through A1; read the clock again for the second `place`: red through C1                                                                                                                                                                                          | kalfa/ledger/src/MemoryLedger.test.ts                 |
| E2, the root: `Root.LedgerAdmission` is the very module `LedgerAdmission.ts` makes                                                                                                                                                                                                                                                                                                                                                                                                                           | test                       | scenario: the root entry point at head; no generated input says what a module re-exports               | export a copy of the module's types under another name and leave the module out: red                                                                                                                                                                                                                                   | kalfa/ledger/src/Package.test.ts                      |
| `lint:boundaries` and P1 (unchanged), the core imports no kalfa package                                                                                                                                                                                                                                                                                                                                                                                                                                      | lint and test              | lint: `boundary-rules.json` covers every file of kalfa/ledger                                          | import a package's admission into the core: red (B19 or P1)                                                                                                                                                                                                                                                            | boundary-rules.json, kalfa/ledger/src/Package.test.ts |

Why R3 to R11 are tests: each is about what the ledger answers and keeps, which no lint or type can see. R1 and R2 are
types because a wrong signature is a compile error and needs no run. No law needs the real machine; 2087 and 2088 run
`admissions` and `admissionSpans` on their own providers through an `AdmissionSubject`:

```ts
// kalfa/ledger/src/LedgerTest.ts, appended. A sketch.
export interface AdmissionSubject<E> {
  readonly ledger: <const A extends ReadonlyArray<AnyAdmission>>(
    settings: Setting,
    admissions: A,
  ) => Layer.Layer<Ledger, E, A[number]["Identifier"]>;
}
LedgerTest.admissions(
  "memory",
  { ledger: (settings, admissions) => MemoryLedger.layer(settings, admissions) },
  { runs: 300, timeout: 60_000 },
);
```

### Each acceptance criterion and its law

| Ticket's criterion                                                                                    | Laws        |
| ----------------------------------------------------------------------------------------------------- | ----------- |
| the layer takes a list, run in the app's order; an empty list admits everything                       | R1, R3, M3  |
| `admit(entry, tx)` is synchronous, inside the append's transaction, with the step's `Transaction`     | R1, R9, R10 |
| every admission must pass; the first refusal stops; `AdmissionRefused` with name and reason           | R3          |
| a refusal undoes the whole transaction, a charge included; order changes only the reason              | R4          |
| an admission's append runs no admissions                                                              | R5          |
| a charge commits with the entry; a failed transaction keeps neither                                   | R4, R8      |
| the id is checked first; resend and `IdReused` run no admission                                       | R6          |
| every admission on every entry; the ledger reads no slot                                              | R7          |
| inside a step: the transaction fails with `AdmissionRefused`; `tx.append` carries three refusals only | R1, R8      |
| the `ledger.append` span names the tag and the admission                                              | R12         |
| the laws are in `/test`, and the memory ledger passes them                                            | M1          |

## Is this a setting?

- The list of admissions: no. It is Layers the app composes in code; leaving one out must fail to compile (R2), and a
  setting cannot name a Layer.
- The order: no, the list's order, in code (0078: the app's order).
- A quota's number: yes, but the app's, read through its own settings into its admission's layer. Not built here.
- The suites' runs and timeout: yes, already, as `SuiteOptions`.

## What fact is lost if it is not recorded now

- **Which admission refused.** Kept, in the refusal and on the span. A refusal keeps no entry, so the span is the only
  wide record of it; the reason stays out of the span (see Spans), so a package that wants refusals counted by reason
  logs or records them in its own stream.
- **A charge.** It is an entry, kept with what it charged for, so a quota's history rebuilds from the log.
- Nothing else: an admission keeps no fact of its own beyond what it appends.

## Files

| File                                           | Owner | Product lines expected | Change                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| kalfa/ledger/src/LedgerAdmission.ts            | build | 25                     | new: `Incoming`, `Admit`, `LedgerAdmission`, `AnyAdmission`, with their docs                                                                                                                                                                                                                                             |
| kalfa/ledger/src/internal/admissions.ts        | build | 70                     | new: `Held`, `hold`, `incoming`, `Broke`, `run`, the guarded handle (closes after `admit`, refuses the admitted stream)                                                                                                                                                                                                  |
| kalfa/ledger/src/MemoryLedger.ts               | build | 50                     | `handle` taken out of `run`; `enter`; the layer's second parameter and `hold`; the plain append under `gate.during`; the refusal's span lines; the step's `tx.append` through `enter`, the refused and broken marks                                                                                                      |
| kalfa/ledger/src/internal/spans.ts             | build | 1                      | `admission: "kalfa.ledger.admission"`, after `answer`                                                                                                                                                                                                                                                                    |
| kalfa/ledger/src/Errors.ts                     | build | 1                      | `AdmissionRefused`'s doc: "raised by an admission inside the append; `admission` is its tag's key"                                                                                                                                                                                                                       |
| kalfa/ledger/src/index.ts                      | build | 1                      | `export * as LedgerAdmission from "./LedgerAdmission.ts"`                                                                                                                                                                                                                                                                |
| kalfa/ledger/README.md                         | build | docs                   | a section "Admissions" after "Stamps" (the tag, its layer, the list, the order, the handle, the refusal, a step that catches, broken admissions, spans); steps 11 and 12 in "One append, step by step"; the memory ledger's `layer(settings, admissions)`; the `/test` paragraph names `admissions` and `admissionSpans` |
| kalfa/ledger/GLOSSARY.md                       | build | docs                   | the new name below                                                                                                                                                                                                                                                                                                       |
| kalfa/ledger/src/LedgerTest.ts                 | tests | tests                  | `AdmissionSubject`, `admissions` (R3 to R11), `admissionSpans` (R12, R13), appended                                                                                                                                                                                                                                      |
| kalfa/ledger/src/Admissions.test-support.ts    | tests | tests                  | new: the generators and the test admissions                                                                                                                                                                                                                                                                              |
| kalfa/ledger/src/LedgerAdmission.types.test.ts | tests | tests                  | new: R1, R2                                                                                                                                                                                                                                                                                                              |
| kalfa/ledger/src/MemoryLedger.test.ts          | tests | tests                  | M1 amended, M3                                                                                                                                                                                                                                                                                                           |
| kalfa/ledger/src/Package.test.ts               | tests | tests                  | E2                                                                                                                                                                                                                                                                                                                       |
| kalfa/ledger/package.json                      | none  | 0                      | no change: the root carries the module, no new dependency                                                                                                                                                                                                                                                                |
| boundary-rules.json                            | none  | 0                      | no change                                                                                                                                                                                                                                                                                                                |

Not touched: `Ledger.ts`, `Entry.ts`, `LedgerMiddleware.ts`, `internal/checks.ts`, `Settings.ts`.

## Existing tools

- The tag and its layer: `Context.Service`, `Layer.succeed`, `Layer.effect` (Effect, used as they are).
- Reading a list of services at build: `Effect.context` and `Context.getUnsafe`, as `LedgerMiddleware.wrap` does, and
  its duplicate check, followed.
- The answer: `Result` (`Result.void`, `Result.fail`, `Result.isResult`, `Result.try`).
- The handle: 2083's `Transaction` and the memory ledger's own handle, taken out of `run`, not written again.
- The one modify, the gate and the draft: the memory ledger's, reused.
- Searched npm and the installed packages for an Effect admission or write-policy layer for an event log: none fits.

## Calls taken

- One pull request (90%): about 150 product lines, and an admission is only useful with its laws.
- Admissions after steps 9 and 10, before the keep (90%); the list as the layer's second parameter (90%); the tag's key
  as the name (90%); the empty list skips step 11 (90%).
- `reason` stays text (85%), closing 2433; no tag maker (85%); `admit` answers a `Result` and any throw is a defect
  (85%); the reason stays out of spans (85%); each admission gets its own `Incoming` and its own handle (85%).
- The shared runner in `internal/admissions.ts` and the draft left to each provider (85%).
- Two suites, `admissions` and `admissionSpans`, beside `suite` and `spans` (80%).
- D1, D2, D3 at the top: 75% to 78%.

## Validation

- The tests step runs its changed files by path, then `pnpm format` and `pnpm lint`.
- The build runs the same narrow files, `pnpm format` and `pnpm lint`. The lead runs the affected tests, `pnpm check`
  and `pnpm typecheck` once at the end; CI runs the rest.

## Size

1. Admissions, with their laws: about 150 product lines (`internal/admissions.ts` 70, `MemoryLedger.ts` 50,
   `LedgerAdmission.ts` 25, three one-line edits), plus the README, the glossary, `LedgerTest.ts`, the new test support
   and the type test.

About 4 agent hours, 70% sure. The doubt is R8's step classes (a step that catches) and M3's two suites at double
length. Budget basis, at the list prices of the Opus model the pipeline runs, priced from 2084's run: about $14 for the
tests step, $10 for the build, $7 for the review, and one likely send-back at about $10.

Estimate: 4 steps, $41

## New names

- `LedgerAdmission` (the module and the tag's service type): 1764's and the ticket's code name.
- `Incoming` (the type): new, for the glossary below.
- `Admit`, `AnyAdmission`: code names after `admit` and 2084's `AnyService`.
- `admissions`, `admissionSpans`, `AdmissionSubject` (`LedgerTest.ts`): the suites and their subject.
- `hold`, `incoming`, `run`, `Broke`, `handle`, `enter`: internal code names.

For `kalfa/ledger/GLOSSARY.md`, under New names:

**Incoming entry**:
An entry on its way in: the stream, id, type, body and metadata it will be kept with, before the Ledger gives it a
place. It is what an admission is asked about.
_Avoid_: Candidate (Delivery's word), draft, pending entry, proposal

## Records

- `kalfa/ledger/README.md` records admissions and the new steps 11 and 12.
- No decision record: the shape is decision 0078 and 1764's line, and the rest picks how the code does what they say.
  D1 is the one place that reads 0078's sketch (`Entry`) narrower; if review takes D1, the README says why, with a
  pointer to this plan.
- The lead closes https://github.com/kamp-us/tea-fabrika/issues/2433 with the `reason` call once this lands.

## What this cannot tell us

- Nothing here was built or type-checked. The default for a generic `admissions` parameter may need an overload; the
  build picks the spelling.
- Whether a read of 10,000 relationships inside every admission is fast enough: Permissions' build measures it (0078).
  The memory ledger parses an `Incoming` once per admission, which a 2 MB body makes slow; no admission so far reads a
  large body.
- How a savepoint per append behaves in 2087's SQLite and inside 2088's `transactionSync`: their plans say.
- Whether a step that catches a refusal and wants to go on is ever needed (D3).

## Open questions

None for the owner. Every call picks how the code does what decision 0078, 1764's line and the ticket already say.
D1 is the one to read closely: it gives an admission the entry without the place 0078's sketch types it with.

## Findings

- **2087 will need the step's checks shared too.** The memory ledger's `run` holds the checks every provider's
  transaction needs (a step answers no `Promise` or `Effect`, `isPlainAnswer`, the late-call guard, the gate). They live
  in `MemoryLedger.ts`, not in `internal/`, so 2087 would write them again. Proof: `isPlainAnswer`, `Gate` and `run` are
  module-private in `kalfa/ledger/src/MemoryLedger.ts`. This plan moves only the handle it needs inside the same file;
  2087's plan should move the rest to `internal/`.
- **The stamp-and-admission order is only safe on the caller's side.** Admissions read the stamped slots (R7) because
  `wrap` runs before the call leaves. A far append through 2088's stub must keep `wrap` on the caller's side, or Identity's
  admission reads the writer's own slot. 2084's D2 says the same; 2088's plan should name it as a law.
