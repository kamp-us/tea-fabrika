import { expectTypeOf, it } from "@effect/vitest";
import type * as reader from "@kalfa/fabrika/work/read_change_request";
import type { Context, Effect, Scope } from "effect";

import type { Branch, installChangeReads, Looked } from "./ChangeReads.ts";

type Holes<A> = {
  [K in keyof A]-?: undefined extends A[K] ? K : null extends A[K] ? K : never;
}[keyof A];
// Plant: make `branches` optional, so that a read that failed could be left out.
it("R0 type: what was read has no place for `I could not read this`", () => {
  expectTypeOf<Holes<Looked>>().toEqualTypeOf<never>();
  expectTypeOf<Holes<Branch>>().toEqualTypeOf<never>();
});

type Services = ReturnType<Effect.Success<ReturnType<typeof installChangeReads>>["services"]>;
// Plant: let the installer hand out `ChangeHosts` with the port.
it("R0 type: a runner gets the port of `read_change_request` and nothing else, and needs nothing of a host to get it", () => {
  expectTypeOf<Effect.Success<Services>>().toEqualTypeOf<Context.Context<reader.Follow>>();
  expectTypeOf<Effect.Services<Services>>().toEqualTypeOf<Scope.Scope>();
});
