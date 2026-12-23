// T1: what a project's programs can reach of the local hosts (ticket 4192).
import { expectTypeOf, it } from "@effect/vitest";
import type { BuildHost } from "@kalfa/ci";
import type { Builds } from "@kalfa/ci/local";
import type * as approve from "@kalfa/fabrika/approve";
import type * as changerequest from "@kalfa/fabrika/changerequest";
import type * as ci from "@kalfa/fabrika/ci";
import type * as deliver from "@kalfa/fabrika/deliver";
import type * as reader from "@kalfa/fabrika/work/read_change_request";
import type { AcceptedEdits, BranchHosts, ChangeHosts, QueueHosts } from "@kalfa/os";
import type { Context, Effect, Layer, Scope } from "effect";

import type { openHosts, Place, projectHosts, ReviewHost } from "./LocalHosts.ts";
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
it("T1 type: a runner gets the ports of the five programs and no host, and needs no host to get them", () => {
  expectTypeOf<Ports<Effect.Success<Services>>>().toEqualTypeOf<
    | ci.Observe
    | ci.Check
    | changerequest.Publish
    | changerequest.Outcome
    | deliver.Follow
    | reader.Follow
    | approve.Approvals
  >();
  expectTypeOf<Effect.Services<Services>>().toEqualTypeOf<Scope.Scope>();
});

type Opened = Effect.Success<ReturnType<typeof openHosts>>;
type Installed = Effect.Success<ReturnType<typeof localPrograms>>;
// Plants: add `Reviews` to `projectHosts`; return the review host beside the programs; let it give `Reviews.add` or `dismiss`.
it("A8 type: the one way to review is a look and a yes, it is in no context, and an installed project hands it to nobody", () => {
  expectTypeOf<keyof ReviewHost>().toEqualTypeOf<"look" | "approve">();
  expectTypeOf<Opened["reviews"]>().toEqualTypeOf<ReviewHost>();
  expectTypeOf<Ports<Opened["hosts"]>>().toEqualTypeOf<
    Layer.Success<ReturnType<typeof projectHosts>>
  >();
  expectTypeOf<keyof Installed>().toEqualTypeOf<"programs" | "versions" | "services">();
});

// Plant: provide `AcceptedEdits` inside `localPrograms`.
it("T1 type: whoever installs the programs of a project says which accepted edits a sender may name", () => {
  type Needs = Effect.Services<ReturnType<typeof localPrograms>>;
  expectTypeOf<Extract<Needs, AcceptedEdits>>().toEqualTypeOf<AcceptedEdits>();
});
