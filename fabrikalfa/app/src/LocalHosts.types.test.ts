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

import type { installDelivery } from "./Delivery.ts";
import type { Place, projectHosts, queueProcess } from "./LocalHosts.ts";
import type { localPrograms } from "./LocalPrograms.ts";
import type { buildPacks } from "./Packs.ts";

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

// Plant: let the queue process ask for the project's `ChangeHosts`.
it("R4 type: the queue process needs nothing that the project gives, so it runs while the project is down", () => {
  type Hosts = Layer.Success<ReturnType<typeof projectHosts>>;
  type Opened = ReturnType<typeof queueProcess>;
  type Runs = ReturnType<Effect.Success<Opened>>;
  expectTypeOf<
    Extract<Effect.Services<Opened> | Effect.Services<Runs>, Hosts>
  >().toEqualTypeOf<never>();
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

// Plants: ask the caller for `AcceptedEdits` again; take one as an argument.
it("T1 type: whoever installs the programs of a project cannot say which accepted edits a sender may name, since the project's own rows do", () => {
  type Install = typeof localPrograms;
  type Needs = Effect.Services<ReturnType<Install>>;
  expectTypeOf<Extract<Needs, AcceptedEdits>>().toEqualTypeOf<never>();
  expectTypeOf<Parameters<Install>>().toEqualTypeOf<
    [
      pack: Effect.Success<ReturnType<typeof buildPacks>>,
      place: Place,
      relationships: Parameters<typeof installDelivery>[1]["relationships"],
    ]
  >();
});
