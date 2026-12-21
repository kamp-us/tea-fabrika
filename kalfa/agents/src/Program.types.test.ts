import { expectTypeOf, it } from "@effect/vitest";
import type { Agents } from "@kalfa/agents";
import type { AgentsRefused, AgentsUnavailable } from "@kalfa/agents/ledger";
import type { Request, Started, SummonRefused, Work } from "@kalfa/agents/program";
import type {
  AgentId,
  ChangeRefused,
  HumanId,
  IdentityUnavailable,
  Membership,
} from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import type { Journal, Process, Supervisor } from "@kalfa/program";
import type { Effect } from "effect";

import type { calls } from "./Program.test-support.ts";

it("type: K the program entry alone requires the host, exact ids and complete work", () => {
  type Host = ReturnType<typeof calls>;
  type Services = Membership | Process | Ledger;
  type Failure =
    | ChangeRefused
    | IdentityUnavailable
    | SummonRefused
    | AgentsUnavailable
    | AgentsRefused;
  type Start = Effect.Effect<typeof Started.Type, Failure, Services | Supervisor | Journal>;
  type End = Effect.Effect<void, Failure | typeof Process.NotChild.Type, Services>;
  expectTypeOf<Host["summon"]>().toEqualTypeOf<
    (request: typeof Request.Type, id: AgentId) => Start
  >();
  expectTypeOf<Host["summonInStep"]>().toEqualTypeOf<(request: typeof Request.Type) => Start>();
  for (const operation of ["stop", "kill"] as const)
    expectTypeOf<Host[typeof operation]>().toEqualTypeOf<(agent: AgentId) => End>();
  expectTypeOf<typeof Work.Type>().toEqualTypeOf<{
    readonly starter: HumanId;
    readonly agent: AgentId;
    readonly room: string;
    readonly role: string;
    readonly job: string;
  }>();
  expectTypeOf<Agents["Service"]>().not.toHaveProperty("summon");
  expectTypeOf<AgentId>().not.toMatchTypeOf<typeof Process.Id.Type>();
});
