# Plan: keep the store with a kept public key

Ticket https://github.com/kamp-us/tea-fabrika/issues/2842. Today's tooling, `kalfa/secrets` only. Every path below was read on
`origin/main` at `68370a9`, after https://github.com/kamp-us/tea-fabrika/pull/2775 (ticket 2107, the ledger slots) and
https://github.com/kamp-us/tea-fabrika/pull/2807 (ticket 2101, generate and rotate) merged. Their plans:
`.kalfa/quests/secrets-ledger-PLAN.md` and `.kalfa/quests/secrets-generate-PLAN.md`.

```ts
// The whole change. Sketch.
readonly keep: (
  name: typeof Name.SecretName.Type,
  store: typeof Name.StoreId.Type, // new: the store the key came from
  key: typeof PublicKey.Type,
) => Effect.Effect<void, Errors.SlotFailure | Errors.SlotRefusal>;

// LedgerSlots.ts, the keeping slots: the store is required, so a kept key can never lack one.
Key: { readonly name: SecretName; readonly key: PublicKey; readonly store: typeof Name.StoreId.Type };
```

## The answer

- **One slice, one pull request.** `PublicKeys.keep` takes the store as its second argument. The three callers in
  `src/internal/use.ts` pass the `store` they already hold. The keeping slots save it on the kept key at keep time, and the
  code that copied it in from a later `Signed` goes away. About 10 product lines changed, net a few lines fewer. About 120
  test lines: one new law, one type law, and fakes that take the new argument. About 1.5 agent hours.
- **No owner step.** Everything runs on the memory ledger, the memory store and the `drawn` fake store. No real key is made,
  held, printed or written.
- **L5, L6, L14 and L9 stay as they are.** No ledger entry changes shape: the store is not written into the `PublicKey` entry.
  The `Rotated` entry already carries it.
- **Calls, not questions:** the store goes second, not last (70%); the store is required, never optional (90%); the
  `PublicKey` ledger entry stays without a store (85%). Reasons below.

## The gap, as built

`src/LedgerSlots.ts`, the keeping slots (`keeping`, lines 290 to 404). Before `connect`, `keep` pushes
`Kept.Key({ name, key, store: undefined })` (line 344). The store is filled in only when a later `Signed` of that name and
version is recorded (lines 312 to 327). At `connect`, `sendKey` (lines 240 to 259) sends `Rotated` only when
`older && store !== undefined`.

`sign` in `src/internal/use.ts` keeps inside `kept.once` (line 179) and records `Signed` after it (line 184). A sign
interrupted between those two lines (Ctrl-C during a command's sign-in) leaves the key kept with no store. If that is the
only sign of the version before `connect`, the key goes to the ledger with no `Rotated`. The ledger then holds a new key with
no record that the name rotated, which breaks the rule L5 guards for the strict slots: one `Rotated` for each new version.

Only `sign` can keep before `connect`. `generate` and `rotate` record `Generated` or `Rotated` first, and the keeping recorder
fails both `Unreachable`, so they never reach `keep` (README, "The keeping slots").

## How others do it

- **A message carries what its reader needs, when it is made.** The transactional outbox pattern writes each outgoing message
  whole, in the same step as the change it reports, and the relay sends it as is
  (https://microservices.io/patterns/data/transactional-outbox.html). The keeping slots are an outbox: what they hold until
  `connect` should be complete when it is held, not patched by a second write that may never come.
- **Erlang/OTP: a message is a value.** A process sends everything the receiver needs in the message; it does not send half
  and hope a later message fills in the rest (Erlang reference manual, "Processes", message passing). Same rule here.
- **Make invalid states unrepresentable.** Once the store comes in with the key, `store: ... | undefined` on `Kept.Key` has no
  reason to exist. Dropping the `undefined` makes the gap a compile error, not a comment.

## The shape

### `src/PublicKeys.ts`

```ts
/**
 * Keeps a version's public key, and the store it came from. Keeping a version that is kept again changes nothing. A slot
 * that sends the key later names that store in the `Rotated` it sends before it.
 */
readonly keep: (
  name: typeof Name.SecretName.Type,
  store: typeof Name.StoreId.Type,
  key: typeof PublicKey.Type,
) => Effect.Effect<void, Errors.SlotFailure | Errors.SlotRefusal>;
```

Call: store second (70%). It reads like the facts, `{ name, store, version }`, and it moves `key` to a new place, so the
compiler flags every implementer and every caller, fakes included. Store last would let a fake written as `(name, key) =>`
compile and silently drop it. The cost: every fake changes, about 6 lines.

### `src/internal/use.ts`

- line 179, `sign`: `world.publicKeys.keep(name, store, publicKey)`.
- line 289, `generate`: `world.publicKeys.keep(name, store, made)`.
- line 335, `rotate`: `world.publicKeys.keep(name, store, made)`.

`store` is the one `about(key, routed)` gives, the same value each `Recorder` fact in that use names.

### `src/LedgerSlots.ts`

- `strict` (line 187): `keep: (name, _store, key) => append(keyEntry(name, key))`. The strict slot does not need the store:
  its caller records `Rotated` itself, before the keep.
- `Kept.Key.store` (line 215): `typeof Name.StoreId.Type`, no `| undefined`.
- `keeping`'s `recorder.record` (lines 312 to 327): a `Signed` only appends `Kept.Use({ pending })`. The map that copied the
  store into a matching `Kept.Key` is deleted.
- `keeping`'s `publicKeys.keep` (line 344): `Kept.Key({ name, key, store })`; the connected branch passes the store on.
- `sendKey` (lines 240 to 259): takes `store: typeof Name.StoreId.Type` and sends `Rotated` when `older`. The `older` check
  (`before.length > 0 && !before.some(...)`) stays exactly as it is.
- Doc comments: the `Kept` comment (lines 208 to 212) says the store comes with the key at keep time; the `sendKey` comment
  (lines 234 to 239) drops the sentence that states the gap. That is the ticket's third box.

### `src/MemoryStore.ts`

`publicKeys` (line 265): `keep: (name, _store, key) =>`. It keeps no store: `read` gives back only `PublicKey`s.

### `kalfa/secrets/README.md`

Line 276: "naming the store of the key's `Signed`" becomes "naming the store the key was kept from". Line 131, "A kept public
key": add that it is kept with the store it came from, and that only the keeping slots use it.

### Not changed

- `PublicKey` (the schema) and the ledger's `PublicKey` entry body (`KeyBody`). Call (85%): the store of every version
  already sits on its `Signed` and its `Rotated`, so no fact is lost, and changing the body would change L1, L10 and L14's
  exact-body checks. The first version of a name has no `Rotated`, but its `Signed` names the store.
- `internal/kept.ts`, `Secrets.ts`, `CloudflareStore.ts`, `StoreTest.ts`: none of them call `keep`.

## Every caller and implementer of `keep`

Found with `rg -n "keep: \(|\.keep\(" kalfa/secrets/src` and `rg -n "PublicKeys\.of|PublicKeys\.PublicKeys," --glob
'!**/node_modules/**'`. No package outside `kalfa/secrets` implements or calls `PublicKeys`.

| File                           | Line                                   | Kind                       | Change                                               |
| ------------------------------ | -------------------------------------- | -------------------------- | ---------------------------------------------------- |
| `src/internal/use.ts`          | 179, 289, 335                          | caller                     | pass `store`                                         |
| `src/LedgerSlots.ts`           | 187 (`strict`), 335 to 350 (`keeping`) | implementer                | take `store`                                         |
| `src/MemoryStore.ts`           | 265                                    | implementer                | take and ignore `store`                              |
| `src/Sign.test-support.ts`     | 259                                    | fake                       | `(name, _store, key)`                                |
| `src/Generate.test-support.ts` | 136                                    | fake                       | `(name, _store, key)`                                |
| `src/SignRace.test.ts`         | 78                                     | fake                       | `(name, _store, key)`                                |
| `src/GenerateRace.test.ts`     | 70 to 76                               | fake wrapping `inner.keep` | take and pass `store`                                |
| `src/MemoryStore.test.ts`      | 334, 353                               | caller                     | pass `MemoryStore.store.id` (or `"memory"`, decoded) |
| `src/LedgerKeeping.test.ts`    | 107                                    | `keep: inner.keep`         | none: it passes the function through                 |

`Sign.test.ts` itself has no call to `keep` (its `"keep"` strings are log entries the fake writes), so it does not change.
That matters: it sits at its lint cap (below).

## One value, traced

A command's sign-in after a person put a new key. Name `app/key`, store `memory`. The ledger holds `PublicKey 1`.

1. The keeping process signs. The store answers version `2`. `kept.once` runs: `read` gives `[]` (the keeping slots answer from
   memory, empty in a new process), so no `Rotated` is recorded, and `keep(app/key, memory, key2)` runs.
2. The keeping slots push `Kept.Key({ name: app/key, key: key2, store: memory })`.
3. The fiber is interrupted before `record(Signed)`. No `Kept.Use` is pushed.
4. `connect(ledger)`: `sendKey(ledger, app/key, key2, memory)` reads `[PublicKey 1]`. Older keys are kept and `2` is not, so it
   appends `Rotated { name: app/key, store: memory, version: 2 }`, then `PublicKey 2`.
5. The keys stream reads `PublicKey 1`, `Rotated 2`, `PublicKey 2`. On main, step 4 skips `Rotated`: the stream reads
   `PublicKey 1`, `PublicKey 2`.

## Laws

Both new laws are numbered after the last one in the package, L14 (`src/LedgerGenerated.test.ts`).

| Law               | Kind                   | File                            | What it says                                                                                                                                                                                                                                                 | Inputs                                                                     | Plant that turns it red                                                                                                                                                                                                                                                                                                        |
| ----------------- | ---------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| L15 keeping store | test, `it.effect.prop` | `src/LedgerKeeping.test.ts`     | A sign held after its keep and interrupted before its `Signed`, then a late `connect`, sends one `Rotated` naming the store the key came from, then the key; a name with no older key gets the key and no `Rotated`; the interrupted sign leaves no `Signed` | generated: `names` (`nameTexture`) and `seed` (`marker`), 100 runs, `SEED` | (m) keep the key with no store and fill it only from a later `Signed`, as main does: no `Rotated` for either name. (d) every kept key names the first kept key's store, or `"memory"`: (d)'s `Rotated` names the wrong store. (f) send `Rotated` whenever a store is known, dropping `before.length > 0`: (f) gets a `Rotated` |
| L16 keep's type   | type                   | `src/LedgerSlots.types.test.ts` | `Parameters<PublicKeys.PublicKeys["Service"]["keep"]>` is exactly `[SecretName, StoreId, PublicKey]`                                                                                                                                                         | none: a type has no inputs                                                 | make `store` optional (`store?:`), or put it last                                                                                                                                                                                                                                                                              |
| L5, L6, L9, L14   | test                   | as today                        | unchanged                                                                                                                                                                                                                                                    | as today                                                                   | as today; L9's (k7) still guards the sign that is not interrupted                                                                                                                                                                                                                                                              |

### L15, how it runs

One law, one `it.effect.prop`, about 90 lines, after L9. Each run:

1. **Strict phase.** On a fresh memory ledger, one `Secrets` build with two stores, `MemoryStore.store` and a
   `drawnVersions()` store, and two declared keys: `m` routed to `memory` item `key`, `d` routed to `drawn` item `key`. Both
   sign once through `SecretsLedger.layer`. The ledger now holds `PublicKey 1` for each.
2. **Rotate.** `contents.putKey("key", keyRing(seed).key(2))` and `drawn.set("2")`.
3. **Keeping phase.** Provide `SecretsLedger.keeping` once, take its `Recorder` and `PublicKeys`, and hand them (like
   `sharingOn`, line 84) to a second build with the same two stores and a third declared key `f`, routed to `memory` item
   `key`, never signed before. Wrap `keep` so that, for a held name, it runs the inner keep, then signals a `Deferred` and waits
   forever. For each of `m`, `d`, `f` in turn: `Effect.forkChild` its sign, await the signal, `Fiber.interrupt` the fiber.
   Check each exit is interrupted only. This is a real outside interrupt, as Ctrl-C is, at the exact point between keep and
   record. The pattern is `SignRace.test.ts` (lines 311 to 366) and `GenerateRace.test.ts` (lines 55 to 76).
4. **Late connect.** `connect(inner)`.
5. **Check.** For `m`: keys life `["PublicKey 1", "Rotated 2", "PublicKey 2"]`, `Rotated`'s body exactly
   `{ _tag: "Rotated", name, store: "memory", version: "2" }`. For `d`: the same with `store: "drawn"`. For `f`: keys life
   is its key alone, no `Rotated`. Each name's uses stream holds only the `Signed`s of the strict phase (`f`: none).

Why only names and seed are drawn: the class that matters is an interleaving (interrupted between keep and record), placed by
hand; the name texture reaches the stream names and ids, and two stores in one run is what makes "the right store" a real
check. A third store adds no class: any wrong rule that picks a store by position is already red with two.

## Generators

- (m) A name on the `memory` store with an older key on the ledger, its first sign of a new version interrupted between keep
  and record, and no other sign of that version before `connect`. Reaches the `store` check in `sendKey`.
- (d) The same on the `drawn` store, in the same keeping process. Passes every check (m) passes, and reaches the check that
  the store named is this key's own.
- (f) A name with no older key on the ledger, its sign interrupted the same way. Reaches the `older` check.

## Files

| File                                                                                                                  | Change                                                                                               | Product lines expected          |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------- |
| `kalfa/secrets/src/PublicKeys.ts`                                                                                     | `keep` takes `store`; doc                                                                            | 3                               |
| `kalfa/secrets/src/internal/use.ts`                                                                                   | three callers pass `store`                                                                           | 3                               |
| `kalfa/secrets/src/LedgerSlots.ts`                                                                                    | `Kept.Key.store` required; `keep` saves it; `Signed` no longer patches; `sendKey` gate; two comments | about 15 changed, net about -10 |
| `kalfa/secrets/src/MemoryStore.ts`                                                                                    | `keep` takes `_store`                                                                                | 1                               |
| `kalfa/secrets/README.md`                                                                                             | lines 131 and 276                                                                                    | 0 (prose)                       |
| `kalfa/secrets/src/LedgerKeeping.test.ts`                                                                             | L15 and its helpers; 377 lines today, about 470 after                                                | 0                               |
| `kalfa/secrets/src/LedgerSlots.types.test.ts`                                                                         | L16                                                                                                  | 0                               |
| `Sign.test-support.ts`, `Generate.test-support.ts`, `SignRace.test.ts`, `GenerateRace.test.ts`, `MemoryStore.test.ts` | the new argument                                                                                     | 0                               |

**Line cap.** `.oxlintrc.json` sets `max-lines` to 1,000 and gives `kalfa/secrets/src/Sign.test.ts` its own cap of exactly
1,101, its size today: it may shrink, never grow. Oxlint's `max-lines` counts every line, blank and comment lines too, the same
as `wc -l`. This plan adds nothing to `Sign.test.ts`. The new law goes in `LedgerKeeping.test.ts`, far under the cap.

## Size

1. One slice, one pull request: the laws first (L15 red on main for (m) and (d), L16 red), then the change, then the
   README. About 10 product lines, about 120 test lines, about 1.5 agent hours. Checks: `pnpm format`, `pnpm lint`,
   `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/secrets`.

## Glossary

No new word. "Kept public key" and "the keeping slots" keep their meanings; the README line 131 gains that a kept key comes
with its store.

## What this cannot tell us

- No law sees the store `generate` and `rotate` pass to `keep`. No slot reads it on those paths: the strict slot ignores it,
  and the keeping slots refuse those uses before the keep. A wrong store there is harmless today and caught by nothing. A
  check in a fake would mean changing `Sign.test.ts`'s expected logs, which sits at its line cap.
- L15 interrupts at one point. A sign interrupted inside `keep` itself, before the key is pushed, keeps nothing, and the next
  sign keeps it: that is L9 and K9 ground, not new here.

## Findings

- `Kept` names two different things in one package: the interface in `src/internal/kept.ts` (versions this process has kept)
  and the tagged enum in `src/LedgerSlots.ts` line 213 (what the keeping slots hold to send). Not wrong, but a reader of either
  file meets the other's name in search. Not fixed here.

## Open questions

None for the owner. The three calls above are code-shape calls inside what the ticket already says.
