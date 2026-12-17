# Plan: two signs at once of a new version record one `Rotated`

Ticket https://github.com/kamp-us/tea-fabrika/issues/2474. Today's tooling, `kalfa/secrets` only. Every path below was read on
`origin/main` at `34a9764`.

```ts
// The whole idea. Sketch.
// Today, kalfa/secrets/src/internal/use.ts:146-162: a read, a yield, a write. Two fibers both pass the check.
const kept = world.seen.get(name) ?? new Set<string>();
if (!kept.has(version)) {
  const before = yield * world.publicKeys.read(name); // fiber A parks here, fiber B gets here too
  // ...both record Rotated 2, both keep 2
  world.seen.set(name, kept.add(version));
}

// After: the check, the read, the record, the keep and the mark are one step for each name.
yield * world.kept.once(name, version, firstSign); // B waits for A, then sees version 2 kept and skips
```

## The answer

- **Fix it inside `kalfa/secrets`, with a lock for each name.** Ticket 2107 (the ledger and its id dedupe) is still open, so this
  pull request does not lean on it. The ticket's own lean (settle it in 2107) is set aside, as the brief says.
- **The lock and the state are one thing:** a `SynchronizedRef` (Effect's Ref that runs an effectful update one at a time) of the
  versions kept, one for each name. Nothing else can touch the set, so the race cannot be written again.
- **A new internal module, `internal/kept.ts`,** holds it, with one call, `once(name, version, first)`. `use.ts` stops holding a raw
  `Map<string, Set<string>>`.
- **One new law file, `SignRace.test.ts`,** with law K9 over six classes of racing signs. No edit to law X13's file
  (`kalfa/secrets/src/SignLeak.test.ts`) or to any existing law.
- **Size:** about 40 product lines, about 250 test lines, one slice, about 2 agent hours.

## Doubts first

Nothing is under 80%. What an in-process lock cannot do is under "What this cannot tell us": two processes that first sign the same
new version at once still record two `Rotated`. Only the ledger's id dedupe (ticket 2107) closes that.

## What I read

- `kalfa/secrets/src/internal/use.ts:16-24` (`World`, its `seen` map), `:113-167` (`sign`), `:192-224` (`publicKeys`, which only reads).
- `kalfa/secrets/src/Secrets.ts:76-91`: `seen` is made once per `Secrets.layer` build, so it is per process.
- `kalfa/secrets/src/PublicKeys.ts:31-44`: `keep` of a kept version "changes nothing", so a double keep is harmless but a double
  `Rotated` is not.
- `kalfa/secrets/src/Recorder.ts:79-95`: `Rotated` holds a name, a store and a version.
- `kalfa/secrets/src/Sign.test.ts`: K2 (`:156-327`) pins the order of one sign's calls, K2b and K2c (`:333-530`) pin restarts. All
  run one sign at a time on synchronous slots, which is why no law sees the race (the ticket says so too).
- `kalfa/secrets/src/Sign.test-support.ts:195-288`: `tracedMemory` and `slots`, the log-keeping store and slots K2 uses.
- `kalfa/secrets/src/SignLeak.test.ts`: law X13. Not touched.
- `kalfa/secrets/README.md:119-122`: "What a sign does, in order."
- Ticket https://github.com/kamp-us/tea-fabrika/issues/2101 (open), acceptance line 22: "Secrets records one `Rotated` fact when it
  first sees it."
- Ticket https://github.com/kamp-us/tea-fabrika/issues/2107 (open): `Rotated` ids built from name and version, so a resend is answered
  once. That is the cross-process backstop, not this fix.
- Effect 4.1.3, the lockfile's version (`pnpm-lock.yaml:5809`), in `node_modules/effect/src`:
  - `SynchronizedRef.ts:40-75`: a `Ref` plus `Semaphore.makeUnsafe(1)`. `:905-972`, `updateEffect`: "Runs an effectful update while
    holding the ref's semaphore and stores the new value if the effect succeeds." A failed update stores nothing. `withPermit`
    releases on failure and on interruption. Stable.
  - `PartitionedSemaphore.ts:52-69`: one shared permit pool, served round-robin by key. Not a lock per key, so not used.
  - `Cache.ts:118`, `:206`: a cache dedupes concurrent lookups of one key, but keys by `(name, version)` and remembers failures for
    their time to live. See the table under "How others do it".
- `.kalfa/patterns/effect-state-and-time.md`: "State many fibers touch is a `Ref`, or a `SynchronizedRef` when the update runs an
  Effect and must not interleave with another (`SynchronizedRef.updateEffect`). The lock is then the Ref's own." Written for `next/`
  host code; the same reason holds here.
- `kalfa/transport/src/cloudflare/Gateway.ts:151-169`: a map of one `Semaphore` per connection id, made on first use. The repo's own
  "lock per key" shape. Ours keeps the state inside the lock instead of beside it, as the pattern above says.
- Settled notes: `rg -il "concurren|race|semaphore|atomic"`, `rg -il "rotat|secrets"` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks`. Read: 0057, 0074, 0015, the two patterns above. None decides how Secrets guards its state.

## How others do it

| Who          | How a "do this once" check runs under concurrency                                                                                                                                               | What we take                                                                                      |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Elm          | The runtime feeds `update` one message at a time, so a read and its write never interleave.                                                                                                     | The check and the write are one step.                                                             |
| Erlang/OTP   | One `gen_server` owns the state; `gen_server:call` runs each request whole, so "is it kept? if not, keep it" is atomic. A registry keyed by name (`gproc`, `Registry`) gives one owner per key. | One owner per name, and names do not wait on each other.                                          |
| Effect       | `SynchronizedRef.updateEffect`: the state and its lock are one value; a failed update leaves the state as it was.                                                                               | Our tool, as is.                                                                                  |
| Go           | `golang.org/x/sync/singleflight`: one call per key in flight, the rest share its answer. Effect's `Cache` does the same.                                                                        | Not taken: keyed by version it misses class (c) below, and a cached failure would stop the retry. |
| Event stores | An idempotency key on the write (EventStoreDB's event id, Stripe's `Idempotency-Key`).                                                                                                          | Ticket 2107's job, across processes.                                                              |

Why one lock per name and not per `(name, version)`: two new versions at once, with nothing kept, must still give one `Rotated`.
Keyed by version, both read an empty slot and neither records it. Keyed by name, the second one reads the first one's key.

## The shape

`kalfa/secrets/src/internal/kept.ts`, new. Sketch:

```ts
/**
 * The versions of each name this process has kept the public key of. Each name has its own lock, so the first sign of a version
 * runs `first` once, and two names never wait on each other.
 */
import { Effect, SynchronizedRef } from "effect";

import type * as Name from "../Name.ts";

type SecretName = typeof Name.SecretName.Type;
type Version = typeof Name.Version.Type;

export interface Kept {
  /**
   * Runs `first` when this process has not kept `version` of `name`, one call per name at a time. A `first` that fails, or is
   * interrupted, marks nothing, so the next sign runs it again.
   */
  readonly once: <E, R>(
    name: SecretName,
    version: Version,
    first: Effect.Effect<void, E, R>,
  ) => Effect.Effect<void, E, R>;
}

export const make: Effect.Effect<Kept> = Effect.sync(() => {
  const names = new Map<SecretName, SynchronizedRef.SynchronizedRef<ReadonlySet<Version>>>();

  // Getting or making a name's ref is synchronous, so two fibers never make two refs for one name.
  const refFor = (name: SecretName) => {
    const held = names.get(name);
    if (held !== undefined) return held;
    const made = SynchronizedRef.makeUnsafe<ReadonlySet<Version>>(new Set());
    names.set(name, made);
    return made;
  };

  return {
    once: (name, version, first) =>
      Effect.suspend(() => {
        const ref = refFor(name);

        // A kept version takes no lock, so a sign of it never waits behind another version's first sign.
        return SynchronizedRef.getUnsafe(ref).has(version)
          ? Effect.void
          : SynchronizedRef.updateEffect(ref, (versions) =>
              // Checked again under the lock: a fiber that waited finds the version kept by the one before it.
              versions.has(version)
                ? Effect.succeed(versions)
                : first.pipe(Effect.as(new Set([...versions, version]))),
            );
      }),
  };
});
```

`use.ts`, the change. Sketch:

```ts
interface World {
  readonly routed: ReadonlyMap<Declaration, Routed>;
  readonly recorder: Context.Service.Shape<typeof Recorder.Recorder>;
  readonly publicKeys: Context.Service.Shape<typeof PublicKeys.PublicKeys>;
  readonly context: Context.Context<any>;
  /** The versions of each name this process has kept, so a sign reads the slot once for each, one sign of a name at a time. */
  readonly kept: Kept.Kept;
}

// in sign, in place of :146-162
yield *
  world.kept.once(
    name,
    version,
    Effect.gen(function* () {
      const before = yield* world.publicKeys.read(name).pipe(Effect.mapError(unavailable));

      if (!before.some((each) => each.version === version)) {
        if (before.length > 0) {
          yield* world.recorder
            .record(new Recorder.Rotated({ name, store, version }))
            .pipe(Effect.mapError(unavailable));
        }

        yield* world.publicKeys.keep(name, publicKey).pipe(Effect.mapError(unavailable));
      }
    }),
  );
```

`Secrets.ts:83`: `kept: yield* Kept.make` in place of `seen: new Map<string, Set<string>>()`.

Calls, each mine to make:

- **Fast path without the lock.** A version already kept skips the lock, so steady signing never waits. K2's "same version" trace
  (`["sign", "record:Signed", "returned"]`) stays as it is. 85% sure; the other way (always take the lock) is simpler by one branch but
  makes a sign of a kept version wait behind a slow first sign of another.
- **`Signed` stays outside the lock.** It is one fact per use, not per version, and a waiter writes it only after the keep, so no
  signature of a version comes back before its public key is kept. 95% sure.
- **No new span or attribute** for time spent waiting on the lock. It happens once per new version per process; the use's span already
  times it. 80% sure.
- **The new law goes in its own file,** not in `Sign.test.ts` (1101 lines), and its helpers stay inside it since no other law needs
  them. That keeps clear of the other lane's edits around X13. 90% sure.
- **The order inside a first sign stays read, `Rotated`, keep,** as K2 pins it. Changing it is a finding below, not this ticket.

## One value traced

Name `github/app-key`, version `v1` kept, a person puts a new key, three signs start at once, and the slot's `read` yields.

1. All three ask the store; each gets version `v2`.
2. Fiber A calls `once(name, v2, first)`. `getUnsafe` holds `{v1}`, so A takes the name's lock and runs `first`. A reads the slot and
   parks at the yield.
3. Fibers B and C call `once`. `{v1}` still lacks `v2`, so both wait on the lock. Today, they would both go on to read.
4. A gets `[v1]`, records `Rotated v2`, keeps `v2`. `updateEffect` stores `{v1, v2}` and lets go.
5. B gets the lock, finds `v2` in `{v1, v2}`, runs nothing, lets go. C does the same.
6. Each records `Signed v2` and returns.

Facts: `Signed v1, Rotated v2, Signed v2, Signed v2, Signed v2`. The slot is read once and kept once for `v2`.

If A's read had failed at step 4, A gets `SecretsUnavailable`, the set stays `{v1}`, and B runs `first` itself: one `Rotated`, one keep.

## Laws

| Law                               | Kind                                     | Inputs                                                   | What holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------- | ---------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K9 race (new, `SignRace.test.ts`) | test, `it.effect.prop`, 300 runs, `SEED` | generated: racers (2 to 8), yields (y), class (a) to (f) | (a) N signs at once of a new version after an older one is kept record one `Rotated`, read and keep the slot once, and each record `Signed`; (b) N first signs with nothing kept record no `Rotated`, one keep; (c) signs at once of two new versions with nothing kept record one `Rotated`, for the version kept second, and the slot holds both; (d) a first sign of name B finishes while name A's first sign is held; (e) a racer whose slot read or `Rotated` record fails gets `SecretsUnavailable`, and the others still record one `Rotated` and keep once; (f) a racer interrupted while it holds the lock lets go, and the others finish with one `Rotated`. In every class, no `Signed` of a version is written before that version's keep. | (a) today's code: no lock; (a) check the kept set only before the lock, not again inside it; (c) one lock per `(name, version)` in place of per name; (d) one lock for all names (a single `SynchronizedRef` over the whole map); (e) mark the version kept before `first` runs (a failed read leaves it marked, no racer keeps, no `Rotated`, and a `Signed` comes before any keep); (e) hold the lock with `Semaphore.take` and release it only on success (the waiters hang: the law's `TestClock` timeout fires); (f) the same take and release, released only after `first` ends normally |
| K2, K2b, K2c (kept)               | test                                     | as today                                                 | One sign at a time is unchanged: the order of calls, restarts, and K2's "same version" trace with no slot read.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | drop the re-check inside the lock and the check before it, so `first` runs on every sign: K2's "same version" trace gains `read`                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| tsc                               | type                                     | none                                                     | `World` has no `seen`; `use.ts` reaches the kept versions only through `Kept.once`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | a raw `Map` put back on `World` is still legal TypeScript, so this is held by review, not a law. Why no lint: a rule cannot tell which state many fibers touch (`.kalfa/patterns/effect-state-and-time.md`, "Holds it").                                                                                                                                                                                                                                                                                                                                                                       |

Every K9 run checks, per class, that the generator reached it: a count per class, as K2c's `reached` does, and an `expect` that each
class was hit at least once over the runs.

### How K9 makes the race happen

The slots must yield, or Effect runs each fiber's whole check without a break and no race shows. K9's slots are `slots` from
`Sign.test-support.ts` in behavior (log, facts, kept keys) with three additions, written inside `SignRace.test.ts`:

- each `read`, `keep` and `record` runs `Effect.yieldNow()` a drawn number of times first (y);
- a fault that fires on the first call only, so (e) has one racer fail and the rest succeed;
- a gate (`Deferred`) on the reads of one name, so (d) and (f) can hold a racer at its read.

Racers run with `Effect.forEach(racers, sign, { concurrency: "unbounded" })`. For (d), the held name's racer is forked, then name B's
sign is joined under `Effect.timeoutOrElse` with `TestClock.adjust`, as K2 already does at `Sign.test.ts:290-312`. For (f), the held
racer is forked, interrupted at the gate, then the rest run.

For (c), the store must answer two versions in one race. A stand-in store, inside the test file, wraps `Store.signingFromHeld` over
two held key texts and picks the text by the first byte signed (`0` or `1`). Each text's version is its fingerprint, as in K2c
(`Sign.test.ts:428-460`), so the two versions differ. Each racer's bytes pick its key.

## Generators

- **(y) yields.** For each slot call, 0 to 3 `yieldNow`, drawn; the slot's `read` always at least 1, so every class with a lock
  parks a racer at the read. Without that floor, today's code passes (a) on draws with no yield.
- **(a) one new version, older kept.** `v1` kept by a first sign, then a put of key 2, then N racers.
- **(b) first version, nothing kept.** N racers on a fresh slot.
- **(c) two new versions, nothing kept.** N racers, at least one on each key, bytes `0` or `1` drawn per racer.
- **(d) two names.** Two declared keys, each first sign; name A's read held by the gate. Passes every earlier check (the fast path,
  the lock, the re-check) and reaches the one that is per name.
- **(e) one failure inside the lock.** As (a), with the first racer's `read` or `Rotated` record failing (which one is drawn). A keep
  that fails is left out on purpose: see the first finding.
- **(f) interrupted holder.** As (a), with the first racer held at its read and interrupted.

## Files

| File                                 | What changes                                                                                                                                                                                                      | Product lines expected   |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `kalfa/secrets/src/internal/kept.ts` | new: `Kept`, `make`, `once`                                                                                                                                                                                       | about 35                 |
| `kalfa/secrets/src/internal/use.ts`  | `World.seen` becomes `World.kept`; `sign`'s `:146-162` becomes one `once` call; `sign`'s doc comment says one sign of a name at a time                                                                            | about 5 net              |
| `kalfa/secrets/src/Secrets.ts`       | `:83` builds `kept` with `Kept.make`                                                                                                                                                                              | 1                        |
| `kalfa/secrets/README.md`            | "What a sign does, in order." gains: two signs at once of a version not yet kept read, record and keep once, one name at a time; across processes the ledger's ids make a second `Rotated` a resend (ticket 2107) | 0 (prose, about 2 lines) |
| `kalfa/secrets/src/SignRace.test.ts` | new: K9, its yielding slots, its two-key store                                                                                                                                                                    | 0 (about 250 test lines) |

Not touched: `kalfa/secrets/src/SignLeak.test.ts` (X13, another lane), `Sign.test.ts`, `Sign.test-support.ts`.

## Size

1. One slice, lands whole: K9 first, red on today's `use.ts` for (a), (b) (two keeps) and (c); then `kept.ts`, the `use.ts`
   and `Secrets.ts` lines, and the README line. About 2 agent hours. Checks: `nice -n 15 pnpm exec vitest run
   kalfa/secrets/src/SignRace.test.ts kalfa/secrets/src/Sign.test.ts`, then `nice -n 15 pnpm exec turbo run test typecheck
   --filter=@kalfa/secrets`, `pnpm lint`.

(d), (e) and (f) can be green on today's code too (there is no lock to hold), so they guard the fix, not the bug. The laws-and-build step
should say so in the commit, so nobody reads "already green" as a broken law.

## Glossary

No new domain word. The kept versions and their lock are inside `internal/`, and no other context names them. The Secrets glossary's
**Rotate** entry already says "Secrets records the change when it sees it"; ticket 2101's "one `Rotated` fact when it first sees it"
is what K9 now holds.

## What this cannot tell us

- **Two processes at once.** The lock lives in one `Secrets.layer` build. A laptop and a Worker, or two Workers, that first sign the
  same new version at the same time still each record `Rotated`. Ticket 2107 builds a `Rotated` entry's id from name and version, so
  the ledger answers the second one as a resend. Until 2107 lands, the memory recorder keeps both.
- **A real slow slot.** K9 makes the race with `yieldNow` and gates, on the memory stand-ins. It shows the order is right under any
  interleaving the generator draws, not how a real ledger's latency spreads the racers.

## Findings

1. **A failed keep after `Rotated` brings a second `Rotated`, one sign at a time.** `use.ts:152-158` records `Rotated` before the
   keep. If the keep fails, the sign fails with `SecretsUnavailable`, the version is not marked, and the next sign reads the slot
   again, still without the new version, and records `Rotated` again. No concurrency is needed. K2's fault (t) (`Sign.test.ts:225`)
   fails the keep only on a first version, where no `Rotated` is written, so no law sees it. Two ways out, neither in this ticket:
   keep before `Rotated` (changes the order K2 pins, which ticket 2101's plan chose), or 2107's id dedupe, which makes the second a
   resend. K9 leaves the keep fault out of class (e) for this reason.

## Unresolved questions

None for the owner. One for the lead:

- Finding 1: own ticket, or fold into 2107?
