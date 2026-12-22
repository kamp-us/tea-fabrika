// T1, the types of the grant: the key of its proof cannot be named outside `Grant.ts`, a plain `{ object, actions }` is no proof, a program
// that asks for a grant with a key of its own cannot be the Worker's handler, the App's key and its fetch check cannot be named, and `grant` needs
// nothing it does not name. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error`
// below is a mistake, and it must stay a compile error. The helper holds the law's lines and its `it` only names it.
import { expectTypeOf, it } from "@effect/vitest";
import { AccessGrant, type CodeHost, RepositoryPath } from "@kalfa/codehost";
import type * as GitHub from "@kalfa/github";
import type { RemoteLedger } from "@kalfa/ledger";
import { Context, Effect, type Layer } from "effect";
import type { HttpServerResponse } from "effect/http";

import type * as BotWrite from "./BotWrite.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as Comment from "./Comment.ts";
import * as CommitWrite from "./CommitWrite.ts";
// @ts-expect-error The key of the grant's proof is not exported: no other module can provide it.
import type { Checked } from "./Grant.ts"; // oxlint-disable-line no-unused-vars -- the import is the law: it must not compile
// @ts-expect-error The App's key is not exported: no other module can fetch it, even with a check of its own.
import type { AppKey } from "./Grant.ts"; // oxlint-disable-line no-unused-vars -- the import is the law: it must not compile
// @ts-expect-error The permission to fetch the key lives inside Grant.ts, unexported.
import type { MayFetch } from "./Grant.ts"; // oxlint-disable-line no-unused-vars -- the import is the law: it must not compile
import * as Grant from "./Grant.ts";
import type * as HostCommit from "./HostCommit.ts";
// @ts-expect-error Model.ts holds no permission to fetch a secret: no module outside Grant.ts can check one.
import type { MayFetch as ModelMayFetch } from "./Model.ts"; // oxlint-disable-line no-unused-vars -- the import is the law: it must not compile
import type { Identified, RequestId } from "./RequestId.ts";
import type * as Requests from "./Requests.ts";
import type * as Routes from "./Routes.ts";
import type * as Target from "./Target.ts";

/** A key whose proof has the grant's own shape. */
class SameShape extends Context.Service<SameShape, Grant.Passed>()("fabrikalfa/test/SameShape") {}

/** A key of a program's own, with a proof a grant can read: what a program that skips the guard would make. */
class OwnKey extends Context.Service<OwnKey, AccessGrant.Proof>()("fabrikalfa/test/OwnKey") {}

/** What the Worker's handler may still need once the Worker has provided its layers. */
type Handler = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  Effect.Services<ReturnType<typeof Routes.serve>>
>;

// T1. Plants: export `Checked`; make `Passed` a plain interface (the literal line compiles); widen the handler's needs to `any`; give `grant`
// `R = never` with a provided proof.
const grantTypes = () => {
  // A plain object is no `Passed`, whatever it holds.
  // @ts-expect-error A `Passed` comes only from the guard.
  const literal = Effect.provideService(Effect.void, SameShape, {
    object: "repository:o/r",
    actions: ["read"],
  });

  // A program that asks for a grant with its own key keeps that key and `AccessGrants` in its needs: it is no handler.
  const own = AccessGrant.AccessGrants.use((grants) =>
    grants.grant(
      AccessGrant.ask(RepositoryPath.RepositoryPath.make("o/r"), ["read"], { proof: OwnKey }),
    ),
  );

  expectTypeOf<Effect.Services<typeof own>>().toEqualTypeOf<AccessGrant.AccessGrants | OwnKey>();

  // @ts-expect-error The handler has no `AccessGrants` and no key of a program's own.
  // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
  const handler: Handler = own.pipe(Effect.orDie, Effect.as(undefined as never));

  // The handler's needs hold no grant service and no proof key: the route provides the only proof inside `Grant.ts`.
  expectTypeOf<
    Extract<Effect.Services<Handler>, AccessGrant.AccessGrants | OwnKey>
  >().toEqualTypeOf<never>();

  // `grant` needs what it names, and no proof key.
  expectTypeOf(Grant.grant).returns.toEqualTypeOf<
    Effect.Effect<
      Grant.Outcome,
      Grant.GrantStopped,
      Effect.Services<ReturnType<typeof Grant.grant>>
    >
  >();
  expectTypeOf<
    Extract<Effect.Services<ReturnType<typeof Grant.grant>>, AccessGrant.AccessGrants>
  >().toEqualTypeOf<never>();

  return [literal, handler];
};

it("T1: the grant's proof key cannot be named or filled outside Grant.ts, a program with its own key is no handler, the App's key and its fetch check cannot be named outside Grant.ts, and grant's needs are its own", () => {
  expectTypeOf(grantTypes).toBeFunction();
});

// L10 of the plan for ticket 3803. Plant: call `ChangeRequests.close` outside `BotWrite.run`, with `Grant.ts` providing `granted(...)` again:
// `write`'s needs then hold a codehost writer and this line fails.
const botWriteTypes = (
  wanted: ChangeRequest.Wanted,
  comment: typeof Comment.Wanted.Type,
  commit: typeof HostCommit.Wanted.Type,
  asking: BotWrite.Asking,
  host: Layer.Layer<
    | CodeHost.CodeHost
    | CodeHost.OpenWriter
    | CodeHost.CloseWriter
    | CodeHost.CloseNoteWriter
    | CodeHost.CommentWriter
    | CodeHost.CommitWriter,
    never,
    GitHub.GitHub
  >,
) => {
  expectTypeOf(Comment.post(comment, asking, [], host)).toEqualTypeOf<
    Effect.Effect<Comment.Response, never, GitHub.GitHub | RemoteLedger>
  >();
  expectTypeOf(CommitWrite.run(commit, asking, [], host)).toEqualTypeOf<
    Effect.Effect<CommitWrite.Response, never, GitHub.GitHub | RemoteLedger>
  >();
  // The writer is handed GitHub's host as a layer and asks for no codehost writer of its own: the host is reached only inside `BotWrite.run`,
  // after the start is kept.
  expectTypeOf(ChangeRequest.write(wanted, asking, [], host)).toEqualTypeOf<
    Effect.Effect<ChangeRequest.Response, never, GitHub.GitHub | RemoteLedger>
  >();
};

it("L10 type: a change request write, an issue comment and a host commit need no codehost writer, so each reaches GitHub only through BotWrite.run", () => {
  expectTypeOf(botWriteTypes).toBeFunction();
});

// T3 of the plan for ticket 3958. Plant: `repositoryOf` keeps its `Option` return (the return line fails), or keeps `repositoryId?` on its
// input (the Given line fails).
const repositoryTypes = () => {
  type Takes = Parameters<typeof BotWrite.repositoryOf>[0];

  // A grant the core just made names its repository by GitHub's own number, so a bot write's target comes straight from it.
  expectTypeOf<ReturnType<typeof BotWrite.repositoryOf>>().toEqualTypeOf<Target.Repository>();
  expectTypeOf<AccessGrant.Fresh>().toExtend<Takes>();
  // A Given read back from a record may have no id: it names no bot write's repository.
  expectTypeOf<AccessGrant.Given>().not.toExtend<Takes>();
};

it("T3 type: repositoryOf gives a Target.Repository from a grant's Fresh given, and a Given, whose id may be missing, is no input of it", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(repositoryTypes).toBeFunction();
});

// D13 of the plan for ticket 3912. Plant: make `Asking.request` optional (the `@ts-expect-error` line has nothing to expect).
const requestTypes = (asking: Omit<BotWrite.Asking, "request">) => {
  // @ts-expect-error A bot write cannot start without its request's id and digest.
  const unasked: Parameters<typeof BotWrite.run>[0]["asking"] = asking;

  expectTypeOf<BotWrite.Asking["request"]>().toEqualTypeOf<typeof Identified.Type>();
  // Each of the four bot asks names its request: one that did not would leave this lookup without a type.
  expectTypeOf<
    (typeof Comment.Wanted.Type | ChangeRequest.Wanted | typeof HostCommit.Wanted.Type)["request"]
  >().toEqualTypeOf<RequestId>();

  return unasked;
};

it("D13 type: BotWrite.run takes no asking without a request's id and digest, and every bot ask has a request id", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(requestTypes).toBeFunction();
});

// N12 of the plan for ticket 4079. Plants: make `Asking.permit` optional (the first `@ts-expect-error` line has nothing to expect); drop
// `Permit`'s brand (the second); make its constructor public (the third).
const permitTypes = (
  asking: Omit<BotWrite.Asking, "permit">,
  permit: Requests.Permit,
  constructor: typeof Requests.Permit,
) => {
  // @ts-expect-error A bot write cannot start without its request's send permit.
  const unpermitted: Parameters<typeof BotWrite.run>[0]["asking"] = asking;

  // A plain object is no `Permit`, whatever it holds.
  // @ts-expect-error A `Permit` comes only from `Requests.take`.
  const literal: Requests.Permit = {
    ask: permit.ask,
    target: permit.target,
    revision: permit.revision,
  };

  // @ts-expect-error The constructor is private: only `Requests.take` calls it.
  const made = new constructor(permit.ask, permit.target, permit.revision);

  expectTypeOf<BotWrite.Asking["permit"]>().toEqualTypeOf<Requests.Permit>();

  return [unpermitted, literal, made];
};

it("N12 type: BotWrite.run takes no asking without a send permit, and a permit cannot be made outside Requests.ts", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(permitTypes).toBeFunction();
});
