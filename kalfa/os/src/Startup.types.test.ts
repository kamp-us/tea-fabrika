import { expectTypeOf, it } from "@effect/vitest";
import type { Door } from "@kalfa/kernel";
import type { Effect, Scope } from "effect";

import { openStartup, type StartupHost } from "./startup.ts";

it("S8 type: project startup requires the trusted host and its grants", () => {
  expectTypeOf<Effect.Services<typeof openStartup>>().toEqualTypeOf<Scope.Scope | StartupHost>();
  expectTypeOf<Door>().not.toExtend<StartupHost>();
  expectTypeOf<StartupHost["Service"]["grants"]>().not.toBeNullable();
  expectTypeOf<StartupHost["Service"]["computer"]["_tag"]>().toEqualTypeOf<"project">();
});

it("U1 type: only the trusted startup handle can request a service change", () => {
  expectTypeOf<Effect.Success<typeof openStartup>>().toHaveProperty("changeService");
  expectTypeOf<import("@kalfa/program").Process["Service"]>().not.toHaveProperty("changeService");
  expectTypeOf<Door["Service"]>().not.toHaveProperty("changeService");
});
