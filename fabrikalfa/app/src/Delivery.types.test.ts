import { expectTypeOf, it } from "@effect/vitest";
import type * as deliver from "@kalfa/fabrika/deliver";
import type { Context, Effect, Scope } from "effect";

import type { installDelivery } from "./Delivery.ts";

type Services = ReturnType<Effect.Success<ReturnType<typeof installDelivery>>["services"]>;

// Plants: return `QueueHosts` with the port; take `QueueHosts` inside `services`, so that whoever opens the runner must hold it.
it("P3b type: a runner gets the port of `deliver` and nothing else, and needs nothing of a host to get it", () => {
  expectTypeOf<Effect.Success<Services>>().toEqualTypeOf<Context.Context<deliver.Follow>>();
  expectTypeOf<Effect.Services<Services>>().toEqualTypeOf<Scope.Scope>();
});
