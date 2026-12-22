import { expectTypeOf, it } from "@effect/vitest";
import type * as ci from "@kalfa/fabrika/ci";
import type { Context, Effect, Scope } from "effect";

import type { installCI } from "./CI.ts";

type Services = ReturnType<Effect.Success<ReturnType<typeof installCI>>["services"]>;

// Plants: return a host with the ports; take one inside `services`, so that whoever opens the runner must hold it.
it("L8 type: a runner gets the ports of `ci` and nothing else, and needs no host to get them", () => {
  expectTypeOf<Effect.Success<Services>>().toEqualTypeOf<Context.Context<ci.Check | ci.Observe>>();
  expectTypeOf<Effect.Services<Services>>().toEqualTypeOf<Scope.Scope>();
});
