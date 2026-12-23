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

type Local = typeof localPrograms;
type Reviewing = Parameters<Local>[3];
/** What the programs of a project get, for what its caller says of the reviewer. */
type Installed<R extends Reviewing> = Effect.Success<ReturnType<typeof localPrograms<R>>>;
type Services<R extends Reviewing> = ReturnType<Installed<R>["services"]>;
type Ports<A> = A extends Context.Context<infer R> ? R : never;
type Reviewed = Exclude<Reviewing, undefined>;
type Four =
  | ci.Observe
  | ci.Check
  | changerequest.Publish
  | changerequest.Outcome
  | deliver.Follow
  | reader.Follow;
// Plant: add the hosts to what the runner is given.
it("T1 type: a runner gets the ports of the five programs and no host, and needs no host to get them", () => {
  expectTypeOf<Ports<Effect.Success<Services<Reviewed>>>>().toEqualTypeOf<Four | review.Review>();
  expectTypeOf<Effect.Services<Services<Reviewed>>>().toEqualTypeOf<Scope.Scope>();
});

// Plants: make `reviewing` optional; give `review` a port for a project without a reviewer.
it("T1 type: a project without a reviewer says so, and gets the four other programs and their ports alone", () => {
  expectTypeOf<Parameters<Local>["length"]>().toEqualTypeOf<4>();
  expectTypeOf<Extract<Reviewing, undefined>>().toEqualTypeOf<undefined>();
  expectTypeOf<Ports<Effect.Success<Services<undefined>>>>().toEqualTypeOf<Four>();
  expectTypeOf<Effect.Services<Services<undefined>>>().toEqualTypeOf<Scope.Scope>();
  expectTypeOf<Installed<undefined>["programs"]["length"]>().toEqualTypeOf<4>();
  expectTypeOf<Installed<Reviewed>["programs"]["length"]>().toEqualTypeOf<5>();
});

// Plant: provide `AcceptedEdits` inside `localPrograms`.
it("T1 type: whoever installs the programs of a project says which accepted edits a sender may name", () => {
  type Needs = Effect.Services<ReturnType<typeof localPrograms>>;
  expectTypeOf<Extract<Needs, AcceptedEdits>>().toEqualTypeOf<AcceptedEdits>();
});
