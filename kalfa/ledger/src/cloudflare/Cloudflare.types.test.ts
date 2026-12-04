// C1 and C9, the type laws of `@kalfa/ledger/cloudflare` (tickets 2088 and 2089): the stub gives the RemoteLedger and the parked waits and asks for this
// object's Reader, the Ledger object's layer asks for the app's Waker, the calls a Ledger object's class hands the platform take data and have no
// transaction, a wait's call names its reader, a wait answers Ready or Parked, and Alchemy's own namespace of such a class fits the stub as it is. Ready and
// parked are this entry point's words only: the core exports none of them. A type is one value: these are `type:` laws, checked by the compiler.
import type * as Cloudflare from "@alchemy.run/cloudflare";
import { expectTypeOf, it } from "@effect/vitest";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import { Effect, type Layer, type Schema } from "effect";
import type * as Core from "../index.ts";
import { Ledger, type RemoteLedger } from "../Ledger.ts";
import type * as LedgerCloudflare from "./index.ts";
import { type layer, type ParkedWaits, type Reader, stub, type Waited, type Waker } from "./index.ts";

type Calls = LedgerCloudflare.Calls;

// C1. Plant: give `stub` the type `Layer<Ledger | RemoteLedger>`; add `transaction: (step: Step<unknown>) => ...` to `Calls`; make `stub`'s requirement
// `never` with an optional reader; add a third `Waited` case.
it("C1 type: stub gives Layer<RemoteLedger | ParkedWaits, never, Reader>, so the Ledger under it is still asked for; layer asks for the Waker; Calls is append, read, wait and streams and no transaction, each taking JSON, a wait's call with its reader; Waited is Ready or Parked; and Alchemy's namespace of a class with these calls fits stub's first parameter", () => {
  // type: a type is one value; the compiler checks each line.
  expectTypeOf(stub).returns.toEqualTypeOf<Layer.Layer<RemoteLedger | ParkedWaits, never, Reader.Reader>>();

  const underStub = Effect.provide(Effect.service(Ledger), stub({ getByName: () => ({}) as Calls }, "app"));

  expectTypeOf<Effect.Services<typeof underStub>>().toEqualTypeOf<Ledger | Reader.Reader>();
  expectTypeOf<Layer.Services<ReturnType<typeof layer<readonly []>>>>().toEqualTypeOf<
    Cloudflare.DurableObjectState | RuntimeContext | Waker.Waker
  >();
  expectTypeOf<keyof Calls>().toEqualTypeOf<"append" | "read" | "wait" | "streams">();
  expectTypeOf<Parameters<Calls["append"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Parameters<Calls["read"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Parameters<Calls["wait"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Parameters<Calls["wait"]>[0]["reader"]>().toEqualTypeOf<string>();
  expectTypeOf<Parameters<Calls["streams"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Waited["_tag"]>().toEqualTypeOf<"Ready" | "Parked">();
  expectTypeOf<Cloudflare.DurableObject<Calls>>().toExtend<Parameters<typeof stub>[0]>();
});

// C9. Plant: re-export `Waited` from `src/index.ts`.
it("C9 type: the core exports none of Waited, ParkedWaits, Waker or Reader: ready and parked are /cloudflare's words only", () => {
  // type: a type is one value; the compiler checks each line.
  expectTypeOf<Extract<keyof typeof Core, "Waited" | "ParkedWaits" | "Waker" | "Reader">>().toEqualTypeOf<never>();
});
