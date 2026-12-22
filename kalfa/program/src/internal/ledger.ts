/**
 * One Ledger stream as the engine's fenced text journal, and the guard that runs each store call on it.
 *
 * **Details**
 *
 * The engine keeps a log of records under a key. On the Ledger the log is the one stream; each record is one entry, appended with the revision the
 * journal last read as its expected revision, under an id built from the record's own key. The engine keeps a checkpoint inside the log's own
 * append, and reads a separate checkpoint stream only for a log an engine before 0.40.0 wrote. That stream is never written here, so it reads
 * empty with no Ledger call, and a write to it is a defect: an engine that goes back to a checkpoint stream is loud at once. A Ledger failure is
 * answered as the engine's I/O refusal and kept beside it, so the guard ends the life with that very failure; a conflict is answered as the
 * engine's conflict, so the engine reads the stream again on its next call, and the guard makes that call, up to the bound. A record that is too
 * big only with the checkpoint beside it is kept without it: the engine then finds no checkpoint, reads the log whole, and tries again at the
 * next record. Any other refusal rejects the call with itself, which ends the life.
 */
import { StoreConflictError } from "@demlik/tea";
import type {
  FencedJournal,
  JournalConflict,
  JournalRead,
  JournalRefusal,
} from "@demlik/tea/persistence";
import {
  child,
  EntryId,
  EntryName,
  type Failure,
  type Placed,
  type Refusal,
  RemoteLedger,
  Revision,
  RevisionConflict,
} from "@kalfa/ledger";
import { Cause, type Context, Effect, Exit, Result, Schema, Stream } from "effect";
import { Base64Url } from "effect/encoding";

import type { Opened } from "../Journal.ts";
import { type Guard, openOn } from "./journal.ts";

/** The Ledger stream that holds the journal of the process named `name`: the kind first, then the name whole. */
const streamOf = (name: string): string => `journal/${name}`;

/** What runs one Ledger call from the journal's Promise world: with the context the place was opened in, so its spans reach the app's tracer. */
type Runner = <A, E>(effect: Effect.Effect<A, E, RemoteLedger>) => Promise<Exit.Exit<A, E>>;

/** A runner over the context an open captured, with the ledger the layer was built on. */
const runnerOf =
  (context: Context.Context<never>, ledger: RemoteLedger["Service"]): Runner =>
  (effect) =>
    Effect.runPromiseExitWith(context)(Effect.provideService(effect, RemoteLedger, ledger));

/** The Ledger failures the adapter answered as I/O refusals, keyed by the refusal it gave the engine. */
type Failures = WeakMap<object, Failure>;

const encoder = new TextEncoder();

/** A record's own key as an id part: base64url of its UTF-8 bytes. */
const encoded = (key: string): EntryId => EntryId.make(Base64Url.encode(encoder.encode(key)));

/** A frame as the journal reads it: its record's tag, and the key each kind of record carries. */
const Frame = Schema.Struct({
  record: Schema.Union([
    Schema.Struct({ _tag: Schema.Literal("birth") }),
    Schema.Struct({ _tag: Schema.Literal("message"), id: Schema.String }),
    Schema.Struct({ _tag: Schema.Literals(["applied", "receipt"]), sourceId: Schema.String }),
    Schema.Struct({ _tag: Schema.Literal("confirmed"), event: Schema.Struct({ id: Schema.Int }) }),
    Schema.Struct({ _tag: Schema.Literal("opened"), count: Schema.Int }),
  ]),
});

type Record = (typeof Frame.Type)["record"];

const decodeFrame = Schema.decodeUnknownSync(Frame);

const decodeText = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const Checkpointed = Schema.StructWithRest(Schema.Struct({ anchor: Schema.Json }), [
  Schema.Record(Schema.String, Schema.Json),
]);

/** The frame without the checkpoint beside its record, when it carries one. */
const withoutCheckpoint = (body: Schema.Json): Schema.Json | undefined => {
  if (!Schema.is(Checkpointed)(body)) return undefined;
  const frame: typeof Checkpointed.Type = body;
  const { anchor: _anchor, checkpointAt: _at, ...rest } = frame;

  return { ...rest, snapshot: null };
};

const isTooBig = (cause: Cause.Cause<Refusal | Failure>): boolean => {
  const error = Cause.findError(cause);

  return Result.isSuccess(error) && error.success._tag === "TooBig";
};

const BIRTH = EntryId.make("birth");

/** A record's entry id: a fixed name for its kind and the record's own key, never the process's name. An open's key is its count (1864). */
const idOf = (record: Record): EntryId => {
  switch (record._tag) {
    case "birth":
      return BIRTH;
    case "message":
      return child(EntryName.make("message"), encoded(record.id));
    case "applied":
    case "receipt":
      return child(EntryName.make(record._tag), encoded(record.sourceId));
    case "confirmed":
      return child(EntryName.make("confirmed"), EntryId.make(String(record.event.id)));
    case "opened":
      return child(EntryName.make("opened"), EntryId.make(String(record.count)));
  }
};

/** A publication comes from the entry the journal would have written for this record. */
export function framed(entry: {
  readonly body: Schema.Json;
  readonly type: string;
  readonly id: EntryId;
}) {
  const { record } = decodeFrame(entry.body);
  return record._tag === entry.type && idOf(record) === entry.id;
}

/** A call that died, or was cut, rejects with what it died of. */
const thrown = (cause: Cause.Cause<unknown>): never => {
  throw Cause.squash(cause);
};

/** A Ledger failure as the engine's I/O refusal, kept beside it. */
const refused = (
  failures: Failures,
  failure: Failure,
  operation: "read" | "append",
): JournalRefusal & { readonly _tag: "journal_io" } => {
  const refusal = {
    _tag: "journal_io",
    operation,
    message: `the Ledger answered ${failure._tag}`,
    uncertain: operation === "append" && failure._tag !== "BadRow",
  } as const;

  failures.set(refusal, failure);

  return refusal;
};

/** A typed answer of the Ledger as one of the classes the adapter tells apart. */
const isFailure = (error: Refusal | Failure): error is Failure =>
  error._tag === "Unreachable" || error._tag === "StorageFailed" || error._tag === "BadRow";

/**
 * One Ledger stream as the engine's fenced text journal, for a log kept under the key `stream`. A read is a Ledger read of the stream; a write is
 * one record, one entry, appended with the expected revision the engine names.
 */
const textOn = (stream: string, run: Runner, failures: Failures): FencedJournal => {
  const log = JSON.stringify([stream, "log"]);
  const checkpoint = JSON.stringify([stream, "checkpoint"]);

  const read = async (key: string, after: number): Promise<JournalRead | JournalRefusal> => {
    if (key === checkpoint) {
      return { _tag: "read", head: 0, entries: [] };
    }

    if (key !== log) {
      throw new Error(`the journal on ${stream} read a stream it does not keep`);
    }

    const exit = await run(
      Effect.flatMap(RemoteLedger, (ledger) =>
        Stream.runCollect(ledger.read(stream, Revision.make(after))),
      ),
    );

    if (Exit.isSuccess(exit)) {
      const entries = exit.value.map((entry) => ({
        seq: entry.revision,
        record: JSON.stringify(entry.body),
      }));

      return { _tag: "read", head: entries.at(-1)?.seq ?? after, entries };
    }

    const error = Cause.findError(exit.cause);

    // A read that names no types cannot fail with `EmptyTypes`, so a typed error here is a failure.
    return Result.isSuccess(error) && error.success._tag !== "EmptyTypes"
      ? refused(failures, error.success, "read")
      : thrown(exit.cause);
  };

  const appendFenced: FencedJournal["appendFenced"] = async (key, records, expected) => {
    const [bytes, ...more] = records;

    if (key !== log || more.length > 0) {
      throw new Error(
        `the journal on ${stream} wrote ${key === log ? "more than one record at once" : "a checkpoint"}`,
      );
    }

    const body = decodeText(bytes);
    const record = decodeFrame(body).record;
    const write = (kept: Schema.Json) =>
      run(
        Effect.flatMap(RemoteLedger, (ledger) =>
          ledger.append(
            stream,
            idOf(record),
            { type: record._tag, body: kept },
            { expectedRevision: Revision.make(expected) },
          ),
        ),
      );
    const exit = await write(body);

    // The Ledger counts an entry before it writes any of it, so `TooBig` proves nothing was kept.
    const bare = Exit.isFailure(exit) && isTooBig(exit.cause) ? withoutCheckpoint(body) : undefined;

    if (bare !== undefined) {
      const again = await write(bare);

      return Exit.isSuccess(again)
        ? placed(again.value, JSON.stringify(bare), expected)
        : answered(again.cause, expected, record);
    }

    return Exit.isSuccess(exit)
      ? placed(exit.value, bytes, expected)
      : answered(exit.cause, expected, record);
  };

  /** A kept entry: where the engine expected it, or a resend whose first answer sits elsewhere, which the engine settles by reading again. */
  const placed = (at: Placed, bytes: string, expected: number) =>
    at.revision === expected + 1
      ? {
          _tag: "appended" as const,
          head: at.revision,
          entries: [{ seq: at.revision, record: bytes }],
        }
      : ({ _tag: "journal_conflict", expected, head: at.revision } satisfies JournalConflict);

  /**
   * A refused or failed append: a conflict the engine reads again for, a failure the guard ends the life with, a refusal that ends it as itself.
   * An open whose id is held with another body is a conflict too: another place took that count, so the open reads again and counts again.
   */
  const answered = (
    cause: Cause.Cause<Refusal | Failure>,
    expected: number,
    record: Record,
  ): JournalConflict | JournalRefusal => {
    const error = Cause.findError(cause);

    if (Result.isFailure(error)) {
      return thrown(cause);
    }

    if (error.success._tag === "RevisionConflict") {
      return { _tag: "journal_conflict", expected, head: error.success.actual };
    }

    if (error.success._tag === "IdReused" && record._tag === "opened") {
      return { _tag: "journal_conflict", expected, head: expected + 1 };
    }

    if (isFailure(error.success)) {
      return refused(failures, error.success, "append");
    }

    throw error.success;
  };

  return {
    fenced: true,
    read,
    append: () =>
      Promise.reject(new Error(`the journal on ${stream} writes only with an expected revision`)),
    appendFenced,
    close: () => Promise.resolve(),
  };
};

/**
 * The guard of a place on the Ledger. It runs one store call. A failure the adapter kept ends the call with what `unavailable` makes of it, never
 * tried again; a conflict calls again, since the engine reads the stream before it decides again, until `conflicts` came in a row, which ends the
 * call with `unavailable` of the last one. Anything else is thrown as it came.
 */
const guardOf =
  (
    conflicts: number,
    failures: Failures,
    unavailable: (reason: Failure | RevisionConflict) => Error,
  ): Guard =>
  async (call) => {
    let seen = 0;

    for (;;) {
      try {
        return await call();
      } catch (error) {
        const kept =
          error instanceof Error && typeof error.cause === "object" && error.cause !== null
            ? failures.get(error.cause)
            : undefined;

        if (kept !== undefined) {
          throw unavailable(kept);
        }

        if (!(error instanceof StoreConflictError)) {
          throw error;
        }

        seen += 1;

        if (seen >= conflicts) {
          throw unavailable(
            new RevisionConflict({
              expected: Revision.make(error.expectedVersion),
              actual: Revision.make(error.actualVersion),
            }),
          );
        }
      }
    }
  };

/**
 * Opens the journal under `key` on the Ledger, the stream `journal/<key>`, with the context of the call that opens it, so its calls' spans reach
 * the app's tracer. With no `id` the open is new; with the id of an open the log holds, it is that open again and nothing is appended. A Ledger
 * failure, or `conflicts` conflicts in a row, is `unavailable` of it. `JournalLedger.layer` and the Cloudflare runner open with this one call.
 */
export const openLedgerJournal = (
  ledger: RemoteLedger["Service"],
  key: string,
  id: string | undefined,
  conflicts: number,
  unavailable: (reason: Failure | RevisionConflict) => Error,
): Effect.Effect<Opened> =>
  Effect.gen(function* () {
    const stream = streamOf(key);
    const failures: Failures = new WeakMap();
    const run = runnerOf(yield* Effect.context(), ledger);

    return yield* openOn(
      textOn(stream, run, failures),
      stream,
      key,
      guardOf(conflicts, failures, unavailable),
      id,
    );
  });
