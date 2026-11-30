// C1, the type laws of `@kalfa/ledger/cloudflare` (ticket 2088): the stub gives the RemoteLedger and nothing more, the calls a Ledger object's class hands
// the platform take data and have no transaction, and Alchemy's own namespace of such a class fits the stub as it is. A type is one value: these are
// `type:` laws, checked by the compiler.
import type * as Cloudflare from "@alchemy.run/cloudflare";
import { expectTypeOf, it } from "@effect/vitest";
import { Effect, type Layer, type Schema } from "effect";
import { Ledger, type RemoteLedger } from "../Ledger.ts";
import type * as LedgerCloudflare from "./index.ts";
import { stub } from "./index.ts";

type Calls = LedgerCloudflare.Calls;

// C1. Plant: give `stub` the type `Layer<Ledger | RemoteLedger>`; add `transaction: (step: Step<unknown>) => ...` to `Calls`.
it("C1 type: stub gives Layer<RemoteLedger>, so the Ledger under it is still asked for; Calls is append, read, wait and streams and no transaction, each taking JSON; and Alchemy's namespace of a class with these calls fits stub's first parameter", () => {
  // type: a type is one value; the compiler checks each line.
  expectTypeOf(stub).returns.toEqualTypeOf<Layer.Layer<RemoteLedger>>();

  const underStub = Effect.provide(Effect.service(Ledger), stub({ getByName: () => ({}) as Calls }, "app"));

  expectTypeOf<Effect.Services<typeof underStub>>().toEqualTypeOf<Ledger>();
  expectTypeOf<keyof Calls>().toEqualTypeOf<"append" | "read" | "wait" | "streams">();
  expectTypeOf<Parameters<Calls["append"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Parameters<Calls["read"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Parameters<Calls["wait"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Parameters<Calls["streams"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Cloudflare.DurableObject<Calls>>().toExtend<Parameters<typeof stub>[0]>();
});
