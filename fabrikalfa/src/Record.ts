/**
 * fabrikalfa's records: ledger facts about a permission decision, a grant or a write.
 *
 * **Details**
 *
 * Every record says who asked, which ask it belongs to and when, on the app's clock. Who asked is a field of the fact, not the entry's
 * writer: the app writes every record. Decisions, grants and issue comments share a stream. Variable writes have their own stream.
 * Each entry has a child of the ask ID, its record tag and its JSON body. Grants keep only `Given`.
 */
// oxlint-disable-next-line no-restricted-imports -- edge: the grant records reuse codehost's Schemas `Actions` and `Given`; this file asks for no grant (X1)
import { AccessGrant, Comment, Errors, Issue, RepositoryPath } from "@kalfa/codehost";
import { child, EntryId, EntryName, type Failure, type Refusal, RemoteLedger, type Revision } from "@kalfa/ledger";
import { Effect, Match, Schema } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";
import { target } from "./ConfigVariable.ts";
import { AskerName } from "./Settings.ts";

/**
 * One ask's id: 128 random bits as 32 lowercase hex digits, drawn once per ask. Every record of the ask is kept under a child of it.
 *
 * @category models
 */
export const AskId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u)).pipe(Schema.brand("fabrikalfa/AskId"));

export type AskId = typeof AskId.Type;

export const drawId = SecureRandom.SecureRandom.use((random) =>
  Effect.map(random.randomBytes(16), (bytes) => AskId.make(Hex.encode(bytes))),
);

/** What every record has: who asked, which ask, and when. */
const fields = { asker: AskerName, ask: AskId, at: Schema.DateTimeUtc };

/** What a grant was asked for: the repository and the asked actions. */
const Wanted = Schema.Struct({ repository: RepositoryPath.RepositoryPath, actions: AccessGrant.Actions });

/**
 * One permission decision: who was checked, for which permission on which object, and whether it was allowed.
 *
 * @category records
 */
export class Decided extends Schema.TaggedClass<Decided, { readonly brand: unique symbol }>()("Decided", {
  ...fields,
  for: Schema.Struct({ subject: Schema.String, permission: Schema.String, object: Schema.String }),
  result: Schema.Literals(["allowed", "refused"]),
}) {}

/**
 * A grant the host gave: what was asked, and what was given, with no secret.
 *
 * @category records
 */
export class Granted extends Schema.TaggedClass<Granted, { readonly brand: unique symbol }>()("Granted", {
  ...fields,
  for: Wanted,
  given: AccessGrant.Given,
}) {}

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
  Schema.Struct({ reason: Schema.Literal("host_refused"), refused: Errors.HostRefused.fields.reason }),
]);

export type Why = typeof Why.Type;

/**
 * A grant that every check allowed and that did not come, and why.
 *
 * @category records
 */
export class GrantFailed extends Schema.TaggedClass<GrantFailed, { readonly brand: unique symbol }>()("GrantFailed", {
  ...fields,
  for: Wanted,
  why: Why,
}) {}

const CommentFailure = Schema.Union([
  Schema.Struct({ reason: Schema.Literals(["host_unavailable", "host_unreadable", "write_may_have_applied"]) }),
  Schema.Struct({ reason: Schema.Literal("host_refused"), refused: Errors.HostRefused.fields.reason }),
]);

const CommentResult = Schema.TaggedUnion({
  Posted: { link: Comment.Link },
  Failed: { why: CommentFailure },
});

/** The result of one attempt to post an issue comment. */
export class CommentWritten extends Schema.TaggedClass<CommentWritten, { readonly brand: unique symbol }>()(
  "CommentWritten",
  { ...fields, for: Issue.IssueId, result: CommentResult },
) {}

const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(Schema.brand("fabrikalfa/Sha256"));
export const hash = Schema.decodeSync(Sha256);

const VariableHash = Schema.Union([
  Schema.TaggedStruct("Missing", {}),
  Schema.TaggedStruct("Present", { hash: Sha256 }),
]);

export class VariableWriteStarted extends Schema.TaggedClass<VariableWriteStarted, { readonly brand: unique symbol }>()(
  "VariableWriteStarted",
  { ...fields, ...target, old: VariableHash, next: Sha256 },
) {}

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

export const Record = Schema.Union([
  GrantRecord,
  CommentWritten,
  VariableWriteStarted,
  VariableWriteFinished,
  VariableWriteResolved,
]);

export type Record = typeof Record.Type;

/**
 * The shared stream for permission decisions, grants and issue comments.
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
      CommentWritten: () => "comment-written",
      VariableWriteStarted: () => "variable-write-started",
      VariableWriteFinished: () => "variable-write-finished",
      VariableWriteResolved: () => "variable-write-resolved",
    }),
  );

/**
 * Keeps one record on the stream, under `child(<name>, <ask id>)`, where `n` numbers an ask's decisions from 1. A bad entry or a moved
 * head is this file's own fault, so it dies; any other refusal or failure of the ledger fails the keep.
 *
 * @category records
 */
export const keep = (
  record: GrantRecord | CommentWritten,
  n: number,
): Effect.Effect<void, Exclude<Refusal, { readonly _tag: "BadEntry" | "RevisionConflict" }> | Failure, RemoteLedger> =>
  RemoteLedger.use((ledger) =>
    ledger
      .append(STREAM, child(nameOf(record, n), EntryId.make(record.ask)), { type: record._tag, body: encode(record) })
      .pipe(
        Effect.asVoid,
        Effect.catchTags({ BadEntry: (error) => Effect.die(error), RevisionConflict: (error) => Effect.die(error) }),
      ),
  );

export const variableStream = "fabrikalfa/repository-variables/CI_CONFIG";

export const keepVariable = (
  record: VariableWriteStarted | VariableWriteFinished | VariableWriteResolved,
  expectedRevision: Revision,
) =>
  RemoteLedger.use((ledger) =>
    ledger.append(
      variableStream,
      child(nameOf(record, 0), EntryId.make(record.ask)),
      { type: record._tag, body: encode(record) },
      { expectedRevision },
    ),
  );
