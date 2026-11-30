import { expectTypeOf, it } from "@effect/vitest";
// H9, the types of `@kalfa/codehost/github`: the layers' types, the three names the entry point exports, and the errors a read, a
// comment and a grant over them have. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a
// mistake the plan names, and it must stay a compile error. The helper holds the law's lines, and its `it` only names it.
import type * as GitHub from "@kalfa/github";
import { Context, Effect, type Layer, type Option } from "effect";
import * as AccessGrant from "../AccessGrant.ts";
import type * as ChangeRequest from "../ChangeRequest.ts";
import * as CodeHost from "../CodeHost.ts";
import type * as Comment from "../Comment.ts";
import type * as Errors from "../Errors.ts";
import * as Read from "../Read.ts";
import type * as Settings from "../Settings.ts";
import * as Write from "../Write.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";

/** A stand-in for the app's proof key. */
class Proof extends Context.Service<Proof, AccessGrant.Proof>()("@kalfa/codehost/github/test/TypesProof") {}

// H9. Plant: export `GetPull` from the entry point (the export line fails); give the layer `GitHubLive.layer` inside, so its
// requirement becomes `HttpClient` (the layer line fails); let `GitHubError` into the reads' error type (the read line fails); leave
// `Comments` out of the layer (the layer line and the comment line fail). For grants: export `Permissions.needs` (the export line fails);
// let `granted` take `{ given }` (its `@ts-expect-error` is unused); give `grants` the read values (its `@ts-expect-error` is unused).
const layerTypes = (
  values: Settings.Values,
  grantValues: Settings.GrantValues,
  grant: AccessGrant.AccessGrant,
  ask: AccessGrant.Ask<Proof>,
  id: ChangeRequest.ChangeRequestId,
  on: Comment.Target,
  text: Comment.Text,
) => {
  expectTypeOf(CodeHostGitHub.layer(values)).toEqualTypeOf<
    Layer.Layer<CodeHost.CodeHost | CodeHost.Writer | Write.Comments, never, GitHub.GitHub>
  >();
  expectTypeOf<keyof typeof CodeHostGitHub>().toEqualTypeOf<"layer" | "grants" | "granted">();
  expectTypeOf(CodeHostGitHub.grants(grantValues)).toEqualTypeOf<
    Layer.Layer<AccessGrant.AccessGrants, never, GitHub.GitHub>
  >();
  expectTypeOf(CodeHostGitHub.granted(grant, values)).toEqualTypeOf<
    Layer.Layer<CodeHost.CodeHost | CodeHost.Writer | Write.Comments, never, GitHub.GitHub>
  >();

  const asked = AccessGrant.AccessGrants.use((grants) => grants.grant(ask)).pipe(
    Effect.provide(CodeHostGitHub.grants(grantValues)),
  );

  expectTypeOf(asked).toEqualTypeOf<Effect.Effect<AccessGrant.AccessGrant, Errors.GrantError, Proof | GitHub.GitHub>>();

  // @ts-expect-error what was given holds no secret: only a grant sends
  CodeHostGitHub.granted(grant.given, values);
  // @ts-expect-error the read values have no `lasts` or `wider`
  CodeHostGitHub.grants(values);

  const read = CodeHost.CodeHost.use((host) => host.get(Read.Read.changeRequest(id))).pipe(
    Effect.provide(CodeHostGitHub.layer(values)),
  );

  expectTypeOf(read).toEqualTypeOf<
    Effect.Effect<Option.Option<ChangeRequest.ChangeRequest>, Errors.ReadError, GitHub.GitHub>
  >();

  const comment = CodeHost.Writer.use((writer) => writer.write(Write.Write.comment(on, text))).pipe(
    Effect.provide(CodeHostGitHub.layer(values)),
  );

  expectTypeOf(comment).toEqualTypeOf<
    Effect.Effect<Comment.Comment, Errors.HostUnreadable | Errors.WriteError, GitHub.GitHub>
  >();

  // @ts-expect-error a number is no `Most`: only a value that passed the setting reaches the layer
  return CodeHostGitHub.layer({ most: 500 });
};

it("H9 type: the layer is a Layer of CodeHost, Writer and Comments that needs a GitHub service and fails with nothing, the entry point exports layer, grants and granted, grants is a Layer of AccessGrants over GitHub and takes only the grant values, granted is the layer's type and takes only a grant, a grant over it fails with GrantError and needs the proof, a read over it fails with ReadError, a comment over it with HostUnreadable and WriteError, and a bare number for most does not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(layerTypes).toBeFunction();
});
