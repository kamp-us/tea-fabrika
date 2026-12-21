import { expectTypeOf, it } from "@effect/vitest";
import type { NewEntry, RemoteLedger, Transaction } from "@kalfa/ledger";
import { type Change, readIn } from "@kalfa/permissions/ledger";
import type { Result } from "effect";

import type { Model, PermissionsUnavailable } from "./index.ts";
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
