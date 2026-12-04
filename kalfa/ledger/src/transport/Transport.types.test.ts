// T1, the type laws of `@kalfa/ledger/transport` (ticket 2090): the command's half gives the RemoteLedger and no Ledger over a signed-in socket and the
// format, the app's half never fails, and `Logs.layer` joins what its two layers need and how they fail. A type is one value: these are `type:` laws,
// checked by the compiler.
import { expectTypeOf, it } from "@effect/vitest";
import type { Format } from "@kalfa/transport";
import type { Effect, Layer } from "effect";
import type { Socket } from "effect/socket";
import type { Unreachable } from "../Errors.ts";
import type { Ledger, RemoteLedger } from "../Ledger.ts";
import { layer, type Log, Logs, serve } from "./index.ts";

type App = Layer.Layer<RemoteLedger, "app failed", "app needs">;
type Spans = Layer.Layer<RemoteLedger, "spans failed", "spans need">;

// T1. Plant: type `layer`'s error as `Unreachable | Socket.SocketError`; give `Ledger` as well as `RemoteLedger`.
it("T1 type: layer is (log: Log) => Layer<RemoteLedger, Unreachable, Socket | Format> and gives no Ledger; serve is Effect<void, never, Socket | Format | Logs>; Log is app or spans; Logs.layer joins both layers' errors and needs", () => {
  // type: a type is one value; the compiler checks each line.
  expectTypeOf(layer).toEqualTypeOf<(log: Log) => Layer.Layer<RemoteLedger, Unreachable, Socket.Socket | Format>>();
  expectTypeOf<Layer.Success<ReturnType<typeof layer>>>().not.toExtend<Ledger>();
  expectTypeOf(serve).toEqualTypeOf<Effect.Effect<void, never, Socket.Socket | Format | Logs>>();
  expectTypeOf<Log>().toEqualTypeOf<"app" | "spans">();
  expectTypeOf<ReturnType<typeof Logs.layer<"app failed", "app needs", "spans failed", "spans need">>>().toEqualTypeOf<
    Layer.Layer<Logs, "app failed" | "spans failed", "app needs" | "spans need">
  >();
  expectTypeOf<
    Parameters<typeof Logs.layer<"app failed", "app needs", "spans failed", "spans need">>[0]
  >().toEqualTypeOf<{
    readonly app: App;
    readonly spans: Spans;
  }>();
});
