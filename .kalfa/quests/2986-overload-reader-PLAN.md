# Plan: T7's walk sees a reader beside a junk-typed overload (ticket 2986)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2986. Version: today's tooling, `kalfa/codehost` only. Builds on
the walk of https://github.com/kamp-us/tea-fabrika/pull/2956 (plan `.kalfa/quests/2936-proof-key-members-PLAN.md`) and
its fill check from https://github.com/kamp-us/tea-fabrika/pull/3003 (plan `.kalfa/quests/2955-fill-proof-member-PLAN.md`).
Checked against main at `3888bae`. Installed: effect 4.1.3, TypeScript 7 through `@effect/tsgo`.

```ts
// The miss, today. `ReaderHere` asks two questions of the whole value, by assignability:
//   1. does some signature return a proof key?           (the reader: yes)
//   2. does some signature return a key of `nothing`?    (the `any` sibling: yes, so skip)
// Each question may pick a different signature, so the `any` sibling hides the reader.
static readonly ra: { <I>(ask: Ask<I>): Context.Key<I, Proof>; (x: string): any } = readProof as never; // on Given: T7 green
```

## The answer

- **Read each signature's return apart, and drop the `nothing` guard (90%).** A new `Returns<V>` infers the returns of
  `V`'s last four call signatures into a tuple, `[R1, R2, R3, R4]`. `ReaderHere` runs the existing `KeyHere` on each
  one and joins the paths. `KeyHere` already drops `any`, `never` and a key with a `never` or `any` service, but now per
  signature, so a junk sibling no longer hides the reader beside it.
- **No junk paths, because the probe stays wide (90%).** The ticket's naive fix narrowed the parameter to
  `Ask<StandInProof>`, and Effect's variance markers then gave about 1,580 junk paths. This fix narrows nothing: it
  reads returns the walk already reads (today by `infer` on the last signature), just from up to four signatures.
  Probed: the module line stays `never`, with no plant.
- **Cost stays small (85%).** Probed with `tsc --extendedDiagnostics` on `kalfa/codehost`, same file count before and
  after: about +0.85M instantiations (6.67M to 7.52M), check time 3.0 to 3.4 s both sides, within noise. 3003's bar
  was "not more than about a second": it holds.
- **Only `AccessGrant.types.test.ts` changes. T7 grows, no new law id.** No product line.

## How others do it

- **Elm and Erlang/OTP** have no overloads: one name, one type. An Elm module's exposing list is the whole surface
  (2936's plan cites it). So there is nothing to borrow for overloads beyond "read every clause".
- **TypeScript's own rule** (handbook, "Inferring Within Conditional Types"): `infer` against an overloaded function reads
  only the last signature. Against a target with N signatures it pairs them from the end. This is the known
  "overloaded return type" pattern (a four-signature `infer` cascade), common in type libraries. Probed on tsgo, it
  pairs as TypeScript 5 does: two signatures fill the slots `[first, first, first, last]`; one fills all four; six give
  the last four; `any` gives `[unknown x4]` (the walk skips `any` before this anyway); a generic signature reads its type
  parameter as `unknown`, so `<I>(ask: Ask<I>) => Key<I, Proof>` reads as `Key<unknown, Proof>`, which `KeyHere` counts.
- **Why not a union of the returns.** `Key<unknown, Proof> | any` is `any`: a union would fold the reader into its
  sibling again. The four `KeyHere` calls must stay apart.

## The shape

Replaces `nothing` and `ReaderHere` (today lines 49 to 63). Probed as written; the builder may reword the docs.

```ts
/**
 * The returns of `V`'s last four call signatures, each apart. `infer` pairs signatures from the end, so fewer than four repeat the first; a union
 * would fold a reader's key into a sibling's `any`.
 */
type Returns<V> = V extends {
  (...args: infer _A1): infer R1;
  (...args: infer _A2): infer R2;
  (...args: infer _A3): infer R3;
  (...args: infer _A4): infer R4;
}
  ? [R1, R2, R3, R4]
  : [];

/**
 * `Path()` when some call signature of `V` returns a key whose service is a proof, each signature read on its own, so a sibling that returns `any`,
 * `never` or a `never`-service key hides nothing. Known gap: only the last four signatures, and only their direct return.
 */
type ReaderHere<V, Path extends string> = V extends (...args: never) => unknown
  ? Returns<V> extends [infer R1, infer R2, infer R3, infer R4]
    ? | KeyHere<R1, `${Path}()`>
      | KeyHere<R2, `${Path}()`>
      | KeyHere<R3, `${Path}()`>
      | KeyHere<R4, `${Path}()`>
    : never
  : never;
```

Do not write it as a mapped type over `Returns<V>` indexed by `[number]`: probed, that turns `ProofKeyPaths` into
`unknown` for the look-alikes and the module, and roughly doubles check time.

New fixtures, in `Fixtures` (one per generator below), each nested one step down as the ticket asks (members level):

```ts
readonly oa: { readonly deep: { <I>(ask: Ask<I>): Key<I, Proof>; (x: string): any } };
readonly on: { readonly deep: { <I>(ask: Ask<I>): Key<I, Proof>; (x: string): never } };
readonly ok: { readonly deep: { <I>(ask: Ask<I>): Key<I, Proof>; (x: string): Key<string, never> } };
readonly ol: { readonly deep: { (x: string): any; <I>(ask: Ask<I>): Key<I, Proof> } };
readonly os: { readonly deep: { <I>(ask: Ask<I>): Key<I, Proof>; (ask: Ask<unknown>): any } };
```

The fixture line gains `".oa.deep()" | ".on.deep()" | ".ok.deep()" | ".ol.deep()" | ".os.deep()"`. `ProofReaders`
stays: it is a cheap second line on the top level. Its doc and `ReaderHere`'s drop the "known gap ... 2986" text.

## One value traced

`Given.ra`, typed `{ <I>(ask: Ask<I>): Key<I, Proof>; (x: string): any }`, at path `.Given.ra`:

1. `PathsBelow`: not `any`. `KeyHere`: no, a function is no key.
2. `ReaderHere`: it is callable. `Returns` pairs from the end: `[Key<unknown, Proof>, Key<unknown, Proof>,
   Key<unknown, Proof>, any]`.
3. `KeyHere` on slot 1: a key, service `Proof`, not `never` or `any`: `".Given.ra()"`. Slot 4 (`any`): `S` is `any`,
   dropped. Union: `".Given.ra()"`.
4. The module line prints it. Probed: today's file misses `.Given.ra()` and a `Key<string, never>` sibling in an object
   static (`.Given.rk.deep()`); with the change both go red, with their paths.

## Generators

No values are drawn: `tsc` checks types, which have no inputs. Each class is one fixture member.

- **(oa)** reader first, sibling returns `any` with unrelated params: today's miss, the ticket's own example.
- **(on)** reader first, sibling returns `never`.
- **(ok)** reader first, sibling returns `Key<string, never>`.
- **(ol)** sibling first, reader last: passes `infer` on the last signature, so it keeps the per-slot read honest
  without the old guard.
- **(os)** reader beside a sibling that also takes an ask and returns `any`: the class the ticket's naive fix
  (narrowing the parameter) would still miss, since the sibling fits the narrowed guard too.

The look-alikes stay as they are: `.fa`, `.fn`, `.fk` (single signatures returning `any`, `never`, `never`-service
key) now reach `KeyHere` per slot and must stay out. That is what dropping the `nothing` guard must not break.

## Laws

| Law                                                                                                                        | Kind | Generated inputs                                       | Plant                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **T7, the walk over fixtures**: `ProofKeyPaths<Fixtures>` is the fourteen paths of today plus (oa), (on), (ok), (ol), (os) | type | No: types have no inputs; the fixtures are the classes | None in product code. Seen red on the walk: today's `ReaderHere` drops (oa), (on), (ok), (os). The builder confirms by hand: read only the last signature (`infer R`) drops (oa), (on), (ok), (os); fold `R1 \| R2 \| R3 \| R4` into one `KeyHere` drops (oa), (ol), (os); keep only slot 1 drops (ol)                                                              |
| **T7, the look-alikes**: `ProofKeyPaths<LookAlikes>` stays `never`                                                         | type | No, as above                                           | None in product code. Drop `KeyHere`'s `never`-service or `any`-service guard and `.fk` or `.sa` gives a path (as today)                                                                                                                                                                                                                                            |
| **T7, the module**: `ProofKeyPaths<typeof AccessGrant>` stays `never`                                                      | type | No, as above                                           | In `AccessGrant.ts`, a static on `Given` typed `{ <I>(ask: Ask<I>): Context.Key<I, Proof>; (x: string): any }` set to `readProof as never` gives `.Given.ra()`; the same with the sibling first and `never` gives `.Given.rn()`; an object static `{ deep: ... }` whose sibling returns `Context.Key<string, never>` gives `.Given.rk.deep()`. All three probed red |
| **T7, the fill lines and `ProofReaders`**, and T13                                                                         | type | As today                                               | No change: `FillHere` and `HeldHere` do not use `ReaderHere`                                                                                                                                                                                                                                                                                                        |

T7's plant comment gains the new plants and breaks above, and the walk now catches "retype `exactly` into an overload of
a reader and a junk signature" too (today only `ProofReaders` does). The `it` title is long enough: leave it.

## Files

| File                                           | Change                                                                                                                     | Product lines expected         |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `kalfa/codehost/src/AccessGrant.types.test.ts` | `Returns` new, `ReaderHere` rewritten, `nothing` gone, five fixtures, five expected paths, T7 comment and two docs updated | 0 (about +30 / -15 test lines) |

## Size

1. One slice, one pull request, `Closes #2986`: the one file. About half an agent hour, most of it the hand plants. Put
   `tsc --noEmit --extendedDiagnostics -p kalfa/codehost` "Check time" and "Instantiations", before and after, in the
   pull request body. If check time grows more than about a second, stop and tell the lead. Checks: `pnpm format`,
   `pnpm lint`, `nice -n 15 pnpm exec vitest run kalfa/codehost/src/AccessGrant.types.test.ts`,
   `nice -n 15 pnpm exec turbo run test typecheck --affected`, `pnpm check`.

## Calls

- **Four slots (80%).** Effect's two-way APIs have two signatures; a reader written on purpose rarely sits in a fifth.
  More slots cost instantiations on every function in Effect's tree. A reader as the first of five or more signatures
  stays a known gap, named in the doc.
- **Per-slot read is shallow (85%).** Only the direct return of each signature counts. A key wrapped in an object in a
  non-last signature was missed before and still is; walking every slot deeper multiplies the walk's cost. Named in the
  doc, not ticketed: it needs someone to hide it on purpose, like 2919's shapes.
- **Keep `ProofReaders` (70%).** The walk now covers what it caught, but it is a one-line second check and removing a
  law line needs its own reason.

## Glossary

No new domain word. `Returns` is a test-only type name.

## What this plan cannot tell

- Whether a future tsgo changes how `infer` pairs overloads. The (ol) and (oa) fixtures would go red if it did.
- Open pull requests touching this file were not checked; the builder rebases first.

## Findings

- **The fill check has the same overload gap.** `FillHere`'s `Ignores` guard is also read by assignability across all
  signatures. A fill overloaded beside a signature that takes an ask and returns `any`, for example
  `{ <I>(ask: Ask<I>, proof: Proof): Pipe<I>; (ask: Ask<unknown>): any }`, should fit `IgnoresWithin` through the
  sibling and be skipped. Reasoned from the code, not probed. A sibling with unrelated params (`(x: string): any`)
  does not fit `Handed`, so it does not hide a fill. Worth its own ticket; the same per-signature read would fix it.

## Open questions

None.
