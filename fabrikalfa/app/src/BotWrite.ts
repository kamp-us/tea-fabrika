/**
 * A bot write's life: keep its start, then send it, then keep its result, all on its target's stream. The one way a writer reaches GitHub.
 *
 * **Details**
 *
 * `run` keeps the `WriteStarted` first. The bot write gate (`BotWriteGate.ts`) runs inside that append and refuses a start the grant does not
 * allow or an earlier unresolved attempt holds; a start that is refused, or that cannot be kept, sends nothing. Only once the start is kept is
 * the host's layer provided to the call, so no writer can reach GitHub before its start. A failed append of the start or the result is tried
 * once more with the same id and body, so a lost reply gets its first answer and the one write goes ahead. From the start's append to the
 * result's, the run cannot be interrupted except while the call runs; an interrupted call is kept as a lost reply.
 *
 * `attempts` reads a target's stream back as the attempts on it: one per start, `Pending` with no result, then `Applied`, `NotApplied` or
 * `Unknown` by the result kept. Pending and Unknown hold the next start of an operation they hold (`Target.heldBy`).
 */
import type { Entry, RemoteLedger } from "@kalfa/ledger";
import { Data, DateTime, Effect, type Layer, Option, Result, Schema } from "effect";

import {
  type AskId,
  keep,
  onceMore,
  type Record,
  RecordJson,
  type WriteResult,
  WriteStarted,
} from "./Record.ts";
import type { Identified } from "./RequestId.ts";
import type { Permit } from "./Requests.ts";
import type { AskerName } from "./Settings.ts";
import * as Target from "./Target.ts";

/**
 * Who a bot write is for: the asker, the ask (and so its `Granted`), the request it came in, by its id and digest, and that request's send
 * permit, which names the one target it writes. No write starts without the permit.
 *
 * @category models
 */
export interface Asking {
  readonly asker: AskerName;
  readonly ask: AskId;
  readonly request: Identified;
  readonly permit: Permit;
}

/**
 * Why the gate refused a start. A closed set of plain words; the grant route answers it.
 *
 * @category models
 */
export const Refusal = Schema.Literals([
  "wrong_stream",
  "no_build",
  "no_grant",
  "other_asker",
  "no_repository_id",
  "other_repository",
  "not_granted",
  "other_build",
  "grant_expired",
  "target_held",
  "unreadable",
  "no_request",
]);

export type Refusal = typeof Refusal.Type;

/**
 * An attempt as its target's stream shows it: its start, and its result once one is kept.
 *
 * @category models
 */
export type Status = Data.TaggedEnum<{
  /** No result kept: a lost reply, a crash, or a write still on its way. */
  Pending: { readonly start: WriteStarted };
  /** The result kept says the write may have applied. */
  Unknown: { readonly start: WriteStarted; readonly result: WriteResult };
  Applied: { readonly start: WriteStarted; readonly result: WriteResult };
  NotApplied: { readonly start: WriteStarted; readonly result: WriteResult };
}>;

export const Status = Data.taggedEnum<Status>();

/** The operation a result record answers. */
export const operationOf = (result: WriteResult): Target.Operation => {
  switch (result._tag) {
    case "ChangeRequestOpenAttempt":
      return "open";
    case "ChangeRequestCloseAttempt":
      return "close";
    case "ChangeRequestNoteAttempt":
      return "closeNote";
    case "CommentWritten":
      return "comment";
    case "CommitWritten":
      return "commit";
  }
};

/** What a result says about the host: applied, not applied, or not known. */
export const known = (result: WriteResult): "Applied" | "NotApplied" | "Unknown" => {
  if (result.result._tag === "Failed") {
    return result.result.why.reason === "write_may_have_applied" ? "Unknown" : "NotApplied";
  }
  return "Applied";
};

const decodeRecord = Schema.decodeUnknownOption(RecordJson);

/** A record read back from an entry, or none when it does not read. */
export const recordOf = (entry: Pick<Entry, "body">): Option.Option<Record> =>
  decodeRecord(entry.body);

const isResult = (record: Record): record is WriteResult =>
  record._tag === "ChangeRequestOpenAttempt" ||
  record._tag === "ChangeRequestCloseAttempt" ||
  record._tag === "ChangeRequestNoteAttempt" ||
  record._tag === "CommentWritten" ||
  record._tag === "CommitWritten";

/**
 * Every attempt on one target's stream, from its entries in order: one for each start, settled by the result of the same ask and operation.
 * An entry that is no start and no result does not read.
 *
 * @category models
 */
export const attempts = (
  entries: ReadonlyArray<Pick<Entry, "body">>,
): Result.Result<ReadonlyArray<Status>, "unreadable"> => {
  const all: Array<Status> = [];
  for (const entry of entries) {
    const record = recordOf(entry);
    if (Option.isNone(record)) return Result.fail("unreadable");
    const value = record.value;
    if (value._tag === "WriteStarted") {
      all.push(Status.Pending({ start: value }));
    } else if (isResult(value)) {
      const operation = operationOf(value);
      const at = all.findIndex(
        (each) => each.start.ask === value.ask && each.start.operation === operation,
      );
      const found = all[at];
      if (found === undefined) return Result.fail("unreadable");
      all[at] = Status[known(value)]({ start: found.start, result: value });
    } else {
      return Result.fail("unreadable");
    }
  }
  return Result.succeed(all);
};

/**
 * How a run ended: refused by the gate, its start not kept, sent with its result kept, or sent with its result not kept.
 *
 * @category models
 */
export type Ran<A> = Data.TaggedEnum<{
  /** The gate said no: nothing was sent. */
  Refused: { readonly reason: Refusal; readonly records: ReadonlyArray<Record> };
  /** The start could not be kept: nothing was sent. */
  Unsaved: { readonly records: ReadonlyArray<Record> };
  /** Sent, and its result kept. */
  Done: { readonly result: A; readonly records: ReadonlyArray<Record> };
  /** Sent, and its result not kept: the attempt stays Pending. */
  Unrecorded: { readonly result: A; readonly records: ReadonlyArray<Record> };
}>;

interface RanDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: Ran<this["A"]>;
}

export const Ran = Data.taggedEnum<RanDefinition>();

/** A gate refusal's reason, read back as one of `Refusal`; any other admission's refusal is not the gate's, and dies. */
const readRefusal = Schema.decodeUnknownSync(Refusal);

/** Keeps a record on a stream, trying a failed append once more with the same id and body. */
const keepOnce = (record: WriteStarted | WriteResult, stream: string) =>
  onceMore(keep(record, 0, stream));

/**
 * The one way a writer reaches GitHub: keep the start, then run the call with the host's layer, then keep the result.
 *
 * **Details**
 *
 * `call` answers a result value, never a failure: each writer maps its errors first. `lost` is the result kept when the call is interrupted.
 * `settle` makes the result record. `records` are the ask's records so far; each kept record joins them in order.
 *
 * @category writes
 */
export const run = <A, W, R>(options: {
  readonly asking: Asking;
  readonly operation: Target.Operation;
  readonly host: Layer.Layer<W, never, R>;
  readonly call: Effect.Effect<A, never, W>;
  readonly lost: A;
  readonly settle: (at: DateTime.Utc, result: A) => WriteResult;
  readonly records: ReadonlyArray<Record>;
}): Effect.Effect<Ran<A>, never, R | RemoteLedger> => {
  const { target } = options.asking.permit;
  const stream = Target.streamOf(target);
  const finish = (result: A) =>
    Effect.gen(function* () {
      const record = options.settle(yield* DateTime.now, result);
      return yield* Effect.as(keepOnce(record, stream), record);
    });

  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const start = new WriteStarted({
        asker: options.asking.asker,
        ask: options.asking.ask,
        at: yield* DateTime.now,
        operation: options.operation,
        target,
        request: options.asking.request,
      });
      const kept = yield* Effect.result(keepOnce(start, stream));
      if (Result.isFailure(kept)) {
        const failure = kept.failure;
        return failure._tag === "AdmissionRefused"
          ? Ran.Refused({ reason: readRefusal(failure.reason), records: options.records })
          : Ran.Unsaved({ records: options.records });
      }
      const started = [...options.records, start];
      const result = yield* restore(Effect.provide(options.call, options.host)).pipe(
        Effect.onInterrupt(() => Effect.ignore(finish(options.lost))),
      );
      return yield* finish(result).pipe(
        Effect.match({
          onSuccess: (record) => Ran.Done({ result, records: [...started, record] }),
          onFailure: () => Ran.Unrecorded({ result, records: started }),
        }),
      );
    }),
  );
};

/** A grant's repository, as a bot write names it: a grant the core just made always keeps GitHub's own number for it. */
export const repositoryOf = (given: {
  readonly repository: Target.Repository["path"];
  readonly repositoryId: Target.Repository["id"];
}): Target.Repository =>
  new Target.Repository({ host: "github.com", id: given.repositoryId, path: given.repository });
