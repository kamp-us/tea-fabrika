import { expectTypeOf, it } from "@effect/vitest";
import type { LedgerAdmission, NewEntry, RemoteLedger, Transaction } from "@kalfa/ledger";
import { Admission, admission, layer, type Change, readIn } from "@kalfa/permissions/ledger";
import type { Effect, Layer, Result } from "effect";

import type {
  Denied,
  Model,
  NotFirst,
  PermissionsRefused,
  PermissionsUnavailable,
  Reference,
  Relationship,
  RelationshipStore,
} from "./index.ts";
import { model, Retitle } from "./Relationships.test-support.ts";

type Snapshot = Parameters<typeof Retitle.checkIn>[0];

it("T1 type: a change fits NewEntry and a transaction gives a synchronous check input", () => {
  expectTypeOf<Change>().toExtend<NewEntry>();
  expectTypeOf<Change["type"]>().toEqualTypeOf<"First" | "Write" | "Delete">();
  expectTypeOf<Change["body"]>().toEqualTypeOf<{
    readonly subject: string;
    readonly relation: string;
    readonly object: string;
  }>();
  expectTypeOf<typeof readIn>().toExtend<
    (m: typeof model, tx: Transaction) => Result.Result<Snapshot, PermissionsUnavailable>
  >();
  expectTypeOf(readIn).parameters.toEqualTypeOf<[Model.Model<Model.Types>, Transaction]>();
  expectTypeOf(readIn).returns.toEqualTypeOf<Result.Result<Snapshot, PermissionsUnavailable>>();
  expectTypeOf<RemoteLedger["Service"]>().not.toExtend<Parameters<typeof readIn>[1]>();
});

type Library = typeof model extends Model.Model<infer T> ? T : never;
type Store = RelationshipStore["Service"];

it("S1 type: the store needs only RemoteLedger and its admission runs synchronously", () => {
  expectTypeOf(layer(model)).toEqualTypeOf<Layer.Layer<RelationshipStore, never, RemoteLedger>>();
  expectTypeOf(admission(model, () => undefined)).toEqualTypeOf<Layer.Layer<Admission>>();
  expectTypeOf<Admission["Service"]["admit"]>().toEqualTypeOf<LedgerAdmission.Admit>();
  expectTypeOf<Store["read"]>().toEqualTypeOf<Effect.Effect<Snapshot, PermissionsUnavailable>>();
  expectTypeOf<Effect.Error<ReturnType<Store["change"]>>>().toEqualTypeOf<
    Denied | PermissionsRefused | PermissionsUnavailable
  >();
  expectTypeOf<Effect.Error<ReturnType<Store["first"]>>>().toEqualTypeOf<
    NotFirst | PermissionsRefused | PermissionsUnavailable
  >();
});

it("S10 type: the app identifies a subject and contextual relationships of this model", () => {
  expectTypeOf<typeof admission<Library>>().parameters.toEqualTypeOf<
    [
      typeof model,
      (entry: LedgerAdmission.Incoming) =>
        | {
            readonly subject: Reference<"reader" | "book" | "press">;
            readonly contextual: ReadonlyArray<Relationship<Library>>;
          }
        | undefined,
    ]
  >();
});
