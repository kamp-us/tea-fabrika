# Plan: @kalfa/git, the memory fingerprint sees a change made in place (ticket 2759)

This is the kalfa packages (`kalfa/git`), today's tooling. It is not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2759. The finding came from
https://github.com/kamp-us/tea-fabrika/pull/2742, item 2 of
https://github.com/kamp-us/tea-fabrika/issues/2566#issuecomment-7273147180.

**Answer first.** Both memory subjects hand back the live store as their fingerprint (`store.get`). A law reads it
before a call and after, and `toEqual` gets one object twice. Vitest's `eq` returns true on `Object.is(a, b)` before it
looks inside, so a call that writes into the store's own Maps in place is never seen. The fix is to read the store out
as plain data on every read, as the process subject already does with git's text output. One function, `held`, does
that, deep enough that no part of the result is shared with the store. Both subjects use it. The `Seeded.fingerprint`
type changes from `unknown` to `Plain`, so a subject that hands back a live Map or class no longer compiles. A new law,
M8, changes the store in place in each way it can change and checks that the fingerprint moves. Product lines: zero.

## Searched first

- `rg -il "fingerprint|snapshot|in place"` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`,
  `.kalfa/runbooks`: no note decides how a test fingerprint is built. Hits were about other things (patterns on Effect
  services, settings, recorders). [2563](../decisions/2563-each-package-owns-its-own-parts.md) holds: all work stays in
  `kalfa/git`.
- `kalfa/git/GLOSSARY.md` lists "snapshot" as an _Avoid_ word for Commit and Tree, and "fingerprint" as an _Avoid_ word
  for Patch id. So the new function keeps the name it already has in the tests, `held`, and the new type is `Plain`. No
  new domain word. The field `fingerprint` keeps its name: it is the `/test` contract's, and this ticket does not rename
  it.
- The plan before this one, [kalfa-git-memory-split-PLAN.md](./kalfa-git-memory-split-PLAN.md), already worked around
  the bug in M7 by building a fresh store to compare against (its Finding 1). This plan fixes the cause, so M7 compares
  against `held(fresh.store)`.

## How others do it

- **Elm.** Every value is immutable and `==` is structural, so a before-and-after compare of a value always means what
  it says. There is no "same object, changed inside" (Elm guide, "Elm values are immutable"). Our store is meant to be
  an Elm-style value (`ReadonlyMap` fields, every write in `MemoryRepository.ts` makes new Maps), but at run time the
  Maps are mutable, and `readonly` is only a type.
- **Erlang/OTP.** Terms are immutable; the mutable store is an ETS table. A PropEr or QuickCheck state-machine test
  that checks "nothing changed" reads the table out with `ets:tab2list/1`, which copies every object into a fresh list.
  That is copy on read: the reading never shares memory with the table.
- **This repo.** The process subject's fingerprint (`kalfa/git/src/ProcessSeed.test-support.ts:250`) runs
  `git for-each-ref` and `git count-objects -v` each time: fresh text, copy on read. `held` in
  `kalfa/git/src/MemoryRepository.test.ts:239` already copies the store into arrays for M2 and M3, but only one level:
  commits by id alone, tree entries as the live `Tree.Entry` objects, blob bytes as arrays.
- **JavaScript.** `Object.freeze` (MDN) is shallow and freezes properties only. A Map's entries are not properties,
  so a frozen Map still takes `set`. So freezing the store in the seed cannot hold the line. `structuredClone` (MDN) copies Maps,
  Sets and typed arrays deep, which would also fix the bug in one line. It is not picked: it keeps Maps and class
  shapes, so the type guard below cannot tell a clone from the live store, and it drops class prototypes silently.
  `held` gives plain arrays that print well in a failing diff and that a type can check.
- **Vitest 5.1.2** (the lockfile's version). `eq` in `vitest/dist/chunks/index.D5jWOaqm.js` runs custom testers, then
  `if (Object.is(a, b)) return true;` before any look inside. Its Map compare is order-free. That is the whole bug,
  read in the installed source.

## The shape

### `Plain`, in `RepositoryTest.ts` (the `/test` contract)

```ts
/** Data with no live part: text, numbers, bytes, and lists and records of them. A fingerprint is one, read fresh. */
export type Plain =
  | string
  | number
  | boolean
  | null
  | Uint8Array
  | ReadonlyArray<Plain>
  | { readonly [key: string]: Plain };

export interface Seeded {
  // ...
  /** The store read out as plain data when it runs: two reads never share a part, so a change made in place shows (S10, M8). */
  readonly fingerprint: Effect.Effect<Plain>;
}
```

Why this is a guard: TypeScript gives an implicit index signature to an object literal type, never to an interface or a
class. `MemoryRepository.Store`, `ReadonlyMap` and `Commit.Commit` are an interface, an interface and a class, so none
of them is a `Plain`. `fingerprint: store.get` stops compiling. The process subject's `Effect<[string, string]>` is a
`Plain` as it is. A sketch: the builder confirms each of these with `tsc`, and the type law below holds them.

`Uint8Array` is in `Plain` on purpose. The fetch credential law (`Fetch.test-support.ts:1156`) runs `shown` over the
fingerprint, and `shown` decodes a `Uint8Array` as text, so a credential written into a blob is still found. Bytes as
number lists would hide it. A copied `Uint8Array` is still a fresh object, so it holds the bug off as well as a list.

`FetchSeeded.fingerprint` in `Fetch.test-support.ts:126` takes the same type (`import type { Plain }`).

### `held`, moved to `MemorySeed.test-support.ts` and made deep

```ts
/** What a memory store holds, as plain data: each list sorted by key, each byte copied, no part shared with the store. */
export type Held = {
  readonly commits: ReadonlyArray<readonly [string, HeldCommit]>;
  readonly trees: ReadonlyArray<
    readonly [string, ReadonlyArray<readonly [path: string, mode: string, blob: string]>]
  >;
  readonly blobs: ReadonlyArray<readonly [string, Uint8Array]>;
  readonly refs: ReadonlyArray<readonly [string, string]>;
  readonly shallow: ReadonlyArray<string>;
};

type HeldSignature = {
  readonly name: string;
  readonly email: string;
  readonly seconds: number;
  readonly offset: string;
};

type HeldCommit = {
  readonly tree: string;
  readonly parents: ReadonlyArray<string>;
  readonly author: HeldSignature;
  readonly committer: HeldSignature;
  readonly message: string;
};

export const held = (store: MemoryRepository.Store): Held => ({
  /* each Map to a sorted list; content.slice() */
});
```

Calls taken here, each one line:

- **Type aliases, not interfaces,** so `Held` is a `Plain` (the implicit index signature rule above).
- **Sorted by key.** Today's fingerprint compares Maps, and Vitest's Map compare is order-free. Sorting keeps that
  meaning: the same content in a new order is no write. Default string order is enough; any total order works.
- **Every commit field,** not the id alone. A commit replaced under its own id is a change; today's `held` misses it.
- **Tree entries as `[path, mode, blob]` text,** not the live `Tree.Entry`.
- **Bytes copied with `slice()`.**

`MemoryRepository.test.ts` drops its own `Held` and `held` (lines 230 to 245) and imports these. M2 and M3 read the same
way, one level deeper.

### The two seeds, split so a law can reach the store

```ts
/** A history as a store, with the id and tree id each of its commits got. */
export interface Built { readonly store: MemoryRepository.Store; readonly ids: ...; readonly trees: ... }

/** A seeded memory store, and the store service it reads, so a law can change the store under it. */
export interface Opened<S> {
  readonly seeded: S;
  readonly current: MemoryRepository.MemoryStore["Service"];
}

export const seedBuilt = (built: Built, config: Settings.Settings): Effect.Effect<Opened<Seeded>, never, Scope.Scope | Digest.Digest>;

export const seedFetchBuilt = (
  there: Built,
  here: Built,
  config: Settings.Settings,
): Effect.Effect<Opened<FetchSeeded>, never, Scope.Scope | Digest.Digest>;

export const memorySubject: Subject = {
  seed: (history, config) =>
    builtFor(history).pipe(
      Effect.flatMap((built) => seedBuilt(built, config)),
      Effect.map(({ seeded }) => seeded),
      Effect.provide(NodeCrypto.layerDigest),
    ),
};
// memoryFetchSubject: build both, then seedFetchBuilt, then `.seeded`. Same body as today otherwise.
```

Inside both: `fingerprint: Effect.map(current.get, held)`. The fingerprint is written once per seed function, and the
laws run the very code the subjects run.

### M8 opens a store so it can change it with no cast

A law must not change a cached store (`builtOnce` shares it between seeds, M7), and `MemoryRepository.empty` shares
its empty tree's inner Map with every store built from it. So M8 first copies the built store into fresh Maps it holds
as `Map`, all the way down:

```ts
// In MemoryRepository.test.ts, a sketch.
const open = (store: MemoryRepository.Store) => {
  const commits = new Map(store.commits);
  const trees = new Map([...store.trees].map(([id, entries]) => [id, new Map(entries)] as const));
  const blobs = new Map([...store.blobs].map(([id, bytes]) => [id, bytes.slice()] as const));
  const refs = new Map(store.refs);
  const shallow = new Set(store.shallow);

  return { store: { commits, trees, blobs, refs, shallow }, commits, trees, blobs, refs, shallow };
};
```

The law seeds with `open(fresh).store` and changes the store through its own `Map` handles. No `as`, no `readonly`
cast. The cell in `MemoryRepository.layer` holds that same object (`Cell.make(store)`, `MemoryRepository.ts:794`), so
the change is in place in the store the seed reads.

## One value traced: class (v), a ref moved in place, on "a line", memory subject

1. `build(shape.history)` gives a store with, say, 5 commits and `refs/heads/main` at commit 4.
2. `open` copies it; `seedBuilt(opened, settings())` gives `seeded` and `current`.
3. Setup for (v): `refs.set(M8_REF, ids[0])`. Then `before = yield* seeded.fingerprint`: `current.get` answers the
   opened store; `held` makes fresh arrays, `refs` sorted, holding `["refs/M8/Moved", ids[0]]`.
4. The change: `refs.set(M8_REF, ids[1])`, on the same Map. The cell still holds the same store object.
5. `after = yield* seeded.fingerprint`: `held` reads the Map now: `["refs/M8/Moved", ids[1]]`.
6. `expect(after).not.toEqual(before)`: the lists differ, green.

On main, steps 3 and 5 both answer the one store object. `toEqual` hits `Object.is` and says equal, so the law is red.
That is the ticket's "done when".

## Generators

M8 reuses `textureArb` and `shapes(texture)` (all 13 shape classes, the empty store included), runs on both memory
subjects, and walks a fixed list of change classes. Each class sets up what it needs first, outside the measured
step, so every class reaches every shape, the empty store too. Each class must pass every shallower check and reach
its own: the "passes" note names the weaker fingerprint that would miss it.

The quiet side:

- **(q)** no change: two reads are equal, and not one object (`not.toBe`).
- **(o)** the same content in a new order: `current.set` a store whose Maps hold the same entries reversed. Equal.

The change side, each made in place through the opened handles:

- **(r)** a ref added: `refs.set(new name, id)`. Passes only the old reference fingerprint.
- **(v)** a ref moved: set up a ref, read, then set it to another id. Passes a fingerprint of ref names alone.
- **(d)** a ref deleted: set up, read, `refs.delete`.
- **(s)** a shallow mark added: `shallow.add(id)`.
- **(u)** a shallow mark removed: set up, read, `shallow.delete`.
- **(c)** a commit added under a new id: `commits.set`.
- **(k)** a commit replaced under its own id, its message changed: set up, read, `commits.set(sameId, new Commit({
  ...old, message }))`. Passes today's `held`, which lists commit ids alone.
- **(x)** a tree added: `trees.set(new id, new Map())`.
- **(e)** an entry added to a held tree's own Map (the empty tree's copy): passes a fingerprint of tree ids alone.
- **(w)** an entry replaced: set up an entry, read, set the same path to another blob. Passes a fingerprint of tree
  paths alone.
- **(n)** a blob added: `blobs.set`.
- **(b)** a byte of a held blob changed: set up a blob of 3 bytes, read, `bytes[0] ^= 1`. Passes a fingerprint that
  copies the blobs Map but keeps the live `Uint8Array`.

Ids for setup are fixed 40-hex values decoded through `CommitId`, `Tree.TreeId` and `Tree.BlobId`. The fingerprint
does not check that an id names anything, so no hashing is needed.

Cost: one seed per shape per subject per run, with the classes run one after another on it. Each class compares
against the read just before its own change, so earlier changes do not matter. That is 26 seeds a run, 2,600 at 100
runs, each a `Layer.build` with no hashing beyond `build` (`node:crypto`). M7 does more and stays well under its
budget.

## Laws

| Law                                                                                                                                                                                                                                                                                      | Kind                         | Inputs                                                                                                                                                                    | Plant (turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | File                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| M8 a change made in place moves the fingerprint, on both memory subjects: each change class reads unequal to the read before it, and the quiet classes read equal                                                                                                                        | test, generated              | `textureArb`, all 13 shapes, classes (q) (o) (r) (v) (d) (s) (u) (c) (k) (x) (e) (w) (n) (b), 100 runs; the first check is that the class labels run equal the fixed list | `fingerprint: current.get` in `seedBuilt`, every change class red (needs a cast past the type law, so plant it with `as never`); the same in `seedFetchBuilt` only, red on the fetch half alone; `held` lists commit ids alone, (k) red; tree entries kept as live `Entry`, no class (the field is readonly; see "What this cannot tell us"); tree ids alone, (e) red; paths alone, (w) red; bytes not copied, (b) red; ref names alone, (v) red; drop the sort, (o) red; add a read counter to `held`, (q) red | `MemoryRepository.test.ts`           |
| M7 unchanged in claim, now compares `held(fresh.store)`                                                                                                                                                                                                                                  | test, generated              | as today                                                                                                                                                                  | as today (cache the cell, (b) red; key the cache by label, (a) red)                                                                                                                                                                                                                                                                                                                                                                                                                                             | `MemoryRepository.test.ts`           |
| M2, M3 unchanged in claim, read through the moved `held`                                                                                                                                                                                                                                 | test                         | as today                                                                                                                                                                  | as today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `MemoryRepository.test.ts`           |
| T-fingerprint: a `Seeded` or `FetchSeeded` whose fingerprint answers the live store, a `ReadonlyMap` or a `Commit` does not compile; `Held` and the process subject's `[string, string]` do                                                                                              | type                         | the exact expressions, compiled only                                                                                                                                      | widen `Plain` to `unknown`: the `@ts-expect-error` lines go unused, `tsc` red; make `Held` an interface: the "compiles" line red                                                                                                                                                                                                                                                                                                                                                                                | `RepositoryTest.types.test.ts` (new) |
| K4 unchanged: `/test` exports `FetchTest`, `settings`, `suite` at run time (`Plain` is a type, so `Object.keys` does not list it)                                                                                                                                                        | test                         | scenario                                                                                                                                                                  | export a value `held` from `RepositoryTest.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `Package.test.ts`                    |
| One-off proof that the fix reaches the shared laws: plant `(store.commits as Map<...>).set(made.id, made)` in `withCommit`'s `NoSuchCommit` path (`MemoryRepository.ts:671`). On main, `memory ... S12` stays green; with this PR, it goes red at `refusedWrite`'s "nothing was written" | test, by hand, not committed | the existing S12 run                                                                                                                                                      | (this is the plant)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | the PR body: both runs' S12 lines    |

Every other law that reads `seeded.fingerprint` (S10, S12, S27, S28, S32, S33, the rebase, squash, commit edit and fetch
groups) keeps its claim and its code. It only gets sharper on memory.

## Files

| File                                         | Change                                                                                                                                                                                                                  | Product lines expected |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/git/src/RepositoryTest.ts`            | `Plain` type; `Seeded.fingerprint: Effect.Effect<Plain>`; its doc line. About 15 lines                                                                                                                                  | 0                      |
| `kalfa/git/src/Fetch.test-support.ts`        | `FetchSeeded.fingerprint: Effect.Effect<Plain>` and its doc line; one type import. About 3 lines                                                                                                                        | 0                      |
| `kalfa/git/src/MemorySeed.test-support.ts`   | `Held`, `held` (moved and made deep); `Built` and `Opened` exported; `seedBuilt`, `seedFetchBuilt`; both subjects call them; fingerprint is `Effect.map(current.get, held)`. About 70 lines added, 20 changed           | 0                      |
| `kalfa/git/src/MemoryRepository.test.ts`     | drop local `Held` and `held`, import them; M7's three compares take `held(fresh.store)` and its "Finding 1" comment goes; header comment names M8; M8 with `open` and the class list. About 130 lines added, 20 removed | 0                      |
| `kalfa/git/src/RepositoryTest.types.test.ts` | new: the type law. About 40 lines                                                                                                                                                                                       | 0                      |
| `kalfa/git/README.md`                        | the `/test` paragraph (lines 532 to 537): one sentence that `Seeded.fingerprint` is the store read out as `Plain` data each time, never the store itself                                                                | 0                      |

Not touched: `SharedLaws.test-support.ts` (ticket https://github.com/kamp-us/tea-fabrika/issues/2760 splits it next),
`ProcessSeed.test-support.ts` (its fingerprint is already fresh text and already a `Plain`), `MemoryRepository.ts`.

## Size

One slice; it lands whole, about 1 agent hour.

1. Laws first: the type law and M8, committed red against main's subjects (the type law red by `tsc`, M8 red on every
   change class). Then `Plain`, `held`, `seedBuilt`, `seedFetchBuilt`, M7's compares, the README line. Then the one-off
   S12 plant, run on both sides, and its result in the PR body.

Checks: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/git`, then
`nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`. The PR body gives
`MemoryRepository.test.ts`'s CI time before and after; it must stay under the 20 s per-file bar the split plan used.

## Is this a setting?

No. How a test reads a store is how the laws work, not a choice a person makes per machine.

## What fact is lost if it is not recorded now

None. This is test code; nothing is written that a later read would miss.

## New names

No glossary entry. `Plain` and `held` are test-contract type and function names, not words of the git domain. "Held"
already names this in the tests. "Snapshot" and "fingerprint" are kept out of new names, as the glossary asks.

## Calls taken

- **Tighten the contract type to `Plain`** (80%). It turns this bug's whole class into a compile error for any future
  subject, at about 20 lines. The doubt: it is a change to a `/test` type. Nothing outside `kalfa/git` writes a
  subject (searched: no `Subject` or `fingerprint` use outside the package), so no caller breaks.
- **`held` over `structuredClone`** (85%). Either fixes the bug. `held` is already here, prints as readable lists, and
  is a `Plain`, so the type guard works. `structuredClone` would need `Plain` to allow Maps, which lets the live store
  back in.
- **Bytes stay `Uint8Array` copies** (85%), so the fetch credential law still reads blob text.
- **Sort by key** (90%), to keep today's order-free meaning.
- **M8 lives in `MemoryRepository.test.ts`, not in the shared laws** (95%). Only the memory store can be changed in
  place; the process store is files, read fresh. And the shared-laws file is about to be split by 2760.

## Validation

- M8 red on main's subjects for every change class; green after.
- The S12 one-off: green on main with the plant, red with this PR and the plant. This proves the fix reaches a shared
  law, not only M8.
- Every law name in the package's JSON report is unchanged, plus M8 and the type file.

## What this cannot tell us

- A change in place to a field of a `Tree.Entry` or a `Commit` object itself (as opposed to a Map slot). Those fields
  are `readonly` in their types, so only a cast can write one, and M8 makes no casts. `held` copies every field into
  text, so such a change would still show; there is just no law that makes one.
- Whether product code ever writes in place. Today it does not: every write in `MemoryRepository.ts` builds new Maps.
  This plan only makes sure the laws would see it if it did. A lint rule against casting away `Readonly` in
  `MemoryRepository.ts` would be the guard on the product side; it is not in this ticket.
- The process subject's fingerprint sees refs and object counts, not object content. A process write that replaced an
  object's content under the same name is out of its reach. git's objects are named by their content, so that needs a
  broken git, and it is not this ticket.

## Open questions

None for the owner. Every call above picks how the code does what the ticket says.

## Findings

None found outside the ticket.
