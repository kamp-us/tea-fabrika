// C1 and C9, the type laws of `@kalfa/ledger/cloudflare` (tickets 2088, 2089 and 3221): the stub gives the RemoteLedger and the parked waits and asks for
// this object's Reader; the Ledger object's layer asks for the app's Waker; the calls a Ledger object answers take data and answer promises, with no
// transaction, and a wait's call names its reader; a wait answers Ready or Parked; the class `LedgerObject` gives has those four calls and no other public
// member beyond the platform's own base class, and is made with a Waker; a list of admissions and its layer cannot be mismatched; and the platform's own
// namespace of an app's class fits the stub as it is. Ready and parked are this entry point's words only: the core exports none of them. A type is one
// value: these are `type:` laws, checked by the compiler.
import type * as cf from "@cloudflare/workers-types";
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Layer, Result, Schema } from "effect";

import type * as Core from "../index.ts";
import { Ledger, type RemoteLedger } from "../Ledger.ts";
import type { LedgerAdmission } from "../LedgerAdmission.ts";
import { defaults } from "../Settings.ts";
import type { SignIn } from "../transport/index.ts";
import type * as LedgerCloudflare from "./index.ts";
import {
  type layer,
  LedgerObject,
  type ParkedWaits,
  type Reader,
  stub,
  type Waited,
  Waker,
} from "./index.ts";

type Calls = LedgerCloudflare.Calls;

class A extends Context.Service<A, LedgerAdmission>()(
  "@kalfa/ledger/cloudflare/Cloudflare.types.test/A",
) {}

class B extends Context.Service<B, LedgerAdmission>()(
  "@kalfa/ledger/cloudflare/Cloudflare.types.test/B",
) {}

const layerOfA: Layer.Layer<A> = Layer.succeed(A, A.of({ admit: () => Result.void }));

const layerOfB: Layer.Layer<B> = Layer.succeed(B, B.of({ admit: () => Result.void }));

/** A Waker that reaches no one, as an app whose objects never wait hands its class. */
const nobody = Waker.layer(() => Effect.void);

/** An app's class, as an app writes it. */
class WorkspaceLedger extends LedgerObject(defaults, {
  admissions: { list: [A], layer: layerOfA },
  waker: () => nobody,
}) {}

// C1. Plant: give `stub` the type `Layer<Ledger | RemoteLedger>`; add `transaction(step)` to `Calls` or to the class; type the admissions' `layer` as
// `Layer.Layer<any>`; make `getByName` answer `Calls` with typed answers the platform's stub type does not meet; make `stub`'s requirement `never` with an
// optional reader; make the class's `waker` optional; add a third `Waited` case.
it("C1 type: stub gives Layer<RemoteLedger | ParkedWaits, never, Reader>, so the Ledger under it is still asked for; layer asks for the Waker; Calls is append, read, wait and streams and no transaction, each taking JSON and answering a promise, a read and a list a byte stream, and a wait's call names its reader; a wait answers Ready or Parked; an instance of LedgerObject(...) has those four calls and no other public member beyond the platform's DurableObject, and the class asks for a Waker made from its env; a list and a layer that does not give it do not compile; and the platform's namespace of an app's class fits stub's first parameter", () => {
  // type: a type is one value; the compiler checks each line.
  expectTypeOf(stub).returns.toEqualTypeOf<
    Layer.Layer<RemoteLedger | ParkedWaits, never, Reader.Reader>
  >();

  const underStub = Effect.provide(
    Effect.service(Ledger),
    stub({ getByName: () => ({}) as Calls }, "app"),
  );

  expectTypeOf<Effect.Services<typeof underStub>>().toEqualTypeOf<Ledger | Reader.Reader>();
  expectTypeOf<
    Layer.Services<ReturnType<typeof layer<readonly []>>>
  >().toEqualTypeOf<Waker.Waker>();
  expectTypeOf<keyof Calls>().toEqualTypeOf<"append" | "read" | "wait" | "streams">();
  expectTypeOf<Parameters<Calls["append"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Parameters<Calls["read"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Parameters<Calls["wait"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<Parameters<Calls["wait"]>[0]["reader"]>().toEqualTypeOf<string>();
  expectTypeOf<Parameters<Calls["streams"]>[0]>().toExtend<Schema.Json>();
  expectTypeOf<ReturnType<Calls["append"]>>().toEqualTypeOf<Promise<unknown>>();
  expectTypeOf<ReturnType<Calls["wait"]>>().toEqualTypeOf<Promise<unknown>>();
  expectTypeOf<ReturnType<Calls["read"]>>().toEqualTypeOf<Promise<ReadableStream<Uint8Array>>>();
  expectTypeOf<ReturnType<Calls["streams"]>>().toEqualTypeOf<Promise<ReadableStream<Uint8Array>>>();
  expectTypeOf<Waited["_tag"]>().toEqualTypeOf<"Ready" | "Parked">();

  // The class: the platform's base, and the four calls; nothing else public, so no step crosses.
  expectTypeOf<WorkspaceLedger>().toExtend<cf.CloudflareWorkersModule.DurableObject<unknown>>();
  expectTypeOf<WorkspaceLedger>().toExtend<Calls>();
  expectTypeOf<
    Exclude<keyof WorkspaceLedger, keyof cf.CloudflareWorkersModule.DurableObject<unknown>>
  >().toEqualTypeOf<"append" | "read" | "wait" | "streams">();
  expectTypeOf(
    LedgerObject(defaults, { waker: () => nobody }),
  ).toEqualTypeOf<LedgerCloudflare.LedgerClass>();

  // The Waker is made from the Worker's env, and a class must have one.
  expectTypeOf(
    LedgerObject(defaults, {
      waker: (env: { readonly READERS: string }) => (env.READERS === "" ? nobody : nobody),
    }),
  ).toEqualTypeOf<LedgerCloudflare.LedgerClass<{ readonly READERS: string }>>();
  // @ts-expect-error -- a class with no Waker would park a wait no wake ever reaches
  LedgerObject(defaults, { admissions: { list: [A], layer: layerOfA } });

  // A list and its layer are one value: a layer that gives another tag, or fewer tags than the list, does not compile.
  // @ts-expect-error -- the layer gives B, and the list asks for A
  LedgerObject(defaults, { admissions: { list: [A], layer: layerOfB }, waker: () => nobody });
  // @ts-expect-error -- the layer gives A, and the list asks for A and B
  LedgerObject(defaults, { admissions: { list: [A, B], layer: layerOfA }, waker: () => nobody });
  // A layer that gives more than the list asks for is fine.
  LedgerObject(defaults, {
    admissions: { list: [A], layer: Layer.merge(layerOfA, layerOfB) },
    waker: () => nobody,
  });

  // The platform's own namespace of an app's class fits the stub as it is.
  expectTypeOf<cf.DurableObjectNamespace<WorkspaceLedger>>().toExtend<Parameters<typeof stub>[0]>();
});

// C9. Plant: re-export `Waited` from `src/index.ts`.
it("C9 type: the core exports none of Waited, ParkedWaits, Waker or Reader: ready and parked are /cloudflare's words only", () => {
  // type: a type is one value; the compiler checks each line.
  expectTypeOf<
    Extract<keyof typeof Core, "Waited" | "ParkedWaits" | "Waker" | "Reader">
  >().toEqualTypeOf<never>();
});

/** A sign-in as an app writes one: a text challenge, a proof that echoes it, and an answer that says in or out. */
const echo: SignIn<typeof Schema.String, typeof Schema.String, typeof Schema.Boolean> = {
  challenge: Schema.String,
  proof: Schema.String,
  answer: Schema.Boolean,
  issue: Effect.succeed("a challenge"),
  check: (proof, challenge) =>
    Effect.succeed(
      proof === challenge ? { _tag: "SignedIn", answer: true } : { _tag: "Refused", answer: false },
    ),
};

/** An app's class that takes connections. */
class ConnectedLedger extends LedgerObject(defaults, { waker: () => nobody, signIn: echo }) {}

// T2, the class's half (ticket 2091). Plant: make `signIn` required (C1's class with no sign-in does not compile); let `check` need the Ledger (the
// expect-error below compiles).
it("T2 type: LedgerObject takes an optional signIn whose check needs the RemoteLedger and nothing else; a class with one or none is a LedgerClass, whose instances have the platform's four socket slots, fetch taking the platform's request and answering its response", () => {
  // type: a type is one value; the compiler checks each line.
  expectTypeOf(
    LedgerObject(defaults, { waker: () => nobody, signIn: echo }),
  ).toEqualTypeOf<LedgerCloudflare.LedgerClass>();
  expectTypeOf<ConnectedLedger>().toExtend<LedgerCloudflare.Sockets>();
  expectTypeOf<WorkspaceLedger>().toExtend<LedgerCloudflare.Sockets>();
  expectTypeOf<LedgerCloudflare.Sockets["fetch"]>().toEqualTypeOf<
    (request: cf.Request) => Promise<cf.Response>
  >();
  expectTypeOf<keyof LedgerCloudflare.Sockets>().toEqualTypeOf<
    "fetch" | "webSocketMessage" | "webSocketClose" | "webSocketError"
  >();

  // A check that reaches the Ledger could run a transaction in the sign-in: it is no sign-in's check.
  expectTypeOf<
    (
      proof: string,
      challenge: string,
    ) => Effect.Effect<{ readonly _tag: "Refused"; readonly answer: boolean }, never, Ledger>
  >().not.toExtend<(typeof echo)["check"]>();
});
