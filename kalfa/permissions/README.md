# @kalfa/permissions

What a subject may do on an object. Declare a model, check a permission against the kept relationships, guard a step with its proof
and change a relationship with the proof its relation requires. The words are in [`GLOSSARY.md`](./GLOSSARY.md). Use the Ledger store with its admission
for shared relationships or the memory store for a list kept in one process.

The core imports only the Ledger's error classes from this repository (`Unreachable`, `StorageFailed`, `BadRow` and their union
`Failure`, plus `AdmissionRefused`, `TooBig` and `IdReused`, by name, from the root of `@kalfa/ledger`, decision 0091). Only `/ledger` also imports
the Ledger's remote service, transaction, admission and entry id helpers. The package imports no Node
module and no telemetry. The `/memory` and `/test` entry points import no kalfa package directly. The model in the examples is made up: the package names no app's type, relation or permission.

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
- **`union`** holds when any part holds. **`intersection`** needs every part. Each takes at least one part, either a relation or
  permission of this type, or another rule. A permission may name one declared later.
- **`arrow(relation, name)`** follows the relation on the current object. The original subject needs `name` on at least one
  holder. Every type that may hold the relation must declare `name` as a relation or permission. No holder means the arrow fails.
- Checking the same permission on the same object again on one path ends that path without a proof. Other paths can still pass.
  A check reads the store once, however many objects it visits. `exclusion` is reserved.

The app can choose a rule when it builds its model. Each body runs once. Here a page's book decides who can edit
the page. If review is required, the editor must also be a reviewer on that page.

```ts
const withPages = (review: boolean) =>
  model.type("page", {
    relations: { book: Relation.one(["book"]), reviewer: Relation.many(["reader"]) },
    permissions: {
      edit: (r) => {
        const editor = r.arrow("book", "edit");
        return review ? r.intersection("reviewer", editor) : editor;
      },
    },
  });
```

## What the compiler refuses

An undeclared subject type or rule name, an empty union or intersection, an arrow with a permission on the left or a name missing
on any linked type, a `change` that is no permission of its type,
a type declared twice, a permission that shares a relation's name, an empty subject list and a name that is a plain `string`, a
union of words, empty, or holds `#`, `:` or a space do not compile.

## What throws when the model is declared

A value that got past the types with a cast throws at the `.type` call, so a bad model never loads. Each message names the model:

| Mistake                                                    | Message                                                                                                          |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| a name that is empty or holds a character outside the rule | `model library: "<name>" is no name: a name starts with a lowercase letter and holds only letters, digits and _` |
| a type declared twice                                      | `model library: type <type> is declared twice`                                                                   |
| a permission named as a relation                           | `model library: <type>.<name> is both a relation and a permission`                                               |
| an empty subject list, union or intersection               | `model library: <type>.<name> names nothing`                                                                     |
| a malformed rule                                           | `model library: <type>.<permission> has a malformed <kind> rule`                                                 |
| an unknown rule                                            | `model library: <type>.<permission> has a rule of kind "<kind>", which is no kind of rule`                       |
| an arrow starting from a missing relation                  | `model library: <type>.<permission> names <relation>, which is no relation of <type>`                            |
| a name missing here or on a linked type                    | `model library: <type>.<permission> names <name>, which is no relation or permission of <type checked>`          |
| a subject type that is not declared yet                    | `model library: <type>.<relation> names <subject>, which is no declared type`                                    |
| a `change` that is no permission of the type               | `model library: <type>.<relation> changes by <change>, which is no permission of <type>`                         |

The name rule is `^[a-z][A-Za-z0-9_]*$`.

## Make a permission, check it and guard a step

```ts
import { Permission } from "@kalfa/permissions";
import * as PermissionsMemory from "@kalfa/permissions/memory";
import { Effect } from "effect";

// The class is the key of its proof: a slot in an Effect's needs whose value is the proof.
class MayEdit extends Permission<MayEdit>()("library/MayEdit", {
  model,
  on: "book",
  permission: "edit",
}) {}

MayEdit.check("reader:ann", "book:dune");
// Effect<Proof<MayEdit>, Denied | PermissionsUnavailable, RelationshipStore>

const rename = Effect.gen(function* () {
  const proof = yield* MayEdit; // the step needs the proof: Effect<string, never, MayEdit>
  return proof.object; // "book:dune"
});

rename.pipe(MayEdit.guard("reader:ann", "book:dune"));
// Effect<string, Denied | PermissionsUnavailable, RelationshipStore>: MayEdit left the needs

PermissionsMemory.layer(model, [
  { subject: "reader:ann", relation: "editor", object: "book:dune" },
]);
// Layer<RelationshipStore>
```

- **`Permission<Self>()(id, { model, on, permission })`** makes a class for one permission of one type. Give it its own class as `Self`:
  `Permission()` with none does not compile. `on` is one declared type and `permission` one of its permissions, each written as a literal.
  A value past the types throws when the class is made: a `model` no `Model.make` made, an `on` that is no declared type, a permission none
  of `on`'s, and an `id` another class already took (the id is the class's slot, so two classes with one id would share it). A class that
  names another class as its `Self` still compiles: nothing closes that yet.
- **A reference** is `type:id`: a declared type, a colon and an id that is not empty and holds no whitespace, no `#` and no `:`. A subject may be of
  any declared type, and an object is of `on`. A text that is no reference is a defect, `"<text>" is no reference of model library`, and no
  store is read.
- **`check(subject, object)`** gives a **proof** or fails `Denied`. A store that cannot answer fails `PermissionsUnavailable`.
- **A proof** is frozen and has three plain public fields, `subject`, `permission` and `object`, kept for good, since other packages read `object`
  (decision 1796). Only a check of its class makes one: a copy, a literal or the proof of another class is none. Its type, `Proof<MayEdit>`, is
  invariant in its class, and no object literal can be typed as one. A proof is no Schema.
- **`guard(subject, object)`** checks, then provides the proof under the class, so the class leaves the step's needs and the store joins them.
  A denied or unavailable check never runs the step.
- **`provide(proof)`** runs a step with a proof a check of this class made. Any other value is a defect,
  `library/MayEdit was handed a proof no check of it made`, and the step never runs.
- **Use `provide` or `guard` when giving a step a proof.** The class is an Effect service key, so Effect's own
  `Effect.provideService(step, MayEdit, value)` puts any value of the proof's type in the slot. A value no check made only gets there
  through a cast (`forged as never`, or an `any`), and the slot itself does no runtime check. The store checks the seal again on every write and delete.

## Check a snapshot without waiting

Use `checkIn` when a decision must finish synchronously. First obtain a trusted snapshot, for example
with `store.read`. A later write leaves that snapshot unchanged. Choose a read current enough for the decision.

```ts
import { RelationshipStore } from "@kalfa/permissions";
import { Result } from "effect";

const checkedRename = Effect.gen(function* () {
  const store = yield* RelationshipStore;
  const kept = yield* store.read;
  const answer = MayEdit.checkIn(kept, "reader:ann", "book:dune");
  if (Result.isFailure(answer)) return yield* answer.failure;
  return yield* rename.pipe(MayEdit.provide(answer.success));
});
```

Only `checkIn` runs inside the synchronous decision. It needs no service and returns
`Result<Proof<MayEdit>, Denied>` with the same sealed proof or denial as `check`.
It accepts the same contextual relationships. Invalid references and conflicting facts throw immediately.

## Check in a Ledger transaction

A transaction step and an admission both get a `Transaction`. Read the relationships again at the point of the
check so the decision includes earlier appends in that transaction.

```ts
import type { Transaction } from "@kalfa/ledger";
import { readIn } from "@kalfa/permissions/ledger";

const mayEdit = (tx: Transaction) =>
  Result.flatMap(readIn(model, tx), (kept) => MayEdit.checkIn(kept, "reader:ann", "book:dune"));
```

`readIn` folds every page of `STREAM` (`permissions/relationships`) in revision order. Each `Change` has the
Ledger entry type `First`, `Write` or `Delete` and a body with just `object`, `relation` and `subject`.
The model supplies the relation's cardinality and change permission. The read trusts earlier admission decisions.
It creates no span and keeps no contextual relationships.

A change that fails to decode or breaks the model gives `PermissionsUnavailable` with reason `BadRow`. A Ledger
failure thrown by a read stays the reason. Neither returns a partial snapshot. The Effect caller must also handle
a storage failure of the enclosing Ledger operation, which rolls back the transaction.

## Pass relationships for one check

The app can vouch for facts that it knows at the time of a check. Here it confirms Ann can edit this book.

```ts
const contextual = [{ subject: "reader:ann", relation: "editor", object: "book:dune" }] as const;

MayEdit.check("reader:ann", "book:dune", { contextual });
rename.pipe(MayEdit.guard("reader:ann", "book:dune", { contextual }));
```

Verify each fact before passing it. A contextual relationship counts just like a kept one, even on a linked object.
`check` and `guard` still read the store once. No call keeps the added facts, so supply current facts on every call.
A write or delete checks again. The memory store sees just the kept relationships. The Ledger admission also
sees the fresh facts the app supplies at the append.

The same rules as for a [store seed](#the-relationship-store) apply. A bad fact is a defect before the store is read,
even if the rule would skip it. A second distinct holder of a one-relation conflicts with a kept holder on the same
object and fails after the read. Both defects use the seed messages with `contextual` in place of `memory store`.

## Record a decision

The package records nothing (map https://github.com/kamp-us/tea-fabrika/issues/2659, decision 4). Both answers carry the same three plain
fields, so the app writes one record per decision with check, record, `provide`:

```ts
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

A store that cannot answer is no decision: it writes no record.

## Wire the Ledger store

Install `Admission` on the Ledger that keeps the stream. Give `layer(model)` a `RemoteLedger` that stamps each
append with the caller. The store needs no transaction. Each read folds the whole stream again. The admission
uses the transaction the Ledger gives it, so it sees earlier appends in that step, even on a direct write.

This example runs in one process as Ann. A real app supplies a verified caller on each call. Authenticate
a direct entry before trusting any metadata. The app's `identify` returns the acting subject and fresh contextual
relationships for this decision, or `undefined` if the caller is unknown. The subject in the body is the proposed
holder. No proof or contextual relationship goes into the change.

```ts
import { defaults, LedgerMiddleware } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import * as PermissionsLedger from "@kalfa/permissions/ledger";
import { Layer, Option } from "effect";

class Caller extends LedgerMiddleware.Service<Caller>()("library/Caller", { slot: "caller" }) {}
const stamp = LedgerMiddleware.layer(
  Caller,
  Effect.succeed(() => Option.some("reader:ann")),
);
const rule = PermissionsLedger.admission(model, ({ metadata }) =>
  metadata[Caller.slot] === "reader:ann" ? { subject: "reader:ann", contextual: [] } : undefined,
);
const ledger = MemoryLedger.layer(defaults, [PermissionsLedger.Admission]).pipe(
  Layer.provide(rule),
);
const remote = LedgerMiddleware.wrapRemote(Caller).pipe(Layer.provide([ledger, stamp]));
const store = PermissionsLedger.layer(model).pipe(Layer.provide(remote));
```

## Change relationships

```ts
import { Relationships } from "@kalfa/permissions";

class Retitle extends Permission<Retitle>()("library/Retitle", {
  model,
  on: "book",
  permission: "retitle",
}) {}

const transfer = Effect.gen(function* () {
  yield* Relationships.first<typeof model>("book:dune", "author", "reader:ann");
  const proof = yield* Retitle.check("reader:ann", "book:dune");
  const editor = { object: "book:dune", relation: "editor", subject: "reader:pat" } as const;
  yield* Relationships.write(proof, editor);
  yield* Relationships.delete(proof, editor);
  yield* Relationships.write(proof, { ...editor, relation: "author" });
  yield* Relationships.first<typeof model>("book:dune", "author", "reader:ann");
  // Pat remains the author. A change with Ann's old proof now fails Denied.
}).pipe(Effect.provide(store));
```

- **`first<typeof model>(object, relation, subject)`** sets the holder of a writable one-relation on an empty slot.
  Only this call needs no proof. Repeating the original request succeeds and leaves the current holder in place.
  Any other request for that slot fails `NotFirst`. A seed or write fills a slot without recording a first request,
  so even its current holder gets `NotFirst`.
- **`write(proof, relationship)`** replaces the holder of a one-relation or adds one holder of a many-relation.
  **`delete(proof, relationship)`** removes just that holder of a many-relation. Adding the same fact twice or
  removing an absent fact succeeds if the permission still holds.
- The proof must be for the relation's declared `change` permission on that object in the store's model. The compiler
  checks types and the store checks the exact model and object id. The memory store checks the proof's
  subject again. The Ledger admission checks the caller the app identifies, even when the fact names someone else. Losing the permission gives `Denied`. A forged or mismatched
  proof, invalid reference, or relation used outside its declaration is a defect.

## The relationship store

`RelationshipStore` is the port a check reads, and it gives every kept relationship at once. Its read fails with `PermissionsUnavailable`.
`@kalfa/permissions/memory` has `layer(model, relationships)`, which keeps the list it is handed in the process and never fails a read. It checks
the list when `layer` is called and throws there, so a bad seed never loads, on what a real store's admission would refuse:

| Mistake                                        | Message                                                                      |
| ---------------------------------------------- | ---------------------------------------------------------------------------- |
| a text that is no reference                    | `memory store: "<text>" is no reference of model library`                    |
| a relation the object's type does not declare  | `memory store: <type> has no relation <relation>`                            |
| a subject of a type the relation does not list | `memory store: <relation> of <type> takes no subject of type <subject type>` |
| two holders of a one-relation on one object    | `memory store: <object> has two holders of <relation>, <first> and <second>` |
| a model no `Model.make` made                   | `memory store: the model is no model Model.make made`                        |

The same fact twice is kept once. A seed written inline is checked by the types too.

On the Ledger, `first` uses an id derived from the object and relation. A retry gets the original answer before
admission runs. Each write or delete uses a new id and passes admission again. The admission skips identification
for a first holder and checks that the slot is empty. Every other change needs the relation's change permission.

Each build of the memory layer starts from the seed. The store's `change` and `first` operations check and update the
relationships in one step. The next read sees the change and previous reads stay as they were.

`@kalfa/permissions/test` exports `suite(name, subject)` for each store. Supply `empty(model)` to build a fresh layer
and `actingAs(subject, change)` to give an admission the acting subject. Memory just returns the change.

## Errors

- **`NotFirst`** gives the `object` and `relation` where a first holder could not be set.
- **`PermissionsRefused`** gives the store's `AdmissionRefused`, `TooBig` or `IdReused` as both `reason` and `cause`.
  Every change can fail with this or `PermissionsUnavailable`.

- **`Denied`** has `subject`, `permission` and `object`. Its message is `<subject> lacks <permission> on <object>`.
- **`PermissionsUnavailable`** holds one of the Ledger's failures as its `reason`, which is also its `cause`. Its message is
  `permissions could not be read: <tag>`. A caller tells them apart with `Effect.catchReason("PermissionsUnavailable", "BadRow", ...)`:
  `Unreachable` and `StorageFailed` may pass when asked again, and a `BadRow` will not, since the same row is read again.

## Spans

`checkIn` creates no span. `check` makes one span, `permissions.check`. A guard makes one, `permissions.guard`, around its check only: the step runs after it ends, as
its sibling, and no `permissions.check` span is made under it. Each carries `kalfa.permissions.permission`, `kalfa.permissions.object`,
`kalfa.permissions.subject` and `kalfa.permissions.id` (the class's id). A denial or a store that cannot answer ends the span failed. The spans
are Effect's own: the package imports no telemetry.

Each change makes one span, `permissions.write`, `permissions.delete` or `permissions.first`, with
`kalfa.permissions.object` and `kalfa.permissions.relation`. A failed change ends it failed.
Ledger reads and appends run under the calling span. The admission makes no extra span.
