/**
 * fabrikalfa's records: ledger facts about a permission decision, a grant or a write.
 *
 * **Details**
 *
 * Every record says who asked, which ask it belongs to and when, on the app's clock. Who asked is a field of the fact, not the entry's
 * writer: the app writes every record. Decisions and grants share a stream. Each bot write keeps its start, then its result, on its target's
 * own stream (`Target.streamOf`), where the bot write gate reads them. Variable writes have their own stream.
 * Each entry has a child of the ask ID, its record tag and its JSON body. Grants keep only `Given`.
 */
// oxlint-disable-next-line no-restricted-imports -- edge: the app's ledger reuses Code hosting's schemas; this file asks for no grant (X1)
import { AccessGrant } from "@kalfa/codehost";
import { ChangeRequest, Comment, Errors, Issue, RepositoryPath } from "@kalfa/codehost";
import {
  child,
  EntryId,
  EntryName,
  type Failure,
  type NewEntry,
  type Placed,
  type Refusal,
  RemoteLedger,
  type Revision,
} from "@kalfa/ledger";
import { Effect, Match, Predicate, Schema } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";

import { target } from "./ConfigVariable.ts";
import * as HostCommit from "./HostCommit.ts";
import { Identified } from "./RequestId.ts";
import { AskerName } from "./Settings.ts";
import * as Target from "./Target.ts";

/**
 * One ask's id: 128 random bits as 32 lowercase hex digits, drawn once per ask. Every record of the ask is kept under a child of it.
 *
 * @category models
 */
export const AskId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u)).pipe(
  Schema.brand("fabrikalfa/AskId"),
);

export type AskId = typeof AskId.Type;

export const drawId = SecureRandom.SecureRandom.use((random) =>
  Effect.map(random.randomBytes(16), (bytes) => AskId.make(Hex.encode(bytes))),
);

/** What every record has: who asked, which ask, and when. */
const fields = { asker: AskerName, ask: AskId, at: Schema.DateTimeUtc };

/** What a grant was asked for: the repository and the asked actions. */
const Wanted = Schema.Struct({
  repository: RepositoryPath.RepositoryPath,
  actions: AccessGrant.Actions,
});

/**
 * One permission decision: who was checked, for which permission on which object, and whether it was allowed.
 *
 * @category records
 */
export class Decided extends Schema.TaggedClass<Decided, { readonly brand: unique symbol }>()(
  "Decided",
  {
    ...fields,
    for: Schema.Struct({
      subject: Schema.String,
      permission: Schema.String,
      object: Schema.String,
    }),
    result: Schema.Literals(["allowed", "refused"]),
  },
) {}

/**
 * A grant the host gave: what was asked, and what was given, with no secret.
 *
 * @category records
 */
export class Granted extends Schema.TaggedClass<Granted, { readonly brand: unique symbol }>()(
  "Granted",
  {
    ...fields,
    for: Wanted,
    given: AccessGrant.Given,
  },
) {}

/**
 * Why a grant that every check allowed did not come. A refusal by the host also says which of codehost's own `HostRefused` reasons it was,
 * and only that reason does: each is a plain word, never the host's message or the failure under it.
 *
 * - `repositories`, `narrower`, `wider`, `expired`: the host's grant was not the one asked (codehost's `GrantRefused`).
 * - `host_refused`: the host said no, and `refused` says why: `login`, `missing`, `letter_case`, `denied` and the rest of codehost's list.
 * - `host_unavailable`, `host_unreadable`: the host could not answer, or answered what cannot be read.
 * - `key_missing`: the App's key is not in its store. `login`: the App login failed.
 *
 * @category records
 */
export const Why = Schema.Union([
  Schema.Struct({
    reason: Schema.Literals([
      "repositories",
      "narrower",
      "wider",
      "expired",
      "host_unavailable",
      "host_unreadable",
      "key_missing",
      "login",
    ]),
  }),
  Schema.Struct({
    reason: Schema.Literal("host_refused"),
    refused: Errors.HostRefused.fields.reason,
  }),
]);

export type Why = typeof Why.Type;

/**
 * A grant that every check allowed and that did not come, and why.
 *
 * @category records
 */
export class GrantFailed extends Schema.TaggedClass<
  GrantFailed,
  { readonly brand: unique symbol }
>()("GrantFailed", {
  ...fields,
  for: Wanted,
  why: Why,
}) {}

const CommentFailure = Schema.Union([
  Schema.Struct({
    reason: Schema.Literals(["host_unavailable", "host_unreadable", "write_may_have_applied"]),
  }),
  Schema.Struct({
    reason: Schema.Literal("host_refused"),
    refused: Errors.HostRefused.fields.reason,
  }),
]);

const CommentResult = Schema.TaggedUnion({
  Posted: { link: Comment.Link },
  Failed: { why: CommentFailure },
});

/** The result of one attempt to post an issue comment. */
export class CommentWritten extends Schema.TaggedClass<
  CommentWritten,
  { readonly brand: unique symbol }
>()("CommentWritten", { ...fields, for: Issue.IssueId, result: CommentResult }) {}

const ChangeRequestWriteFailure = Schema.Union([
  Schema.Struct({ reason: Schema.Literals(["host_unavailable", "write_may_have_applied"]) }),
  Schema.Struct({
    reason: Schema.Literal("host_refused"),
    refused: Errors.HostRefused.fields.reason,
  }),
]);

const OpenResult = Schema.TaggedUnion({
  FoundOrOpened: { id: ChangeRequest.ChangeRequestId, state: Schema.Literals(["Draft", "Open"]) },
  Failed: {
    why: Schema.Union([
      ChangeRequestWriteFailure,
      Schema.Struct({ reason: Schema.Literals(["host_unreadable", "too_many", "no_such_branch"]) }),
    ]),
  },
});

const CloseResult = Schema.TaggedUnion({
  Closed: {},
  Failed: {
    why: Schema.Union([
      ChangeRequestWriteFailure,
      Schema.Struct({
        reason: Schema.Literals(["no_such_change_request", "change_request_ended"]),
      }),
    ]),
  },
});

/** The result of finding or opening a change request, without its title or description. */
export class ChangeRequestOpenAttempt extends Schema.TaggedClass<
  ChangeRequestOpenAttempt,
  { readonly brand: unique symbol }
>()("ChangeRequestOpenAttempt", {
  ...fields,
  for: Schema.Struct({
    repository: RepositoryPath.RepositoryPath,
    source: ChangeRequest.SourceBranch.fields.name,
    target: ChangeRequest.SourceBranch.fields.name,
  }),
  result: OpenResult,
}) {}

/** The result of closing a change request with a note, without the note's text. */
export class ChangeRequestCloseAttempt extends Schema.TaggedClass<
  ChangeRequestCloseAttempt,
  { readonly brand: unique symbol }
>()("ChangeRequestCloseAttempt", {
  ...fields,
  for: ChangeRequest.ChangeRequestId,
  result: CloseResult,
}) {}

const NoteResult = Schema.TaggedUnion({
  Posted: {},
  Failed: {
    why: Schema.Union([
      ChangeRequestWriteFailure,
      Schema.Struct({ reason: Schema.Literals(["host_unreadable", "no_such_change_request"]) }),
    ]),
  },
});

/** The result of posting a close note on a change request, on its own write: never the note's text, and never its link. */
export class ChangeRequestNoteAttempt extends Schema.TaggedClass<
  ChangeRequestNoteAttempt,
  { readonly brand: unique symbol }
>()("ChangeRequestNoteAttempt", {
  ...fields,
  for: ChangeRequest.ChangeRequestId,
  result: NoteResult,
}) {}

/**
 * A bot write's start, kept on its target's stream before the write leaves: who asked, which ask (and so which `Granted`), when, the operation
 * and the target. The writer's build is the entry's `metadata.build`. Nothing is sent unless it is kept. `request` names the request it is for,
 * by its id and digest: the gate keeps no start without one, and it is optional only so a start kept before requests still reads.
 *
 * @category records
 */
export class WriteStarted extends Schema.TaggedClass<
  WriteStarted,
  { readonly brand: unique symbol }
>()("WriteStarted", {
  ...fields,
  operation: Target.Operation,
  target: Target.Target,
  request: Schema.optionalKey(Identified),
}) {}

/** The result of one host commit, without the edit or message. */
export class CommitWritten extends Schema.TaggedClass<
  CommitWritten,
  { readonly brand: unique symbol }
>()("CommitWritten", { ...fields, for: HostCommit.Target, result: HostCommit.Result }) {}

const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("fabrikalfa/Sha256"),
);
export const hash = Schema.decodeSync(Sha256);

const VariableHash = Schema.Union([
  Schema.TaggedStruct("Missing", {}),
  Schema.TaggedStruct("Present", { hash: Sha256 }),
]);

export class VariableWriteStarted extends Schema.TaggedClass<
  VariableWriteStarted,
  { readonly brand: unique symbol }
>()("VariableWriteStarted", { ...fields, ...target, old: VariableHash, next: Sha256 }) {}

export class VariableWriteFinished extends Schema.TaggedClass<
  VariableWriteFinished,
  { readonly brand: unique symbol }
>()("VariableWriteFinished", {
  ...fields,
  ...target,
  result: Schema.Literals(["written", "unchanged", "failed", "unknown"]),
}) {}

export const ResolveVariable = Schema.TaggedStruct("ResolveRepositoryVariable", {
  ...target,
  blocked: AskId,
  observed: VariableHash,
});

export class VariableWriteResolved extends Schema.TaggedClass<
  VariableWriteResolved,
  { readonly brand: unique symbol }
>()("VariableWriteResolved", { ...fields, ...target, blocked: AskId, observed: VariableHash }) {}

/**
 * Every record fabrikalfa keeps.
 *
 * @category records
 */
export const GrantRecord = Schema.Union([Decided, Granted, GrantFailed]);

export type GrantRecord = typeof GrantRecord.Type;

/**
 * The result records of a bot write, each kept on its target's stream after its start.
 *
 * @category records
 */
export const WriteResult = Schema.Union([
  CommentWritten,
  ChangeRequestOpenAttempt,
  ChangeRequestCloseAttempt,
  ChangeRequestNoteAttempt,
  CommitWritten,
]);

export type WriteResult = typeof WriteResult.Type;

export const Record = Schema.Union([
  GrantRecord,
  WriteStarted,
  CommentWritten,
  ChangeRequestOpenAttempt,
  ChangeRequestCloseAttempt,
  ChangeRequestNoteAttempt,
  CommitWritten,
  VariableWriteStarted,
  VariableWriteFinished,
  VariableWriteResolved,
]);

export type Record = typeof Record.Type;

/**
 * The shared stream for permission decisions and grants. An older build kept its write results here too, and it reads as before.
 *
 * @category records
 */
export const STREAM = "fabrikalfa/records";

/**
 * A record's JSON form: what a ledger entry's body holds and what the grant route answers.
 *
 * @category records
 */
export const RecordJson = Schema.toCodecJson(Record);

const encode = Schema.encodeSync(RecordJson);

const entryName = Schema.decodeSync(EntryName);

/** The name of a record's entry id: `decided-<n>` for the n-th decision of an ask, or a fixed name for the grant or write. */
const nameOf = (record: Record, n: number): EntryName =>
  entryName(
    Match.valueTags(record, {
      Decided: () => `decided-${n}`,
      Granted: () => "granted",
      GrantFailed: () => "grant-failed",
      WriteStarted: (started) => `started-${started.operation}`,
      ChangeRequestNoteAttempt: () => "change-request-note-attempt",
      CommentWritten: () => "comment-written",
      ChangeRequestOpenAttempt: () => "change-request-open-attempt",
      ChangeRequestCloseAttempt: () => "change-request-close-attempt",
      CommitWritten: () => "commit-written",
      VariableWriteStarted: () => "variable-write-started",
      VariableWriteFinished: () => "variable-write-finished",
      VariableWriteResolved: () => "variable-write-resolved",
    }),
  );

/**
 * The id a bot write's start is kept under: `child(started-<operation>, <ask id>)`, so one ask makes at most one start of each operation.
 *
 * @category records
 */
export const startedId = (operation: Target.Operation, ask: AskId): EntryId =>
  child(entryName(`started-${operation}`), EntryId.make(ask));

/**
 * The id a record is kept under: `child(<name>, <ask id>)`, where `n` numbers an ask's decisions from 1.
 *
 * @category records
 */
export const idOf = (record: Record, n = 0): EntryId =>
  child(nameOf(record, n), EntryId.make(record.ask));

/**
 * The ledger's failures and refusals a keep passes on.
 *
 * @category errors
 */
export type KeepError =
  | Exclude<Refusal, { readonly _tag: "BadEntry" | "RevisionConflict" }>
  | Failure;

/**
 * Appends one entry at the revision its writer read, and answers its place. A head that moved since is a refusal its writer reads.
 *
 * @category records
 */
export const appendAt = (
  stream: string,
  id: EntryId,
  entry: NewEntry,
  expectedRevision: Revision,
): Effect.Effect<Placed, Refusal | Failure, RemoteLedger> =>
  RemoteLedger.use((ledger) => ledger.append(stream, id, entry, { expectedRevision }));

/**
 * Appends one entry and answers its place. A bad entry or a moved head is the app's own fault, so it dies; any other refusal or failure of
 * the ledger fails it.
 *
 * @category records
 */
export const append = (
  stream: string,
  id: EntryId,
  entry: NewEntry,
): Effect.Effect<Placed, KeepError, RemoteLedger> =>
  RemoteLedger.use((ledger) =>
    ledger.append(stream, id, entry).pipe(
      Effect.catchTags({
        BadEntry: (error) => Effect.die(error),
        RevisionConflict: (error) => Effect.die(error),
      }),
    ),
  );

/** Whether an append failed, so nothing says if it was kept; a refusal says it was not. */
const isFailure = Predicate.or(
  Predicate.or(Predicate.isTagged("Unreachable"), Predicate.isTagged("BadRow")),
  Predicate.isTagged("StorageFailed"),
);

/**
 * Tries a failed append once more, with the same id and body: one that was kept and lost its reply gets its first answer.
 *
 * @category records
 */
export const onceMore = <A, E extends Refusal | Failure, R>(
  appending: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> => Effect.retry(appending, { times: 1, while: isFailure });

/**
 * Keeps one record on `stream` (the records stream when left out), under `idOf(record, n)`, as `append` does.
 *
 * @category records
 */
export const keep = (
  record: GrantRecord | WriteStarted | WriteResult,
  n: number,
  stream: string = STREAM,
): Effect.Effect<void, KeepError, RemoteLedger> =>
  Effect.asVoid(append(stream, idOf(record, n), { type: record._tag, body: encode(record) }));

export const variableStream = "fabrikalfa/repository-variables/CI_CONFIG";

export const keepVariable = (
  record: VariableWriteStarted | VariableWriteFinished | VariableWriteResolved,
  expectedRevision: Revision,
) =>
  appendAt(
    variableStream,
    child(nameOf(record, 0), EntryId.make(record.ask)),
    { type: record._tag, body: encode(record) },
    expectedRevision,
  );
