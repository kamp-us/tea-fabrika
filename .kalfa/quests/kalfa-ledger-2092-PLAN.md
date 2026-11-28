Approved by the lead agent, builds ticket 2092 slice 2 (Permissions check and guard; the lead misnamed it Ledger); body f365c0caf45b
Plancheck-Version: 3

# Plan: @kalfa/permissions, check a permission and guard a step, in memory (ticket 2092, slice 2 of 2)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2092, "Permissions: declare a model, check a permission and guard a step,
in memory". Slice 1 (declaring a model) merged as https://github.com/kamp-us/tea-fabrika/pull/2313 under the signed plan
`.kalfa/quests/kalfa-permissions-guard-PLAN.md`. This plan is slice 2, the rest of the ticket, re-read against the code
now on main. Its pull request says `Closes #2092`.

```ts
// The whole idea, a sketch. The model is made up: the package names no app's words.
import { Model, Permission, Relation } from "@kalfa/permissions";
import * as PermissionsMemory from "@kalfa/permissions/memory";

const model = Model.make("library")
  .type("reader", {})
  .type("book", {
    relations: {
      author: Relation.one(["reader"], { change: "retitle" }),
      editor: Relation.many(["reader"], { change: "retitle" }),
    },
    permissions: {
      retitle: (r) => r.union("author"),
      edit: (r) => r.union("author", "editor"),
      read: (r) => r.union("edit"),
    },
  });

class MayEdit extends Permission<MayEdit>()("library/MayEdit", { model, on: "book", permission: "edit" }) {}

MayEdit.check("reader:ann", "book:dune");
// Effect<Proof<MayEdit>, Denied | PermissionsUnavailable, RelationshipStore>

const rename = Effect.gen(function* () {
  const proof = yield* MayEdit; // Effect<void, never, MayEdit>: the step needs the proof
  return proof.object; // "book:dune"
});
rename.pipe(MayEdit.guard("reader:ann", "book:dune"));
// Effect<string, Denied | PermissionsUnavailable, RelationshipStore>

PermissionsMemory.layer(model, [{ subject: "reader:ann", relation: "editor", object: "book:dune" }]);
// Layer<RelationshipStore>
```

## Doubts, at the top

- **The brief calls ticket 2092 a Ledger ticket, in `@kalfa/ledger`. It is not (90%).** GitHub issue 2092 is the
  Permissions ticket above, and the app's own tracker has no ticket 2092 (its numbers stop near 1333). The only Ledger
  part of it is the Ledger's three failure classes, which `PermissionsUnavailable` names, and those are on main in
  `kalfa/ledger/src/Errors.ts`. So this plan builds `@kalfa/permissions` and changes no Ledger file. The branch
  `fabrikalfa/kalfa-ledger-2092` and this file's name keep the brief's words; the signed plan named the branch
  `fabrikalfa/kalfa-permissions-check`. What would settle it: the lead confirms the ticket number, or names the Ledger
  ticket it meant (the open ones are 2083 to 2091).
- **Kept from the signed plan, each at 75% and signed by the lead on 2026-11-23** (that plan's "Lead's calls at
  signing"): the guard's span covers its check only and the step runs outside it; spans carry
  `kalfa.permissions.subject`; a checked `MayX.provide(proof)` is the one door that takes a proof in. They are not
  reopened here. Each keeps its law (T1, F2).

## What changed since the signed plan

The signed plan was written before the Ledger's first slice landed. Read on main now:

- **The Ledger ranks at layer 1, not 0.** It imports `@kalfa/diagnostics/Hidden` for its failures' hidden cause
  (`layer-rules.json`, row `kalfa-ledger`). So Permissions ranks at layer 2 in this slice, not 1 as the signed plan and
  the comment in `oxlint-plugins/layers.test.ts` say.
- **The Ledger's failures hold `cause: Hidden.Cause`**, a `Redacted`. A test makes one with no Ledger running:
  `new BadRow({ cause: Redacted.make(new Error("x")) })`. No import of Diagnostics is needed for that, since
  `Redacted` is Effect's. `Failure` is exported from the Ledger's root as a Schema and a type.
- **Slice 1 keeps a model's declared data in the closure of `.type`**, and nothing outside `Model.ts` can read it. Its
  pull request said the walk would reach it through "a private door": a module-level `WeakMap` in
  `internal/declare.ts`, filled when a model is made, with one internal reader. That door is added here.
- **`Literal` (the one-literal-word type) is private to `Model.ts`.** `Permission.ts` needs it too, so it moves to
  `internal/declare.ts` with `IsUnion`, and `Model.ts` imports it. No public name changes.
- **The Ledger's import lint has a test that plants import lines** (`oxlint-plugins/ledger-imports.test.ts`, with
  `oxlint-plugins/plant.ts`). Permissions' import law L1 follows it, as `oxlint-plugins/permissions-imports.test.ts`.
- vitest is 5.1.2 now (`pnpm-lock.yaml`); Effect and `@effect/vitest` 4.1.3 with this repo's Effect patch (it
  touches only the arbitrary model and `TestConsole`); TypeScript 7.0.2 with `@effect/tsgo` 0.63.0; oxlint 1.90.0, whose
  `configuration_schema.json` has `allowImportNames`.

## What it needs from the Ledger, and the other open pull request

Exactly `Unreachable`, `StorageFailed`, `BadRow` and `Failure` from `@kalfa/ledger`'s root, all on main. Nothing from
https://github.com/kamp-us/tea-fabrika/pull/2401 (ticket 2082's memory ledger, plan
`.kalfa/quests/kalfa-ledger-append-read-PLAN.md` on `fabrikalfa/kalfa-ledger-append-read`) is needed: no `Ledger`
service, no memory ledger, no `/test`. The two pull requests share no file. That one changes `kalfa/ledger/**` and
`oxlint-plugins/ledger-imports.test.ts`, and its plan says it leaves `.oxlintrc.json`, `pnpm-lock.yaml` and the root
`package.json` as they are. This one changes no Ledger file. If 2401 does touch `pnpm-lock.yaml` after all, its hunk is
the `kalfa/ledger` importer and this one's is `kalfa/permissions`, so a rebase meets no conflict in the same lines.

## Searched first

- The ticket whole, and the signed plan `.kalfa/quests/kalfa-permissions-guard-PLAN.md` whole (its slice 2 is the base
  here). Slice 1's pull request https://github.com/kamp-us/tea-fabrika/pull/2313, its body and review notes.
- Slice 1 as built: `kalfa/permissions/src/Model.ts`, `Relation.ts`, `internal/declare.ts`, `index.ts`,
  `Package.test.ts`, the head of `Permissions.test-support.ts`, `README.md`, `GLOSSARY.md`, `package.json`, `tsconfig.json`.
- The Ledger on main: `kalfa/ledger/src/Errors.ts`, `index.ts`, `package.json`, `README.md`; `kalfa/diagnostics/src/Hidden.ts`.
- Secrets' proof shape: `kalfa/secrets/src/Name.ts` (`Proof { object: string }`), `Secret.ts` (the `fetch` option is a
  `Context.Key<I, Name.Proof>`), `Secret.types.test.ts`.
- Decisions 0056, 0057, 0063, 0078, 0090 and 0091 whole. 0078 (admissions) and 0090 (expected revision) are for the
  ledger store, tickets 2097 and 2098; this slice uses only 0078's point that a real store never holds a fact its
  admission refused, which is why the memory seed refuses the same facts. `rg -il` over `.kalfa/decisions`,
  `.kalfa/glossary`, `.kalfa/patterns` and `.kalfa/runbooks` for "PermissionsUnavailable", "proof" and
  "RelationshipStore|relationship store": every hit read; the only new ones since the signed plan (0082, 0085) use
  "proof" in another sense.
- Lint and ranks: `layer-rules.json` and `boundary-rules.json` rows for `kalfa-ledger` and `kalfa-permissions`,
  `.oxlintrc.json`'s Permissions block (the one whose comment begins "@kalfa/permissions (ticket 2092)") and the
  Ledger's (its `!@kalfa/diagnostics/Hidden` pattern), `oxlint-plugins/layers.test.ts` lines 720 to 721 and its
  pinned-row tests, `oxlint-plugins/ledger-imports.test.ts`, `oxlint-plugins/plant.ts`, `oxlint-plugins/kalfa-manifests.test.ts`.
- Effect 4.1.3 source: `Context.ts` (`Key<out Identifier, out Shape>` is covariant in its shape, so a key of
  `Proof<MayFetch>` fits Secrets' `Context.Key<I, { readonly object: string }>`; `ServiceClass` is invariant),
  `Effect.ts` (`catchReason`, `provideService`, `withSpan`).

## How others do it

- **Zanzibar, SpiceDB, OpenFGA** (from `.kalfa/research/rebac-rule-words.md`, read for the signed plan): `type:id` for a
  subject and an object, `#` kept for a subject set, and a check that answers has or has not. Ours answers a sealed proof
  or `Denied`.
- **Elm** (from memory, not fetched): an opaque type only its module can make. That is the proof's seal.
- **Effect** (read in 4.1.3): a `Context.Service` class is the key of a slot in `R`, and providing it removes it. That is
  the guard. `SqlError` keeps a typed `reason` and sets `cause` from it, and `Effect.catchReason` matches the reason's
  tag. That is `PermissionsUnavailable`.
- **Today's `next/packages/libfabrika/src/permissions/`** (read as a map for the signed plan, not imported): a `WeakMap`
  of minted proofs (`internal/proof.ts`) and a visited-set walk (`internal/evaluate.ts`).

## The shape

```text
kalfa/permissions/src/
  index.ts            adds Permission, Proof, Denied, PermissionsUnavailable, RelationshipStore, Reference
  Model.ts            from() records each model's declared data in the door; Literal now imported
  internal/declare.ts gains Literal, IsUnion, and the door: remember(model, declared), declaredOf(model)
  Reference.ts        Reference<T>, and its run-time check
  Errors.ts           Denied, PermissionsUnavailable
  Proof.ts            Proof<P>, mint, sealed
  Permission.ts       Permission<Self>()(id, { model, on, permission }): check, guard, provide, the two spans
  Store.ts            RelationshipStore, Relationship<T>, Relationships
  internal/walk.ts    Relationships.make (the seed checks and the index), and holds(...)
  MemoryStore.ts      the /memory entry point: layer(model, relationships)
```

### References, the proof and the errors

```ts
// Reference.ts, a sketch.
/** One subject or object: a declared type and an id, written "type:id". */
export type Reference<T extends string> = `${T}:${string}`;
// check(declared, model, text, types): the text before the first ":" is one of `types`, and the id after it is not empty
// and holds no whitespace and no "#". Else it dies: `"<text>" is no reference of model <name>`.
```

```ts
// Proof.ts, a sketch.
declare const ProofTypeId: unique symbol; // not exported, so no literal can be typed as a proof
export interface Proof<out P> {
  readonly [ProofTypeId]: (_: never) => P;
  readonly subject: string;
  readonly permission: string;
  readonly object: string; // public and plain, kept for good (decision 0057)
}
// mint(key, fields): the one maker. It freezes the proof and keeps it with its class's key in a module WeakMap.
// sealed(value): that key, or undefined for a value mint never made. A proof is no Schema.
```

```ts
// Errors.ts, a sketch.
import { Failure } from "@kalfa/ledger"; // the error classes' union, nothing else (decision 0091)

export class Denied extends Schema.TaggedError<Denied, { readonly brand: unique symbol }>()("Denied", {
  subject: Schema.String,
  permission: Schema.String,
  object: Schema.String,
}) {
  override get message(): string {
    return `${this.subject} lacks ${this.permission} on ${this.object}`;
  }
}

export class PermissionsUnavailable extends Schema.TaggedError<PermissionsUnavailable, { readonly brand: unique symbol }>()(
  "PermissionsUnavailable",
  { reason: Failure }, // Unreachable | StorageFailed | BadRow, the Ledger's own
) {
  override readonly cause = this.reason;
  override get message(): string {
    return `permissions could not be read: ${this.reason._tag}`;
  }
}
```

### The permission, check and guard

```ts
// Permission.ts, a sketch; the signed plan's probe typed these signatures on the same TypeScript and Effect.
export const Permission =
  <Self = never>() =>
  <const Id extends string, T extends Types, const On extends keyof T & string, const P extends T[On]["permissions"]>(
    id: [Self] extends [never] ? "give Permission its own class: Permission<Self>()" : Literal<Id>,
    config: { readonly model: Model<T>; readonly on: Literal<On>; readonly permission: Literal<P> },
  ) => Context.ServiceClass<Self, Id, Proof<Self>> & {
    readonly check: (subject: Reference<keyof T & string>, object: Reference<On>)
      => Effect<Proof<Self>, Denied | PermissionsUnavailable, RelationshipStore>;
    readonly guard: (subject: Reference<keyof T & string>, object: Reference<On>)
      => <A, E, R>(self: Effect<A, E, R>)
        => Effect<A, E | Denied | PermissionsUnavailable, Exclude<R, Self> | RelationshipStore>;
    readonly provide: (proof: Proof<Self>) => <A, E, R>(self: Effect<A, E, R>) => Effect<A, E, Exclude<R, Self>>;
  };
```

- One untraced body: check both references, `yield* RelationshipStore`, `read`, `holds(...)`, then `mint` or fail
  `Denied`. `check` wraps it in `Effect.withSpan("permissions.check", { attributes })`. `guard` wraps the same body in
  `permissions.guard`, then provides the proof under the class's own key with `Effect.provideService` and runs the step
  outside the span.
- `provide` asks `sealed(proof)` and compares the key with this class's; else it dies with
  `<id> was handed a proof no check of it made`.
- At class creation, an `on` that is no declared type, a permission none of `on`'s, or an id another permission class
  already took throws with an exact message. Two classes with one id would share one slot, since Effect's string key is
  a slot's run-time identity.
- Span attributes: `kalfa.permissions.permission`, `kalfa.permissions.object`, `kalfa.permissions.subject`,
  `kalfa.permissions.id`. OpenTelemetry's registry has no namespace for access control (the signed plan read it), so
  all four are `kalfa.permissions.*`.

### The store's port and the memory store

```ts
// Store.ts, a sketch.
type SubjectsOf<X> = X extends Relation<infer S, Holds, string> ? S : never; // sketch name; the build names it

export type Relationship<T extends Types> = {
  [O in keyof T & string]: {
    [R in keyof T[O]["relations"] & string]: {
      readonly subject: Reference<SubjectsOf<T[O]["relations"][R]>>;
      readonly relation: R;
      readonly object: Reference<O>;
    };
  }[keyof T[O]["relations"] & string];
}[keyof T & string];

/** Every kept relationship, indexed for the walk. Opaque: only this package's walk reads it. */
export interface Relationships { readonly [RelationshipsTypeId]: unknown }

export class RelationshipStore extends Context.Service<
  RelationshipStore,
  { readonly read: Effect<Relationships, PermissionsUnavailable> }
>()("@kalfa/permissions/RelationshipStore") {}

// MemoryStore.ts
export const layer: <T extends Types>(model: Model<T>, relationships: ReadonlyArray<Relationship<T>>) => Layer<RelationshipStore>;
```

The memory layer refuses, as it is built, every seed fact a real store could never hold (decision 0078's admission
refuses each): a relation not declared on the object's type, a subject of a type the relation does not list, a
malformed reference, and two holders of a one-relation on one object. Each dies with an exact message such as
`memory store: book:dune has two holders of author, reader:ann and reader:bo`. The same fact twice is kept once. The
index is a map from object to relation to a set of subjects, so no text join makes two facts look alike.

### The walk

`holds(declared, relationships, subject, type, permission, object)` is a pure function that gives a boolean. A
permission holds when some name in its union holds: a relation holds when the index has the subject under it on the
object, and a permission recurses. A visited set of permission names ends a loop, and a loop alone holds nothing.

## One value traced

The model and `MayEdit` above; the memory store seeded with `reader:ann editor book:dune`.

1. `rename.pipe(MayEdit.guard("reader:ann", "book:dune"))` compiles: `rename` needs `MayEdit`, the guard removes it and
   adds `RelationshipStore`. It runs under `PermissionsMemory.layer(model, seed)`.
2. Building the layer reads the model's declared data through `declaredOf(model)`, checks the seed fact (`book` is
   declared, `editor` is its relation and lists `reader`, both references are good) and indexes
   `book:dune -> editor -> {reader:ann}`.
3. The guard opens `permissions.guard` with permission `edit`, object `book:dune`, subject `reader:ann`, id
   `library/MayEdit`.
4. Both references pass their check: `reader` is declared, `book` is `on`, both ids are good.
5. `read` gives the index. The walk: `edit` is `union(author, editor)`; `author` on `book:dune` has no `reader:ann`,
   `editor` has. It holds.
6. `mint` makes `{ subject: "reader:ann", permission: "edit", object: "book:dune" }`, frozen, kept with `MayEdit`'s key.
   The span ends.
7. The step runs with the proof provided, and gives `"book:dune"`.
8. For `reader:bo` step 5 does not hold: the guard fails `Denied`, message `reader:bo lacks edit on book:dune`, the step
   never runs and the span ends failed.
9. With a stand-in store whose `read` fails `PermissionsUnavailable { reason: new BadRow({ cause }) }`, step 5 fails;
   `error.cause` is that `BadRow`, and `Effect.catchReason("PermissionsUnavailable", "BadRow", ...)` catches it.

## Generators

All in `kalfa/permissions/src/Permissions.test-support.ts` (the tests step's), built on slice 1's `textures` and
`modelFrom`, with Effect's `Arbitrary`. `checkCases` draws a model, a seed valid for it, a subject, an object and a
permission. `oracle` is a second, plain fixpoint walk over the same data, written in the test support, that every check
must agree with. The classes each generator must reach:

- Checks, in `checkCases`: (a) a permission reached only through another permission; (b) a loop of permissions, with and
  without a relation that holds; (c) the subject holds the relation on another object of the same type; (d) another
  subject with the same id and another type holds it (`reader:x` and `admin:x`, drawn names); (e) the subject holds a
  relation the union does not name; (f) the seed holds the same fact twice.
- References past the types, in `badReferences`: (g) an empty id; (h) an id with whitespace or `#`; (i) an undeclared
  type; (j) an object of a declared type other than `on`; (k) text with no `:`.
- Proofs, in `forgedProofs`: (l) an object literal cast to a proof; (m) a spread copy of a real proof, which keeps its
  symbol key; (n) a real proof of another permission class, cast; (o) a write to a real proof's `object`.
- Store failures, in `failures`: (p) `Unreachable`; (q) `StorageFailed`; (r) `BadRow`.
- Seeds past the types, in `badSeeds`: (s) a relation not declared on the object's type; (t) a subject of a type the
  relation does not list; (u) two holders of a one-relation on one object; (v) a malformed reference in a fact.

Each guarding check has a class that passes every check before it: (j) passes the declared-type check, (u) passes every
per-fact check, (m) and (n) pass the type brand, (o) passes `sealed`.

## Laws

Every law runs in memory on every pull request. None is host-only and none is an `.integration.` test: the only store
is memory.

| Law | Kind | Generator | Plant | Where |
|---|---|---|---|---|
| R1, references' types: `check` and `guard` take a `Reference` of a declared type as subject and of `on` as object; a plain `string`, an object of another type and a subject of an undeclared type do not compile; a union of declared subject types compiles | type | type | type the subject as `string`: the plain-string line compiles, red; type the object as `Reference<keyof T>`: the other-type line compiles, red | kalfa/permissions/src/Permission.types.test.ts |
| R2, a reference past the types is a defect with its exact message and no store is read: for (g), (h), (i), (j) and (k), as subject or object, `check` and `guard` die with `"<text>" is no reference of model <name>`, and a counting stand-in store saw no read. 200 runs | test | Effect Arbitrary: badReferences | let an empty id through: (g) red; let `#` through: (h) red; skip the declared-type check: (i) red; skip the `on` check: (j) red; split on `:` and take an empty type as declared: (k) red; read the store first: the no-read line red | kalfa/permissions/src/Permission.test.ts |
| K1, `Permission()` with no class does not compile | type | type | give `Self` the default `unknown`: the line compiles, red | kalfa/permissions/src/Permission.types.test.ts |
| K2, `on` typed as a union of types or as `string` does not compile | type | type | drop `Literal` on `on`: both lines compile, red | kalfa/permissions/src/Permission.types.test.ts |
| K3, `permission` typed as another type's permission, a union or `string` does not compile | type | type | widen `P` to every type's permissions: the other-type line compiles, red; drop `Literal` on `permission`: red | kalfa/permissions/src/Permission.types.test.ts |
| K4, the type hole is loud at run time: `class A extends Permission<B>()(...)` compiles (the known hole), and its guard on a step that needs `B` dies with Effect's missing-service defect and never runs the step | test | scenario: one made-up model and two classes | provide the proof under every class's key: the step runs, red | kalfa/permissions/src/Permission.test.ts |
| F4, a class's declaration is checked at load: an `on` that is no declared type, a permission none of `on`'s and a second class with a taken id each throw their exact message, cast past the types | test | scenario: three casts and one repeat on one made-up model | delete the taken-id check: the repeat line red; delete the `on` check: red | kalfa/permissions/src/Permission.test.ts |
| C1, check's type is `Effect<Proof<P>, Denied \| PermissionsUnavailable, RelationshipStore>` for the class's own `P`, with no annotation | type | type | type the error as `Denied` only: red; type the proof as `Proof<unknown>`: red | kalfa/permissions/src/Permission.types.test.ts |
| C2, the check agrees with the oracle: `check` over the memory store passes exactly when `oracle` holds. 500 runs | test | Effect Arbitrary: checkCases | walk one level only: (a) red; drop the visited set: (b) hangs, red under the test's timeout; key the index by id alone: (c) red; compare subject ids without their type: (d) red; let any relation of the type count: (e) red; count a twice-seeded fact as two holders: (f) red | kalfa/permissions/src/Permission.test.ts |
| C3, a denial says who, what and which object: each denied check fails `Denied` with that subject, permission name and object, message exactly `<subject> lacks <permission> on <object>`. 200 runs | test | Effect Arbitrary: checkCases | put the class id in `permission`: red; swap subject and object in the message: red | kalfa/permissions/src/Permission.test.ts |
| U1, a store that cannot answer fails `PermissionsUnavailable` with that reason: for (p), (q) and (r), `check` and `guard` fail it with the Ledger's own error as `reason`, `error.cause` is that same value, the message is `permissions could not be read: <tag>`, and `Cause.pretty` of the exit shows the tag. 30 runs | test | Effect Arbitrary: failures | drop `cause = this.reason`: the cause line red; die on all but `Unreachable`: (q) and (r) red; fail `Unreachable` as a defect: (p) red; map `BadRow` to `StorageFailed`: (r) red | kalfa/permissions/src/Errors.test.ts |
| U2, a caller tells `BadRow` from the other two: a retry wrapper written with `Effect.catchReason("PermissionsUnavailable", "BadRow", ...)` retries (p) and (q) and stops at once on (r), and its counting store saw exactly those reads. 30 runs | test | Effect Arbitrary: failures | retry on no reason: (p) and (q) red; retry `BadRow` too: (r) red | kalfa/permissions/src/Errors.test.ts |
| U3, the errors' types: `PermissionsUnavailable["reason"]` is exactly the Ledger's `Failure`, so `catchReason` with `"BadRow"` compiles; `Denied` has exactly `subject`, `permission` and `object` | type | type | type the reason as `unknown`: red; type it as a plain tag text: the `catchReason` line fails, red | kalfa/permissions/src/Errors.types.test.ts |
| G1, a step that needs a proof does not compile until its guard is piped on: run unguarded it is a compile error; its own guard removes the class from `R` and adds `RelationshipStore`; another permission's guard leaves the class in `R`; `provide` of a check's proof removes it too | type | type | type the guard's `R` as `R \| RelationshipStore`: the removal line fails, red; type it `Exclude<R, unknown>`: the other-guard line compiles, red | kalfa/permissions/src/Permission.types.test.ts |
| G2, a sibling's `{ guard }` option infers: a stand-in shaped as Reconciliation's `reconcile(key, object, { guard: (object) => MayEdit.guard(subject, object) })`, its option typed `(self: Effect<A, E, P>) => Effect<A, GE, GR>`, gives `Denied \| PermissionsUnavailable` and `RelationshipStore` with no annotation and no cast; a stand-in shaped as Secrets' `fetch: Context.Key<I, { readonly object: string }>` takes the class itself, and `TurnKey.pipe(MayFetch.guard(subject, TurnKey.object))` with object `"secret:<name>"` compiles | type | type | make the sibling option generic in `<A, E, R>`: the inference line comes out `unknown`, red; make `Proof`'s `object` private: the Secrets line fails, red | kalfa/permissions/src/Guard.types.test.ts |
| G3, a denied guard never runs its step, and a passed one runs it once with the proof: a step that counts its runs ran once exactly when `oracle` holds, and the proof it read has the checked subject, permission and object. 300 runs | test | Effect Arbitrary: checkCases | run the step before the check: red; provide a proof minted for another object: the object line red | kalfa/permissions/src/Permission.test.ts |
| F1, a proof names its one object in a plain public field: `proof.object` is the checked reference, `Object.keys` gives `subject`, `permission` and `object`. 200 runs | test | Effect Arbitrary: checkCases | rename `object` to `target`: red; hide it behind a getter: the keys line red | kalfa/permissions/src/Proof.test.ts |
| F2, a value no check made is never accepted: `provide` dies with `<id> was handed a proof no check of it made` for (l), (m) and (n), and the step never runs; for (o) the write throws and `object` is unchanged; a real proof of this class is provided. 200 runs | test | Effect Arbitrary: forgedProofs | skip `sealed`: (l) red; seal by the symbol key in place of the WeakMap: (m) red; skip the key compare: (n) red; drop the freeze: (o) red | kalfa/permissions/src/Proof.test.ts |
| F3, a proof is no Schema and no literal is one: an object literal typed `Proof<MayEdit>` does not compile; `Schema.isSchema` of a proof is false | type | type | export the brand symbol: the literal line compiles, red | kalfa/permissions/src/Proof.types.test.ts |
| S1, the memory store gives back what it was handed: `read`'s relationships hold exactly the seed's facts, each once, so `oracle` agrees on every check; two layers built from one seed share nothing. 300 runs | test | Effect Arbitrary: checkCases | drop the seed's last fact: red; share one index across builds: the share line red | kalfa/permissions/src/MemoryStore.test.ts |
| S2, a seed a real store could never hold fails the layer's build with its exact message: (s), (t), (u) and (v). 200 runs | test | Effect Arbitrary: badSeeds | skip the declared-relation check: (s) red; skip the subject-type check: (t) red; skip the one-holder check: (u) red; skip the reference check in the seed: (v) red | kalfa/permissions/src/MemoryStore.test.ts |
| S3, a literal seed written inline infers with no type argument, and a fact with a relation the object's type lacks or a subject type the relation does not list does not compile | type | type | type the seed as `ReadonlyArray<{ subject: string; relation: string; object: string }>`: the bad-relation line compiles, red | kalfa/permissions/src/MemoryStore.types.test.ts |
| S4, a seed with an explicit type argument, `layer<T>(model, seed)`, checks the same as S3 | type | type | let the explicit `T` skip `Relationship<T>`: the bad line compiles, red | kalfa/permissions/src/MemoryStore.types.test.ts |
| S5, a seed held in a variable first: one declared `as const` compiles; one widened to `{ subject: string; relation: string; object: string }[]` does not; a union of facts of two object types compiles | type | type | accept `string` in `Relationship`'s relation: the widened line compiles, red | kalfa/permissions/src/MemoryStore.types.test.ts |
| T1, spans: each `check` makes exactly one span, `permissions.check`, and each `guard` exactly one, `permissions.guard`, with no `permissions.check` under it, carrying the four `kalfa.permissions.*` attributes; the step's own span is not a child of the guard's; a denial and an unavailable store end the span failed. Read from a tracer held in memory. 100 runs | test | Effect Arbitrary: checkCases | have the guard call the traced check: the one-span line red; wrap the step in the guard's span: the child line red; leave out the object attribute: red | kalfa/permissions/src/Spans.test.ts |
| P1, the manifest: private; `effect` the one peer; exports `.`, `./memory` and `./package.json`, each to a file that exists; `@kalfa/ledger` its one dependency of this repo, as `workspace:*` | test | scenario: the package's own manifest at head | add `@kalfa/config` to the dependencies: red; point `./memory` at another file: red | kalfa/permissions/src/Package.test.ts |
| P2, no app's words and no forbidden name: the source files outside tests hold none of the protocol's app words and no `RelationshipsUnreachable`; no exported class has the tag `Unreachable`; the root exports exactly `Denied`, `Model`, `Permission`, `PermissionsUnavailable`, `Relation`, `RelationshipStore` and the value names `Reference` and `Proof` need, and no other | test | scenario: the package's source at head, the words written in pieces | write a `project` type in a doc example: red; export an `Unreachable` of our own: red; export `mint`: the exports line red | kalfa/permissions/src/Package.test.ts |
| L1, the core's imports: a product file may import `Unreachable`, `StorageFailed`, `BadRow` and `Failure` from `@kalfa/ledger` and nothing else of it (a namespace import and an `export *` are refused), no other kalfa or repo package, no Ledger subpath, no Telemetry, no Identity, no Node module. Planted lines, read through the repo's `.oxlintrc.json` | lint | lint | import `Ledger` from `@kalfa/ledger`: red; `import * as L from "@kalfa/ledger"`: red; import `@kalfa/identity`: red; import `@kalfa/diagnostics/Hidden`: red | oxlint-plugins/permissions-imports.test.ts |
| L2, `/memory` imports no kalfa package, `@kalfa/ledger` included | lint | lint | import `Failure` from `@kalfa/ledger` in `MemoryStore.ts`: red | oxlint-plugins/permissions-imports.test.ts |
| L3, the ranks: `kalfa-permissions` is layer 2 importing only `kalfa-ledger`, in both rule files | test | scenario: the real rule files | rank it 1: red; add `kalfa-diagnostics` to its imports: red | oxlint-plugins/layers.test.ts |

The `.types.test.ts` files run under vitest too, as slice 1's do: each law's lines sit in a helper, and its `it` names
it. No `declare const` in a test (`oxlint-plugins/no-declare-in-tests.ts`).

## Acceptance criteria and their laws

| Criterion (ticket 2092) | Laws |
|---|---|
| 1, 2. The model, `Relation.one`, `Relation.many`, `union`; no `type#relation` | slice 1's M1, M2, M3, on main |
| 3. A subject and an object are a declared type and an id; one subject; no empty subject | R1, R2 |
| 4. `check`'s type; `Denied` carries subject, permission and object | C1, C2, C3 |
| 5. `PermissionsUnavailable`, its Ledger `reason` and its `cause`; only the Ledger's error classes imported | U1, U3, L1 |
| 6. A caller tells `BadRow` from the other two | U2 |
| 7. No `RelationshipsUnreachable`, no own `Unreachable` | P2 |
| 8. A step does not compile until its guard is piped on; another guard leaves the requirement | G1, G3, K1 to K4 |
| 9. A sibling's `{ guard }` option infers with no annotation and no cast | G2 |
| 10. A proof names its object in a public plain field `object` | F1, G2 |
| 11. A proof is sealed and is no Schema | F2, F3, F4 |
| 12. `/memory` provides `RelationshipStore` from the relationships it is given | S1 to S5 |
| 13. The package names no app's words; tests use a made-up model | P2 |
| 14. The core imports only the Ledger's error classes; `/memory` no kalfa package; neither Identity | L1, L2, L3, P1 |
| 15. Spans `permissions.check` and `permissions.guard` with Effect's own; no Telemetry import | T1, L1 |

## Files

| File | Owner | Product lines expected | What |
|---|---|---|---|
| kalfa/permissions/src/Reference.ts | build | 25 | new: `Reference` and its check |
| kalfa/permissions/src/Errors.ts | build | 35 | new: `Denied`, `PermissionsUnavailable` |
| kalfa/permissions/src/Proof.ts | build | 30 | new: `Proof`, `mint`, `sealed` |
| kalfa/permissions/src/Permission.ts | build | 90 | new: the class, `check`, `guard`, `provide`, the spans, the load checks |
| kalfa/permissions/src/Store.ts | build | 30 | new: `RelationshipStore`, `Relationship`, `Relationships` |
| kalfa/permissions/src/internal/walk.ts | build | 60 | new: the seed checks, the index, `holds` |
| kalfa/permissions/src/MemoryStore.ts | build | 20 | new: the `/memory` entry point |
| kalfa/permissions/src/internal/declare.ts | build | 20 | gains `Literal`, `IsUnion` and the door, `remember` and `declaredOf` |
| kalfa/permissions/src/Model.ts | build | 5 | `from` calls `remember`; `Literal` imported |
| kalfa/permissions/src/index.ts | build | 15 | the new exports; the doc drops "the next slice" |
| kalfa/permissions/README.md | build | docs | the first paragraph says the package is whole; sections for the permission class, check, guard, provide, the memory store, the errors and which reason a retry can help, and the spans; the imports line names the Ledger's error classes |
| kalfa/permissions/GLOSSARY.md | build | docs | adds Reference |
| kalfa/AGENTS.md | build | docs | the rank sentence: Permissions ranks above the Ledger and imports only its error classes (decision 0091) |
| kalfa/permissions/package.json | tests | tests | `./memory` export, `"@kalfa/ledger": "workspace:*"` dependency; an exam file P1 reads |
| kalfa/permissions/src/Permissions.test-support.ts | tests | tests | the generators of `## Generators`, `oracle`, stand-in stores, a counting store, a tracer held in memory |
| kalfa/permissions/src/Permission.types.test.ts | tests | tests | new: R1, K1, K2, K3, C1, G1 |
| kalfa/permissions/src/Permission.test.ts | tests | tests | new: R2, K4, F4, C2, C3, G3 |
| kalfa/permissions/src/Guard.types.test.ts | tests | tests | new: G2 |
| kalfa/permissions/src/Errors.test.ts | tests | tests | new: U1, U2 |
| kalfa/permissions/src/Errors.types.test.ts | tests | tests | new: U3 |
| kalfa/permissions/src/Proof.test.ts | tests | tests | new: F1, F2 |
| kalfa/permissions/src/Proof.types.test.ts | tests | tests | new: F3 |
| kalfa/permissions/src/MemoryStore.test.ts | tests | tests | new: S1, S2 |
| kalfa/permissions/src/MemoryStore.types.test.ts | tests | tests | new: S3, S4, S5 |
| kalfa/permissions/src/Spans.test.ts | tests | tests | new: T1 |
| kalfa/permissions/src/Package.test.ts | tests | tests | P1 and P2 amended |
| layer-rules.json | tests | config | `kalfa-permissions`: layer 2, imports `kalfa-ledger` |
| boundary-rules.json | tests | config | `kalfa-permissions` imports `kalfa-ledger` |
| oxlint-plugins/layers.test.ts | tests | tests | L3: the pinned rank 2, its comment fixed, and a pinned-row test as the Ledger's |
| .oxlintrc.json | tests | config | the Permissions block: `!@kalfa/ledger` in its kalfa pattern, a `paths` entry for `@kalfa/ledger` with `allowImportNames`, and a `/memory` override that refuses `@kalfa/ledger` too; the comment says slice 2 |
| oxlint-plugins/permissions-imports.test.ts | tests | tests | new: L1, L2, planted through `oxlint-plugins/plant.ts` |
| pnpm-lock.yaml | tests | tests | one `pnpm install --offline` for the new dependency |
| package.json | tests | tests | no change: nothing at the root imports `@kalfa/permissions` or `@kalfa/ledger` |
| oxlint-plugins/ledger-imports.test.ts | tests | tests | no change: read as the model for L1 |
| oxlint-plugins/plant.ts | tests | tests | no change: L1 and L2 use it |
| oxlint-plugins/kalfa-manifests.test.ts | tests | tests | no change: the new export passes it as it stands |
| oxlint-plugins/law-ids.ts | tests | tests | no change: the tests step runs it once its laws are named |
| oxlint-plugins/no-declare-in-tests.ts | tests | tests | no change |

## Existing tools

- `kalfa/permissions/src/Reference.ts`: searched `kalfa/secrets/src/Name.ts` (`object(name)` spells `secret:<name>`,
  one type only), Effect's `Schema.TemplateLiteral` (types the text, not the declared-type rule) and slice 1's
  `isName`. None checks a type against a model, so a small function over `Schema.isPattern`.
- `kalfa/permissions/src/Errors.ts`: searched `kalfa/secrets/src/Errors.ts` (`SecretsUnavailable`) and the Ledger's
  `Errors.ts`. Effect's `SqlError` gives the `cause` line; the Ledger gives the reasons.
- `kalfa/permissions/src/Proof.ts`: searched Effect for a sealed value (none; `Brand` is a type only and a cast passes
  it) and today's `next/packages/libfabrika/src/permissions/internal/proof.ts` (the `WeakMap` way, taken, not imported).
- `kalfa/permissions/src/Permission.ts`: searched Effect's `Context.Service` (the class is built on it) and
  `Effect.provideService` (the guard uses it); no Effect helper removes one requirement after a check.
- `kalfa/permissions/src/Store.ts`: searched `kalfa/secrets/src/Store.ts` for the port shape; Effect's
  `Context.Service` is used.
- `kalfa/permissions/src/internal/walk.ts`: searched Effect's `Graph` (a general graph with no rewrite rules) and today's
  `internal/evaluate.ts` (the visited-set walk, taken).
- `kalfa/permissions/src/MemoryStore.ts`: searched `kalfa/secrets/src/MemoryStore.ts` for the layer shape; Effect's
  `Layer.effect` builds it.
- `kalfa/permissions/src/internal/declare.ts`, the door: searched slice 1's review notes, which chose a module-level
  `WeakMap`; Effect has no private-field helper.
- `oxlint-plugins/permissions-imports.test.ts`: a tests file; it reuses `oxlint-plugins/plant.ts`, as
  `ledger-imports.test.ts` does.

## New names

- **Reference** (domain word, into `kalfa/permissions/GLOSSARY.md`): one subject or object, a declared type and an id,
  written `type:id`. _Avoid_: ref, key, handle, address, URN. SpiceDB says "object reference".
- `Permission`, `Proof`, `Denied`, `Check`, `Subject`, `Object`: already in the glossary.
- `RelationshipStore`, `PermissionsUnavailable`: the ticket's names.
- `mint`, `sealed`, `holds`, `remember`, `declaredOf`: internal code names, no glossary entry.

## Settings

- The reference rule: not a setting. It is the contract with the ledger store and with each package that spells an
  object (Secrets' `secret:<name>`); a setting would let a file change which references exist.
- No limit is added. A reference's length is bounded by the ledger store's entry size, the Ledger's own setting.
- The span names and attributes: not settings (decision 0063 names the spans).

## What fact is lost if not recorded now

A check keeps no record and a proof is never saved, so its span is its only record. Without the subject on the span, a
passed check would not say who passed it, and that cannot be rebuilt later. That is why the signed call keeps it.

## Validation

- The tests step runs its new files by path, then `pnpm format`, `pnpm lint` and `node oxlint-plugins/law-ids.ts`.
- The build runs the same narrow files, `pnpm format` and `pnpm lint`. `layer-rules.json` changes, which selects every
  test, so the lead runs the touched test files by path and `pnpm typecheck` once at the end; CI runs the rest.

## Size

1. Check a permission and guard a step, in memory: 330 lines.

About 330 product lines, beside config, docs and tests, in one pull request: the check is only useful with the guard
and the memory store, so it lands whole. 80% sure of the number; `Permission.ts`'s types are the part most likely to
grow. Steps: tests, build, review, and one likely send-back of the tests step, where the generators are many. Effect
code with many laws, at about $10 a step on the models the pipeline uses.

Estimate: 4 steps, $40

## What this cannot tell us

- Nothing was built or run for this plan. The type signatures were probed for the signed plan, on the same TypeScript
  and Effect; no body has run.
- Whether oxlint 1.90.0's `allowImportNames` refuses `import * as` and `export *` from `@kalfa/ledger`. Its schema has
  the option; L1's planted lines settle it. If it lets a namespace import through, a second `paths` entry with
  `importNames: ["*"]` or a plugin rule is the fix, in this pull request.
- Whether reading every relationship per check is fast enough on a ledger store: ticket 2096 times it.

## Records

- `kalfa/permissions/GLOSSARY.md` gains Reference.
- `kalfa/AGENTS.md` gains the rank sentence (decision 0091).
- The README records the class, check, guard and provide, the memory store, the two errors and which reason a retry can
  help, and the spans.
- `.oxlintrc.json`'s Permissions comment and the layer rules name decision 0091's exception, as that decision asks.
- No decision record: every call here picks how the code does what the protocol and decisions 0056, 0057 and 0091 say.

## Open questions

None.

## Findings

1. **`class A extends Permission<B>()` compiles** (from the signed plan, still open). K4 makes it fail loudly at run
   time, but only a lint rule that holds `class X extends Permission<X>()` closes it at compile time. Effect's
   `classSelfMismatch` holds only Effect's own factories. A ticket of its own.
2. **The rank comment in `oxlint-plugins/layers.test.ts` line 721 says slice 2 makes Permissions layer 1.** The Ledger
   moved to layer 1 when it took `@kalfa/diagnostics/Hidden`, so it is 2. This plan fixes the comment with the row.
