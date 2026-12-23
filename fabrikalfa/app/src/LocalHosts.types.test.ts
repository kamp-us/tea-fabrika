// T1: what a project's programs can reach of the local hosts (ticket 4192).
import { expectTypeOf, it } from "@effect/vitest";
import type { BuildHost } from "@kalfa/ci";
import type { Builds } from "@kalfa/ci/local";
import type * as changerequest from "@kalfa/fabrika/changerequest";
import type * as ci from "@kalfa/fabrika/ci";
import type * as deliver from "@kalfa/fabrika/deliver";
import type * as review from "@kalfa/fabrika/review";
import type * as reader from "@kalfa/fabrika/work/read_change_request";
import type { CommitId } from "@kalfa/git/CommitId";
import type { Repository } from "@kalfa/git/Repository";
import type { AcceptedEdits, BranchHosts, ChangeHosts, MayCheck, QueueHosts } from "@kalfa/os";
import type { Context, Effect, Layer, Scope } from "effect";

import type { Place, projectHosts, ReviewHost, reviewHosts } from "./LocalHosts.ts";
import type { localPrograms } from "./LocalPrograms.ts";
import type { SavedVerdict } from "./ReviewRows.ts";

// Plant: add `PostCheckWriter` to the layer.
it("T1 type: the project gets five hosts, none of which writes a check, sets a rule, adds a review or merges", () => {
  expectTypeOf<Layer.Success<ReturnType<typeof projectHosts>>>().toEqualTypeOf<
    BuildHost.BuildHost | Builds | BranchHosts | ChangeHosts | QueueHosts
  >();
});

// Plants: add `PostCheckWriter` to the layer; let `publish` take a commit and a state; drop the right from what it needs.
it("V13 type: the review's host is given apart, can only look and publish a saved verdict, and needs the right for that", () => {
  expectTypeOf<Layer.Success<ReturnType<typeof reviewHosts>>>().toEqualTypeOf<
    ReviewHost | Repository
  >();
  type Host = ReviewHost["Service"];
  expectTypeOf<keyof Host>().toEqualTypeOf<"look" | "publish">();
  expectTypeOf<Parameters<Host["look"]>>().toEqualTypeOf<[commit: CommitId]>();
  expectTypeOf<Parameters<Host["publish"]>>().toEqualTypeOf<[verdict: SavedVerdict]>();
  expectTypeOf<Effect.Services<ReturnType<Host["publish"]>>>().toEqualTypeOf<MayCheck>();
  // Nobody can write one down by hand.
  type Forged = Pick<SavedVerdict, "commit" | "check" | "isShown">;
  expectTypeOf<Forged>().not.toExtend<SavedVerdict>();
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
    | review.Review
  >();
  expectTypeOf<Effect.Services<Services>>().toEqualTypeOf<Scope.Scope>();
});

// Plant: provide `AcceptedEdits` inside `localPrograms`.
it("T1 type: whoever installs the programs of a project says which accepted edits a sender may name", () => {
  type Needs = Effect.Services<ReturnType<typeof localPrograms>>;
  expectTypeOf<Extract<Needs, AcceptedEdits>>().toEqualTypeOf<AcceptedEdits>();
});
