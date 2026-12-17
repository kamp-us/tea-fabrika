# Plan: ticket 2789, git's ref order and in-the-way rule live once, in `@kalfa/git/Ref`

Ticket https://github.com/kamp-us/tea-fabrika/issues/2789. Version: today's tooling (`kalfa/git`, `kalfa/codehost`).
Branch `fabrikalfa/git-ref-order`, read on `origin/main` at `a03d07f`. Installed: effect 4.1.3 (patched).

**Doubt first (75%).** The ticket says "export `byCodePoints` and `isBeside`". This plan exports two things with
other names and one deeper shape: `Ref.Order` (Effect's own name for a module's order) and `Ref.inTheWay(ref, among)`,
which answers the first ref in the way, by git's order. Every product caller does "filter by beside, sort, take the
first", so one call holds the whole rule; the pair test stays private. If the lead wants the ticket's two exports
as written, only slice 1's export list and the callers' one line each change; the laws stay.

```ts
// The whole idea, as a sketch. kalfa/git/src/Ref.ts gains two exports:
export const Order: Ordering.Order<RefName>; // git's order: by UTF-8 bytes
export const inTheWay: (ref: RefName, among: Iterable<RefName>) => Option.Option<RefName>; // first one git cannot hold beside `ref`

// Each of the four copies becomes one line, for example in MemoryHost:
const other = Ref.inTheWay(ref, [...HashMap.keys(store.branches)].map(toRef));
```

## The answer

- Five copies on main `a03d07f`, not three: `byCodePoints` at `kalfa/codehost/src/MemoryHost.ts:374` and
  `kalfa/codehost/src/github/Commit.ts:313`; `isBeside` at `MemoryHost.ts:390`, `Commit.ts:322`,
  `kalfa/git/src/MemoryRepository.ts:202`, and the GitHub stand-in `kalfa/codehost/src/github/GitData.test-support.ts:354`
  (the ticket missed this one). `MemoryRepository.ts:691` already sorts with the package's own `byBytes`
  (`kalfa/git/src/internal/object.ts:39`).
- `Ref.Order` is built from that `byBytes`, so the package keeps one byte rule. `Ref.inTheWay` holds the folder rule.
  Both take `RefName`, never `string`: a checked name has no lone surrogate, so code point order and UTF-8 byte order
  are the same order for it (the comment both codehost copies carry), and the type says so.
- The callers work in full ref names. MemoryHost maps its branches with `toRef`. Commit.ts reads GitHub's
  matching-refs answer as `RefName` at the route, so a name git refuses is caught where it is read.
- `@kalfa/git` gains no import. It stays the lowest-ranked kalfa package (`kalfa/AGENTS.md`, law K1 in
  `kalfa/git/src/Package.test.ts`). Codehost already imports `@kalfa/git/Ref`.
- Two new laws in a new file, `kalfa/git/src/Ref.test.ts`, with generated names and outside oracles. H3, GC8, GC6, the
  shared moveRef law and P9 stay green unchanged; GC6 gains one class.

## How others do it

- **git, the order.** `ref-filter.c` (`cmp_ref_sorting`, line 3541 on master) compares ref names with `strcmp`
  (or `memcmp`), so `git for-each-ref` sorts by bytes. For UTF-8 text, byte order is code point order. Our own vector,
  `kalfa/git/src/fixtures/check-ref-format-2.40.1.json`, and README line 36 already say refs read back "sorted by
  UTF-8 bytes, as git sorts".
- **git, in the way.** `refs.c`, `refs_verify_refname_available` (line 2982 on master): it walks each folder above
  the new name and refuses if a ref is there, then seeks to `name/` and refuses at the first ref under it. Both fail
  with `'%s' exists; cannot create '%s'`. A ref "isn't considered to conflict with itself" (its own comment). A ref
  above and a ref below can never both exist, and the one above is a byte prefix of the asked name, so "the smallest
  by bytes among above and below" is the ref git names. That is what `inTheWay` answers.
- **Effect.** A data module exports its order as `Order`: `SemVer.Order`, `Duration.Order`, `DateTime.Order` (see
  `.kalfa/patterns/effect-reach-for-what-ships.md`, the SemVer row). Our own `next/packages/libfabrika/src/Id.ts:200`
  does the same, importing Effect's module as `Ordering`. `Order.make` in 4.1.3
  (`node_modules/effect/src/Order.ts`) wants `-1 | 0 | 1`, so the build turns `byBytes`'s difference into its sign.
- **Elm and Erlang/OTP.** Nothing to borrow: neither has refs. Erlang compares binaries byte by byte, which is the
  same order.

## The shape

Sketch of the additions to `kalfa/git/src/Ref.ts`. Doc comments follow the file's style: `@category instances` for
`Order`, `@category combinators` for `inTheWay`. The pair test stays private, so it has no doc comment.

```ts
import { Option, Result, Schema } from "effect";
import * as Ordering from "effect/Order";

import { byBytes } from "./internal/object.ts";

/**
 * git's order for ref names: by their UTF-8 bytes, as `git for-each-ref` sorts.
 *
 * **Details**
 *
 * JavaScript's `<` sorts by UTF-16 units, which puts a character outside the Basic Multilingual Plane before one from
 * U+E000 to U+FFFF; git puts it after.
 *
 * @category instances
 */
export const Order: Ordering.Order<RefName> = Ordering.make((a, b) => {
  const delta = byBytes(a, b);

  return delta < 0 ? -1 : delta > 0 ? 1 : 0;
});

// git cannot hold both: one is a folder of the other. A name is never in its own way.
const isInTheWay = (other: RefName, ref: RefName): boolean =>
  other.startsWith(`${ref}/`) || ref.startsWith(`${other}/`);

/**
 * The first ref of `among` that git cannot hold beside `ref`, by `Order`, or none.
 *
 * **Details**
 *
 * A ref is in the way when it is a folder of `ref` (`refs/heads/a` for `refs/heads/a/b`) or sits in `ref`'s folder
 * (`refs/heads/a/b` for `refs/heads/a`). A name that only starts with the same text (`refs/heads/ax`) is not, and
 * `ref` itself is not. It is the ref git names in `'<other>' exists; cannot create '<ref>'`.
 *
 * @category combinators
 */
export const inTheWay = (ref: RefName, among: Iterable<RefName>): Option.Option<RefName> =>
  Option.fromUndefinedOr([...among].filter((other) => isInTheWay(other, ref)).toSorted(Order)[0]);
```

`Option.fromUndefinedOr` exists in 4.1.3 (`node_modules/effect/src/Option.ts:1140`).

Callers, sketched:

```ts
// kalfa/git/src/MemoryRepository.ts
// point (line 218): refuse when anything is in the way
if (Option.isSome(Ref.inTheWay(ref, store.refs.keys()))) { ... "ref-conflict" ... }
// moveRef (line 691)
const other = Option.getOrUndefined(Ref.inTheWay(move.ref, store.refs.keys()));
// refsAt (line 331): sort refs by git's order, not the bare byte helper
.sort(([a], [b]) => Ref.Order(a, b))

// kalfa/codehost/src/MemoryHost.ts, lease, NewBranch
const other = Ref.inTheWay(ref, [...HashMap.keys(store.branches)].map(toRef));
return Option.match(other, { onNone: () => Result.succeed(undefined), onSome: (other) => Result.fail(new RefInTheWay({ ref, other })) });

// kalfa/codehost/src/github/Routes.ts
export const MatchingRefs = GitHub.route("GET /repos/{owner}/{repo}/git/matching-refs/{ref}", {
  success: Schema.Array(Schema.Struct({ ref: Ref.RefName })),
});

// kalfa/codehost/src/github/Commit.ts, inTheWay: names are RefName now
const names = found.map((each) => each.ref);
// keep: every name starts with `refs/heads/<top>`, else HostUnreadable
if (names.includes(ref)) return RefMoved;
return Option.map(Ref.inTheWay(ref, names), (other) => new RefInTheWay({ ref, other }));
// The BranchName decode of `other` and its HostUnreadable go: `other` is already a RefName.

// kalfa/codehost/src/github/GitData.test-support.ts, postRef: the stand-in reads the posted name as a RefName
const name = Option.getOrUndefined(Schema.decodeUnknownOption(Ref.RefName)(body["ref"]));
if (name !== undefined && repo.refs.has(name)) return 422 "Reference already exists";
if (name === undefined || !name.startsWith("refs/heads/") || Option.isSome(Ref.inTheWay(name, refNames))) return 422 "Reference cannot be created";
```

The stand-in's `repo.refs` keys are `string`. The build either types them `RefName` where the stand-in sets them, or
decodes them once in `postRef`; the first is cleaner if it stays inside that file. Its call, one line in the PR body.

### Two behavior changes, both on purpose

1. **A matching-refs answer with any name git refuses is `HostUnreadable`.** Today only a refused name that is in
   the way fails; one that is not in the way is ignored. The route now reads every name as a `RefName`, and an
   answer that fails to decode is `HostUnreadable` with the client's failure as its hidden cause
   (`kalfa/codehost/src/github/Client.ts:79`). That matches H3 in `CodeHostGitHub.test.ts:191`: "one the core's words
   refuse ... fails ... with HostUnreadable". GitHub holds only git refs, so a real answer never has one. 80%.
2. **A ref `refs/heads/HEAD` in the way of a new branch `HEAD/x` is `RefInTheWay`, not `HostUnreadable`.** Today
   Commit.ts decodes the ref in the way as a `BranchName`, which refuses `HEAD`. git holds such a ref
   (`git update-ref refs/heads/HEAD` works; only `git branch` refuses the name), and `RefInTheWay.other` is a `RefName`
   (`kalfa/git/src/Repository.ts:225`). A leading `-` cannot reach this line: Commit.ts keeps only names under
   `refs/heads/<top>`, and `top` is the first part of a `BranchName`, which never starts with `-`. MemoryHost cannot
   hold `refs/heads/HEAD` (its keys are `BranchName`), so the two adapters cannot disagree on it. GC8 gains this case
   (amended in fix round 1). 85%.

## One value traced through

MemoryHost, `NewBranch` with branch `a`. The store holds branches `a/\u{1F600}`, `a/ｚ`, `ax`, `a-b`.

1. `lease` finds no branch `a`, so no `RefMoved`.
2. `[...keys].map(toRef)` gives `refs/heads/a/😀`, `refs/heads/a/ｚ`, `refs/heads/ax`, `refs/heads/a-b`.
3. `inTheWay(refs/heads/a, ...)` keeps the two that start with `refs/heads/a/`. `ax` and `a-b` only share text.
4. `Order` sorts the two: `ｚ` (U+FF5A) is `EF BD 9A`, `😀` is `F0 9F 98 80`, so `refs/heads/a/ｚ` comes first. JavaScript's
   `<` would answer `😀` first: its first UTF-16 unit is `D83D`, below `FF5A`.
5. `lease` fails `RefInTheWay { ref: "refs/heads/a", other: "refs/heads/a/ｚ" }`. The GitHub adapter, fed the same
   refs over two pages, answers the same; real git, through the shared moveRef law, names the same.

## Laws

| id                                                                   | Kind                                                             | Law                                                                                                                                                                                                                                              | Inputs                                | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G10                                                                  | test, `kalfa/git/src/Ref.test.ts`                                | `Ref.Order` answers the sign of `Buffer.compare` on the two names' UTF-8 bytes, for every pair drawn; it is 0 only for the same name                                                                                                             | generated, classes (a) to (d)         | `(a, b) => (a < b ? -1 : 1)`: red by (a) and (d). `a.localeCompare(b)`: red by (b). Compare part by part, split on `/`: red by (b). Compare lengths first: red by (c)                                                                                                                                                                                                                  |
| G11                                                                  | test, `kalfa/git/src/Ref.test.ts`                                | `Ref.inTheWay(ref, among)` answers the smallest by `Buffer.compare` of the names in `among` whose `/`-split parts are a strict leading run of `ref`'s, or have `ref`'s parts as one; none when there is none; whatever order `among` is drawn in | generated, classes (e) to (j)         | `a.startsWith(b) \|\| b.startsWith(a)` (no `/`): red by (h). Count `ref` itself (`a === b \|\| ...`): red by (e). (Dropping `a !== b` changes nothing: ``startsWith(`${b}/`)`` already leaves the same name out.) Only refs below `ref`: red by (f). Only one folder down: red by (g). First in `among`'s order, unsorted: red by (g). Sort with `<`: red by (g) with (a)'s characters |
| G12                                                                  | type, `kalfa/git/src/Ref.types.test.ts`                          | `Ref.Order` is `Order<RefName>` and `Ref.inTheWay` takes `RefName`: a plain `string` does not compile (`// @ts-expect-error`)                                                                                                                    | none needed, a type                   | Widen either to `string`                                                                                                                                                                                                                                                                                                                                                               |
| GC6                                                                  | test, existing in `kalfa/codehost/src/github/Commit.test.ts:394` | gains class (k): a matching-refs page that holds a name git refuses that is **not** in the new branch's way gives `HostUnreadable` and sends no ref write                                                                                        | the existing `gitDataScene` generator | Keep `MatchingRefs`'s `ref` as `Schema.String` and decode only the ref in the way: (k) makes a commit                                                                                                                                                                                                                                                                                  |
| H3, GC8, GC4, shared moveRef law, P9, `MemoryRepository.test.ts:162` | test, existing                                                   | unchanged, stay green; GC8 gains the `HEAD/x` case of behavior change 2                                                                                                                                                                          | as today                              | They check that each caller is wired to `Ref`, not the rule itself: G10 and G11 are what turn red on a wrong `Order` or `inTheWay`. Not every wrong rule reaches them: the shared moveRef law (S13) stays green with `<` order, and H3 on MemoryHost stays green with the `/` dropped (both seen by the review). GC8's `HEAD/x` case turns red on the old `BranchName` decode          |

Why no lint law for "one definition": a copy can come back under any name, so a rule that bans the names
`isBeside` or `byCodePoints` only catches a retype of these words, and no other oxlint rule finds a copied
function. The review holds it. 85%.

Oracles stay outside the code under test: `Buffer.compare` (Node's own bytes, not `TextEncoder` through `byBytes`)
and a part-list compare written in the test. The test file may import `node:buffer`; K1 limits the package's
product imports, and test files already import Node (`Package.test.ts:1`).

## Generators

Names are built from the existing `partArb` and the accepted classes in `kalfa/git/src/History.values.test-support.ts:128`
and `:136`, so every drawn name is a `RefName`. Each law first checks that its draw reached every class, as G2 does.

- (a) Two names that differ first at a character from U+E000 to U+FFFF against one outside the Basic Multilingual
  Plane: UTF-16 order and byte order disagree.
- (b) Two names that differ first at `-` or `.` against `/` (`refs/heads/p-x` and `refs/heads/p/x`): `-` (0x2D) and
  `.` (0x2E) come before `/` (0x2F) by bytes, while a part-by-part compare puts `p/x` first.
- (c) One name a text prefix of the other, no `/` between (`refs/heads/p` and `refs/heads/px`): the shorter one comes
  first.
- (d) The same name twice, as two different string values: 0.
- (e) `among` holds `ref` itself: not in the way.
- (f) `among` holds a folder of `ref` (`refs/heads/p` for `refs/heads/p/q`): in the way.
- (g) `among` holds two or more refs below `ref`, some several folders deep, drawn with (a)'s characters, shuffled:
  the smallest by bytes is answered, not the first drawn nor the smallest by `<`.
- (h) `among` holds text-prefix decoys that sort before the true answer: `refs/heads/p-x` and `refs/heads/p.x`
  beside the true `refs/heads/p/x`. A rule without the `/` answers a decoy.
- (i) `among` holds siblings of `ref` in its own folder (`refs/heads/f/x` for `refs/heads/f/y`): none in the way.
- (j) `among` is empty, or only decoys and siblings: none.
- (k) For GC6, in `kalfa/codehost/src/github/GitDataWorld.test-support.ts`: a matching-refs page with one more name
  that starts with the new branch's first part, is not in its way, and that git refuses (`${freshRef}x.lock`). It
  passes the "starts with the asked first part" check (`Commit.ts:343`), so it reaches the `RefName` decode. The
  reach count there (`world.refused.length === 10`, line 517) becomes 11.

(c) and (a) together: draw some pairs where the longer name by bytes is the shorter by UTF-16 units (a wide or
astral character in one, plain letters in the other), so a "compare `.length` first" plant cannot pass by luck.

## Files

| File                                                     | Change                                                                                                                         | Product lines expected |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `kalfa/git/src/Ref.ts`                                   | add `Order`, private `isInTheWay`, `inTheWay`, two imports                                                                     | +30                    |
| `kalfa/git/src/MemoryRepository.ts`                      | drop `isBeside` (:201-202); `point`, `moveRef`, `refsAt` call `Ref`                                                            | -3 net                 |
| `kalfa/git/src/Ref.test.ts`                              | new: G10, G11 and their generators                                                                                             | 0 (test, about 120)    |
| `kalfa/git/src/Ref.types.test.ts`                        | new: G12                                                                                                                       | 0 (test, about 15)     |
| `kalfa/git/README.md`                                    | one line beside the `readRefs` line: `Ref.Order` and `Ref.inTheWay`                                                            | 0 (prose, 2)           |
| `kalfa/git/GLOSSARY.md`                                  | the word "Ref in the way", below **Branch**                                                                                    | 0 (prose, 4)           |
| `kalfa/codehost/src/MemoryHost.ts`                       | drop `byCodePoints` and `isBeside` (:373-390); `lease` calls `Ref.inTheWay`                                                    | -18 net                |
| `kalfa/codehost/src/github/Routes.ts`                    | `MatchingRefs` reads `ref` as `Ref.RefName`; one import                                                                        | +1                     |
| `kalfa/codehost/src/github/Commit.ts`                    | drop both copies (:312-322); `inTheWay` works on `RefName`, no `BranchName` decode of `other`; its doc comment says "by bytes" | -15 net                |
| `kalfa/codehost/src/github/GitData.test-support.ts`      | drop `isBeside` (:353-354); `postRef` calls `Ref.inTheWay`                                                                     | 0 (test support, -2)   |
| `kalfa/codehost/src/github/GitDataWorld.test-support.ts` | class (k), count 10 to 11                                                                                                      | 0 (test support, +10)  |
| `kalfa/codehost/src/github/Commit.test.ts`               | GC6's title names (k); plant comment gains its plant                                                                           | 0 (test, 2)            |

Kept on purpose: `kalfa/git/src/History.values.test-support.ts:39` has its own `byBytes`. It is the shared laws'
oracle, run against real git too, so it must not share the product's rule. Not touched.

Other lane: ticket 2723 (the duration schema) works in `@kalfa/git` at the same time, around
`kalfa/git/src/Settings.ts`, and maybe `Values.test.ts`, `Package.test.ts` and the rules files. This plan touches none
of those; that is why the new laws go in a new `Ref.test.ts`, not in `Values.test.ts` beside G2. `kalfa/git/README.md`
is the one file both could edit; a one-line change merges cleanly. Open codehost PRs
https://github.com/kamp-us/tea-fabrika/pull/2916 and https://github.com/kamp-us/tea-fabrika/pull/2918 touch none of
these files (checked with the files list of each).

## Size

1. **One slice, whole.** Laws first (G10, G11, G12, GC6 class (k)), then `Ref.ts`, then the four callers. About 25
   product lines removed net, 150 test lines added. About 1 to 1.5 agent hours. It does not split well: the exports
   alone leave the copies in place, which is the bug.

Checks at the end: `pnpm format`, `pnpm lint`,
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/git --filter=@kalfa/codehost`, then
`nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`. The shared moveRef law's real-git run is
an integration test; CI runs it.

## Glossary

For `kalfa/git/GLOSSARY.md`, after **Branch**:

> **Ref in the way**:
> A ref git cannot hold beside another, because one is a folder of the other: `refs/heads/a` and `refs/heads/a/b`.
> A ref that only starts with the same text, `refs/heads/ax`, is not in the way. A write that would make both fails.
> _Avoid_: beside, conflicting ref, D/F conflict

`RefInTheWay` (the error) already uses the words; the glossary never defined them.

## Calls made here

- **Export `Order` and `inTheWay`, not `byCodePoints` and `isBeside`.** Effect's name for an order; one call for the
  rule every caller repeats. 75%, see the doubt at the top.
- **Both take `RefName`, callers convert.** Makes the lone-surrogate gap between "code points" and "bytes" impossible
  rather than commented. 85%.
- **Build `Order` on the package's existing `byBytes`.** One byte rule in the package. 90%.
- **Decode matching-refs names at the route.** Parse where read, per H3's words. 80%.
- **Switch `refsAt`'s sort to `Ref.Order`.** Same behavior, one more caller of the one rule; it is in a file this
  change already edits. 80%.
- **No lint law.** Why above. 85%.

## Findings

- The ticket lists three places; there are four `isBeside` copies. The fourth is the GitHub stand-in,
  `kalfa/codehost/src/github/GitData.test-support.ts:354`. This plan covers it.
- Today Commit.ts answers `HostUnreadable` for a real ref in the way that is no branch name, `refs/heads/HEAD` below
  a new branch `HEAD/x` (`Commit.ts:355`, `Schema.decodeUnknownEffect(Ref.BranchName)(other)`). git holds such refs.
  This plan fixes it as behavior change 2 above, since the line goes anyway.

## What this plan cannot tell us

- Whether real GitHub's matching-refs ever answers a name `RefName` refuses. GitHub stores git refs, so it should not;
  no recorded answer proves it.
- Whether a future `@kalfa/git` caller needs the pair test on its own. None does today; it can be exported then.

## Unresolved questions

- Exports named `Order` + `inTheWay`, or ticket's `byCodePoints` + `isBeside`?
- OK that any refused name in a matching-refs answer is now `HostUnreadable`?
