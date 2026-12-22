import { expectTypeOf, it } from "@effect/vitest";
import type { Effect, Scope } from "effect";
import type { ChildProcessSpawner } from "effect/process";

import * as Container from "./index.ts";
import type { Containers, Guest, Refused, Spec } from "./index.ts";

it("type: C1 only open gives a guest, and only a guest starts a program", () => {
  expectTypeOf<Containers["open"]>().toEqualTypeOf<
    (spec: Spec) => Effect.Effect<Guest, Refused, Scope.Scope>
  >();
  expectTypeOf<Effect.Success<ReturnType<Containers["make"]>>>().toEqualTypeOf<void>();
  expectTypeOf<Effect.Success<ReturnType<Containers["remove"]>>>().toEqualTypeOf<void>();
  expectTypeOf<keyof Containers>().toEqualTypeOf<"find" | "make" | "open" | "remove">();
  expectTypeOf<keyof typeof Container>().toEqualTypeOf<"HOME" | "make" | "Refused" | "Spec">();
  // Something with a guest's two parts is not a guest.
  expectTypeOf<Pick<Guest, "spawner" | "read">>().not.toExtend<Guest>();
  expectTypeOf<ChildProcessSpawner.ChildProcessSpawner["Service"]>().not.toExtend<Guest>();
});
