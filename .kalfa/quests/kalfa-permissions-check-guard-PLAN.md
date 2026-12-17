Approved by the lead agent
Plancheck-Version: 3

# Plan: @kalfa/permissions, check a permission and guard a step, in memory (ticket 2092, the rest)

This is `kalfa/` work: neither `next/` nor today's frozen version. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2092. Its first slice, declaring a model, is on main
(`kalfa/permissions/src/Model.ts`, `Relation.ts`, `internal/declare.ts`), built from the approved plan
`.kalfa/quests/kalfa-permissions-guard-PLAN.md`. This plan is that plan's slice 2, redone for today's tooling (issue
https://github.com/kamp-us/tea-fabrika/issues/2610 cut the custom lint and test runners it relied on) and for job 1 of
the map https://github.com/kamp-us/tea-fabrika/issues/2659. It closes 2092.

```ts
import { Denied, Model, Permission, Relation } from "@kalfa/permissions";
import * as PermissionsMemory from "@kalfa/permissions/memory";
// The whole idea, a sketch. The model is made up: the package names no app's words.
import { Effect } from "effect";

const model = Model.make("library")
  .type("reader", {})
  .type("book", {
    relations: {
      author: Relation.one(["reader"], { change: "retitle" }),
      editor: Relation.many(["reader"]),
    },
    permissions: { retitle: (r) => r.union("author"), edit: (r) => r.union("author", "editor") },
  });

// The class is the key of its proof: a Context key whose value is the proof.
class MayEdit extends Permission<MayEdit>()("library/MayEdit", {
  model,
  on: "book",
  permission: "edit",
}) {}

MayEdit.check("reader:ann", "book:dune");
// Effect<Proof<MayEdit>, Denied | PermissionsUnavailable, RelationshipStore>

const rename = Effect.gen(function* () {
  const proof = yield* MayEdit; // Effect<void, never, MayEdit>: the step cannot run without the proof
  proof.object; // "book:dune"
});

rename.pipe(MayEdit.guard("reader:ann", "book:dune"));
// Effect<void, Denied | PermissionsUnavailable, RelationshipStore>: MayEdit left the requirements

PermissionsMemory.layer(model, [
  { subject: "reader:ann", relation: "editor", object: "book:dune" },
]);
// Layer<RelationshipStore>

// Record wide (map 2659, decision 4): the app, not this package, records each decision. Both answers carry the
// same three plain fields, and `provide` is the one door that takes a proof, so an app's recorded guard is check,
// record, provide:
const recorded =
  (subject: `reader:${string}`, object: `book:${string}`) =>
  <A, E, R>(step: Effect.Effect<A, E, R>) =>
    MayEdit.check(subject, object).pipe(
      Effect.tap(({ subject, permission, object }) =>
        record({ subject, permission, object, result: "allowed" }),
      ),
      Effect.tapErrorTag("Denied", ({ subject, permission, object }) =>
        record({ subject, permission, object, result: "refused" }),
      ),
      Effect.flatMap((proof) => step.pipe(MayEdit.provide(proof))),
    );
```

## Doubts, at the top

Each is a call this plan builds on. Under 80% sure, it says what would settle it.

- **The "only the Ledger's error classes" line is held by oxlint's own `no-restricted-imports`, in an `overrides`
  block of the root `.oxlintrc.json` (70%).** Decision 0091 says the core imports the error classes "and nothing
  else", and the ticket makes it a criterion, so something must hold it. oxlint's built-in rule with
  `allowImportNames` holds it by name (oxlint 1.90.0's `configuration_schema.json` has the option). It is the tool's
  own rule and configuration, not a custom rule, so it fits "plain oxlint" and the 2610 ruling ("use each tool's
  defaults and its own configuration first"). The doubt: 2610 cut `.oxlintrc.json` to four ignore globs, and an
  override grows it back by about 30 lines. The package edge alone (may Permissions import the Ledger at all) is
  already held by `lint:layers` and `lint:boundaries`, which still run in `pnpm lint`. What would settle it: the lead
  says no override, and the name-level line falls back to review only, with L1 dropped from the laws.
- **A guard makes one span, `permissions.guard`, around its check only, and the step runs after it, outside the span
  (75%).** Kept from the lead's call at signing of the first plan (2026-11-23). A guard that called the traced check
  would make two spans per guarded step.
- **Spans carry the subject, as `kalfa.permissions.subject` (75%).** Kept from the same call. A subject is an id, never
  a secret, and record wide wants who asked.
- **`provide(proof)` is part of this ticket (85%).** Kept from the same call, and now load-bearing: it is how an app
  records an allowed decision and still runs the step behind a sealed proof (the sketch above). Without it, only the
  guard's own failure path would be recordable.

## What changes, in one paragraph

The root entry point gains `Permission` (a class factory with `check`, `guard` and `provide`), `Proof` (a type),
`Reference` (a type), `Denied`, `PermissionsUnavailable`, `RelationshipStore` and `Relationship` (a type). A new
entry point, `@kalfa/permissions/memory`, gives the store from the relationships it is handed. The core imports
`BadRow`, `StorageFailed`, `Unreachable` and `Failure` from `@kalfa/ledger` and nothing else of kalfa (decision 0091);
`/memory` imports no kalfa package. Out of scope, each its own ticket: `intersection` and `arrow` (2093), contextual
relationships (2094), changing relationships and `/test` (2095), `checkIn` and the fold (2096), the ledger store (2097),
Secrets' guard (2108), and the app's records (2667).

## Searched first

- The ticket and its one comment; the map 2659 (decision 4 and the lean "the app records; the packages do not"); 2667,
  which writes the decision records; 2108 (amended: Secrets records nothing, the app records); 2093 to 2097, so this
  ticket keeps the shapes they build on (2096 and 2097 both read "the relationships value" whole, so the port reads it
  whole).
- The approved first plan `.kalfa/quests/kalfa-permissions-guard-PLAN.md` whole, with its lead's calls and findings.
- The earlier build on branch `origin/fabrikalfa/kalfa-ledger-2092` (closed https://github.com/kamp-us/tea-fabrika/pull/2405):
  `Errors.ts`, `Permission.ts`, `Proof.ts`, `Reference.ts`, `Store.ts`, `MemoryStore.ts`, `internal/walk.ts`, its
  `declare.ts` diff (`remember` and `recall`) and its package.json diff. What is taken and what is not is in "Reused
  from the earlier build".
- Decisions 1712, 1715, 1793, 1796, 1807, 1881, 0091, 2563, 2602 whole. `rg -il` over `.kalfa/decisions`,
  `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "proof|permission", "relationship|rebac" and
  "unavailable|unreachable"; every kalfa hit read. Patterns read: `effect-errors-keep-their-cause.md`,
  `package-lint-config.md` (stale, see Findings).
- `kalfa/AGENTS.md`, `kalfa/permissions/GLOSSARY.md` and `README.md`, `kalfa/secrets/README.md`, `src/Secret.ts`,
  `src/Name.ts` (`Proof` is `{ readonly object: string }`, `object(name)` is `` `secret:${N}` ``), `src/Errors.ts`
  (`SecretsUnavailable` sets `cause = this.reason`), `Secrets.test-support.ts` (a recording `Tracer.make` with
  `Effect.withTracer`, the way T1 reads spans).
- `kalfa/ledger/src/Errors.ts`, `Entry.ts`, `EntryId.ts`, `index.ts`, `package.json`, `Package.test.ts`.
- Lint as it runs now: the root `package.json` (`lint:oxlint` is `oxlint --deny-warnings --disable-nested-config`,
  `lint:layers` and `lint:boundaries` run code-graph on `layer-rules.json` and `boundary-rules.json`), `.oxlintrc.json`,
  `kalfa/ledger/oxlint.config.ts`, the commit https://github.com/kamp-us/tea-fabrika/pull/2639.
- Installed versions in `pnpm-lock.yaml`: `effect` and `@effect/vitest` 4.1.3 (patched), oxlint 1.90.0. In Effect
  4.1.3, read: `node_modules/effect/AGENTS.md` whole; `src/Context.ts` (`Key` is covariant in its shape;
  `ServiceClass`'s instance carries `key: Identifier`, so two classes with different ids differ by type; "the string key
  is the runtime identity of the service"); `Effect.catchReason`, `Effect.provideService`, `Effect.withTracer`,
  `Effect.annotateCurrentSpan` exist at those names; `Tracer.make`.
- Not reachable from this session: the OpenTelemetry attribute registry (opentelemetry.io is outside the network). The
  first plan read it on 2026-11-23 and found no namespace for authorization; that reading is reused, not re-checked.

## How others do it

- **Zanzibar, SpiceDB, OpenFGA** (`.kalfa/research/rebac-rule-words.md`): an object and a subject are `type:id`, and
  `type#relation` is a subject set, so `#` stays out of an id. SpiceDB's object id allows letters, digits and
  `/_|-=+`, never `:` or `#` (from memory, not fetched). A check answers has or has not; ours answers a proof or
  `Denied`, and both name the subject, the permission and the object, as SpiceDB's `CheckPermission` request does.
- **Elm** (from memory): a value of an opaque type can only be made by its own module. That is the proof's seal: only a
  passed check makes one. Erlang/OTP has no counterpart; nothing here waits or is supervised.
- **Effect 4.1.3** (read): a `Context.Service` class is the key of a slot in an Effect's requirements, and providing it
  removes it from `R`: that is the guard. A tagged error with a typed `reason` and `cause` set from it, caught with
  `Effect.catchReason`, is `PermissionsUnavailable`, as Secrets' `SecretsUnavailable` already does in this repo.
- **Wide events** (design reference, Honeycomb and Stripe's canonical log lines): one record per decision with every
  field the caller knows. Here the fields are plain data on both answers, and the app writes the record (map 2659's
  lean, decision 1712: a package usable alone writes no ledger entry).
- **Today's code** (`next/packages/libfabrika/src/permissions/`, read as a map only): a `WeakMap` of minted proofs
  (`internal/proof.ts`) and a visited set that ends a loop (`internal/evaluate.ts`). Rethought, not copied.

## Reused from the earlier build

Taken as files, not commits (the histories share no merge base):

- `Errors.ts`: taken, but `Failure` is imported by name only and the message stays.
- `Proof.ts`: taken with one change: `Proof<P>` with no second `Id` parameter. The ticket writes `Proof<P>`, and the
  `Id` parameter was there to tell apart two classes with one shape; Effect's `ServiceClass` instance already carries
  its literal `key`, so two classes with different ids are different types (read in `Context.ts`). `P` is invariant.
- `Reference.ts`: taken, with `:` added to the refused id characters (SpiceDB's rule), so a reference splits one way.
- `Store.ts`, `MemoryStore.ts`, `internal/walk.ts`: taken. The memory store checks its seed when `layer` is called and
  throws there, so a bad seed never loads, as a bad model never loads (the earlier build checked it when the layer was
  built, a defect at run time).
- `Permission.ts`: taken. The seal is keyed by the class object, not its id text. The repeated-id refusal stays (see the
  shape).
- `declare.ts`'s `remember` and `recall`: taken. The copy-and-freeze of a declaration and the refusal of a rule kind
  that is no `union`: taken, since the walk reads that data.
- Not taken: deleting `vitest.config.ts`, dropping `@kalfa/quality` and the `test` script (today's tooling needs them,
  2610 and https://github.com/kamp-us/tea-fabrika/pull/2614), the tsconfig `include` change, and the earlier
  `Package.test.ts` rewrite (main's laws P1 and P2 are changed in place instead).

## The shape

### The errors

```ts
// kalfa/permissions/src/Errors.ts, a sketch.
import { Failure } from "@kalfa/ledger"; // with BadRow, StorageFailed, Unreachable in tests: the classes only (0091)

/** A check found the subject does not hold the permission on the object. Plain data, so an app can record it. */
export class Denied extends Schema.TaggedError<Denied, { readonly brand: unique symbol }>()(
  "Denied",
  {
    subject: Schema.String,
    permission: Schema.String,
    object: Schema.String,
  },
) {
  override get message(): string {
    return `${this.subject} lacks ${this.permission} on ${this.object}`;
  }
}

/** The relationships could not be read: the Ledger's own failure is the reason, and also the JavaScript cause. */
export class PermissionsUnavailable extends Schema.TaggedError<
  PermissionsUnavailable,
  { readonly brand: unique symbol }
>()(
  "PermissionsUnavailable",
  { reason: Failure }, // Unreachable | StorageFailed | BadRow
) {
  override readonly cause = this.reason;
  override get message(): string {
    return `permissions could not be read: ${this.reason._tag}`;
  }
}
```

Import path: the root `@kalfa/ledger`, the only entry point that holds the classes. A new `./Errors` subpath on the
Ledger would load no less: `Errors.ts` imports `Entry.ts` for `Revision`, which imports `EntryId.ts` and `fast-sha256`.
So "nothing else from the Ledger" is held as decision 0091 words it, by the names imported ("no service, no `Entry`, no
`Ledger`, no helper"), and the Ledger's module graph (Diagnostics and `fast-sha256` with it) loads as a dependency. The
Ledger package is not changed.

### References

```ts
// kalfa/permissions/src/Reference.ts, a sketch.
/** One subject or object: a declared type and an id, written "type:id". */
export type Reference<T extends string> = `${T}:${string}`;
// Run-time check, for a value past the types: the text before the first ":" is a declared type (the object's must be
// `on`), and the id after it is not empty and holds no whitespace, "#" or ":" (Schema.isPattern(/^[^\s#:]+$/u)).
// Else the call dies with `"<text>" is no reference of model <name>` and reads no store.
```

`secret:transport/turn-key` (Secrets' `Name.object`) is a good reference. There is no empty subject: `Reference`
has a type word, and an app with an unknown speaker has no reference to pass.

### The proof

```ts
// kalfa/permissions/src/Proof.ts, a sketch.
declare const ProofTypeId: unique symbol; // not exported, so no literal can be typed as a proof
export interface Proof<in out P> {
  readonly [ProofTypeId]: (_: P) => P;
  readonly subject: string;
  readonly permission: string;
  readonly object: string; // public and plain, kept for good (decision 1796)
}
// mint(seal, fields): the one maker, called by a passed check. It freezes a plain object of the three fields and keeps
// it in a WeakMap with the class that made it. sealed(value): that class, or undefined. A proof is no Schema.
```

### The permission class

```ts
// kalfa/permissions/src/Permission.ts, a sketch.
export interface Permission<Self, Id extends string, S extends string, On extends string>
  extends Context.ServiceClass<Self, Id, Proof<Self>> {
  readonly check: (subject: Reference<S>, object: Reference<On>)
    => Effect.Effect<Proof<Self>, Denied | PermissionsUnavailable, RelationshipStore>;
  readonly guard: (subject: Reference<S>, object: Reference<On>)
    => <A, E, R>(step: Effect.Effect<A, E, R>)
      => Effect.Effect<A, E | Denied | PermissionsUnavailable, Exclude<R, Self> | RelationshipStore>;
  readonly provide: (proof: Proof<Self>)
    => <A, E, R>(step: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, Self>>;
}

export const Permission =
  <Self = never>() =>
  <const Id extends string, T extends Types, const On extends keyof T & string, const P extends T[On]["permissions"]>(
    id: [Self] extends [never] ? "give Permission its own class: Permission<Self>()" : Literal<Id>,
    config: { readonly model: Model<T>; readonly on: Literal<On>; readonly permission: Literal<P> },
  ): Permission<Self, Id, keyof T & string, On>;
```

- One body, `Effect.fnUntraced`: check both references, read `RelationshipStore`, walk, then `mint` or fail `Denied`.
- `check` is `Effect.fn("permissions.check")` over the body; `guard` runs the body under
  `Effect.fn("permissions.guard")`, then `Effect.provideService(step, Class, proof)`, so the step runs after the span
  ends. A denied or unavailable check never runs the step.
- `provide` dies with `<id> was handed a proof no check of it made` unless `sealed(proof)` is this class.
- Span attributes, set with `Effect.annotateCurrentSpan`: `kalfa.permissions.permission` (the permission's name),
  `kalfa.permissions.object`, `kalfa.permissions.subject`, `kalfa.permissions.id` (the class id). OpenTelemetry has no
  authorization names (the first plan's reading). A failure rides in the span's own failure.
- At class creation, cast past the types: an `on` that is no declared type of the model, a permission none of `on`'s,
  a `model` value no `Model.make` made, and an id another permission class already took each throw with an exact
  message. The repeated id is refused because Effect's string key is a slot's run-time identity: two classes with one
  id share one slot, so a proof of one would fill the other's. The taken ids live in a module-level `Set`.

### The store's port and the memory store

```ts
// kalfa/permissions/src/Store.ts, a sketch.
export type Relationship<T extends Types> = /* for each type O and relation R of O:
  { readonly subject: Reference<subject types of R>; readonly relation: R; readonly object: Reference<O> } */;

export class RelationshipStore extends Context.Service<
  RelationshipStore,
  { readonly read: Effect.Effect<Relationships, PermissionsUnavailable> }
>()("@kalfa/permissions/RelationshipStore") {}
// Relationships (internal/walk.ts, not on the root): every kept relationship, indexed object -> relation -> subjects.
// It is 2096's "relationships value"; 2096 and 2097 build it from a fold. Only this package makes one.

// kalfa/permissions/src/MemoryStore.ts, the /memory entry point, a sketch.
export const layer: <T extends Types>(model: Model<T>, relationships: ReadonlyArray<Relationship<T>>)
  => Layer.Layer<RelationshipStore>;
```

The port fails with `PermissionsUnavailable` itself, as 2097's criterion reads ("a `Result` whose failure is
`PermissionsUnavailable` carrying the Ledger's failure as its `reason`"); the memory store never fails. `layer` checks
the seed when it is called and throws, with an exact message, on what a real store's admission would refuse (decision
1881): a relation the object's type does not declare, a subject type the relation does not list, a malformed
reference, two holders of a one-relation on one object. The same fact twice is kept once.

### The walk

`holds(declared, relationships, subject, type, permission, object)`: a relation holds when the index has the subject
under it on the object and the relation lists the subject's type; a permission holds when one name of its union
holds; a visited set ends a loop, and a loop alone holds nothing.

## One value traced

The sketch's model and `MayEdit`; the memory store seeded with `reader:ann editor book:dune`.

1. `PermissionsMemory.layer(model, seed)` checks the seed: `editor` is a relation of `book`, it lists `reader`, both
   references are good, `editor` is many. Index: `book:dune -> editor -> {reader:ann}`.
2. `rename.pipe(MayEdit.guard("reader:ann", "book:dune"))` compiles: the guard takes `MayEdit` out and adds
   `RelationshipStore`.
3. The guard opens `permissions.guard` with permission `edit`, object `book:dune`, subject `reader:ann`, id
   `library/MayEdit`.
4. Both references pass: `reader` is declared, `book` is `on`, both ids are good.
5. `read` gives the index.
6. The walk: `edit` is `union(author, editor)`; `author` has no `reader:ann` on `book:dune`, `editor` has. It holds.
7. `mint` makes the frozen `{ subject: "reader:ann", permission: "edit", object: "book:dune" }`, sealed with
   `MayEdit`'s class. The span ends.
8. The step runs with the proof; `yield* MayEdit` gives it.
9. For `reader:bo`, step 6 fails: `Denied { subject: "reader:bo", permission: "edit", object: "book:dune" }`, message
   `reader:bo lacks edit on book:dune`. The step never runs; the span ends failed. An app's recorded guard writes
   `{ subject, permission, object, result: "refused" }` from those fields.
10. A stand-in store whose `read` fails `PermissionsUnavailable { reason: BadRow }` fails step 5. `error.cause` is the
    `BadRow`; `Effect.catchReason("PermissionsUnavailable", "BadRow", ...)` catches it, and a retry wrapper stops there.

## Generators

In `kalfa/permissions/src/Permissions.test-support.ts`, built on main's model generator with Effect's `Arbitrary`, as
main's laws are: a drawn model, a seed valid for it, references, and `oracle`, a second plain fixpoint walk the check
must agree with. The classes:

- Checks: (a) a permission reached only through another permission; (b) a loop of permissions, with and without a
  relation that holds; (c) the subject holds the relation on another object of the same type; (d) a subject with the
  same id and another type holds it (`reader:x` and `writer:x`); (e) the subject holds a relation the union does not
  name; (f) the seed holds one fact twice.
- References past the types: (g) an empty id; (h) an id with whitespace, `#` or `:`; (i) an undeclared type; (j) an
  object of a declared type other than `on`; (k) a text with no `:`.
- Proofs: (l) an object literal with the three fields; (m) a spread copy of a real proof; (n) a real proof of another
  class; (o) a write to a real proof's `object`.
- Store failures: (p) `Unreachable`; (q) `StorageFailed`; (r) `BadRow`.
- Seeds past the types: (s) a relation the object's type does not declare; (t) a subject type the relation does not
  list; (u) two holders of a one-relation; (v) a malformed reference.
- Class declarations past the types: (w) an `on` that is no declared type; (x) a permission none of `on`'s; (y) a
  repeated id; (z) a `model` no `Model.make` made.

## Laws

Every law runs in memory on every pull request. None is host-only. Main's M1 to M3 and P1, P2 stay; P1 and P2 change.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Kind                                                                                      | Generator                                         | Plant                                                                                                                                                                                                                                                        | Where                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| R1 a reference's types: `check` and `guard` take `Reference` of a declared type for the subject and of `on` for the object; a plain `string`, an object of another type and a subject of an undeclared type do not compile                                                                                                                                                                                                                                                                                                                                     | type                                                                                      | none: compile-time lines                          | type the subject as `string`: the plain-string line compiles; type the object as `Reference<keyof T>`: the other-type line compiles                                                                                                                          | src/Permission.types.test.ts          |
| R2 a reference past the types dies with `"<text>" is no reference of model <name>` and no store is read, for (g) to (k), as subject or object, in `check` and `guard`. 200 runs                                                                                                                                                                                                                                                                                                                                                                                | test                                                                                      | models with a bad reference                       | let an empty id through: (g) red; let `:` through: (h) red; skip the declared-type check: (i) red; skip the `on` check: (j) red; read the store first: the no-read line red                                                                                  | src/Permission.test.ts                |
| C1 `check` is `Effect<Proof<P>, Denied \| PermissionsUnavailable, RelationshipStore>` for the class's own `P`, with no annotation                                                                                                                                                                                                                                                                                                                                                                                                                              | type                                                                                      | none                                              | type the error as `Denied` only: red; make `Proof` covariant in `P`: a proof of another class fits, red                                                                                                                                                      | src/Permission.types.test.ts          |
| C2 the check agrees with `oracle` for every drawn model, seed, subject, object and permission. 500 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                        | test                                                                                      | models and seeds, (a) to (f)                      | walk one level: (a) red; drop the visited set: (b) hangs, red at the timeout; key the index by id alone: (c) red; compare subject ids without types: (d) red; let any relation of the type count: (e) red; count a twice-seeded fact as two holders: (f) red | src/Permission.test.ts                |
| C3 a denial is `Denied` with that subject, permission name and object, message exactly `<subject> lacks <permission> on <object>`. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                    | test                                                                                      | models and seeds, denied cases                    | put the class id in `permission`: red; swap subject and object in the message: red                                                                                                                                                                           | src/Permission.test.ts                |
| U1 a store that fails, (p) to (r), makes `check` and `guard` fail `PermissionsUnavailable` with that same reason, `error.cause` is the reason, the message is `permissions could not be read: <tag>`, and `Cause.pretty` of the exit shows the tag. 30 runs                                                                                                                                                                                                                                                                                                    | test                                                                                      | the three reasons                                 | drop `cause = this.reason`: the cause line red; die on `BadRow`: (r) red                                                                                                                                                                                     | src/Errors.test.ts                    |
| U2 a caller tells `BadRow` from the other two: a retry wrapper with `Effect.catchReason("PermissionsUnavailable", "BadRow", ...)` retries (p) and (q), stops at once on (r), and its counting stand-in saw exactly those reads. 30 runs                                                                                                                                                                                                                                                                                                                        | test                                                                                      | the three reasons                                 | type `reason` as one plain tag text: the `catchReason` line fails to compile; retry `BadRow` too: (r) red                                                                                                                                                    | src/Errors.test.ts                    |
| U3 the errors' types: `PermissionsUnavailable["reason"]` is exactly the Ledger's `Failure`; `Denied` has exactly `subject`, `permission`, `object`                                                                                                                                                                                                                                                                                                                                                                                                             | type                                                                                      | none                                              | type `reason` as `unknown`: red                                                                                                                                                                                                                              | src/Errors.types.test.ts              |
| G1 a step that needs a proof does not compile until its guard is piped on: running it unguarded is a compile error; its own guard takes the class out of `R` and adds `RelationshipStore`; another permission's guard leaves it; `provide` of a check's proof takes it out too; `Permission()` with no class does not compile                                                                                                                                                                                                                                  | type                                                                                      | none                                              | type the guard's `R` as `R \| RelationshipStore`: the removal line red; use `Exclude<R, unknown>`: the other-guard line compiles; default `Self` to `unknown`: the no-class line compiles                                                                    | src/Permission.types.test.ts          |
| G2 siblings' options infer with no annotation and no cast: a stand-in shaped as Secrets' `Secret.make(name, { fetch: Context.Key<I, { readonly object: string }> })` takes the class itself, and `secret.pipe(MayFetch.guard(subject, secret.object))` with `object` the literal `` `secret:${N}` `` gives `Denied \| PermissionsUnavailable` and `RelationshipStore` and no `I`; a stand-in shaped as Reconciliation's `{ guard: (object) => MayX.guard(subject, object) }`, its option typed `(step: Effect<A, E, P>) => Effect<A, GE, GR>`, infers the same | type                                                                                      | none                                              | type the object as `Reference<keyof T>`: the Secrets line still compiles but R1 is red; give `Proof` a field no `{ object: string }` reader can see in place of `object`: the Secrets line fails                                                             | src/Guard.types.test.ts               |
| G3 a denied guard never runs its step; a passed one runs it once, with a proof of the checked subject, permission and object. 300 runs                                                                                                                                                                                                                                                                                                                                                                                                                         | test                                                                                      | models and seeds                                  | run the step before the check: red; provide a proof made for another object: the object line red                                                                                                                                                             | src/Permission.test.ts                |
| F1 a proof names its object in a plain public field: `proof.object` is the checked reference, `Object.keys` is exactly `subject`, `permission`, `object`. 200 runs                                                                                                                                                                                                                                                                                                                                                                                             | test                                                                                      | models and seeds, passed cases                    | rename `object`: red; hide it behind a getter: the keys line red                                                                                                                                                                                             | src/Proof.test.ts                     |
| F2 a value no check made is never taken: `provide` dies with `<id> was handed a proof no check of it made` for (l), (m), (n), and the step never runs; for (o) the write throws and `object` is unchanged; a real proof of this class is taken. 200 runs                                                                                                                                                                                                                                                                                                       | test                                                                                      | models and seeds, forged proofs                   | skip `sealed`: (l) red; seal by a symbol key in place of the WeakMap: (m) red; skip the class check: (n) red; drop the freeze: (o) red                                                                                                                       | src/Proof.test.ts                     |
| F3 a proof is no Schema and no literal is one: an object literal typed `Proof<MayEdit>` does not compile; `Schema.isSchema(proof)` is false; the root exports no proof Schema                                                                                                                                                                                                                                                                                                                                                                                  | type and test                                                                             | none                                              | export the brand symbol: the literal line compiles                                                                                                                                                                                                           | src/Proof.types.test.ts               |
| F4 a class declaration past the types throws its exact message for (w), (x), (y), (z)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | test, scenario: four casts of one made-up model; a drawn model adds nothing a class reads | none                                              | delete the repeated-id check: (y) red; delete the `on` check: (w) red; read `recall` as an empty map without refusing: (z) red                                                                                                                               | src/Permission.test.ts                |
| D1 every decision is recordable from plain data: an app-shaped recorded guard (check, record, `provide`) writes one record per allowed and per refused check, each with the subject, the permission and the object the check was given, and no record for (p) to (r); the step ran exactly for the allowed ones. 300 runs                                                                                                                                                                                                                                      | test                                                                                      | models and seeds, with the three reasons mixed in | make `Proof.permission` the class id: the allowed records differ from the refused ones', red; let `provide` refuse a proof `check` made: red                                                                                                                 | src/Permission.test.ts                |
| S1 the memory store gives back what it was handed: over the store, C2's `oracle` agrees on every check, and a fact seeded twice is kept once. 300 runs                                                                                                                                                                                                                                                                                                                                                                                                         | test                                                                                      | models and seeds                                  | drop the seed's last fact: red                                                                                                                                                                                                                               | src/MemoryStore.test.ts               |
| S2 a seed past the types throws at `layer`, with its exact message, for (s) to (v)                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | test, 200 runs                                                                            | models with one bad seed fact                     | skip the declared-relation check: (s) red; skip the subject-type check: (t) red; skip the one-holder check: (u) red; skip the reference check: (v) red                                                                                                       | src/MemoryStore.test.ts               |
| S3 a seed's types: a literal seed infers with no annotation; a relation the object's type lacks, a subject type the relation does not list and a relation typed `string` do not compile                                                                                                                                                                                                                                                                                                                                                                        | type                                                                                      | none                                              | type the seed as `ReadonlyArray<{ subject: string; relation: string; object: string }>`: the bad-relation line compiles                                                                                                                                      | src/MemoryStore.types.test.ts         |
| T1 spans: each `check` makes one span `permissions.check`, each `guard` one `permissions.guard` with no `permissions.check` under it, with the four `kalfa.permissions.*` attributes; the step's span is the guard's sibling; a denial and an unavailable store end the span failed. Read with a recording `Tracer.make`, as Secrets' test support does. 100 runs                                                                                                                                                                                              | test                                                                                      | models and seeds                                  | have the guard call the traced check: the one-span line red; run the step inside the guard's span: the sibling line red; drop the object attribute: red                                                                                                      | src/Spans.test.ts                     |
| P1 (changed) the manifest: private; `effect` its one peer; `@kalfa/ledger` its one dependency, `workspace:*`, and no other package of this repository in any list but the dev `@kalfa/quality`; exports `.`, `./memory`, `./package.json`, each to a file that exists                                                                                                                                                                                                                                                                                          | test, scenario: the manifest at head                                                      | none                                              | add `@kalfa/config` to the dependencies: red; point `./memory` at another file: red                                                                                                                                                                          | src/Package.test.ts                   |
| P2 (changed) no app's words and no `RelationshipsUnreachable` in the source; no class it exports has the tag `Unreachable`; the root's run-time exports are exactly `Model`, `Relation`, `Permission`, `Denied`, `PermissionsUnavailable`, `RelationshipStore`                                                                                                                                                                                                                                                                                                 | test, scenario: the source at head                                                        | none                                              | export an `Unreachable` of our own: red; add a `project` type to a doc example: red                                                                                                                                                                          | src/Package.test.ts                   |
| L1 the core imports only `BadRow`, `StorageFailed`, `Unreachable` and `Failure` from `@kalfa/ledger` (no namespace import), no other `@kalfa/*` path (`@kalfa/ledger/memory`, Identity, Telemetry included), no `@opentelemetry/*`, no Node module; `/memory` imports no `@kalfa/*` path. Read from the source at head, beside P2: each non-test file's import declarations, parsed with TypeScript's own `ts.createSourceFile`                                                                                                                                | test, scenario: the source at head                                                        | none                                              | import `Ledger` from `@kalfa/ledger` in `Errors.ts`: red; `import * as Ledger from "@kalfa/ledger"`: red; import `Failure` in `MemoryStore.ts`: red                                                                                                          | src/Package.test.ts                   |
| L2 the package edge: `kalfa-permissions` ranks above `kalfa-ledger` and imports only it                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | lint                                                                                      | none                                              | remove `kalfa-ledger` from its imports: `pnpm lint` (`lint:layers`, `lint:boundaries`) red                                                                                                                                                                   | layer-rules.json, boundary-rules.json |

The `.types.test.ts` files run under vitest too, as main's `Model.types.test.ts` does: the lines that must compile
run in a helper, and each refused line sits in a thunk under `@ts-expect-error`.

## Acceptance criteria and their laws

| Criterion (ticket 2092)                                                                        | Laws                |
| ---------------------------------------------------------------------------------------------- | ------------------- |
| 1, 2. The model and the subject list                                                           | on main: M1, M2, M3 |
| 3. A subject and an object are a declared type and an id; one subject; no empty subject        | R1, R2              |
| 4. `check`'s type; `Denied` carries subject, permission, object                                | C1, C2, C3          |
| 5. `PermissionsUnavailable`, its Ledger `reason`, its `cause`; only the Ledger's error classes | U1, U3, L1, L2      |
| 6. A caller tells `BadRow` from the other two                                                  | U2                  |
| 7. No `RelationshipsUnreachable`, no own `Unreachable`                                         | P2                  |
| 8. A step does not compile until its guard is piped on; another guard leaves the requirement   | G1, G3              |
| 9. A sibling's `{ guard }` option infers with no annotation and no cast                        | G2                  |
| 10. A proof names its object in a public plain field `object`                                  | F1                  |
| 11. A proof is sealed and is no Schema                                                         | F2, F3, F4          |
| 12. `/memory` provides `RelationshipStore` from its relationships                              | S1, S2, S3          |
| 13. The package names no app's type, relation or permission                                    | P2                  |
| 14. Imports: the Ledger's error classes only; `/memory` none; no Identity                      | L1, L2, P1          |
| 15. Spans                                                                                      | T1                  |
| Map 2659 decision 4: every decision recordable                                                 | D1                  |

## Files

| File                                                                            | Product lines expected | What                                                                                                                                                      |
| ------------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/permissions/src/Errors.ts                                                 | 35                     | new: `Denied`, `PermissionsUnavailable`                                                                                                                   |
| kalfa/permissions/src/Reference.ts                                              | 30                     | new: `Reference`, its check                                                                                                                               |
| kalfa/permissions/src/Proof.ts                                                  | 30                     | new: `Proof`, `mint`, `sealed`                                                                                                                            |
| kalfa/permissions/src/Permission.ts                                             | 100                    | new: the class, `check`, `guard`, `provide`, the spans                                                                                                    |
| kalfa/permissions/src/Store.ts                                                  | 30                     | new: `RelationshipStore`, `Relationship`                                                                                                                  |
| kalfa/permissions/src/internal/walk.ts                                          | 70                     | new: `Relationships`, the seed checks, the walk                                                                                                           |
| kalfa/permissions/src/MemoryStore.ts                                            | 20                     | new: `/memory`                                                                                                                                            |
| kalfa/permissions/src/internal/declare.ts                                       | 25                     | `remember`, `recall`, the copy and freeze, the rule-kind refusal                                                                                          |
| kalfa/permissions/src/Model.ts                                                  | 8                      | `from` remembers each model's declared data                                                                                                               |
| kalfa/permissions/src/index.ts                                                  | 25                     | the new exports; the header says the slice is whole                                                                                                       |
| kalfa/permissions/package.json                                                  | config                 | `./memory`; `@kalfa/ledger: workspace:*`                                                                                                                  |
| pnpm-lock.yaml                                                                  | lockfile               | one `pnpm install`                                                                                                                                        |
| layer-rules.json, boundary-rules.json                                           | config                 | `kalfa-permissions` at layer 2 importing `kalfa-ledger`                                                                                                   |
| kalfa/AGENTS.md                                                                 | docs                   | the rank sentence: Permissions imports the Ledger's error classes only (0091) and ranks above it; the Program sentence stops naming Permissions as lowest |
| kalfa/permissions/README.md                                                     | docs                   | the class, check, guard, provide, recording a decision, the memory store, the errors and which reason a retry helps, the spans                            |
| kalfa/permissions/GLOSSARY.md                                                   | docs                   | Reference, Relationship store                                                                                                                             |
| kalfa/permissions/src/Permissions.test-support.ts                               | tests                  | seeds, references, forged proofs, stand-in stores, `oracle`, a recording tracer                                                                           |
| kalfa/permissions/src/{Permission,Errors,Proof,MemoryStore,Spans}.test.ts       | tests                  | R2, C2, C3, G3, F4, D1; U1, U2; F1, F2; S1, S2; T1                                                                                                        |
| kalfa/permissions/src/{Permission,Guard,Errors,Proof,MemoryStore}.types.test.ts | tests                  | R1, C1, G1; G2; U3; F3; S3                                                                                                                                |
| kalfa/permissions/src/Package.test.ts                                           | tests                  | P1, P2 changed                                                                                                                                            |

## New names

- **Reference** (for `kalfa/permissions/GLOSSARY.md`): one subject or one object, a declared type and an id, written
  `type:id`. SpiceDB calls it an object reference. _Avoid_: ref, key, handle, address, URN.
- **Relationship store** (for the same glossary): where the kept relationships are read from; a check reads it, and
  `/memory` is one. _Avoid_: tuple store, datastore, repository, relationships database.
- `Permission`, `Proof`, `Denied`, `Check`, `Relationship`: already in the glossary. `RelationshipStore`,
  `PermissionsUnavailable`: the ticket's. `mint`, `sealed`, `remember`, `recall`, `holds`: internal code names.

## Settings

None. The reference rule is the contract with every package that spells an object (Secrets' `secret:<name>`), so a
setting would let a file change which references exist. Span names and attributes follow decision 1807.

## What fact is lost if not recorded now

This package keeps nothing: a check reads no record and writes none, and a proof is never saved. The facts of a
decision (who, which permission, which object, allowed or refused) exist only at the check, so both answers carry them
as plain data and the span carries them too (D1, T1). Writing the record is the app's (2667). A decision the app does
not record is lost for good; this plan makes recording it one `tap` and one `tapErrorTag`.

## Size

One pull request, built in three slices, each green on its own:

1. **Errors and the store.** `Errors.ts`, `Reference.ts`, `Store.ts`, `internal/walk.ts`, `MemoryStore.ts`, the
   `declare.ts` and `Model.ts` changes, the manifest and lockfile, the lint rows. Laws U1 to U3, S1 to S3, P1, L1, L2.
   About 190 product lines.
2. **Check, guard, provide.** `Proof.ts`, `Permission.ts`, `index.ts`. Laws R1, R2, C1 to C3, G1 to G3, F1 to F4, D1,
   P2. About 160 product lines.
3. **Spans and the records.** The span attributes, README, glossary, `kalfa/AGENTS.md`. Law T1. About 10 product lines.

About 360 product lines in all, beside config, docs and tests; 75% sure, since the types in `Permission.ts` are the part
most likely to grow. One laws-and-build agent, about 4 to 6 agent hours; one review.

## What this cannot tell us

- Nothing was built or probed in this session. The type lines are the earlier build's, which type-checked on its
  branch with the same Effect; the `Proof<P>` change (no `Id`) and the class-keyed seal are new and unproven until C1,
  G2 and F2 run.
- A cast past the proof's type skips the seal: `Effect.provideService(step, MayEdit, forged as never)` fills the slot, since the
  class is an Effect service key. Only `provide` and `guard` check the seal at run time (review of
  https://github.com/kamp-us/tea-fabrika/pull/2674, fix round 1).
- A wrong class in `Permission<Other>()` still compiles (the first plan's Finding 2): Effect's `classSelfMismatch`
  holds Effect's own factories only. Nothing here closes it.
- Whether reading every relationship per check is fast enough on a real store: 2096 times it.
- Whether the repeated-id `Set` misfires where one module loads twice in one process (a test runner's module reset);
  F4 and the laws' own class making will show it in vitest, and no other host is in scope.
- The OpenTelemetry registry was not re-read; the attributes rest on the first plan's reading.

## Open questions

None. Lead's call at approval (2026-11-30): L1 is a source-scan law in `src/Package.test.ts`, not an `.oxlintrc.json` override. The owner's rule is no new guards, and 2610 just cut that file; the law holds the same line with the test runner already in use.

## Findings

1. **`kalfa/ledger/oxlint.config.ts` is never read.** `lint:oxlint` in the root `package.json` is
   `oxlint --deny-warnings --disable-nested-config`, so oxlint reads only the root `.oxlintrc.json`, which holds four
   ignore globs. The Ledger's import bans (its 300-line config) hold nothing today. Proof: the root `package.json`'s
   scripts and https://github.com/kamp-us/tea-fabrika/pull/2639's diff of `lint:oxlint`.
2. **`.kalfa/patterns/package-lint-config.md` describes deleted tooling.** It names `oxlint-plugins/config.ts`,
   `lint.ts` and `oxlint-plugins/package-configs.test.ts`; `oxlint-plugins/` no longer exists (`ls` at the repo root).
3. **Reconciliation's object is not `type:id`** (the first plan's Finding 1, still open): 1758's resolution spells an
   item `codehost/ref-rule/main`, which this guard's `Reference<On>` refuses.
