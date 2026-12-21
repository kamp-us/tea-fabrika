import { Effect, Option, Redacted, Schema } from "effect";

import {
  type ChangeRequestId,
  type Closed,
  type Draft,
  Filter,
  type Open,
  OpenAsk,
  SourceBranch,
} from "./ChangeRequest.ts";
import { CloseNoteWriter, CloseWriter, CodeHost, OpenWriter } from "./CodeHost.ts";
import type * as Comment from "./Comment.ts";
import {
  type CloseError,
  HostUnreadable,
  type NoSuchBranch,
  type NoSuchChangeRequest,
  type OpenError,
  type ReadError,
  type WriteError,
} from "./Errors.ts";
import { Read } from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import { Write } from "./Write.ts";

export { OpenAsk } from "./ChangeRequest.ts";

/** Opens a change request through the current open writer. */
export const open = (
  repository: RepositoryPath,
  ask: OpenAsk,
): Effect.Effect<Draft | Open, OpenError, OpenWriter> => {
  const write = Write.open(repository, ask);

  return OpenWriter.use((writer) => writer.write(write));
};

/** Closes a change request. Providing a note posts it even when the request is already Closed. */
export const close = (
  id: ChangeRequestId,
  note?: Comment.Text,
): Effect.Effect<Closed, CloseError, CloseWriter> => {
  const write = Write.close(id, note);

  return CloseWriter.use((writer) => writer.write(write));
};

/**
 * Posts a note on a change request through the current close note writer, and only that: it neither closes nor reads the request, so a
 * caller that closes first and notes after keeps the two outcomes apart.
 */
export const noteClose = (
  id: ChangeRequestId,
  note: Comment.Text,
): Effect.Effect<
  Comment.Posted,
  WriteError | NoSuchChangeRequest | HostUnreadable,
  CloseNoteWriter
> => {
  const write = Write.closeNote(id, note);

  return CloseNoteWriter.use((writer) => writer.write(write));
};

/** Finds the lowest-numbered live request for the exact source, or tries to open one. */
export const openOrFind = (
  repository: RepositoryPath,
  ask: OpenAsk,
): Effect.Effect<Draft | Open, ReadError | WriteError | NoSuchBranch, CodeHost | OpenWriter> => {
  const owned = Schema.decodeUnknownSync(OpenAsk)(Schema.encodeUnknownSync(OpenAsk)(ask));
  const write = Write.open(repository, owned);
  const read = Read.changeRequests(
    repository,
    new Filter({
      states: ["Draft", "Open"],
      source: new SourceBranch({
        repository: Option.some(owned.source.repository),
        name: owned.source.name,
      }),
    }),
  );
  const find = CodeHost.use((host) =>
    Effect.map(host.get(read), (items) =>
      items.find((each) => each._tag === "Draft" || each._tag === "Open"),
    ),
  );

  return Effect.gen(function* () {
    const found = yield* find;

    if (found !== undefined) {
      return found;
    }

    return yield* OpenWriter.use((writer) => writer.write(write)).pipe(
      Effect.catchTag("AlreadyOpen", (duplicate) =>
        Effect.flatMap(find, (again) =>
          again === undefined
            ? new HostUnreadable({ cause: Redacted.make(duplicate) })
            : Effect.succeed(again),
        ),
      ),
    );
  }).pipe(
    Effect.tap((answer) => Effect.annotateCurrentSpan(write.answered(answer))),
    Effect.withSpan("codehost.openOrFind", { attributes: write.attributes }),
  );
};
