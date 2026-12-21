import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import type * as ChangeRequest from "./ChangeRequest.ts";
import type * as CodeHost from "./CodeHost.ts";
import type * as Comment from "./Comment.ts";
import type * as Errors from "./Errors.ts";
import * as Codehost from "./index.ts";
import type * as RepositoryPath from "./RepositoryPath.ts";
import * as Write from "./Write.ts";

const changeRequestWriteTypes = (
  id: ChangeRequest.ChangeRequestId,
  repository: RepositoryPath.RepositoryPath,
  openAsk: ChangeRequest.OpenAsk,
  opener: CodeHost.OpenWriter["Service"],
  closer: CodeHost.CloseWriter["Service"],
  noter: CodeHost.CloseNoteWriter["Service"],
  note: Comment.Text,
) => {
  const { ChangeRequests } = Codehost;
  expectTypeOf(Write.Write.open(repository, openAsk)).toEqualTypeOf<Write.Write<"open">>();
  expectTypeOf(Write.Write.close(id)).toEqualTypeOf<Write.Write<"close">>();
  expectTypeOf(Write.Write.closeNote(id, note)).toEqualTypeOf<Write.Write<"closeNote">>();
  expectTypeOf<Errors.OpenError>().toEqualTypeOf<
    Errors.WriteError | Errors.AlreadyOpen | Errors.NoSuchBranch
  >();
  expectTypeOf<Errors.CloseError>().toEqualTypeOf<
    Errors.WriteError | Errors.NoSuchChangeRequest | Errors.ChangeRequestEnded
  >();
  expectTypeOf(ChangeRequests.open(repository, openAsk)).toEqualTypeOf<
    Effect.Effect<ChangeRequest.Draft | ChangeRequest.Open, Errors.OpenError, CodeHost.OpenWriter>
  >();
  expectTypeOf(ChangeRequests.close(id)).toEqualTypeOf<
    Effect.Effect<ChangeRequest.Closed, Errors.CloseError, CodeHost.CloseWriter>
  >();
  expectTypeOf(ChangeRequests.noteClose(id, note)).toEqualTypeOf<
    Effect.Effect<
      Comment.Posted,
      Errors.WriteError | Errors.NoSuchChangeRequest | Errors.HostUnreadable,
      CodeHost.CloseNoteWriter
    >
  >();
  expectTypeOf(ChangeRequests.openOrFind(repository, openAsk)).toEqualTypeOf<
    Effect.Effect<
      ChangeRequest.Draft | ChangeRequest.Open,
      Errors.ReadError | Errors.WriteError | Errors.NoSuchBranch,
      CodeHost.CodeHost | CodeHost.OpenWriter
    >
  >();
  return [
    // @ts-expect-error closing a request requires a close writer
    opener.write(Write.Write.close(id)),
    // @ts-expect-error opening a request requires an open writer
    closer.write(Write.Write.open(repository, openAsk)),
    // @ts-expect-error a close note requires a close note writer
    closer.write(Write.Write.closeNote(id, note)),
    // @ts-expect-error closing a request is no close note
    noter.write(Write.Write.close(id)),
    // @ts-expect-error a close takes no note: a note goes through `noteClose`
    ChangeRequests.close(id, note),
    // @ts-expect-error a close write takes no note: a note is its own `closeNote` write
    Write.Write.close(id, note),
  ];
};

it("CR8 type: each writer handles its own write, with exact answers, failures and requirements", () => {
  expectTypeOf(changeRequestWriteTypes).toBeFunction();
});
