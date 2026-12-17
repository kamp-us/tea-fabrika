# Plan: T7's walk sees a fill on a Stream (ticket 3030)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3030. Version: today's tooling, `kalfa/codehost` only. Builds on
https://github.com/kamp-us/tea-fabrika/pull/3003, https://github.com/kamp-us/tea-fabrika/pull/3038 and
https://github.com/kamp-us/tea-fabrika/pull/3047. Checked against main at `c167a8f`. Installed: effect 4.1.3 (patched),
TypeScript 7 through `@effect/tsgo`.

## The answer

- **The gap is real (probed).** The ticket's `fillStream`, planted as a static on `Given`, keeps T7 green on main.
- **Fix: the probe program is also a Stream (90%).** `Needs` becomes `Effect.Effect<Probe, never, Filled> &
  Stream.Stream<Probe, never, Filled>`, and `Ran<A>` gains `Stream.Stream<A, unknown, NotFilled>`. A function of
  either an Effect or a Stream now takes the probe; a Stream with the need gone counts as the program run. No new
  helper type, and `Handed`, `HandedNoAsk`, `Drops` and `Ignores` read it through `Needs` and `Ran` unchanged.
- **No new false alarm (probed).** With the change, the look-alikes, fill look-alikes and module lines stay `never`,
  five new Stream look-alikes included, and every existing fixture path is still found. Cost: 5.25M to 5.32M
  instantiations, check time 4.49 s to 4.68 s (+0.2 s).
- **With the fix, the planted `fillStream` turns the module line red** (probed: `.Given.fillStream(ask) fills` and
  `.Given.fillStream() fills`).
- **Only `AccessGrant.types.test.ts` changes.** T7 grows, no new law id, no product line.

## How others do it

Elm and Erlang/OTP have no typed effect environment, so nothing to borrow. Effect itself treats an Effect and a
Stream as two shapes with the same `R` slot: `Stream.provideService` (effect 4.1.3, `dist/Stream.d.ts`, the
`provideService` declaration) mirrors `Effect.provideService` and drops the key from `R`. So the walk asks the same
question of both, through one probe value that is both.

## The shape

```ts
import {
  Context,
  Effect,
  type Exit,
  type Fiber,
  Layer,
  type ManagedRuntime,
  Schema,
  Stream,
} from "effect";

/** A program that needs the probe's key, as an Effect and a Stream at once, so a function of either takes it. */
type Needs = Effect.Effect<Probe, never, Filled> & Stream.Stream<Probe, never, Filled>;

type Ran<A> =
  | Effect.Effect<A, unknown, NotFilled>
  | Stream.Stream<A, unknown, NotFilled>
  | Fiber.Fiber<A, unknown>
  | Promise<A>
  | Promise<Exit.Exit<A, unknown>>;
```

`Ran`'s doc adds "a Stream". `Needs` was typed `Effect` only; the intersection is not `never` (Effect and Stream
share only optional unify keys), probed.

New `FillFixtures` members:

```ts
// A fill of a Stream: as a function of the stream, and data-first.
readonly sm: <I>(ask: Ask<I>, proof: Proof) => <A, E, R>(self: Stream.Stream<A, E, R>) => Stream.Stream<A, E, Exclude<R, I>>;
readonly sd: <I, A, E, R>(ask: Ask<I>, proof: Proof, self: Stream.Stream<A, E, R>) => Stream.Stream<A, E, Exclude<R, I>>;
```

The fill fixtures line gains `".sm(ask) fills" | ".sm() fills" | ".sd(ask) fills"` (probed).

New `FillLookAlikes` members:

```ts
// Effect's own Stream filler takes a key; a Stream function that keeps or adds the need; a Stream made from an ask
// that is not the probe's value; a run of the Stream that keeps the need.
readonly sp: typeof Stream.provideService;
readonly sk: <I>(ask: Ask<I>) => <A, E, R>(self: Stream.Stream<A, E, R>) => Stream.Stream<A, E, R>;
readonly sa: <I>(ask: Ask<I>) => <A, E, R>(self: Stream.Stream<A, E, R>) => Stream.Stream<A, E, R | I>;
readonly ss: (ask: Ask<unknown>) => Stream.Stream<number>;
readonly sr: <I>(ask: Ask<I>) => <A, E, R>(self: Stream.Stream<A, E, R>) => Effect.Effect<void, E, R>;
```

## One value traced

`.sm`, at path `.sm`:

1. `FillHere`: `Value<sm>` is the probe's (it can be called with an ask alone). Handed `Ask<Filled> & Needs` in every
   place, `sm` gives back `<A, E, R>(self: Stream<A, E, R>) => Stream<A, E, Exclude<R, Filled>>`.
2. That function fits `GivesWithin`'s `Drops`: handed `Needs`, which is a Stream, it infers `R = Filled` and gives
   `Stream<Probe, never, never>`, which fits `Ran`'s new Stream arm. So question 1 is yes.
3. `Ignores`: no, it takes the program. No ask: `Needs & Proof` is no `Ask`, so no. Path `.sm(ask) fills`.
4. One step down, `.sm()` is below a call that took an ask, so `HeldHere` sees `Drops` and gives `.sm() fills`.

On main, step 2 fails: `Needs` is no Stream, so `sm`'s inner function does not take it.

## Generators

No values are drawn: `tsc` checks types, which have no inputs. Each class is one fixture member. The look-alikes were probed `never` as a group; which check stops each is read
from the types, not probed one by one.

- **(sm)** a function of a Stream that drops the need, returned from a call with an ask: the ticket's shape. Reaches
  `Drops` through `Needs`.
- **(sd)** data-first: the Stream is a parameter and the filled Stream is the return. Reaches `Ran`'s Stream arm.
- **(sp)** `Stream.provideService`: Effect's own filler, which takes a key, not an ask, like today's (ps).
- **(sk)**, **(sa)** keep or add the need: pass the call, stopped by `NotFilled`.
- **(ss)** a Stream from an ask alone, value not the probe's: stopped by `Value`.
- **(sr)** a run of the Stream into an Effect that keeps the need: stopped by `NotFilled` on the Effect arm.

## Laws

| Law                                                         | Kind | Inputs                       | Plant that turns it red                                                                               |
| ----------------------------------------------------------- | ---- | ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| T7 fill fixtures line finds `.sm(ask)`, `.sm()`, `.sd(ask)` | type | (sm), (sd)                   | `Needs` back to Effect only (sm, sd gone); `Ran` with no Stream arm (sd gone)                         |
| T7 fill look-alikes line stays `never`                      | type | (sp), (sk), (sa), (ss), (sr) | `NotFilled` as `unknown` (sk, sa, sr red); `Value` always any (ss red)                                |
| T7 module line stays `never`                                | type | the real module              | hand plant: the ticket's `fillStream` as a static on `Given` (probed red with the fix, green on main) |

The `// T7. Plant:` comment gains: "a fill of `readProof(ask)` with `Stream.provideService` as a static on `Given`"
in the fills list, and "`Needs` not also a Stream, no Stream in `Ran`" in the walk breaks. The `it` title stays.

## Files

| File                                           | Change                                                                             | Product lines expected  |
| ---------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------- |
| `kalfa/codehost/src/AccessGrant.types.test.ts` | `Stream` import, `Needs`, `Ran`, 2 fixtures, 5 look-alikes, 3 paths, plant comment | 0 (about 20 test lines) |

## Size

1. One slice, about half an agent hour: the edit above, `pnpm format`, `pnpm lint`, then
   `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`.

No new domain word: Stream is Effect's.

## Findings

- None in the ticket's scope. While probing, `tsc -p kalfa/codehost` here also printed `Cannot find module
  'ajv/dist/2020.js'` from `kalfa/config/src/JsonSchema.ts`, with and without the change. Not checked whether that is
  this box's install or real; the builder's typecheck run will say.

## Open questions

None. One call: I read the done line's "the Effect module" as the walk over `typeof AccessGrant` and the fixtures that
pass through Effect's own statics, all of which stay as they are. Walking `typeof Effect` or `typeof Stream` whole is
not asked and would cost far more check time (75%).
