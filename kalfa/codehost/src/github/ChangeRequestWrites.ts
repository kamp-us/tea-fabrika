import type * as Ref from "@kalfa/git/Ref";
import * as GitHub from "@kalfa/github";
import { Array, Effect, Option, Redacted, Result, Schema } from "effect";
import type * as ChangeRequest from "../ChangeRequest.ts";
import { HostRefused, type WriteError, WriteMayHaveApplied } from "../Errors.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { type ClientFailure, readError, split, writeError } from "./Client.ts";
import { changeRequest } from "./Pull.ts";
import { ClosePull, GetPull, PostComment, PostPull, type Pull } from "./Routes.ts";

interface OpenPullAsk {
  readonly source: { readonly repository: RepositoryPath; readonly name: Ref.BranchName };
  readonly target: Ref.BranchName;
  readonly title: string;
  readonly description: string;
  readonly draft: boolean;
}

type Refusal<Tag extends string> = { readonly _tag: Tag; readonly cause?: Redacted.Redacted<ClientFailure> };
type OpenRefusal = Refusal<"DuplicatePull" | "MissingHead" | "MissingBase">;
type CloseRefusal = Refusal<"MissingPull" | "MergedPull">;

const Validation = Schema.Struct({
  resource: Schema.Literal("PullRequest"),
  code: Schema.String,
  field: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
});

const readValidation = Schema.decodeUnknownResult(Validation);

const matchesName = (asked: string, reported: string): boolean => asked.toLowerCase() === reported.toLowerCase();

const matchesHead = (owner: string, branch: Ref.BranchName, message: string): boolean => {
  const prefix = "A pull request already exists for ";
  const suffix = `:${branch}.`;

  return (
    message.startsWith(prefix) &&
    message.endsWith(suffix) &&
    matchesName(owner, message.slice(prefix.length, -suffix.length))
  );
};

const refusedOpen = (owner: string, branch: Ref.BranchName, error: ClientFailure): WriteError | OpenRefusal => {
  if (error._tag !== "GitHubError" || error.reason._tag !== "ClientError" || error.reason.status !== 422) {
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
      ({ code, message }) => code === "custom" && message !== undefined && matchesHead(owner, branch, message),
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

const unclear = (cause: unknown): WriteMayHaveApplied => new WriteMayHaveApplied({ cause: Redacted.make(cause) });

/** Opens a pull and verifies that the host's answer is about the branches and repositories asked. */
export const open = Effect.fnUntraced(function* (repository: RepositoryPath, ask: OpenPullAsk) {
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
    !matchesName(repository, pull.base.repo.full_name) ||
    Option.isNone(opened.source.repository) ||
    !matchesName(ask.source.repository, opened.source.repository.value) ||
    opened.source.name !== ask.source.name ||
    opened.target !== ask.target
  ) {
    return yield* Effect.fail(unclear(pull));
  }

  return opened;
});

const pullParams = (id: ChangeRequest.ChangeRequestId) => ({ ...split(id.repository), pull_number: id.number });

const isSamePull = (id: ChangeRequest.ChangeRequestId, pull: Pull): boolean =>
  pull.number === id.number && matchesName(id.repository, pull.base.repo.full_name);

const refusedRead = (error: ClientFailure): Exclude<WriteError, WriteMayHaveApplied> | CloseRefusal => {
  const cause = Redacted.make(error);
  if (error._tag === "GitHubError" && error.reason._tag === "ClientError" && error.reason.status === 404) {
    return { _tag: "MissingPull", cause };
  }

  const failure = readError(error);
  return failure._tag === "HostUnreadable" ? new HostRefused({ reason: "denied", cause }) : failure;
};

const readPull = Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId) {
  const pull = yield* GitHub.call(GetPull, { params: pullParams(id) }).pipe(Effect.mapError(refusedRead));

  if (!isSamePull(id, pull)) return yield* new HostRefused({ reason: "moved" });

  return yield* changeRequest(id.repository, pull).pipe(
    Effect.mapError((error) => new HostRefused({ reason: "denied", cause: Redacted.make(error) })),
  );
});

/** A definite refusal can race with a merge or deletion. Preserve it unless the new read proves either. */
const afterRefusal = Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId, refused: WriteError) {
  if (refused._tag !== "HostRefused" || refused.reason !== "denied") return yield* refused;

  const checked = yield* Effect.result(readPull(id));
  if (Result.isSuccess(checked) && checked.success._tag === "Merged") {
    return yield* Effect.fail({ _tag: "MergedPull" } satisfies CloseRefusal);
  }
  if (Result.isFailure(checked) && checked.failure._tag === "MissingPull") return yield* Effect.fail(checked.failure);

  return yield* refused;
});

const closePull = Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId) {
  const pull = yield* GitHub.call(ClosePull, { params: pullParams(id), payload: { state: "closed" } }).pipe(
    Effect.mapError(writeError),
    Effect.catch((error) => afterRefusal(id, error)),
  );
  const closed = yield* changeRequest(id.repository, pull).pipe(Effect.mapError(unclear));

  if (closed._tag !== "Closed" || !isSamePull(id, pull)) return yield* unclear(pull);

  return closed;
});

/** Closes a pull if needed, then adds the note. A note failure after a close always means the call changed the host. */
export const close = Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId, note?: string) {
  const pull = yield* readPull(id);
  if (pull._tag === "Merged") return yield* Effect.fail({ _tag: "MergedPull" } satisfies CloseRefusal);

  const wasClosed = pull._tag === "Closed";
  const closed = wasClosed ? pull : yield* closePull(id);

  if (note !== undefined) {
    yield* GitHub.call(PostComment, {
      params: { ...split(id.repository), issue_number: id.number },
      payload: { body: note },
    }).pipe(Effect.mapError((error) => (wasClosed ? writeError(error) : unclear(error))));
  }

  return closed;
});
