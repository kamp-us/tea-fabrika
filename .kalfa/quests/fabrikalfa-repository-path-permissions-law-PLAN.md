Plancheck-Version: 3

# Plan: fabrikalfa, a law that runs a real Permissions check over drawn repository paths (ticket 2917)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2917, found while planning https://github.com/kamp-us/tea-fabrika/issues/2890
(merged as https://github.com/kamp-us/tea-fabrika/pull/2916). Version: `fabrikalfa/`, neither `next/` nor today's frozen version
(decision 2626). effect and `@effect/vitest` 4.1.3 as in `pnpm-lock.yaml`, fast-check 4.10.2. Built on main as it is: draft
https://github.com/kamp-us/tea-fabrika/pull/2879 is not merged, and this plan neither needs nor copies its files. The pull request says
`Closes #2917`.

The law runs in fabrikalfa because fabrikalfa is the one place allowed to import both packages. `@kalfa/codehost` may not import
`@kalfa/permissions` (its law K1 in `kalfa/codehost/src/Package.test.ts`, decision 1796), so codehost's V12 only copies Permissions' id rule
(`^[^\s#:]+$` under `u`). The ticket calls that law V11; in the code it is V12 (`kalfa/codehost/src/Values.test.ts`), and V11 is the
drawn actions law (Findings 1).

```ts
// The whole idea, a sketch. A tiny model of the test's own, a real check, a real memory store.
const path = drawn; // Arbitrary.schema(RepositoryPath.RepositoryPath)
const ask = AccessGrant.ask(path, ["read"], { proof: AskProof });
const seeded = MemoryStore.layer(model, [
  { subject: "asker:lead", relation: "reader", object: `repository:${path}` },
]);

yield * MayRead.check("asker:lead", ask.object).pipe(Effect.provide(seeded)); // a proof, object `repository:${path}`
yield * MayRead.check("asker:lead", ask.object).pipe(Effect.provide(empty)); //  fails Denied
// Never a defect: a defect here means codehost made a path Permissions will not take as an id.
```

## How others do it

- **The joining side tests the agreement.** When two modules must agree and neither may import the other, the module that uses both runs
  the real pair together. Fowler calls the narrow form a contract test (https://martinfowler.com/bliki/ContractTest.html); Pact runs the
  consumer's real calls against the provider (https://docs.pact.io/). Here the two parties run in one process, so the real pair is cheap: no
  recorded contract, just both packages.
- **Property tests over the real thing.** QuickCheck, which Erlang's PropEr and Elm's `elm-test` fuzzers follow, draws inputs and checks a
  property of the real code rather than a copy of a rule. Effect's own form is `Arbitrary.schema`, which draws from the schema's own rule
  and pattern; codehost's V12 already samples `RepositoryPath` that way.
- **This repo already settled it.** Decision 1796 ("Consequences"): Secrets reads a proof by its `object` field without importing
  Permissions, and "a law in Secrets' tests that builds a real Permissions proof closes that gap". `kalfa/secrets/package.json` lists
  `@kalfa/permissions` as a dev dependency for exactly that, and `kalfa/secrets/README.md` (line 54) says only its `Guard*` laws import it.
  The 2890 plan (`.kalfa/quests/codehost-actions-path-alphabet-PLAN.md`, "What this plan cannot tell") named fabrikalfa as where the real
  check belongs.

No new helper: the law uses `Arbitrary.schema`, `Arbitrary.sampleEffect`, `Schema.is`, `Exit.hasDies`, and Permissions' own
`@kalfa/permissions/memory` store (allowed in a test file by `.oxlintrc.json`'s `no-restricted-imports` entry).

## What I read

- `kalfa/codehost/src/RepositoryPath.ts`: one rule, `SHAPE` plus a lone-surrogate check plus no `.` or `..` part; `SHAPE` is also the
  arbitrary's pattern.
- `kalfa/codehost/src/AccessGrant.ts`: `ask(repository, actions, { proof })` makes a frozen `Ask` whose `object` is
  `object(repository)`, `repository:` and the path, byte for byte. The proof key is any `Context.Key<I, AccessGrant.Proof>`;
  `kalfa/codehost/src/AccessGrant.test-support.ts` makes one with `Context.Service<StandInProof, AccessGrant.Proof>()(...)`.
- `kalfa/codehost/src/Values.test.ts` V12 and `CodeHost.test-support.ts` `REFERENCE_ID`: the copied rule.
- `kalfa/permissions/src/Reference.ts`: `isId = /^[^\s#:]+$/u`. `Permission.ts` line 114: `check` dies with `refusal(model, text)` on a
  text that is no reference, before it reads the store. `internal/walk.ts` line 38: `MemoryStore.layer` throws on a seed that is no
  reference. So a bad id is caught twice, at seeding and at the check, and the law reaches both.
- `kalfa/permissions/src/Permission.ts`: a class id may be taken once per process (`taken`), so the test file declares its class once, at
  the top.
- `fabrikalfa/package.json`, `tsconfig.json`, `vitest.config.ts`, `src/Health.test.ts` (the house style: a local `SEED`, Effect
  Arbitrary generators, plant comments above each law). Both kalfa packages set `erasableSyntaxOnly`, as fabrikalfa does, so their source
  typechecks under fabrikalfa's config.
- PR 2879's file list and law ids: it adds `Ask`, `Grant`, `Model`, `Record`, `Settings` tests and `laws.test-support.ts`, with law ids A, G,
  R, S, W. fabrikalfa's own Health laws are H. This plan takes **P** and a file 2879 does not have.
- `layer-rules.json` and `boundary-rules.json` name no fabrikalfa layer, so the new imports need no rule change.
- `.github/workflows/check.yaml` line 125: CI runs `turbo run test --affected`. Once fabrikalfa lists both packages, a change to either one
  reaches fabrikalfa and runs this law on that pull request. That is what makes a one-sided change go red, not only a scheduled run.

A probe I ran in a scratch folder (nothing kept): 500 draws of `Arbitrary.schema(RepositoryPath)` at seed 2666 took 25 ms; 487 held a
character past ASCII, 272 a code point past U+FFFF, none a `:`. `Schema.is(RepositoryPath)` over `a<c>b/c` for every code point
U+0000 to U+10FFFF took 390 ms and accepted 1,111,977 of 1,114,112.

The "none a `:`" line is why drawing alone is not enough. The negated class is huge, so a plant that lets `:` into codehost's rule and
pattern would almost never be drawn. So the plan adds a sweep of every code point (P2), which needs neither side's rule written out.

## The shape

One new test file, `fabrikalfa/src/RepositoryPath.test.ts`. No product code changes. A sketch:

```ts
// fabrikalfa/src/RepositoryPath.test.ts (sketch)
import { expect, it } from "@effect/vitest";
import { AccessGrant, RepositoryPath } from "@kalfa/codehost";
import { Model, Permission, Relation, type RelationshipStore } from "@kalfa/permissions";
import * as MemoryStore from "@kalfa/permissions/memory";
import { Arbitrary, Context, Effect, Exit, type Layer, Schema } from "effect";

const SEED = 2917;

// The test's own model: one subject type, repositories, one relation and one permission. Not fabrikalfa's model (that is PR 2879's).
const model = Model.make("fabrikalfa-paths")
  .type("asker", {})
  .type("repository", {
    relations: { reader: Relation.many(["asker"]) },
    permissions: { read: (r) => r.union("reader") },
  });

class MayRead extends Permission<MayRead>()("fabrikalfa/test/MayRead", {
  model,
  on: "repository",
  permission: "read",
}) {}

// The ask's proof key. The law never fills it: it only reads `ask.object`.
class AskProof extends Context.Service<AskProof, AccessGrant.Proof>()("fabrikalfa/test/AskProof") {}

const LEAD = "asker:lead";

/** The object the law expects, spelled here and not through `AccessGrant.object`, so a change to `object` shows. */
const expected = (path: string) => `repository:${path}` as const;

/** One check, its exit kept: a proof, a failure, or a defect. */
const checkExit = (object: `repository:${string}`, store: Layer.Layer<RelationshipStore>) =>
  MayRead.check(LEAD, object).pipe(Effect.provide(store), Effect.exit);
```

The law's verdict for each object, the same in P1 and P2:

```ts
// seeded with expected(path):  Exit.isSuccess, and the proof's object === expected(path)
// empty store:                 Exit.isFailure, !Exit.hasDies, and the error is Denied with object === expected(path)
```

## One value traced

Take the drawn path `Ab/c.d` (an ASCII upper case letter, a `.` inside a part).

1. `Schema.is(RepositoryPath)` accepts it: two parts, no refused character, no `.` or `..` part.
2. `AccessGrant.ask("Ab/c.d", ["read"], { proof: AskProof })` gives an ask with `object === "repository:Ab/c.d"`.
3. `MemoryStore.layer(model, [{ subject: "asker:lead", relation: "reader", object: "repository:Ab/c.d" }])` admits the seed:
   `isReference("repository:Ab/c.d", ["repository"])` is true, since `Ab/c.d` matches `^[^\s#:]+$`.
4. `MayRead.check("asker:lead", ask.object)` passes both reference checks, reads the store, walks `reader`, and mints a proof whose `object`
   is `repository:Ab/c.d`. The law compares it with `expected("Ab/c.d")`: equal.
5. Against `MemoryStore.layer(model, [])` the same check fails `Denied { subject: "asker:lead", permission: "read", object:
   "repository:Ab/c.d" }`. `Exit.hasDies` is false.

Plant: `AccessGrant.object` lowercases the path. Step 2 gives `repository:ab/c.d`; step 4 walks for an object no seed names and fails
`Denied`, so the seeded verdict (a success) is red. Plant: Permissions' id refuses `/`. Step 3 throws ("memory store: ... is no reference of
model fabrikalfa-paths"), so the law is red with Permissions' own message.

## Generators

- **(a) drawn paths:** `Arbitrary.sampleEffect(Arbitrary.schema(RepositoryPath.RepositoryPath), { count: 500, seed: SEED })`, as V12
  samples it. The law asserts the sample reaches (a1) a code point past ASCII, (a2) a code point past U+FFFF, (a3) three parts or more, and
  (a4) an ASCII upper case letter. (a1) and (a2) reach the id rule with what a tighter Permissions alphabet would refuse; (a4) reaches the
  object comparison with what a case-folding `object` would change.
- **(b) the whole code point sweep:** every code point U+0000 to U+10FFFF, each put in a path as `a<c>b/c`; those `Schema.is(RepositoryPath)`
  accepts are kept, in order. The law asserts it walked 1,114,112 code points and kept at least one of each of (b1) an ASCII mark (`.`, `-`,
  `_`), (b2) a code point between U+0080 and U+FFFF, (b3) one past U+FFFF. Every kept code point passes codehost's rule, so each reaches
  Permissions' id rule; this is the class that catches a one-sided change neither (a) nor V12 draws.
- **(c) the empty store:** for every path of (a) and every chunk of (b), the same check against `MemoryStore.layer(model, [])`. It passes the
  reference checks and reaches the walk's "not held" branch, so a defect there cannot hide behind a passing proof.

The sweep checks kept code points in chunks, not one by one: the code points joined into one part, 4,096 to a chunk, as
`a<chunk>/b` (about 272 paths). Each chunk path must itself pass `Schema.is(RepositoryPath)`; that is asserted, not assumed. If a chunk's
check dies, the law checks that chunk's members one by one and fails naming the first code point that dies, written `U+XXXX`.

## Laws

| Law | Kind                                            | Inputs   | Holds                                                                                                                                                                                                                                                                                                                             | Plants (the wrong rule that turns it red)                                                                                                                                                                                                                                                                                        |
| --- | ----------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | test, `it.effect` over `Arbitrary.sampleEffect` | (a), (c) | For each drawn path: `ask.object === expected(path)`; a store seeded with `expected(path)` loads, and the check gives a proof whose `object` is `expected(path)`; against the empty store the check fails `Denied` with that object and no defect. The sample reaches (a1) to (a4).                                               | Permissions' `isId` refuses past ASCII, `/^[!-~]+$/u` less `#` and `:` ((a1) red, the seed throws); Permissions' `isId` adds `/` to its refused class (every path red); `AccessGrant.object` writes `repo:` (the check dies: no declared type); `AccessGrant.object` lowercases the path ((a4) red: Denied where a proof is due) |
| P2  | test, `it.effect`                               | (b), (c) | Every code point `RepositoryPath` accepts in a part is one Permissions takes in an id: each chunk path decodes, a store seeded with every chunk's object loads, each chunk's check gives a proof, and against the empty store each fails `Denied` with no defect. The sweep walks 1,114,112 code points and reaches (b1) to (b3). | Permissions' `isId` adds `\p{Cf}` to its refused class (U+200B, which codehost accepts, red); codehost's `PART` lets `:` into the rule and the pattern (U+003A red); codehost's `PART` drops `#` (U+0023 red); Permissions' `isId` refuses past U+FFFF ((b3) red)                                                                |

Both are tests: the agreement is about values two packages accept at run time, which neither a lint rule nor a type can see. Both use
generated or swept inputs, never a hand list. The plants for codehost and Permissions are the ticket's own case, "the rule changes on one
side only", from each side. Neither law goes in `*.integration.test.ts`: nothing here touches a host, a process or a signal. Both run in
fabrikalfa's plain `test` script on every pull request that reaches fabrikalfa, codehost or Permissions.

Time: the probe puts the sweep's decode at about 0.4 s, plus about 272 seeded and 272 empty checks. Under Vitest's default 5 s timeout with
room. If CI is slow, the builder may raise this one test's timeout, never shrink the sweep.

## Files

| File                                    | Change                                                                                                    | Product lines expected    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------- |
| `fabrikalfa/src/RepositoryPath.test.ts` | new: the model, the class, the key, generators (a) to (c), P1, P2; header comment as `Health.test.ts` has | 0 (test, about 150 lines) |
| `fabrikalfa/package.json`               | `@kalfa/codehost` and `@kalfa/permissions`, `workspace:*`, in `devDependencies`                           | 0                         |
| `pnpm-lock.yaml`                        | the two links in fabrikalfa's importer, from `pnpm install`                                               | 0                         |
| `kalfa/codehost/src/Values.test.ts`     | one comment line above V12: the real check of this agreement is fabrikalfa's P1 and P2                    | 0 (comment)               |

Dev, not runtime, dependencies: only a test imports them on main today (decision 2563: each package owns its parts). PR 2879 adds both
as runtime `dependencies`. Whichever pull request lands second keeps the runtime entries and drops the dev ones. That and the lockfile are
the only overlap with 2879: this plan touches none of its files and takes no law id it uses.

No new domain word: "repository path", "access grant", "ask", "reference", "check" and "Denied" are in the codehost and Permissions
glossaries already, so `fabrikalfa/GLOSSARY.md` does not change (and stays out of 2879's way).

## Size

1. The dependencies: `fabrikalfa/package.json` and `pnpm install`, so the imports resolve. Lands whole: nothing imports them yet, and
   `lint:dead` does not flag a dev dependency.
2. The laws: `fabrikalfa/src/RepositoryPath.test.ts` with P1 and P2. They pass on main, since both sides agree today. Before committing, the
   builder plants each row of the table once by hand, sees it red, and reverts; the pull request body lists each plant and its red line.
3. The V12 comment line in `kalfa/codehost/src/Values.test.ts`.

One agent, about one to two hours. Checks: `pnpm format`, `pnpm lint`,
`nice -n 15 pnpm exec vitest run fabrikalfa/src/RepositoryPath.test.ts`, then
`nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check` at the end.

## Calls I made

- **The law draws from the schema and also sweeps every code point, 85%.** Drawing alone is what the ticket asks for, but the probe shows
  a `:` plant would almost never be drawn. The sweep knows neither rule, costs under a second, and catches a one-sided change from either
  side. Cost: one more law and about 40 test lines.
- **The test file declares its own tiny model, 90%.** fabrikalfa's real model is in PR 2879, which waits on the owner. The model's name and
  relations do not matter to the id rule: only the `repository` type does. When 2879 lands, the law could use fabrikalfa's model instead;
  that is a follow-up, not needed for the law to hold.
- **Dev dependencies, not runtime ones, 85%.** On main only a test uses the two packages. Runtime entries would claim the Worker uses them,
  which is false until 2879. Cost: a one-line move when 2879 lands.
- **A one-line comment on codehost's V12, 75%.** It tells a reader of the copied rule where the real check is. If the lead wants codehost
  untouched in this pull request, drop slice 3; nothing depends on it.
- **The check runs on a seeded store and on an empty one, 90%.** A seeded check alone would pass a broken "not held" branch; an empty one
  alone would never reach the store's own admission. Both are cheap.

## Follow-ups (not planned here)

- PR 2879's R1 can drop its hand-written `REPOSITORIES` and `ACTIONS` generators in `fabrikalfa/src/laws.test-support.ts` for
  `Arbitrary.schema(RepositoryPath.RepositoryPath)` and `Arbitrary.schema(AccessGrant.Actions)`. That lives in 2879's files, so it is its
  own ticket once 2879 lands.
- Once 2879 lands, P1 and P2 may check through fabrikalfa's own model and its `read` permission instead of the test's model.

## What this plan cannot tell

- Whether fast-check keeps reaching (a2) under other seeds or a fast-check bump; the reach assertion turns red if it stops.
- Whether Permissions' check stays this cheap. A store backed by the Ledger would be slower, but this law only uses the memory store.
- A change that makes Permissions accept more than today, or codehost accept less, is not a defect and these laws do not report it. That is
  by design: only "codehost accepts, Permissions refuses" breaks a check.

## Open questions

None for the owner. The lead may answer: keep the V12 comment line (slice 3) or drop it.

## Findings

1. Ticket 2917 names codehost's drawn-path law V11. In the code it is V12 (`kalfa/codehost/src/Values.test.ts` line 652), and V11 is the
   drawn actions law (`kalfa/codehost/src/AccessGrant.test.ts` line 683); the 2890 plan already says V12. A reader following the ticket's
   name lands on the wrong law. Proof: `rg -n "^// V1[12]" kalfa/codehost/src/*.test.ts`. The fix is a word in the ticket, not code.
