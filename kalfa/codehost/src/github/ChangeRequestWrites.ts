import type * as Ref from "@kalfa/git/Ref";
import * as GitHub from "@kalfa/github";
import { Array, Effect, Option, Redacted, Result, Schema } from "effect";

import type * as ChangeRequest from "../ChangeRequest.ts";
import * as Comment from "../Comment.ts";
import { HostRefused, type WriteError, WriteMayHaveApplied } from "../Errors.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { type ClientFailure, isNotFound, preflightError, split, writeError } from "./Client.ts";
import { changeRequest, hasBase } from "./Pull.ts";
import { ClosePull, GetClosePull, PostCloseNote, PostPull, type Pull } from "./Routes.ts";

type Refusal<Tag extends string> = {
  readonly _tag: Tag;
  readonly cause?: Redacted.Redacted<unknown>;
};
type OpenRefusal = Refusal<"DuplicatePull"> | Refusal<"MissingHead"> | Refusal<"MissingBase">;
type CloseRefusal = Refusal<"MissingPull"> | Refusal<"MergedPull">;

const Validation = Schema.Struct({
  resource: Schema.Literal("PullRequest"),
  code: Schema.String,
  field: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
});

const readValidation = Schema.decodeUnknownResult(Validation);

const matchesName = (asked: string, reported: string): boolean =>
  asked.toLowerCase() === reported.toLowerCase();

const matchesHead = (owner: string, branch: Ref.BranchName, message: string): boolean => {
  const prefix = "A pull request already exists for ";
  const suffix = `:${branch}.`;

  return (
    message.startsWith(prefix) &&
    message.endsWith(suffix) &&
    matchesName(owner, message.slice(prefix.length, -suffix.length))
  );
};

const refusedOpen = (
  owner: string,
  branch: Ref.BranchName,
  error: ClientFailure,
): WriteError | OpenRefusal => {
  if (
    error._tag !== "GitHubError" ||
    error.reason._tag !== "ClientError" ||
    error.reason.status !== 422
  ) {
    return writeError(error);
  }

  const reported = error.reason.errors;
  const entries =
    typeof reported === "string" || reported === undefined
      ? []
      : Array.filterMap(reported, (entry) => readValidation(entry));
  const cause = Redacted.make(error);
  if (
    entries.some(
      ({ code, message }) =>
        code === "custom" && message !== undefined && matchesHead(owner, branch, message),
    )
  ) {
    return { _tag: "DuplicatePull", cause };
  }
  if (entries.some(({ code, field }) => code === "missing" && field === "head")) {
    return { _tag: "MissingHead", cause };
  }
  if (entries.some(({ code, field }) => code === "missing" && field === "base")) {
    return { _tag: "MissingBase", cause };
  }

  return writeError(error);
};

const unclear = (cause: unknown): WriteMayHaveApplied =>
  new WriteMayHaveApplied({ cause: Redacted.make(cause) });

/** Opens a pull and verifies that the host's answer is about the branches and repositories asked. */
export const open = Effect.fnUntraced(function* (
  repository: RepositoryPath,
  ask: ChangeRequest.OpenAsk,
) {
  const params = split(repository);
  const source = split(ask.source.repository);
  const sameRepository = matchesName(ask.source.repository, repository);
  const sameOwner = matchesName(source.owner, params.owner);
  const pull = yield* GitHub.call(PostPull, {
    params,
    payload: {
      head: sameOwner ? ask.source.name : `${source.owner}:${ask.source.name}`,
      ...(!sameRepository && sameOwner ? { head_repo: ask.source.repository } : {}),
      base: ask.target,
      title: ask.title,
      body: ask.description,
      draft: ask.draft,
    },
  }).pipe(Effect.mapError((error) => refusedOpen(source.owner, ask.source.name, error)));
  const opened = yield* changeRequest(repository, pull).pipe(Effect.mapError(unclear));

  if (
    (opened._tag !== "Open" && opened._tag !== "Draft") ||
    !hasBase(repository, pull) ||
    (opened._tag === "Draft") !== ask.draft ||
    Option.isNone(opened.source.repository) ||
    !matchesName(ask.source.repository, opened.source.repository.value) ||
    opened.source.name !== ask.source.name ||
    opened.target !== ask.target
  ) {
    return yield* Effect.fail(unclear(pull));
  }

  return opened;
});

const pullParams = (id: ChangeRequest.ChangeRequestId) => ({
  ...split(id.repository),
  pull_number: id.number,
});

const isSamePull = (id: ChangeRequest.ChangeRequestId, pull: Pull): boolean =>
  pull.number === id.number && hasBase(id.repository, pull);

const refusedRead = (
  error: ClientFailure,
): Exclude<WriteError, WriteMayHaveApplied> | CloseRefusal =>
  isNotFound(error) ? { _tag: "MissingPull", cause: Redacted.make(error) } : preflightError(error);

const readPull = Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId) {
  const pull = yield* GitHub.call(GetClosePull, { params: pullParams(id) }).pipe(
    Effect.mapError(refusedRead),
  );

  if (!isSamePull(id, pull)) return yield* new HostRefused({ reason: "moved" });

  return yield* changeRequest(id.repository, pull).pipe(
    Effect.mapError((error) => new HostRefused({ reason: "denied", cause: Redacted.make(error) })),
  );
});

/** A definite refusal can race with a merge or deletion. Preserve it unless the new read proves either. */
const afterRefusal = Effect.fnUntraced(function* (
  id: ChangeRequest.ChangeRequestId,
  refused: WriteError,
) {
  if (refused._tag !== "HostRefused" || refused.reason !== "denied") return yield* refused;

  const checked = yield* Effect.result(readPull(id));
  if (Result.isSuccess(checked) && checked.success._tag === "Merged") {
    return yield* Effect.fail({
      _tag: "MergedPull",
      ...(refused.cause === undefined ? {} : { cause: refused.cause }),
    } satisfies CloseRefusal);
  }
  if (Result.isFailure(checked) && checked.failure._tag === "MissingPull")
    return yield* Effect.fail(checked.failure);

  return yield* refused;
});

const closePull = Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId) {
  const pull = yield* GitHub.call(ClosePull, {
    params: pullParams(id),
    payload: { state: "closed" },
  }).pipe(
    Effect.mapError(writeError),
    Effect.catch((error) => afterRefusal(id, error)),
  );
  const closed = yield* changeRequest(id.repository, pull).pipe(Effect.mapError(unclear));

  if (closed._tag !== "Closed" || !isSamePull(id, pull)) return yield* unclear(pull);

  return closed;
});

/**
 * Posts a close note on its own: one `POST` on the pull's issue comments, never a read of the pull and never a close. A 404 is
 * `MissingPull`; any other failure maps as a write's, and a reply that is not GitHub's documented 201 with a comment may have applied.
 */
export const note = (
  id: ChangeRequest.ChangeRequestId,
  text: string,
): Effect.Effect<Comment.Posted, WriteError | Refusal<"MissingPull">, GitHub.GitHub> =>
  GitHub.call(PostCloseNote, {
    params: { ...split(id.repository), issue_number: id.number },
    payload: { body: text },
  }).pipe(
    Effect.mapError((error): WriteError | Refusal<"MissingPull"> =>
      isNotFound(error) ? { _tag: "MissingPull", cause: Redacted.make(error) } : writeError(error),
    ),
    Effect.flatMap((posted) =>
      Schema.decodeUnknownEffect(Comment.Posted)({ id: posted.id, link: posted.html_url }).pipe(
        Effect.mapError(unclear),
      ),
    ),
  );

/** Closes a pull if needed, then adds the note. A note failure after a close always means the call changed the host. */
export const close = Effect.fnUntraced(function* (
  id: ChangeRequest.ChangeRequestId,
  note?: string,
) {
  const pull = yield* readPull(id);
  if (pull._tag === "Merged") return yield* Effect.fail<CloseRefusal>({ _tag: "MergedPull" });

  const wasClosed = pull._tag === "Closed";
  const closed = wasClosed ? pull : yield* closePull(id);

  if (note !== undefined) {
    yield* GitHub.call(PostCloseNote, {
      params: { ...split(id.repository), issue_number: id.number },
      payload: { body: note },
    }).pipe(Effect.mapError((error) => (wasClosed ? writeError(error) : unclear(error))));
  }

  return closed;
});
