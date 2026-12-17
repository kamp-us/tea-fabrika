// T1 and T2, the type laws of `@kalfa/ledger/transport` (ticket 2090): the command's half gives the RemoteLedger and no Ledger over a signed-in socket and the
// format, the app's half never fails, and `Logs.layer` joins what its two layers need and how they fail. A type is one value: these are `type:` laws,
// checked by the compiler. T2 (ticket 2091) holds the sign-in an app gives the Ledger's class.
import { expectTypeOf, it } from "@effect/vitest";
import type { Format } from "@kalfa/transport";
import type { Duration, Effect, Layer, Schema } from "effect";
import type { Socket } from "effect/socket";

import type { Unreachable } from "../Errors.ts";
import type { Ledger, RemoteLedger } from "../Ledger.ts";
import { layer, type Log, Logs, PING, serve, type Signed, type SignIn, VERSIONS } from "./index.ts";

type App = Layer.Layer<RemoteLedger, "app failed", "app needs">;
type Spans = Layer.Layer<RemoteLedger, "spans failed", "spans need">;

// T1 (amended for 2091: `layer` takes a recheck). Plant: type `layer`'s error as `Unreachable | Socket.SocketError`; give `Ledger` as well as `RemoteLedger`.
it("T1 type: layer is (log: Log, options?: { recheck? }) => Layer<RemoteLedger, Unreachable, Socket | Format> and gives no Ledger; serve is Effect<void, never, Socket | Format | Logs>; Log is app or spans; Logs.layer joins both layers' errors and needs", () => {
  // type: a type is one value; the compiler checks each line.
  expectTypeOf(layer).toEqualTypeOf<
    (
      log: Log,
      options?: { readonly recheck?: Duration.Input },
    ) => Layer.Layer<RemoteLedger, Unreachable, Socket.Socket | Format>
  >();
  expectTypeOf<Layer.Success<ReturnType<typeof layer>>>().not.toExtend<Ledger>();
  expectTypeOf(serve).toEqualTypeOf<Effect.Effect<void, never, Socket.Socket | Format | Logs>>();
  expectTypeOf<Log>().toEqualTypeOf<"app" | "spans">();
  expectTypeOf<
    ReturnType<typeof Logs.layer<"app failed", "app needs", "spans failed", "spans need">>
  >().toEqualTypeOf<Layer.Layer<Logs, "app failed" | "spans failed", "app needs" | "spans need">>();
  expectTypeOf<
    Parameters<typeof Logs.layer<"app failed", "app needs", "spans failed", "spans need">>[0]
  >().toEqualTypeOf<{
    readonly app: App;
    readonly spans: Spans;
  }>();
});

// T2, the sign-in a class takes (ticket 2091). Plant: type `check`'s needs as `Ledger` (an app's check could run a transaction); give `Signed` a third case.
it("T2 type: Signed is SignedIn or Refused, each with the app's answer; SignIn holds the challenge's, the proof's and the answer's schemas, an issue that needs nothing, and a check that needs the RemoteLedger and nothing else and never fails; VERSIONS is a list of numbers and PING a Duration", () => {
  // type: a type is one value; the compiler checks each line.
  type Some = SignIn<typeof Schema.String, typeof Schema.Finite, typeof Schema.Boolean>;

  expectTypeOf<Signed<"answer">>().toEqualTypeOf<
    | { readonly _tag: "SignedIn"; readonly answer: "answer" }
    | { readonly _tag: "Refused"; readonly answer: "answer" }
  >();
  expectTypeOf<Some["issue"]>().toEqualTypeOf<Effect.Effect<string>>();
  expectTypeOf<Some["check"]>().toEqualTypeOf<
    (proof: number, challenge: string) => Effect.Effect<Signed<boolean>, never, RemoteLedger>
  >();
  expectTypeOf<Effect.Services<ReturnType<Some["check"]>>>().not.toExtend<Ledger>();
  expectTypeOf(VERSIONS).toEqualTypeOf<ReadonlyArray<number>>();
  expectTypeOf(PING).toEqualTypeOf<Duration.Duration>();
});
