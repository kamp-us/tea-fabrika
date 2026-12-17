Plancheck-Version: 3

# Plan: @kalfa/secrets, the app's Permissions guard on a fetch (ticket 2108)

This is `kalfa/` work: neither `next/` nor today's frozen version. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2108, read with its "Amended 2026-11-30" note on top, which wins: the
guard is proven on a fetch only (no `sign` criterion), and "a denied check records nothing" means Secrets records
nothing, while the app records the decision. It is on the path of job 1, map
https://github.com/kamp-us/tea-fabrika/issues/2659 (decision 4, "record wide", settled in
https://github.com/kamp-us/tea-fabrika/issues/2659#issuecomment-7267715146). Its blockers are on main: Permissions'
check, guard and provide (https://github.com/kamp-us/tea-fabrika/pull/2674) and the Cloudflare store
(https://github.com/kamp-us/tea-fabrika/pull/2675).

```ts
import { Model, Permission, Relation } from "@kalfa/permissions";
import * as PermissionsMemory from "@kalfa/permissions/memory";
import { Secret } from "@kalfa/secrets";
// The whole idea, a sketch. The model is made up by the test, as decision 1793 asks: Permissions names no app.
import { Effect } from "effect";

const vault = Model.make("vault")
  .type("person", {})
  .type("secret", {
    relations: { reader: Relation.many(["person"]) },
    permissions: { fetch: (r) => r.union("reader") },
  });

class MayFetchSecret extends Permission<MayFetchSecret>()("@kalfa/secrets/test/MayFetchSecret", {
  model: vault,
  on: "secret",
  permission: "fetch",
}) {}

const TurnKey = Secret.make("transport/turn-key", { fetch: MayFetchSecret }); // the real class is the proof key

// 1. The one-line guard (the ticket's shape).
TurnKey.pipe(MayFetchSecret.guard("person:ann", TurnKey.object));
// Effect<Redacted<string>, SecretMissing | SecretsUnavailable | Denied | PermissionsUnavailable, Secrets | RelationshipStore>

// 2. Record wide (map decision 4): the app records each decision, allowed and refused, then hands the proof on.
//    Secrets and Permissions record no decision; this is Permissions' README "Record a decision" shape, unchanged.
MayFetchSecret.check("person:ann", TurnKey.object).pipe(
  Effect.tap(({ subject, permission, object }) =>
    record({ subject, permission, object, result: "allowed" }),
  ),
  Effect.tapErrorTag("Denied", ({ subject, permission, object }) =>
    record({ subject, permission, object, result: "refused" }),
  ),
  Effect.flatMap((proof) => TurnKey.pipe(MayFetchSecret.provide(proof))),
);
```

The product code of Secrets does not change: the fit was designed in (decision 1796, `Name.Proof`, `Secret.make`'s
`fetch` key) and type-checked on a stand-in in Permissions' `Guard.types.test.ts` (G2). This pull request makes it
real: Secrets' own laws build a real Permissions proof, so a change on either side that breaks the fit turns a
Secrets law red. What changes is laws, one dev dependency, the two lint configs that must know the new edge, and the
README and glossary lines that say who records what.

## Doubts, at the top

None under 80%. The calls, each with how sure I am:

- **The arrow criterion leaves this ticket for 2093 (85%).** "A test model where the fetch permission reaches the
  secret's project with an arrow lets a new admin fetch with no write per secret" cannot be built: `arrow` does not
  exist (`kalfa/permissions/src/Model.ts` has `union` only; the README says so). Ticket
  https://github.com/kamp-us/tea-fabrika/issues/2093 already carries this exact law ("A test with Secrets' example (a
  secret's `fetch` as an arrow to its project's `manageSecrets`) shows one new admin relationship on the project lets
  the admin pass `fetch` on every secret"), and the map's decision 2 keeps paths job 1 does not use in their parked
  tickets. Job 1 declares one secret, the App key. Lead action: add a line to 2108's dated amendment saying the arrow
  criterion moved to 2093, the map's one way of amending (edit in place).
- **"The core imports nothing from Permissions" is held by `lint:layers`, with the test files that import it in a
  layer of their own (85%).** The precedent is `kalfa-secrets-cloudflare` (`CloudflareStore*.ts`, layer 3) and
  `kalfa-codehost-github` (layer 3, importing `kalfa-github`). code-graph 0.15.0, as patched here, judges a test file
  "upward and sideways like any other" (`dist/index.js`, the `LayerRulesSchema` comment), so a core file or any other
  Secrets test that imports `@kalfa/permissions` is a sideways edge between two layer-2 layers and fails `pnpm lint`.
  That is the tool's own config, no new script. The 2092 lead chose a source-scan test for a name-level line
  (https://github.com/kamp-us/tea-fabrika/issues/2092 comment of 2026-11-30); this line is at the package level, which
  the layer tool already holds, so no scan is needed. The plant proves the tool sees the edge; if it does not, fall
  back to 2092's `L1` scan in `Package.test.ts`, and say so in the pull request.
- **`boundary-rules.json` lists `kalfa-permissions` in `kalfa-secrets`' imports (90%).** Its rule B12 judges test
  files too (no `testFiles` key in that file, and B12 is not among the rules `testFiles` turns off), so a test import
  is red without it. The codehost precedent does the same for `kalfa-github`. The core-only line stays with the layers.
- **No helper for "check, record, provide" in Secrets (90%).** The brief bars wrappers the ticket does not ask for, the
  map's lean is "the app records; the packages do not" (decision 1712), and Permissions' README already shows the
  shape. The app writes it in https://github.com/kamp-us/tea-fabrika/issues/2667. This ticket's law proves the shape
  composes with a fetch.
- **A store that cannot answer (`PermissionsUnavailable`) is checked by type here, not by a run (80%).** Making one at
  run time needs a Ledger failure (`Unreachable`, `StorageFailed`, `BadRow`), which means `@kalfa/ledger` as a third
  test dependency of Secrets. Permissions' own laws already prove a guard with an unavailable store never runs the step.
  The type law here proves the error reaches a fetch's error channel.

## Searched first

- The ticket, its amendment, the map 2659 whole, the settled comment, tickets 2092 (closed), 2093, 2667 and 2687.
- Decisions 1712, 1793, 1796, 0091, 2563, 2655 whole. `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks` for "proof|guard", "arrow", "record wide|decision record"; every kalfa hit read.
- `kalfa/secrets`: `README.md`, `GLOSSARY.md`, `package.json`, `src/Secret.ts`, `src/Name.ts`, `src/internal/use.ts`,
  `src/Fetch.test-support.ts`, `src/Fetch.test.ts`, `src/Secret.types.test.ts`, `src/Package.test.ts`; the exports of
  `src/Secrets.test-support.ts` (`SEED`, `nameTexture`, `watched`) and `src/MemoryStore.ts` (`recorder`, `Recorded`).
- `kalfa/permissions`: `README.md`, `GLOSSARY.md`, `package.json`, `src/Permission.ts`, `src/Proof.ts`,
  `src/Reference.ts`, `src/Errors.ts`, `src/Store.ts`, `src/MemoryStore.ts`, `src/index.ts`, `src/Guard.types.test.ts`,
  `src/Package.test.ts`; the approved plan `.kalfa/quests/kalfa-permissions-check-guard-PLAN.md`.
- Lint as it runs: root `package.json` scripts, `.oxlintrc.json` (four ignore globs; nested configs off since
  https://github.com/kamp-us/tea-fabrika/pull/2639), `layer-rules.json`, `boundary-rules.json`, and the installed
  code-graph 0.15.0 source (`isBarred` for B12, the `LayerRulesSchema` comment for `testFiles`).
- Installed versions (`pnpm-workspace.yaml` catalog, `pnpm-lock.yaml`): `effect` and `@effect/vitest` 4.1.3;
  `Effect.tapErrorTag` and `Effect.provideService` exist at those names. `node_modules/effect/AGENTS.md` read.

## How others do it

- **Elm** (from memory): a value of an opaque type can only be made by its own module, and a function that needs one
  takes it as an argument. Permissions' proof is that value, and a Secret's need for the proof key is that argument:
  the compiler refuses a fetch with no proof. Erlang/OTP has no counterpart; nothing waits or is supervised.
- **Effect 4.1.3** (read): a `Context.Service` class is the key of a slot in `R`; `Effect.provideService` removes it.
  A guard is that, after a check. Nothing new.
- **Zanzibar and SpiceDB** (`.kalfa/research/rebac-rule-words.md`): a check names one subject, one permission and one
  object. Decision 1796's object compare is the "for this resource and no other" half.
- **Decision logs** (from memory, not fetched): Open Policy Agent's host writes one decision log entry per query, the
  allowed and the denied, with the input and the result. Honeycomb's wide events and Stripe's canonical log lines
  (the design reference) say the same: one record per decision, every field known. Here the app writes it from the
  three plain fields both answers carry, and the libraries stay usable alone (decision 1712).

## The shape

No product type changes. What the laws hold, as types (a sketch of the type law's lines):

```ts
// Guard.types.test.ts
const guarded = TurnKey.pipe(MayFetchSecret.guard("person:ann", TurnKey.object));
expectTypeOf<Effect.Success<typeof guarded>>().toEqualTypeOf<Redacted.Redacted<string>>();
expectTypeOf<Effect.Error<typeof guarded>>().toEqualTypeOf<
  Errors.SecretMissing | Errors.SecretsUnavailable | Denied | PermissionsUnavailable
>();
expectTypeOf<Effect.Services<typeof guarded>>().toEqualTypeOf<
  Secrets.Secrets | RelationshipStore
>();

declare const proof: Proof<MayFetchSecret>;
const provided = TurnKey.pipe(MayFetchSecret.provide(proof));
expectTypeOf<Effect.Services<typeof provided>>().toEqualTypeOf<Secrets.Secrets>();
expectTypeOf<Effect.Error<typeof provided>>().toEqualTypeOf<
  Errors.SecretMissing | Errors.SecretsUnavailable
>();

// A guard of another permission class leaves the proof key in the needs.
const wrong = TurnKey.pipe(MayListSecret.guard("person:ann", TurnKey.object));
expectTypeOf<Effect.Services<typeof wrong>>().toEqualTypeOf<
  MayFetchSecret | Secrets.Secrets | RelationshipStore
>();

// @ts-expect-error the object of a fetch guard is a secret, never a person
TurnKey.pipe(MayFetchSecret.guard("person:ann", "person:bob"));
```

The test support, a sketch:

```ts
// Guard.test-support.ts: the test app's model, its two permission classes, and a world that runs a fetch behind them.
export const vault = Model.make("vault")
  .type("person", {})
  .type("secret", {
    relations: { reader: Relation.many(["person"]), lister: Relation.many(["person"]) },
    permissions: { fetch: (r) => r.union("reader"), list: (r) => r.union("lister") },
  });

export class MayFetchSecret extends Permission<MayFetchSecret>()("@kalfa/secrets/test/MayFetchSecret", { model: vault, on: "secret", permission: "fetch" }) {}
export class MayListSecret extends Permission<MayListSecret>()("@kalfa/secrets/test/MayListSecret", { model: vault, on: "secret", permission: "list" }) {}

/** One line of the shared log: the app's decision, or a fact Secrets' Recorder took. Their order is the law. */
export type Line =
  | { readonly _tag: "decision"; readonly subject: string; readonly permission: string; readonly object: string; readonly result: "allowed" | "refused" }
  | { readonly _tag: "fact"; readonly fact: Recorder.Fact };

/** The app's recorded fetch: check, record, provide, as Permissions' README writes it, recording into `log`. */
export const recordedFetch = (log: Array<Line>, subject: `person:${string}`, object: `secret:${string}`) =>
  <A, E, R>(step: Effect.Effect<A, E, R>) => /* MayFetchSecret.check, tap allowed, tapErrorTag refused, provide */;

/** Secrets over a spy store (from Fetch.test-support.ts), a Recorder that writes into `log`, and the memory relationship store. */
export const world = (log: Array<Line>, declared: ReadonlyArray<Secret.Any>, relationships: ReadonlyArray<Relationship<...>>) => /* Layer */;
```

`declare` in `Fetch.test-support.ts` makes a Secret with its own stand-in key, so the guard laws declare their secrets
with `Secret.make(name, { fetch: MayFetchSecret })` under the same `@ts-expect-error` for a drawn name, in their own
support file. `Fetch.test-support.ts` is imported, never edited (the span lane is in that area).

## One value traced

`person:ann` holds `reader` on `secret:transport/turn-key`; the spy store holds `value-of-turn-key`.

1. `MayFetchSecret.check("person:ann", "secret:transport/turn-key")` reads the memory relationships, walks
   `fetch = union(reader)`, finds the relationship, and mints a frozen proof
   `{ subject: "person:ann", permission: "fetch", object: "secret:transport/turn-key" }`.
2. The app's tap writes `{ _tag: "decision", ..., result: "allowed" }` to the log.
3. `MayFetchSecret.provide(proof)` checks the seal and puts the proof in the `MayFetchSecret` slot of `TurnKey`.
4. `TurnKey` yields the slot, then `Secrets.fetch(secret, proof)`: declared, so routed; `proof.object` equals
   `TurnKey.object`, so `prove` passes; the store is asked once.
5. Secrets' Recorder writes `{ _tag: "fact", fact: Fetched { name, store, version: "1" } }`, then the value comes back.

The log reads `[decision allowed, fact Fetched]`, the store was asked for `turn-key` once, and the value is
`Redacted("value-of-turn-key", { label: "transport/turn-key" })`. With `person:bob` in place of `ann` the check fails
`Denied`, step 2 writes `refused`, steps 3 to 5 never run, the log is `[decision refused]` and the store was asked
nothing.

## Generators

All drawn with Effect's `Arbitrary` and the package's `SEED`; names come from `nameTexture` and `nameAt`, which give
valid, distinct names whose segments are drawn.

- `(a)` allowed: the subject holds `reader` on this secret.
- `(b)` nothing held: the subject holds no relationship at all.
- `(c)` another secret: the subject holds `reader` on another declared secret only. It passes the reference checks
  and reaches the walk's object match.
- `(d)` another subject: a second drawn person holds `reader` on this secret, and the asking one holds nothing. It
  reaches the walk's subject match.
- `(e)` another relation: the subject holds `lister` on this secret, a relation `fetch` does not name. It reaches
  the union's name match.
- `(f)` a proof for another secret: the guard (or the check) is for another declared secret's object, which the
  subject does hold, so a real, sealed proof exists. It passes Permissions entirely and reaches Secrets' object
  compare (`prove` in `internal/use.ts`).
- `(g)` a proof for a name only like it: as (f), with the two names `nameAt(t, 1)` and `nameAt(t, 10)`, so one
  object is a prefix of the other, in both directions. It reaches the compare with a near miss.

## Laws

| Law                                                                                                                                                                                                                                                         | Kind                 | Inputs                                 | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                                                                                | File                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| G1 the guard's type: errors gain `Denied` and `PermissionsUnavailable`, the proof key leaves, `RelationshipStore` joins; `provide` leaves only `Secrets`; another class's guard leaves the key; a non-secret object does not compile                        | type                 | none: a type law has no run-time input | in `kalfa/permissions/src/Proof.ts` rename `object` to `target`: `Secret.make(..., { fetch: MayFetchSecret })` stops compiling (decision 1796); in `Secret.ts` drop `I` from the needs: the "another class" line is red; in `Permission.ts` type `guard`'s result with `R` in place of `Exclude<R, Self>`: the services line is red                     | Guard.types.test.ts |
| G2 allowed: a guarded fetch gives the store's value, hidden and labeled with the name, asks the store once, and Secrets writes exactly one `Fetched`                                                                                                        | test                 | (a)                                    | in `kalfa/permissions/src/Proof.ts` rename `object` to `target` in `mint`: the fetch dies (`the proof is for undefined`), red at run time too; in `use.ts` record the fact twice: two facts, red; in `Permission.ts` make `guard` provide the proof under no key (`Effect.as(step)` with the slot left empty): the fetch cannot find its proof, red     | Guard.test.ts       |
| G3 refused: a guarded fetch fails `Denied` with the subject, `fetch` and this secret's object, asks no store and Secrets writes no fact                                                                                                                     | test                 | (b) (c) (d) (e)                        | in `kalfa/permissions/src/internal/walk.ts` skip the object match: (c) fetches; skip the subject match: (d) fetches; take any relation of the type: (e) fetches; in `Permission.ts` make `guard` run the step whatever the check answers: the store is asked                                                                                            | Guard.test.ts       |
| G4 another secret's proof: a guard or a check-and-provide on another declared secret's object, whose check passes, dies with a defect naming both objects, asks no store and writes no fact                                                                 | test                 | (f) (g)                                | in `use.ts` drop `prove`: (f) fetches the wrong value; compare with `startsWith`: one direction of (g) fetches; compare only after the read: the store is asked; fail with a typed error in place of `Effect.die`: the defect check is red                                                                                                              | Guard.test.ts       |
| W1 record wide: with check, record, provide, the shared log is `[decision allowed, fact Fetched]` for (a), `[decision refused]` for (b) to (e) with no store asked, and `[decision allowed for the other object]` then a defect and no fact for (f) and (g) | test                 | (a) to (g)                             | in the support, record after `provide` in place of before: the order for (a) is red (this plants the app's shape, which 2667 copies); in `use.ts` record a `Fetched` first thing in `fetch`, before its checks: an extra fact for (a), red; in `Permission.ts` make `Denied` carry no `object` (`Schema.optional`): the refused line has no object, red | Guard.test.ts       |
| P1 the manifest: `@kalfa/permissions` is a dev dependency only, from this workspace, and in no other list                                                                                                                                                   | test                 | none: the manifest at head is one file | move `@kalfa/permissions` to `dependencies`; add it as a peer                                                                                                                                                                                                                                                                                           | Package.test.ts     |
| L1 the core imports nothing from Permissions: only the `Guard*` test files may, in their own layer                                                                                                                                                          | lint (`lint:layers`) | none: lint reads the code at head      | `import type { Proof } from "@kalfa/permissions"` in `src/Name.ts`: `pnpm lint` red; the same import in `src/Fetch.test.ts`: red (sideways in layer 2)                                                                                                                                                                                                  | layer-rules.json    |

G2 to G4 and W1 run on both doors where it applies: G4 and W1 drive (f) and (g) through `guard` and through
`check` then `provide`, since an app may take either. Runs: 100 each, as `Fetch.test.ts` does for its laws of
this size.

## Acceptance criteria and their laws

| Criterion (as amended)                                                                                                                       | Law                        |
| -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| A fetch with the guard type-checks: errors gain `Denied` and `PermissionsUnavailable`, the proof leaves, `RelationshipStore` takes its place | G1                         |
| ~~The same for a signing key's `sign`~~                                                                                                      | dropped by the amendment   |
| A law builds a real Permissions proof, so a rename of its `object` breaks a Secrets test (decision 1796)                                     | G1 (compile), G2 (run)     |
| A proof from a guard on another secret stops the fetch as a defect                                                                           | G4                         |
| A denied check records nothing (Secrets records nothing; the app records the decision)                                                       | G3, W1                     |
| An arrow test model: a new admin fetches with no write per secret                                                                            | moves to 2093 (see Doubts) |
| `@kalfa/permissions` is a test-only dependency; the core imports nothing from it                                                             | P1, L1                     |

## Files

| File                                    | Kind              | Product lines expected                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/secrets/package.json              | manifest          | 1: `"@kalfa/permissions": "workspace:*"` in `devDependencies`                                                                                                                                                                                                                                                                                               |
| pnpm-lock.yaml                          | lockfile          | what `pnpm install` writes for the new workspace link, nothing by hand                                                                                                                                                                                                                                                                                      |
| layer-rules.json                        | config            | about 6: a layer `kalfa-secrets-permissions`, layer 3, paths `kalfa/secrets/src/Guard*.ts`, imports `kalfa-secrets` and `kalfa-permissions`, placed before `kalfa-secrets` as `kalfa-secrets-cloudflare` is                                                                                                                                                 |
| boundary-rules.json                     | config            | 1: `kalfa-permissions` added to `kalfa-secrets`' imports                                                                                                                                                                                                                                                                                                    |
| kalfa/secrets/src/Guard.test-support.ts | test support, new | 0 (about 120 test lines)                                                                                                                                                                                                                                                                                                                                    |
| kalfa/secrets/src/Guard.test.ts         | laws, new         | 0 (about 250 test lines)                                                                                                                                                                                                                                                                                                                                    |
| kalfa/secrets/src/Guard.types.test.ts   | type laws, new    | 0 (about 70 test lines)                                                                                                                                                                                                                                                                                                                                     |
| kalfa/secrets/src/Package.test.ts       | laws              | 0 (P1 grows by about 8 lines)                                                                                                                                                                                                                                                                                                                               |
| kalfa/secrets/README.md                 | docs              | about 15: the top paragraph names what it imports (`@kalfa/config`, `@kalfa/diagnostics`, and `@kalfa/permissions` in tests only); the "proof" bullet says a real proof is in its laws; a short "With Permissions" part shows guard, and check, record, provide for an app that records its decisions, and says Secrets records nothing for a refused check |
| kalfa/secrets/GLOSSARY.md               | glossary          | 1 to 2: **Fetch**'s last sentence, now "Secrets records each fetch before the value comes back: the name, the store and the version, never the value. The app records who asked, as its permission decision."                                                                                                                                               |

No file under `kalfa/secrets/src` that is not a test changes. `kalfa/permissions` does not change.

**May clash with the span lane (https://github.com/kamp-us/tea-fabrika/issues/2687):** `kalfa/secrets/README.md`
(its fetch bullets sit next to the "proof" bullet this edits). Not touched here, and likely touched there:
`src/internal/use.ts`, `src/Fetch.test.ts`, `src/Fetch.test-support.ts`, `src/Secrets.test-support.ts`,
`src/CloudflareStore*.ts`. This plan only imports from the support files; if 2687 renames an export this imports
(`spyStore`, `ITEM`, `nameAt`, `SEED`, `nameTexture`), the second to land fixes the import. The guard's
`permissions.guard` span is a sibling of `secrets.fetch` and no law here reads spans.

## New names

None in either glossary. "Decision" (the app's record of a check) is the app's word, for
`.kalfa/glossary/fabrikalfa/GLOSSARY.md` in 2667, not Secrets'.

## Settings

None. The guard's subject and object are code, not settings; who holds which relation is the app's settings file
(the settled comment, item 3), in 2667.

## What fact is lost if not recorded now

None from this ticket: it records nothing new. The decision record (who asked, permission, object, result) is the
app's, written in 2667; W1 proves every field it needs is on both answers before any fetch runs.

## Size

About 450 test lines, about 25 lines of config and docs, no product code. One agent, about 2 hours.

1. Manifest, lockfile, `layer-rules.json`, `boundary-rules.json`, P1, and L1's plant tried once and reverted. Lands
   whole: `pnpm lint` and Secrets' tests green.
2. `Guard.test-support.ts`, `Guard.types.test.ts` (G1), `Guard.test.ts` (G2 to G4, W1), each plant tried once.
3. README and glossary lines.

Checks at the end: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run kalfa/secrets/src/Guard.test.ts
kalfa/secrets/src/Guard.types.test.ts kalfa/secrets/src/Package.test.ts --maxWorkers=3`, then the affected tests,
`pnpm check` and `pnpm typecheck`. The affected run must include `@kalfa/secrets` when only `kalfa/permissions`
changes: that is the point of decision 1796's law.

## What this cannot tell us

- An unavailable relationship store is proven to reach a fetch's error type, not run (see Doubts).
- The arrow case is not proven here; 2093 proves it.
- The record laws prove the app's shape composes; they do not prove 2667 writes it. 2667's own "A refused ask writes a
  refused record" test does.
- `Effect.provideService(MayFetchSecret, forged)` still puts an unsealed value in the slot, and Secrets accepts any
  value with the right `object` (decision 1796 leaves the seal to Permissions; its README says only `provide` and
  `guard` check it). No law here closes that.

## Open questions

None for the owner. One lead action: amend 2108's dated note to move the arrow criterion to 2093.

## Findings

- **`kalfa/secrets/README.md` says `effect/crypto` is held to `src/Signer.ts` "through a lint rule"; no such rule runs.**
  Proof: since https://github.com/kamp-us/tea-fabrika/pull/2639 the root runs `oxlint --deny-warnings
  --disable-nested-config` on a `.oxlintrc.json` with only ignore globs, and `kalfa/secrets` has no oxlint config of
  its own (`ls -a kalfa/secrets`); `effect/crypto` is an outside package, so the layer rules cannot hold it either.
  The README line is false today, and a second import of `effect/crypto` would pass `pnpm lint`.
- **`kalfa/secrets/README.md`'s first paragraph is stale twice.** It says the package imports "`@kalfa/config` and no
  other package of this repository", but `package.json` lists `@kalfa/diagnostics` too (P1 checks both). It says
  generating and replacing a key "comes in later slices of the same ticket (2053)", but 2053 is closed as completed
  (2026-11-29) and `SigningKey.ts` says `generate` and `rotate` "come with their own ticket". This plan fixes the
  first in its README edit, since it rewrites that sentence; the second is left to whoever owns that ticket.
