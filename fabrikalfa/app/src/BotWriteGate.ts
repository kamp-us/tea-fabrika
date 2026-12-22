/**
 * The bot write gate: the Ledger admission that lets a bot write's start in only when the grant it rests on allows it, and only when no
 * earlier unresolved attempt on its target holds it. It runs inside the append, so a start it refuses is never kept and its write never sent.
 *
 * **Details**
 *
 * It reads only entries on a target's stream (`Target.PREFIX`); every other entry passes, so a build from before it keeps its old records as
 * it did. For a `WriteStarted`, in this order, the first failure is the reason:
 *
 * 1. The body reads and its target's stream is the entry's (`wrong_stream`).
 * 2. The entry carries a build stamp (`no_build`).
 * 3. It names its request, and that request's `Requested` is kept with the same asker and digest: so no start is kept whose request was never
 *    compared. The request's send permit is kept too, for the start's ask and target: so one ask at most ever starts a request's writes. A
 *    `Requested` from a build that took no permit has none, and names the one ask that may start instead (`no_request`).
 * 4. The ask's `Granted` is kept on the records stream (`no_grant`).
 * 5. Same asker (`other_asker`).
 * 6. The grant kept GitHub's repository id (`no_repository_id`), and it is the target's: a renamed repository is the same one, a path held by
 *    another id is not (`other_repository`).
 * 7. The grant opens the operation's need (`not_granted`).
 * 8. The `Granted` was kept by the same build (`other_build`).
 * 9. The start's own time is before the grant expires (`grant_expired`). An admission sees no arrival time, so the start's `at` is what it
 *    compares; GitHub ends the token at its real expiry.
 * 10. No attempt on the stream, of an operation that holds this one, is Pending or Unknown (`target_held`); a stream that does not read holds
 *    everything (`unreadable`).
 *
 * A result is kept only on its own start: the start of its ask and operation on this stream, by the same asker. No authority step runs on a
 * result, so a late one lands on its original attempt even after the grant expired or a later start was held.
 */
import {
  child,
  EntryId,
  EntryName,
  type LedgerAdmission,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { Context, DateTime, Layer, Option, Result, Schema } from "effect";

import * as BotWrite from "./BotWrite.ts";
import { STREAM, startedId, type WriteStarted } from "./Record.ts";
import * as Requests from "./Requests.ts";
import * as Target from "./Target.ts";

/** The build stamp `@kalfa/telemetry/ledger` writes under `metadata.build`. */
const Build = Schema.Struct({
  "vcs.ref.head.revision": Schema.String,
  "service.version": Schema.String,
});

const buildOf = (metadata: LedgerAdmission.Incoming["metadata"]) =>
  Schema.decodeUnknownOption(Build)(metadata["build"]);

const granted = Schema.decodeSync(EntryName)("granted");

/** Every entry of a stream, page by page, inside the transaction. */
const readAll = (tx: Transaction, stream: string) => {
  const all = [];
  let after = Revision.make(0);
  for (;;) {
    const page = tx.read(stream, after);
    all.push(...page.entries);
    if (Option.isNone(page.next)) return all;
    after = page.next.value;
  }
};

const refuse = (reason: BotWrite.Refusal) => Result.fail(reason);

/** Whether the start's request is kept with the same asker and digest, and lets this very ask write this very target. */
const mayStart = (start: WriteStarted, tx: Transaction): boolean => {
  const { request } = start;
  if (request === undefined) return false;
  const stream = Requests.streamOf(start.asker, request.id);
  const requested = Option.filter(
    Option.flatMap(tx.get(stream, Requests.REQUESTED), Requests.requestedOf),
    (kept) => kept.asker === start.asker && kept.digest === request.digest,
  );
  if (Option.isNone(requested)) return false;
  if (requested.value.sends === undefined) return requested.value.ask === start.ask;
  return Option.exists(
    Option.flatMap(tx.get(stream, Requests.PERMITTED), Requests.permittedOf),
    (permitted) =>
      permitted.ask === start.ask &&
      Target.streamOf(permitted.target) === Target.streamOf(start.target),
  );
};

/** Steps 2 to 10 for a start. */
const admitStart = (
  entry: LedgerAdmission.Incoming,
  start: WriteStarted,
  tx: Transaction,
): Result.Result<void, string> => {
  const build = buildOf(entry.metadata);
  if (Option.isNone(build)) return refuse("no_build");
  if (!mayStart(start, tx)) return refuse("no_request");

  const kept = tx.get(STREAM, child(granted, EntryId.make(start.ask)));
  const grant = Option.flatMap(kept, BotWrite.recordOf);
  if (Option.isNone(kept) || Option.isNone(grant) || grant.value._tag !== "Granted")
    return refuse("no_grant");
  const { given } = grant.value;

  if (grant.value.asker !== start.asker) return refuse("other_asker");
  if (given.repositoryId === undefined) return refuse("no_repository_id");
  if (given.repositoryId !== start.target.repository.id) return refuse("other_repository");
  if (!given.actions.includes(Target.needs[start.operation])) return refuse("not_granted");

  const grantBuild = buildOf(kept.value.metadata);
  if (
    Option.isNone(grantBuild) ||
    grantBuild.value["vcs.ref.head.revision"] !== build.value["vcs.ref.head.revision"] ||
    grantBuild.value["service.version"] !== build.value["service.version"]
  )
    return refuse("other_build");

  if (!DateTime.isLessThan(start.at, given.expires)) return refuse("grant_expired");

  const attempts = BotWrite.attempts(readAll(tx, entry.stream));
  if (Result.isFailure(attempts)) return refuse("unreadable");
  const holds = Target.heldBy[start.operation];
  const held = attempts.success.some(
    (each) =>
      (each._tag === "Pending" || each._tag === "Unknown") && holds.includes(each.start.operation),
  );
  return held ? refuse("target_held") : Result.void;
};

/** The rule: a start passes every step; a result needs its own start on this stream. */
const admit = (entry: LedgerAdmission.Incoming, tx: Transaction): Result.Result<void, string> => {
  if (!entry.stream.startsWith(Target.PREFIX)) return Result.void;

  const record = BotWrite.recordOf(entry);
  if (Option.isNone(record)) return refuse("unreadable");
  const value = record.value;

  if (value._tag === "WriteStarted") {
    if (Target.streamOf(value.target) !== entry.stream) return refuse("wrong_stream");
    return admitStart(entry, value, tx);
  }

  if (
    value._tag === "ChangeRequestOpenAttempt" ||
    value._tag === "ChangeRequestCloseAttempt" ||
    value._tag === "ChangeRequestNoteAttempt" ||
    value._tag === "CommentWritten" ||
    value._tag === "CommitWritten"
  ) {
    const operation = BotWrite.operationOf(value);
    const start = Option.flatMap(
      tx.get(entry.stream, startedId(operation, value.ask)),
      BotWrite.recordOf,
    );
    return Option.isSome(start) &&
      start.value._tag === "WriteStarted" &&
      start.value.asker === value.asker &&
      start.value.operation === operation
      ? Result.void
      : Result.fail("no_start");
  }

  return refuse("wrong_stream");
};

/**
 * The gate's tag, whose service the Ledger runs on every append.
 *
 * @category services
 */
export class BotWriteGate extends Context.Service<BotWriteGate, LedgerAdmission.LedgerAdmission>()(
  "fabrikalfa/BotWriteGate",
) {}

/**
 * The gate's layer.
 *
 * @category layers
 */
export const layer = Layer.succeed(BotWriteGate, { admit });

/**
 * The one admission list the Worker's Ledger object and the law world both build their ledger with.
 *
 * @category layers
 */
export const admissions = [BotWriteGate] as const;
