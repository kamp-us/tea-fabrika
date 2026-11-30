import { expectTypeOf, it } from "@effect/vitest";
// H9, the types of `@kalfa/codehost/github`: the layer's type, the one name the entry point exports, and the errors a read and a
// comment over it have. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a
// mistake the plan names, and it must stay a compile error. The helper holds the law's lines, and its `it` only names it.
import type * as GitHub from "@kalfa/github";
import { Effect, type Layer, type Option } from "effect";
import type * as ChangeRequest from "../ChangeRequest.ts";
import * as CodeHost from "../CodeHost.ts";
import type * as Comment from "../Comment.ts";
import type * as Errors from "../Errors.ts";
import * as Read from "../Read.ts";
import type * as Settings from "../Settings.ts";
import * as Write from "../Write.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";

// H9. Plant: export `GetPull` from the entry point (the export line fails); give the layer `GitHubLive.layer` inside, so its
// requirement becomes `HttpClient` (the layer line fails); let `GitHubError` into the reads' error type (the read line fails); leave
// the comment writer out of the layer (the layer line and the comment line fail).
const layerTypes = (
  values: Settings.Values,
  id: ChangeRequest.ChangeRequestId,
  on: Comment.Target,
  text: Comment.Text,
) => {
  expectTypeOf(CodeHostGitHub.layer(values)).toEqualTypeOf<
    Layer.Layer<CodeHost.CodeHost | CodeHost.CommentWriter, never, GitHub.GitHub>
  >();
  expectTypeOf<keyof typeof CodeHostGitHub>().toEqualTypeOf<"layer">();

  const read = CodeHost.CodeHost.use((host) => host.get(Read.Read.changeRequest(id))).pipe(
    Effect.provide(CodeHostGitHub.layer(values)),
  );

  expectTypeOf(read).toEqualTypeOf<
    Effect.Effect<Option.Option<ChangeRequest.ChangeRequest>, Errors.ReadError, GitHub.GitHub>
  >();

  const comment = CodeHost.CommentWriter.use((writer) => writer.write(Write.Write.comment(on, text))).pipe(
    Effect.provide(CodeHostGitHub.layer(values)),
  );

  expectTypeOf(comment).toEqualTypeOf<
    Effect.Effect<Comment.Comment, Errors.HostUnreadable | Errors.WriteError, GitHub.GitHub>
  >();

  // @ts-expect-error a number is no `Most`: only a value that passed the setting reaches the layer
  return CodeHostGitHub.layer({ most: 500 });
};

it("H9 type: the layer is a Layer of CodeHost and the comment writer that needs a GitHub service and fails with nothing, the entry point exports only layer, a read over it fails with ReadError, a comment over it with HostUnreadable and WriteError, and a bare number for most does not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(layerTypes).toBeFunction();
});
