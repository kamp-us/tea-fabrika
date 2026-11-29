# @kalfa/permissions

What a subject may do on an object. Declare a model, check a permission against the relationships that are kept, and guard a step so it
runs only with the proof of that check. The words are in [`GLOSSARY.md`](./GLOSSARY.md). The package is whole in memory: a store that keeps
the relationships in a real place is a later ticket (https://github.com/kamp-us/tea-fabrika/issues/2092 holds this one).

It imports no other package of this repository but the Ledger's error classes (`Unreachable`, `StorageFailed`, `BadRow` and `Failure`, by
name, from the root of `@kalfa/ledger`), no Node module and no telemetry. `@kalfa/permissions/memory` imports no kalfa package at all. The
model in the examples is made up: the package names no app's type, relation or permission.

## Declare a model

```ts
import { Model, Relation } from "@kalfa/permissions";

const model = Model.make("library")
  .type("reader", {})
  .type("book", {
    relations: {
      author: Relation.one(["reader"], { change: "retitle" }), // one holder per book
      editor: Relation.many(["reader"], { change: "retitle" }),
    },
    permissions: {
      retitle: (r) => r.union("author"),
      edit: (r) => r.union("author", "editor"),
      read: (r) => r.union("edit"), // a permission may name another permission of the same type
    },
  });
```

- **`Model.make(name)`** starts a model with nothing declared. Each `.type(name, { relations, permissions })` gives a new model
  with that type added and leaves the one it was called on as it was.
- **`Relation.one` and `Relation.many`** say how many subjects may hold the relation on one object. They take the types of
  subject that may hold it, at least one, each a type declared before this one or this type itself (a folder in a folder). A
  subject list names types only: `type#relation` is not a subject.
- **`change`** is the permission a change to the relation must pass. It is optional: a relation with no `change` is one no write may
  touch, a fact another context owns that the app passes with each check.
- **`union`** holds when any one of its names holds. A name is a relation or a permission of the same type, and a permission may
  name itself or another that loops back: a loop alone holds nothing.

## What the compiler refuses

A subject type, a union name or a `change` that is declared nowhere, a `change` that is no permission of its type,
a type declared twice, a permission that shares a relation's name, an empty subject list and a name that is a plain `string`, a
union of words, empty, or holds `#`, `:` or a space do not compile.

## What throws when the model is declared

A value that got past the types with a cast throws at the `.type` call, so a bad model never loads. Each message names the model:

| Mistake | Message |
|---|---|
| a name that is empty or holds a character outside the rule | `model library: "<name>" is no name: a name starts with a lowercase letter and holds only letters, digits and _` |
| a type declared twice | `model library: type <type> is declared twice` |
| a permission named as a relation | `model library: <type>.<name> is both a relation and a permission` |
| an empty subject list or an empty union | `model library: <type>.<name> names nothing` |
| a subject type that is not declared yet | `model library: <type>.<relation> names <subject>, which is no declared type` |
| a `change` that is no permission of the type | `model library: <type>.<relation> changes by <change>, which is no permission of <type>` |

The name rule is `^[a-z][A-Za-z0-9_]*$`.

## Make a permission, check it and guard a step

```ts
import { Effect } from "effect";
import { Permission } from "@kalfa/permissions";
import * as PermissionsMemory from "@kalfa/permissions/memory";

class MayEdit extends Permission<MayEdit>()("library/MayEdit", { model, on: "book", permission: "edit" }) {}

MayEdit.check("reader:ann", "book:dune");
// Effect<Proof<MayEdit, "library/MayEdit">, Denied | PermissionsUnavailable, RelationshipStore>

const rename = Effect.gen(function* () {
  const proof = yield* MayEdit; // the step needs the proof: Effect<string, never, MayEdit>
  return proof.object; // "book:dune"
});

rename.pipe(MayEdit.guard("reader:ann", "book:dune"));
// Effect<string, Denied | PermissionsUnavailable, RelationshipStore>

PermissionsMemory.layer(model, [{ subject: "reader:ann", relation: "editor", object: "book:dune" }]);
// Layer<RelationshipStore>
```

- **`Permission<Self>()(id, { model, on, permission })`** makes a class for one permission of one type. Give it its own class as `Self`:
  `Permission()` with none does not compile. `on` is one declared type and `permission` is one of its permissions, each written as a
  literal. The `id` is the class's slot: a second class with the same id throws when it loads, as does an `on` that is no declared type or a
  permission that is none of `on`'s. A class that names another as its `Self` compiles, and its guard dies at run time.
- **A reference** is `type:id`: a declared type, a colon and an id with no whitespace and no `#`. A subject may be of any declared type, and an
  object is of `on`. A text that is no reference is a defect that names the model, and no store is read.
- **`check(subject, object)`** gives a **proof** or fails `Denied`, which says the subject, the permission and the object. A store that cannot
  answer fails `PermissionsUnavailable`.
- **A proof** is frozen and public: `subject`, `permission` and `object`, kept as plain fields for good, since another package reads `object`.
  Only a check of its class makes one, and a copy, a literal or the proof of another class is none. A proof is no Schema. Its type names the
  class and the class's id, `Proof<MayEdit, "library/MayEdit">`, and a class's slot takes that exact id. The id has no default, so `Proof<MayEdit>`
  alone is no type: a helper typed with the class only could not be written, and one typed with a wide id (`Proof<MayEdit, string>`) would refuse the
  class's own proof. That closes one route: a class that names another as its `Self` (`class Viewing extends Permission<MayEdit>()("library/Viewing", ...)`,
  the known hole) makes proofs of `MayEdit` in the type system, but they carry `"library/Viewing"`, so `Effect.provideService(step, MayEdit, viewingProof)`
  and `MayEdit.provide(viewingProof)` do not compile without a cast. The id is invariant in the type, so widening a proof to `Proof<MayEdit, string>` does
  not make it fit either. An `any` counts as a cast: `Proof<MayEdit, any>` fits the slot, `Effect.provideService` takes it with no `as` written, and
  nothing checks it at run time. `provide` refuses a proof no check of the class made at run time, whatever its type says; `provideService` does not.
- **`guard(subject, object)`** checks, then provides the proof under the class's own key, so the class leaves the step's needs and the store
  joins them. A denied guard never runs the step.
- **`provide(proof)`** takes a proof a check of this class made, and nothing else: any other value is a defect.

## The relationship store

`RelationshipStore` is the port a check reads, and it gives every kept relationship at once. `@kalfa/permissions/memory` has `layer(model,
relationships)`, which keeps a list in the process. It refuses, as it is built, a fact no real store could hold, each with a defect that
names the place:

| Mistake | Message |
|---|---|
| a text that is no reference | `memory store: "<text>" is no reference of model library` |
| a relation the object's type does not declare | `memory store: <type> has no relation <relation>` |
| a subject of a type the relation does not list | `memory store: <relation> of <type> takes no subject of type <subject type>` |
| two holders of a one-relation on one object | `memory store: <object> has two holders of <relation>, <first> and <second>` |

The same fact twice is kept once. A seed written inline is checked by the types too.

## The two errors

- **`Denied`** has `subject`, `permission` and `object`. Its message is `<subject> lacks <permission> on <object>`.
- **`PermissionsUnavailable`** holds one of the Ledger's failures as its `reason`, which is also its `cause`. A caller tells them apart with
  `Effect.catchReason("PermissionsUnavailable", "BadRow", ...)`: `Unreachable` and `StorageFailed` may pass when asked again, and a `BadRow`
  will not, since the same row is read.

## Spans

A check makes one span, `permissions.check`. A guard makes one, `permissions.guard`, around its check only: the step runs after it ends,
and no `permissions.check` span is made under it. Each carries `kalfa.permissions.permission`, `kalfa.permissions.object`,
`kalfa.permissions.subject` and `kalfa.permissions.id`. The spans are Effect's own: the package imports no telemetry.
