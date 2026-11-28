/**
 * The names of what the Ledger's spans hold, and the one place that sets what an append's checks have read.
 *
 * **Details**
 *
 * The messaging names are OpenTelemetry's, written as text since the package imports no telemetry; the `kalfa.ledger.*` ones follow decision 0063's form. An
 * attribute is set only once the check for its value has passed, so a refused stream name or id never reaches a span, and a body, metadata or slot never does.
 * Every provider names its spans with these.
 */
import { Effect } from "effect";
import type { NewEntry } from "../Entry.ts";
import type { EntryId } from "../EntryId.ts";
import type { AppendOptions } from "../Ledger.ts";

/** The attribute names, and the values the messaging ones have. */
export const Attribute = {
  system: "messaging.system.name",
  operationName: "messaging.operation.name",
  operationType: "messaging.operation.type",
  destination: "messaging.destination.name",
  messageId: "messaging.message.id",
  batchCount: "messaging.batch.message_count",
  errorType: "error.type",
  type: "kalfa.ledger.type",
  expectedRevision: "kalfa.ledger.expected_revision",
  actualRevision: "kalfa.ledger.actual_revision",
  bytes: "kalfa.ledger.bytes",
  limit: "kalfa.ledger.limit",
  answer: "kalfa.ledger.answer",
  revision: "kalfa.ledger.revision",
  position: "kalfa.ledger.position",
  after: "kalfa.ledger.after",
  types: "kalfa.ledger.types",
} as const;

/** What an append's span holds from its first moment. */
export const appendStart = {
  [Attribute.system]: "kalfa.ledger",
  [Attribute.operationName]: "append",
  [Attribute.operationType]: "send",
} as const;

/** What a read's span holds from its first moment (`kalfa.ledger.after` follows with the revision asked for). */
export const readStart = {
  [Attribute.system]: "kalfa.ledger",
  [Attribute.operationName]: "read",
  [Attribute.operationType]: "receive",
} as const;

/** What an append was sent, for a span to read the parts that passed. */
export interface Sent {
  readonly stream: string;
  readonly id: EntryId;
  readonly entry: NewEntry;
  readonly options: AppendOptions | undefined;
}

/**
 * Sets the attributes of the parts that passed their check: the first `reached` of the seven parts, in the order the checks run (stream, id, entry, type,
 * body, metadata, expected revision). The entry is read for its type only once the type has passed, and the options for the expected revision once it has.
 */
export const annotateChecked = (reached: number, sent: Sent): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (reached >= 1) {
      yield* Effect.annotateCurrentSpan(Attribute.destination, sent.stream);
    }

    if (reached >= 2) {
      yield* Effect.annotateCurrentSpan(Attribute.messageId, sent.id);
    }

    if (reached >= 4) {
      yield* Effect.annotateCurrentSpan(Attribute.type, sent.entry.type);
    }

    const expected = reached >= 7 ? sent.options?.expectedRevision : undefined;

    if (expected !== undefined) {
      yield* Effect.annotateCurrentSpan(Attribute.expectedRevision, expected);
    }
  });
