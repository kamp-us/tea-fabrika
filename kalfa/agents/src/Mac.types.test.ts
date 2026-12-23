import { expectTypeOf, it } from "@effect/vitest";
import type { NoSession } from "@kalfa/agents";
import type { AgentsUnavailable } from "@kalfa/agents/ledger";
import type { make, Workers } from "@kalfa/agents/mac";
import type { makeTurns } from "@kalfa/agents/program";
import type { Membership } from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import type { Effect, Scope } from "effect";
import type { ChildProcessSpawner } from "effect/process";

it("type: M1 the Mac entry needs host authority and worker inspection", () => {
  type RequiredServices =
    | Membership
    | Process
    | Ledger
    | ChildProcessSpawner.ChildProcessSpawner
    | Scope.Scope;
  expectTypeOf<Parameters<typeof make>>().toEqualTypeOf<
    [...Parameters<typeof makeTurns>, Workers]
  >();
  expectTypeOf<ReturnType<typeof make>>().toEqualTypeOf<
    Effect.Effect<Effect.Success<ReturnType<typeof makeTurns>>, NoSession, RequiredServices>
  >();
  expectTypeOf<Workers["rows"][number]["inspect"]>().toBeFunction();
  expectTypeOf<Workers["current"]>().toBeFunction();
});

it("type: C5 a read of the last message is told a final no or look again, and nothing else", () => {
  type Said = Effect.Success<ReturnType<typeof make>>["said"];
  expectTypeOf<Effect.Error<ReturnType<Said>>>().toEqualTypeOf<NoSession | AgentsUnavailable>();
});
