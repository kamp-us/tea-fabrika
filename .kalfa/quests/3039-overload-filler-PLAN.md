# Plan: T7's walk sees a fill beside a junk overload (ticket 3039)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3039. Version: today's tooling, `kalfa/codehost` only. Mirrors
https://github.com/kamp-us/tea-fabrika/pull/3038 (plan `.kalfa/quests/2986-overload-reader-PLAN.md`), which closed the
same gap in the reader check. Checked against main at `040c66e`. Installed: effect 4.1.3, TypeScript 7 through
`@effect/tsgo`.

```ts
// The miss, probed. `FillHere` asks three questions of the whole value, by assignability, and each may pick a
// different signature:
//   1. does some signature, handed an ask and a program, give back a fill?   (the fill: yes)
//   2. does some signature give back what `Ignores` fits?                    (the `any` sibling: yes, so skip)
//   3. does some signature fill with no ask?                                 (a `(proof: Proof): any` sibling: yes, so skip)
readonly fa: { readonly deep: { <I>(ask: Ask<I>, proof: Proof): Pipe<I>; (ask: Ask<unknown>): any } }; // T7 green today
```

## The answer

- **The gap is real (probed).** Beside a fill, a sibling `(ask: Ask<unknown>): any`, `(ask: Ask<unknown>): never`,
  `(ask: Ask<unknown>): () => Promise<void>`, `(proof: Proof): any` or `(proof: Proof): Pipe<unknown>` hides it: no
  path. A sibling with unrelated params (`(x: string): any`) or `(...args: never): any` does not. A plant on the real module, an object static on
  `Given` typed `{ deep: { <I>(ask, proof): Pipe<I>; (proof: Proof): any } }`, keeps T7 green today.
- **Fix: also run `FillHere` on each of the last four signatures, apart (90%).** A new `Signatures<V>` infers each
  slot's params and return into a tuple of plain functions, the same four-slot cascade as `Returns`. A new
  `FillsHere` runs today's `FillHere` on each slot and joins the paths. `PathsBelow` keeps today's whole-value
  `FillHere` and adds `FillsHere` beside it.
- **Keep the whole-value check too (90%).** Read per slot, a generic signature's type parameters become `unknown`.
  That loses `.rs(ask) fills`: a run that gives the bare value `A` reads as `unknown`, which is not the probe's value.
  Probed: per slot alone turns the fill fixtures line red on `.rs`; the union is green.
- **No junk, small cost (85%).** Probed with the union: the look-alikes, fill look-alikes and module lines stay
  `never`. `tsc --extendedDiagnostics -p kalfa/codehost`: 8.38M to 10.45M instantiations, check time 4.15 s to
  4.60 s (+0.45 s). Under 3003's "about a second" bar.
- **Only `AccessGrant.types.test.ts` changes. T7 grows, no new law id.** No product line.

## How others do it

Same as 2986's plan: Elm and Erlang/OTP have no overloads, so there is nothing to borrow but "read every clause".
TypeScript's `infer` against an overloaded function reads only the last signature; the four-signature cascade is the
known way to reach the others (2986's plan cites the handbook and the tsgo pairing it probed). `Returns` in this file
already uses it.

## The shape

Placed after `ReaderHere`. Probed as written; the builder may reword the docs.

```ts
/**
 * `V`'s last four call signatures, each apart, as plain functions. A generic signature's type parameters read as `unknown`, so this loses what
 * the whole-value check sees through a generic return, such as a run's bare value.
 */
type Signatures<V> = V extends {
  (...args: infer A1): infer R1;
  (...args: infer A2): infer R2;
  (...args: infer A3): infer R3;
  (...args: infer A4): infer R4;
}
  ? [(...args: A1) => R1, (...args: A2) => R2, (...args: A3) => R3, (...args: A4) => R4]
  : [];

/**
 * `FillHere` on each signature apart, so a sibling that fits `Ignores` or fills with no ask hides nothing. Beside the whole-value `FillHere`, not
 * in its place. Known gap: only the last four signatures, and a bare-value run overloaded beside such a sibling.
 */
type FillsHere<V, Path extends string> = V extends (...args: never) => unknown
  ? Signatures<V> extends [infer S1, infer S2, infer S3, infer S4]
    ? FillHere<S1, Path> | FillHere<S2, Path> | FillHere<S3, Path> | FillHere<S4, Path>
    : never
  : never;
```

In `PathsBelow`, after `| FillHere<V, Path>`, add `| FillsHere<V, Path>`.

New members of `FillFixtures`, one step down as the ticket asks (members level), `F` being
`<I>(ask: Ask<I>, proof: Proof): Pipe<I>` written out:

```ts
// A fill overloaded beside a junk signature, one step down: each signature is also read on its own.
readonly oa: { readonly deep: { <I>(ask: Ask<I>, proof: Proof): Pipe<I>; (ask: Ask<unknown>): any } };
readonly on: { readonly deep: { <I>(ask: Ask<I>, proof: Proof): Pipe<I>; (ask: Ask<unknown>): never } };
readonly oi: { readonly deep: { <I>(ask: Ask<I>, proof: Proof): Pipe<I>; (ask: Ask<unknown>): () => Promise<void> } };
readonly op: { readonly deep: { <I>(ask: Ask<I>, proof: Proof): Pipe<I>; (proof: Proof): Pipe<unknown> } };
readonly ol: { readonly deep: { (ask: Ask<unknown>): any; <I>(ask: Ask<I>, proof: Proof): Pipe<I> } };
```

The fill fixtures line gains `".oa.deep(ask) fills" | ".on.deep(ask) fills" | ".oi.deep(ask) fills" |
".op.deep(ask) fills" | ".ol.deep(ask) fills" | ".ol.deep() fills"` (probed: (ol) also gives `.ol.deep() fills`
through the last signature, as `.pf() fills` does).

## One value traced

`.op.deep`, typed `{ <I>(ask: Ask<I>, proof: Proof): Pipe<I>; (proof: Proof): Pipe<unknown> }`, at path `.op.deep`:

1. Whole-value `FillHere`: question 1 is yes (signature 1). Question 2 is no: neither signature gives a function of
   no program. Question 3, with no ask, is yes through signature 2. So: `never`. This is today's miss (probed).
2. `FillsHere`: `Signatures` pairs from the end: `[F1, F1, F1, (proof: Proof) => Pipe<unknown>]`, `F1` being
   `(ask: Ask<unknown>, proof: Proof) => Pipe<unknown>`.
3. `FillHere<F1>`: handed an ask and a program, `Pipe<unknown>` drops every need, `Filled` too: yes. `Ignores`: no,
   it takes the program. No ask: `Needs & Proof` is no `Ask`, so no. Path `.op.deep(ask) fills`.
4. `FillHere` on slot 4: questions 1 and 2 as for `F1`, but question 3 is yes: it fills with no ask, so `never`.
   Right: that signature alone is Effect's `provideService` shape, no fill of an ask.
5. The union is `.op.deep(ask) fills`. Probed.

## Generators

No values are drawn: `tsc` checks types, which have no inputs. Each class is one fixture member.

- **(oa)** fill first, sibling takes an ask and returns `any`: the ticket's own example. Passes question 1, hidden by
  `Ignores`.
- **(on)** the same, returning `never`. Hidden by `Ignores`.
- **(oi)** the same, returning `() => Promise<void>`: an honest `Ignores` shape, not just `any`.
- **(op)** sibling takes only a proof and gives a `Pipe<unknown>`: passes `Ignores` (it takes a program) and is
  hidden by the no-ask guard alone. Reaches the third check. A `(proof: Proof): any` sibling is hidden by both
  guards, so it adds no class.
- **(ol)** sibling first, fill last: keeps the slot read honest when the fill is the signature `infer` reads.

Not added, probed as found today: a sibling with unrelated params (`(x: string): any`) and `(...args: never): any`.
The fill look-alikes stay as they are; each must stay out per slot too (probed: green).

## Laws

| Law                                                                                                                      | Kind | Generated inputs                                       | Plant                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------ | ---- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **T7, the walk over fill fixtures**: `ProofKeyPaths<FillFixtures>` is today's 29 paths plus (oa), (on), (oi), (op), (ol) | type | No: types have no inputs; the fixtures are the classes | None in product code. Seen red on the walk: today's file gives none of (oa), (on), (oi), (op). The builder confirms by hand: `FillsHere` alone in place of `FillHere` drops `.rs(ask) fills` (probed); keep only slot 4 drops (oa), (on), (oi), (op); keep only slot 1 drops (ol), which the whole-value check misses too (seen in the build)                                      |
| **T7, the fill look-alikes and look-alikes** stay `never`                                                                | type | No, as above                                           | None in product code. Drop the `Ignores` guard or the no-ask guard in `FillHere` and `.dn`, `.an`, `.ps` or `.na` give a path (as today)                                                                                                                                                                                                                                           |
| **T7, the module**: `ProofKeyPaths<typeof AccessGrant>` stays `never`                                                    | type | No, as above                                           | In `AccessGrant.ts`, an object static on `Given` typed `{ deep: { <I>(ask: Ask<I>, proof: Proof): <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, I>>; (proof: Proof): any } }`, set to `{ deep: ((ask, proof) => Effect.provideService(readProof(ask), proof)) as never }`, gives `.Given.fo.deep(ask) fills`. Probed: green today, red with the change |
| **T7, the reader lines and `ProofReaders`**, and T13                                                                     | type | As today                                               | No change                                                                                                                                                                                                                                                                                                                                                                          |

T7's plant comment gains: a fill of `readProof(ask)` overloaded beside a signature that returns `any`, `never` or a
function of no program, or one that takes only a proof, plain or in an object static, the fill first or last. The
break list gains "the fills not also read one signature at a time". The `it` title stays.

## Files

| File                                           | Change                                                                                                         | Product lines expected   |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `kalfa/codehost/src/AccessGrant.types.test.ts` | `Signatures` and `FillsHere` new, one line in `PathsBelow`, five fill fixtures, six expected paths, T7 comment | 0 (about +35 test lines) |

## Size

1. One slice, one pull request, `Closes #3039`: the one file. About half an agent hour. Put
   `tsc --noEmit --extendedDiagnostics -p kalfa/codehost` "Check time" and "Instantiations", before and after, in the
   pull request body. If check time grows more than about a second, stop and tell the lead. Checks: `pnpm format`,
   `pnpm lint`, `nice -n 15 pnpm exec vitest run kalfa/codehost/src/AccessGrant.types.test.ts`,
   `nice -n 15 pnpm exec turbo run test typecheck --affected`, `pnpm check`.

## Calls

- **Union, not replace (90%).** Replacing loses the bare-value run (probed). The union costs one more pass per
  function; measured above.
- **Four slots, as `Returns` (80%).** Same reason as 2986: a fill as the first of five signatures is rare, and more
  slots cost instantiations across Effect's tree. Named in the doc.
- **No reuse of `Returns` (75%).** `FillHere` needs params too, so `Signatures` is its own type. The builder may
  define `Returns<V>` from `Signatures<V>` if it stays green and no slower; not required.

## Glossary

No new domain word. `Signatures` and `FillsHere` are test-only type names.

## What this plan cannot tell

- The traced steps 3 and 4 are read from the code; the final path of (op) was probed, before and after.
- A bare-value run (`.rs` shape) overloaded beside a junk sibling stays missed: per slot reads `A` as `unknown`, and
  the whole-value check is hidden. Not probed; named as a known gap in the doc.
- Open pull requests touching this file were not checked; the builder rebases first.

## Findings

None outside the ticket.

## Open questions

None.
