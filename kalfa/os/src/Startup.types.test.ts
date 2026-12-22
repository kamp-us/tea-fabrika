import { expectTypeOf, it } from "@effect/vitest";
import type { Door } from "@kalfa/kernel";
import type { Program } from "@kalfa/program";
import type { ProcessLedger } from "@kalfa/program/ledger";
import type { Effect, Scope, Schedule } from "effect";

import { openStartup, type prepareStartup, type StartupHost } from "./startup.ts";

it("S8 type: project startup requires the trusted host and its grants", () => {
  expectTypeOf<Effect.Services<typeof openStartup>>().toEqualTypeOf<Scope.Scope | StartupHost>();
  expectTypeOf<Door>().not.toExtend<StartupHost>();
  expectTypeOf<StartupHost["Service"]["grants"]>().not.toBeNullable();
  expectTypeOf<StartupHost["Service"]["computer"]["_tag"]>().toEqualTypeOf<"project">();
});

it("L1 type: only trusted startup requires recoverable waits", () => {
  type Restart = Parameters<typeof prepareStartup>[0]["restart"];
  expectTypeOf<ReturnType<typeof Schedule.recurs>>().not.toExtend<Restart>();
  expectTypeOf<ReturnType<typeof ProcessLedger.restartAfter>>().toExtend<Restart>();
  expectTypeOf<ReturnType<typeof Schedule.recurs>>().toExtend<
    Program.SuperviseOptions<never>["restart"]
  >();
});
it("U1 type: only the trusted startup handle can request a service change", () => {
  expectTypeOf<Effect.Success<typeof openStartup>>().toHaveProperty("changeService");
  expectTypeOf<import("@kalfa/program").Process["Service"]>().not.toHaveProperty("changeService");
  expectTypeOf<Door["Service"]>().not.toHaveProperty("changeService");
});
