import { expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
// H9, the types of `@kalfa/codehost/github`: the layers' types, the names the entry point exports, the errors a read, a
// commit, a comment and a grant over them have, and a ref move that cannot be forced. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a
// mistake the plan names, and it must stay a compile error. The helper holds the law's lines, and its `it` only names it.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import * as Webhook from "@kalfa/github/Webhook";
import { Context, Effect, Layer, Option, type Redacted, Schema, Stream } from "effect";
import { Mac, SecureRandom } from "effect/crypto";

import * as AccessGrant from "../AccessGrant.ts";
import type * as ChangeRequest from "../ChangeRequest.ts";
import * as ChangeRequests from "../ChangeRequests.ts";
import * as Check from "../Check.ts";
import * as CodeHost from "../CodeHost.ts";
import type * as Comment from "../Comment.ts";
import type * as Errors from "../Errors.ts";
import type * as HostCommit from "../HostCommit.ts";
import * as Read from "../Read.ts";
import type * as Settings from "../Settings.ts";
import * as Write from "../Write.ts";
import type { PullJson } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import {
  CreateRepositoryVariable,
  GetPull,
  GetRepositoryVariable,
  ListPulls,
  UpdateRef,
  UpdateRepositoryVariable,
} from "./Routes.ts";

/** A stand-in for the app's proof key. */
class Proof extends Context.Service<Proof, AccessGrant.Proof>()(
  "@kalfa/codehost/github/test/TypesProof",
) {}

// H9. Plant: export `GetPull` from the entry point (the export line fails); give the layer `GitHubLive.layer` inside, so its
// requirement becomes `HttpClient` (the layer line fails); let `GitHubError` into the reads' error type (the read line fails); leave
// the comment writer out of the layer (the layer line and the comment line fail); leave the commit writer out of `granted` (its line
// fails); type `force` as `Boolean` (the `@ts-expect-error` on a forced move is unused). For grants: export `Permissions.needs` (the export line
// fails); let `granted` take `{ given }` (its `@ts-expect-error` is unused); give `grants` the read values (its `@ts-expect-error` is unused).
const layerTypes = (
  values: Settings.Values,
  grantValues: Settings.GrantValues,
  grant: AccessGrant.AccessGrant,
  ask: AccessGrant.Ask<Proof>,
  id: ChangeRequest.ChangeRequestId,
  on: Comment.Target,
  text: Comment.Text,
  hostCommit: HostCommit.HostCommit,
  made: CommitId,
) => {
  expectTypeOf(CodeHostGitHub.layer(values)).toEqualTypeOf<
    Layer.Layer<
      | CodeHost.CodeHost
      | CodeHost.CommitWriter
      | CodeHost.CommentWriter
      | CodeHost.OpenWriter
      | CodeHost.CloseWriter
      | CodeHost.CloseNoteWriter
      | CodeHost.PostCheckWriter,
      never,
      GitHub.GitHub
    >
  >();
  expectTypeOf<keyof typeof CodeHostGitHub>().toEqualTypeOf<
    | "layer"
    | "grants"
    | "granted"
    | "repositoryVariables"
    | "branchDeletion"
    | "events"
    | "redeliverer"
  >();
  expectTypeOf(CodeHostGitHub.branchDeletion(grant)).toEqualTypeOf<
    Layer.Layer<CodeHost.DeleteBranchWriter, never, GitHub.GitHub>
  >();
  expectTypeOf(CodeHostGitHub.grants(grantValues)).toEqualTypeOf<
    Layer.Layer<AccessGrant.AccessGrants, never, GitHub.GitHub>
  >();
  expectTypeOf(CodeHostGitHub.granted(grant, values)).toEqualTypeOf<
    Layer.Layer<
      | CodeHost.CodeHost
      | CodeHost.CommitWriter
      | CodeHost.CommentWriter
      | CodeHost.OpenWriter
      | CodeHost.CloseWriter
      | CodeHost.CloseNoteWriter
      | CodeHost.PostCheckWriter,
      never,
      GitHub.GitHub
    >
  >();

  const asked = AccessGrant.AccessGrants.use((grants) => grants.grant(ask)).pipe(
    Effect.provide(CodeHostGitHub.grants(grantValues)),
  );

  expectTypeOf(asked).toEqualTypeOf<
    Effect.Effect<AccessGrant.AccessGrant, Errors.GrantError, Proof | GitHub.GitHub>
  >();

  // @ts-expect-error what was given holds no secret: only a grant sends
  CodeHostGitHub.granted(grant.given, values);
  // @ts-expect-error the read values have no `lasts` or `wider`
  CodeHostGitHub.grants(values);

  expectTypeOf(
    Check.postCheck(id.repository, made, {
      name: Check.CheckName.make("build"),
      state: "Pending",
    }).pipe(Effect.provide(CodeHostGitHub.layer(values))),
  ).toEqualTypeOf<Effect.Effect<Check.Check, Errors.PostCheckError, GitHub.GitHub>>();

  const read = CodeHost.CodeHost.use((host) => host.get(Read.Read.changeRequest(id))).pipe(
    Effect.provide(CodeHostGitHub.layer(values)),
  );

  expectTypeOf(read).toEqualTypeOf<
    Effect.Effect<Option.Option<ChangeRequest.ChangeRequest>, Errors.ReadError, GitHub.GitHub>
  >();

  const comment = CodeHost.CommentWriter.use((writer) =>
    writer.write(Write.Write.comment(on, text)),
  ).pipe(Effect.provide(CodeHostGitHub.layer(values)));

  expectTypeOf(comment).toEqualTypeOf<
    Effect.Effect<Comment.Posted, Errors.HostUnreadable | Errors.WriteError, GitHub.GitHub>
  >();

  const commit = CodeHost.CommitWriter.use((writer) =>
    writer.write(Write.Write.commit(hostCommit)),
  ).pipe(Effect.provide(CodeHostGitHub.layer(values)));

  expectTypeOf(commit).toEqualTypeOf<
    Effect.Effect<
      CommitId,
      HostCommit.Failure | Errors.HostUnreadable | Errors.WriteError,
      GitHub.GitHub
    >
  >();

  const forced = GitHub.call(UpdateRef, {
    params: { owner: "o", repo: "r", ref: "heads/main" },
    // @ts-expect-error a ref move is a fast-forward only: `force` can only be false
    payload: { sha: made, force: true },
  });

  expectTypeOf(forced).toBeObject();

  // @ts-expect-error a number is no `Most`: only a value that passed the setting reaches the layer
  return CodeHostGitHub.layer({ most: 500 });
};

it("H9 type: the layer provides CodeHost and the commit, comment, open and close writers, needs a GitHub service and fails with nothing, the entry point exports layer, grants and granted, grants is a Layer of AccessGrants over GitHub and takes only the grant values, granted is the layer's type and takes only a grant, a grant over it fails with GrantError and needs the proof, a read over it fails with ReadError, a commit over it with HostCommit.Failure, HostUnreadable and WriteError, a comment over it with HostUnreadable and WriteError, a ref move with force true does not compile, and a bare number for most does not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(layerTypes).toBeFunction();
});

// P1. Plant: add a key GitHub's description lacks to `PullJson`, such as `nodeId` (both fake lines fail).
type Described = Omit<PullJson, "user" | "head"> & {
  readonly user: NonNullable<PullJson["user"]>;
  readonly head: Omit<PullJson["head"], "repo"> & {
    readonly repo: NonNullable<PullJson["head"]["repo"]>;
  };
};

const pullFixtures = (pull: Described) => [
  GitHubTest.answer(GetPull, () => pull),
  GitHubTest.pages(ListPulls, [[pull]]),
];

it("P1 type: the pull JSON the fakes send, less its nulls for a gone fork and author, is an exact fake of the one-pull and the list route, so a field GitHub's description lacks does not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(pullFixtures).toBeFunction();
});

it("V4 type: repository variable routes check payloads and their documented success status", () => {
  expectTypeOf<GitHub.Success<typeof CreateRepositoryVariable>>().toEqualTypeOf<void>();
  expectTypeOf<GitHub.Success<typeof UpdateRepositoryVariable>>().toEqualTypeOf<void>();
  expectTypeOf<GitHub.Success<typeof GetRepositoryVariable>>().toEqualTypeOf<{
    readonly name: string;
    readonly value: Redacted.Redacted<string>;
  }>();
  expectTypeOf<GitHub.Input<typeof CreateRepositoryVariable>["payload"]>().toEqualTypeOf<{
    readonly name: string;
    readonly value: Redacted.Redacted<string>;
  }>();
});

const wrongVariableStatus = () => {
  const invalid = {
    successStatus: 204,
    payload: Schema.Struct({ name: Schema.String, value: Schema.String }),
  } as const;
  // @ts-expect-error GitHub describes 201 for creating a variable.
  return GitHub.route("POST /repos/{owner}/{repo}/actions/variables", invalid);
};

it("V4 type: creating a repository variable cannot declare 204", () => {
  expectTypeOf(wrongVariableStatus).toBeFunction();
});

const writerTypes = (id: ChangeRequest.ChangeRequestId, ask: ChangeRequests.OpenAsk) => {
  expectTypeOf(ChangeRequests.open(id.repository, ask)).toEqualTypeOf<
    Effect.Effect<ChangeRequest.Draft | ChangeRequest.Open, Errors.OpenError, CodeHost.OpenWriter>
  >();
  expectTypeOf(ChangeRequests.close(id)).toEqualTypeOf<
    Effect.Effect<ChangeRequest.Closed, Errors.CloseError, CodeHost.CloseWriter>
  >();
};

it("G10 type: both layers provide the core open and close writers without widening their types", () => {
  expectTypeOf(layerTypes).toBeFunction();
  expectTypeOf(writerTypes).toBeFunction();
});

// D9. Plant: type `deliveries` as `Stream<unknown>` (the raw line compiles, so its `@ts-expect-error` is unused); as
// `Stream<Delivery, unknown, unknown>` (the failing and needing lines compile).
const deliveryTypes = (
  values: Settings.Values,
  grant: AccessGrant.AccessGrant,
  secret: Redacted.Redacted<string>,
  received: Stream.Stream<{ readonly headers: Record<string, string>; readonly body: Uint8Array }>,
  failing: Stream.Stream<CodeHostGitHub.Delivery, Webhook.WebhookRefused>,
  needing: Stream.Stream<CodeHostGitHub.Delivery, never, Proof>,
) => {
  // What the app does: check each delivery with Code hosting's events, and keep the ones that pass.
  const checked = received.pipe(
    Stream.mapEffect((delivery) =>
      Effect.option(Webhook.verify(secret, delivery, CodeHostGitHub.events)),
    ),
    Stream.filter(Option.isSome),
    Stream.map((each) => each.value),
  );
  expectTypeOf(checked).toEqualTypeOf<Stream.Stream<CodeHostGitHub.Delivery, never, Mac.Mac>>();
  expectTypeOf<CodeHostGitHub.Delivery>().toEqualTypeOf<
    Webhook.Verified<(typeof CodeHostGitHub.events)[number]>
  >();
  const ready = checked.pipe(
    Stream.provide(Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))),
  );
  expectTypeOf(CodeHostGitHub.layer(values, { deliveries: ready })).toEqualTypeOf(
    CodeHostGitHub.layer(values),
  );
  expectTypeOf(CodeHostGitHub.granted(grant, values, { deliveries: ready })).toEqualTypeOf(
    CodeHostGitHub.granted(grant, values),
  );
  return [
    // @ts-expect-error a delivery is checked before it is handed on: raw headers and bytes do not fit
    CodeHostGitHub.layer(values, { deliveries: received }),
    // @ts-expect-error the deliveries never fail: a refused one is the app's, not the watch's
    CodeHostGitHub.layer(values, { deliveries: failing }),
    // @ts-expect-error the deliveries need no service
    CodeHostGitHub.granted(grant, values, { deliveries: needing }),
  ];
};

it("D9 type: the layers take checked deliveries only: layer and granted keep their types, Webhook.verify's answers with events fit without a cast, and raw, failing or service-needing streams do not compile", () => {
  expectTypeOf(deliveryTypes).toBeFunction();
});
