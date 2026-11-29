// R1, K1, K2, K3, C1 and G1: the types of a permission class, its check and its guard. They are checked by the compiler (`tsc`, and the root `typecheck`), and the
// file also runs under vitest by path: each helper holds a law's lines, each line that must not compile sits in a thunk the helper never calls with its
// `@ts-expect-error` above it, and each `it` only names its helper. Every refusal is one line, so the directive sits on the line the compiler blames. The
// model is made up: the package names no app's words.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Layer } from "effect";
import type { Denied, PermissionsUnavailable } from "./index.ts";
import { Model, Permission, Relation, type RelationshipStore, type Proof } from "./index.ts";

const library = Model.make("library")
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
  })
  .type("shelf", { relations: { keeper: Relation.one(["reader"]) }, permissions: { hold: (r) => r.union("keeper") } });

class MayEdit extends Permission<MayEdit>()("t2092/types/MayEdit", {
  model: library,
  on: "book",
  permission: "edit",
}) {}

class MayRead extends Permission<MayRead>()("t2092/types/MayRead", {
  model: library,
  on: "book",
  permission: "read",
}) {}

// R1. Plant: type the subject as a plain `string`: the plain-string line compiles, red; type the object as `Reference<keyof T>`: the other-type line compiles, red.
const referenceTypes = (text: string) => {
  // A declared type of subject and an object of `on` compile, and so does a subject of any declared type.
  expectTypeOf(MayEdit.check("reader:ann", "book:dune")).not.toBeAny();
  expectTypeOf(MayEdit.check("book:dune", "book:dune")).not.toBeAny();
  expectTypeOf(MayEdit.guard("shelf:top", "book:dune")).not.toBeAny();

  // @ts-expect-error a plain string is no reference
  const plainSubject = () => MayEdit.check(text, "book:dune");
  // @ts-expect-error a plain string is no reference, as the object either
  const plainObject = () => MayEdit.check("reader:ann", text);
  // @ts-expect-error an object of another declared type than `on`
  const otherObject = () => MayEdit.check("reader:ann", "reader:ann");
  // @ts-expect-error a subject of a type the model never declared
  const undeclared = () => MayEdit.check("room:ann", "book:dune");
  // @ts-expect-error a guard takes the same references
  const guarded = () => MayEdit.guard(text, "book:dune");

  expectTypeOf([plainSubject, plainObject, otherObject, undeclared, guarded]).toBeArray();
};

it("R1 type: reference types: check and guard take a Reference of a declared type as subject and of `on` as object, and a plain string, an object of another type and an undeclared subject type do not compile", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(referenceTypes).toBeFunction();
});

// K1. Plant: give `Self` the default `unknown` in place of `never`: the line compiles, red.
const classTypes = () => {
  // @ts-expect-error a permission is made in a class of its own: Permission<Self>()
  const orphan = () => Permission()("t2092/types/Orphan", { model: library, on: "book", permission: "edit" });

  expectTypeOf(orphan).toBeFunction();
};

it("K1 type: class needed: Permission() with no class named does not compile", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(classTypes).toBeFunction();
});

// K2. Plant: drop `Literal` on `on`: both lines compile, red.
const onTypes = (either: "book" | "shelf", text: string) => {
  // @ts-expect-error `on` is one declared type, never a union of them
  class Either extends Permission<Either>()("t/a", { model: library, on: either, permission: "edit" }) {}

  // @ts-expect-error `on` is one declared type, never a plain string
  class Text extends Permission<Text>()("t/b", { model: library, on: text, permission: "edit" }) {}

  // @ts-expect-error `on` is a type the model declares
  class Nowhere extends Permission<Nowhere>()("t/c", { model: library, on: "room", permission: "edit" }) {}

  expectTypeOf([Either, Text, Nowhere]).toBeArray();
};

it("K2 type: on is one type: `on` typed as a union of types, as a string, or as a type the model does not declare does not compile", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(onTypes).toBeFunction();
});

// K3. Plant: widen `P` to every type's permissions: the other-type line compiles, red; drop `Literal` on `permission`: the union and the string lines compile, red.
const permissionTypes = (either: "edit" | "read", text: string) => {
  class Own extends Permission<Own>()("t/d", { model: library, on: "book", permission: "read" }) {}

  expectTypeOf(Own.check).toBeFunction();

  // @ts-expect-error `hold` is a permission of `shelf`, not of `book`
  class Other extends Permission<Other>()("t/e", { model: library, on: "book", permission: "hold" }) {}

  // @ts-expect-error a union of the type's own permissions is no one permission
  class Either extends Permission<Either>()("t/f", { model: library, on: "book", permission: either }) {}

  // @ts-expect-error a plain string is no permission
  class Text extends Permission<Text>()("t/g", { model: library, on: "book", permission: text }) {}

  // @ts-expect-error a relation is no permission
  class Editor extends Permission<Editor>()("t/h", { model: library, on: "book", permission: "editor" }) {}

  expectTypeOf([Other, Either, Text, Editor]).toBeArray();
};

it("K3 type: permission of on: `permission` typed as another type's permission, a union, a string or a relation does not compile", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(permissionTypes).toBeFunction();
});

// C1. Plant: type the error as `Denied` only: the error line is red; type the proof as `Proof<unknown, string>`: the proof line is red.
const checkTypes = () => {
  const checked = MayEdit.check("reader:ann", "book:dune");

  expectTypeOf<Effect.Success<typeof checked>>().toEqualTypeOf<Proof<MayEdit, "t2092/types/MayEdit">>();
  expectTypeOf<Effect.Error<typeof checked>>().toEqualTypeOf<Denied | PermissionsUnavailable>();
  expectTypeOf<Effect.Services<typeof checked>>().toEqualTypeOf<RelationshipStore>();

  // Each class has a proof of its own, and the proof names the class's id as well as its class.
  expectTypeOf<Effect.Success<ReturnType<typeof MayRead.check>>>().toEqualTypeOf<
    Proof<MayRead, "t2092/types/MayRead">
  >();
  expectTypeOf<Effect.Success<ReturnType<typeof MayRead.check>>>().not.toExtend<Proof<MayEdit, string>>();
};

it("C1 type: check type: a check is an Effect of the class's own proof that fails Denied or PermissionsUnavailable and needs the RelationshipStore, with no annotation", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(checkTypes).toBeFunction();
});

// G1. Plant: type the guard's `R` as `R | RelationshipStore`: the removal line fails, red; type it as `Exclude<R, unknown>`: the other-guard line fails, red.
const guardTypes = () => {
  const step = Effect.gen(function* () {
    const proof = yield* MayEdit;

    return proof.object;
  });

  // A step that needs a proof needs the class, and says so.
  expectTypeOf<Effect.Services<typeof step>>().toEqualTypeOf<MayEdit>();
  expectTypeOf<Effect.Success<typeof step>>().toEqualTypeOf<string>();

  // Its own guard removes the class from the needs and adds the store.
  const guarded = step.pipe(MayEdit.guard("reader:ann", "book:dune"));

  expectTypeOf<Effect.Services<typeof guarded>>().toEqualTypeOf<RelationshipStore>();
  expectTypeOf<Effect.Error<typeof guarded>>().toEqualTypeOf<Denied | PermissionsUnavailable>();
  expectTypeOf<Effect.Success<typeof guarded>>().toEqualTypeOf<string>();

  // Another permission's guard leaves the class in the needs.
  const wrong = step.pipe(MayRead.guard("reader:ann", "book:dune"));

  expectTypeOf<Effect.Services<typeof wrong>>().toEqualTypeOf<MayEdit | RelationshipStore>();

  // A check's proof, provided, removes the class too, and adds nothing.
  const provided = (proof: Proof<MayEdit, "t2092/types/MayEdit">) => step.pipe(MayEdit.provide(proof));

  expectTypeOf<Effect.Services<ReturnType<typeof provided>>>().toEqualTypeOf<never>();

  // A step that needs a proof is no Effect that needs nothing, so it does not run unguarded.
  expectTypeOf(step).not.toExtend<Effect.Effect<string>>();
  expectTypeOf(guarded).toExtend<Effect.Effect<string, Denied | PermissionsUnavailable, RelationshipStore>>();
};

it("G1 type: guard types: a step that needs a proof does not compile until its guard is piped on, its own guard and a check's proof remove the class, and another permission's guard does not", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(guardTypes).toBeFunction();
});

// H1. Plant: give `Proof` no id (`Proof<P>` only, and the slot typed `Proof<Self>`): every upgrade line below compiles, red; make the id covariant again (`out Id`): the `widen` and `plain` lines compile, red. Every route that puts a proof into a class's slot is here: `Effect.provideService`,
// the class's own `provide`, `Layer.succeed`, `Context.make` and `Context.add`, and for a proof of the other class, of no id (a proof widened to any id) and of an id nobody made, in both directions.
const upgradeTypes = () => {
  // A class that names another as its `Self` is the known hole: its proof is of the other's class, and only the id tells them apart.
  class Viewing extends Permission<MayEdit>()("t/viewing", { model: library, on: "book", permission: "read" }) {}

  const rename = Effect.gen(function* () {
    const proof = yield* MayEdit;

    return proof.object;
  });

  const viewed = Effect.gen(function* () {
    const proof = yield* Viewing;

    return proof.object;
  });

  type Viewer = Effect.Success<ReturnType<typeof Viewing.check>>;

  type Editor = Effect.Success<ReturnType<typeof MayEdit.check>>;

  // A viewer's proof is no editor's: the slot of MayEdit takes the proof of MayEdit's own id and no other, without a cast.
  expectTypeOf<Viewer>().not.toExtend<Editor>();
  expectTypeOf<Editor>().not.toExtend<Viewer>();
  expectTypeOf<Editor>().toExtend<Effect.Success<typeof MayEdit>>();
  expectTypeOf<Viewer>().toExtend<Effect.Success<typeof Viewing>>();

  // Its own proof fits, by every route.
  const own = (proof: Editor) => Effect.provideService(rename, MayEdit, proof);
  const ownProvided = (proof: Editor) => rename.pipe(MayEdit.provide(proof));
  const ownLayer = (proof: Editor) => Layer.succeed(MayEdit, proof);
  const ownContext = (proof: Editor) => Context.make(MayEdit, proof);
  const ownAdded = (proof: Editor) => Context.add(Context.empty(), MayEdit, proof);

  // @ts-expect-error a proof made by another class does not fit the slot of MayEdit
  const upgrade = (proof: Viewer) => Effect.provideService(rename, MayEdit, proof);
  // @ts-expect-error nor does MayEdit's own provide take it
  const provided = (proof: Viewer) => rename.pipe(MayEdit.provide(proof));
  // @ts-expect-error nor does a layer of it
  const layered = (proof: Viewer) => Layer.succeed(MayEdit, proof);
  // @ts-expect-error nor does a context made of it
  const contexted = (proof: Viewer) => Context.make(MayEdit, proof);
  // @ts-expect-error nor does a context it is added to
  const added = (proof: Viewer) => Context.add(Context.empty(), MayEdit, proof);
  // @ts-expect-error the other way, an editor's proof does not fit the slot of the class that names MayEdit as its Self
  const downgrade = (proof: Editor) => Effect.provideService(viewed, Viewing, proof);
  // @ts-expect-error nor does that class's own provide take it
  const downProvided = (proof: Editor) => viewed.pipe(Viewing.provide(proof));
  // @ts-expect-error a proof is not widened to any id, which a service key would take for its own
  const widen = (proof: Viewer): Proof<MayEdit, string> => proof;
  // @ts-expect-error a proof with no id, written as the root's type gives it, fits no slot
  const plain = (proof: Proof<MayEdit, string>) => Effect.provideService(rename, MayEdit, proof);
  // @ts-expect-error nor does a proof of an id no class has
  const stranger = (proof: Proof<MayEdit, "t/nobody">) => rename.pipe(MayEdit.provide(proof));

  expectTypeOf([own, ownProvided, ownLayer, ownContext, ownAdded]).toBeArray();
  expectTypeOf([
    upgrade,
    provided,
    layered,
    contexted,
    added,
    downgrade,
    downProvided,
    widen,
    plain,
    stranger,
  ]).toBeArray();
};

it("H1 type: upgrade: a proof made by a class that names another as its Self does not fit the other's slot, nor the other way, nor a proof of no id or of a stranger's, by provideService, provide, a layer or a context, and no cast", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(upgradeTypes).toBeFunction();
});
