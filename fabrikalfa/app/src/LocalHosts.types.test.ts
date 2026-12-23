// T1: what a project's programs can reach of the local hosts (ticket 4192).
import { expectTypeOf, it } from "@effect/vitest";
import type { BuildHost } from "@kalfa/ci";
import type { Builds } from "@kalfa/ci/local";
import type * as changerequest from "@kalfa/fabrika/changerequest";
import type * as ci from "@kalfa/fabrika/ci";
import type * as deliver from "@kalfa/fabrika/deliver";
import type * as reader from "@kalfa/fabrika/work/read_change_request";
import type { AcceptedEdits, BranchHosts, ChangeHosts, QueueHosts } from "@kalfa/os";
import type { Context, Effect, Layer, Scope } from "effect";

import type { Place, projectHosts } from "./LocalHosts.ts";
import type { localPrograms } from "./LocalPrograms.ts";

// Plant: add `PostCheckWriter` to the layer.
it("T1 type: the project gets five hosts, none of which writes a check, sets a rule, adds a review or merges", () => {
  expectTypeOf<Layer.Success<ReturnType<typeof projectHosts>>>().toEqualTypeOf<
    BuildHost.BuildHost | Builds | BranchHosts | ChangeHosts | QueueHosts
  >();
});

// Plant: put `account` back in `Place`.
it("R1 type: no process can be started with an account, since the project's file alone says it", () => {
  expectTypeOf<Place>().not.toHaveProperty("account");
});

type Services = ReturnType<Effect.Success<ReturnType<typeof localPrograms>>["services"]>;
type Ports<A> = A extends Context.Context<infer R> ? R : never;
// Plant: add the hosts to what the runner is given.
it("T1 type: a runner gets the ports of the four programs and no host, and needs no host to get them", () => {
  expectTypeOf<Ports<Effect.Success<Services>>>().toEqualTypeOf<
    | ci.Observe
    | ci.Check
    | changerequest.Publish
    | changerequest.Outcome
    | changerequest.Outside
    | deliver.Follow
    | reader.Follow
  >();
  expectTypeOf<Effect.Services<Services>>().toEqualTypeOf<Scope.Scope>();
});

// Plant: provide `AcceptedEdits` inside `localPrograms`.
it("T1 type: whoever installs the programs of a project says which accepted edits a sender may name", () => {
  type Needs = Effect.Services<ReturnType<typeof localPrograms>>;
  expectTypeOf<Extract<Needs, AcceptedEdits>>().toEqualTypeOf<AcceptedEdits>();
});
