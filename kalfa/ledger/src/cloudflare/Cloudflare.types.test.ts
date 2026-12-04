// C1, the type laws of `@kalfa/ledger/cloudflare` (tickets 2088 and 3221): the stub gives the RemoteLedger and nothing more; the calls a Ledger object
// answers take data and answer promises, with no transaction; the class `LedgerObject` gives has those four calls and no other public member beyond the
// platform's own base class; a list of admissions and its layer cannot be mismatched; and the platform's own namespace of an app's class fits the stub as
// it is. A type is one value: these are `type:` laws, checked by the compiler.
import type * as cf from "@cloudflare/workers-types";
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Layer, Result, type Schema } from "effect";
import { Ledger, type RemoteLedger } from "../Ledger.ts";
import type { LedgerAdmission } from "../LedgerAdmission.ts";
import { defaults } from "../Settings.ts";
import type * as LedgerCloudflare from "./index.ts";
import { LedgerObject, stub } from "./index.ts";

type Calls = LedgerCloudflare.Calls;

class A extends Context.Service<A, LedgerAdmission>()("@kalfa/ledger/cloudflare/Cloudflare.types.test/A") {}

class B extends Context.Service<B, LedgerAdmission>()("@kalfa/ledger/cloudflare/Cloudflare.types.test/B") {}

const layerOfA: Layer.Layer<A> = Layer.succeed(A, A.of({ admit: () => Result.void }));

const layerOfB: Layer.Layer<B> = Layer.succeed(B, B.of({ admit: () => Result.void }));

/** An app's class, as an app writes it. */
class WorkspaceLedger extends LedgerObject(defaults, { list: [A], layer: layerOfA }) {}

// C1. Plant: give `stub` the type `Layer<Ledger | RemoteLedger>`; add `transaction(step)` to `Calls` or to the class; type the admissions' `layer` as
// `Layer.Layer<any>`; make `getByName` answer `Calls` with typed answers the platform's stub type does not meet.
it("C1 type: stub gives Layer<RemoteLedger>, so the Ledger under it is still asked for; Calls is append, read, wait and streams and no transaction, each taking JSON and answering a promise, a read and a list a byte stream; an instance of LedgerObject(...) has those four calls and no other public member beyond the platform's DurableObject; a list and a layer that does not give it do not compile; and the platform's namespace of an app's class fits stub's first parameter", () => {
  // type: a type is one value; the compiler checks each line.
  expectTypeOf(stub).returns.toEqualTypeOf<Layer.Layer<RemoteLedger>>();

  const underStub = Effect.provide(Effect.service(Ledger), stub({ getByName: () => ({}) as Calls }, "app"));

  expectTypeOf<Effect.Services<typeof underStub>>().toEqualTypeOf<Ledger>();
  expectTypeOf<keyof Calls>().toEqualTypeOf<"append" | "read" | "wait" | "streams">();
  expectTypeOf<Parameters<Calls["append"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Parameters<Calls["read"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Parameters<Calls["wait"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Parameters<Calls["streams"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<ReturnType<Calls["append"]>>().toEqualTypeOf<Promise<unknown>>();
  expectTypeOf<ReturnType<Calls["wait"]>>().toEqualTypeOf<Promise<unknown>>();
  expectTypeOf<ReturnType<Calls["read"]>>().toEqualTypeOf<Promise<ReadableStream<Uint8Array>>>();
  expectTypeOf<ReturnType<Calls["streams"]>>().toEqualTypeOf<Promise<ReadableStream<Uint8Array>>>();

  // The class: the platform's base, and the four calls; nothing else public, so no step crosses.
  expectTypeOf<WorkspaceLedger>().toExtend<cf.CloudflareWorkersModule.DurableObject<unknown>>();
  expectTypeOf<WorkspaceLedger>().toExtend<Calls>();
  expectTypeOf<Exclude<keyof WorkspaceLedger, keyof cf.CloudflareWorkersModule.DurableObject<unknown>>>().toEqualTypeOf<
    "append" | "read" | "wait" | "streams"
  >();
  expectTypeOf(LedgerObject()).toEqualTypeOf<LedgerCloudflare.LedgerClass>();

  // A list and its layer are one value: a layer that gives another tag, or fewer tags than the list, does not compile.
  // @ts-expect-error -- the layer gives B, and the list asks for A
  LedgerObject(defaults, { list: [A], layer: layerOfB });
  // @ts-expect-error -- the layer gives A, and the list asks for A and B
  LedgerObject(defaults, { list: [A, B], layer: layerOfA });
  // A layer that gives more than the list asks for is fine.
  LedgerObject(defaults, { list: [A], layer: Layer.merge(layerOfA, layerOfB) });

  // The platform's own namespace of an app's class fits the stub as it is.
  expectTypeOf<cf.DurableObjectNamespace<WorkspaceLedger>>().toExtend<Parameters<typeof stub>[0]>();
});
