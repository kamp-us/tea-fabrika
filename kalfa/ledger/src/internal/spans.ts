/**
 * The names of what the Ledger's spans hold, and the one place that sets what an append's checks have read.
 *
 * **Details**
 *
 * The messaging names are OpenTelemetry's, written as text since the package imports no telemetry; the `kalfa.ledger.*` ones follow decision 0063's form. An
 * attribute is set only once the check for its value has passed, so a refused stream name or id never reaches a span, and a body, metadata or slot never does.
 * Every provider names its spans with these.
 */
import { Cause, Effect, Option, Predicate } from "effect";

import type { Seen } from "./checks.ts";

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
  admission: "kalfa.ledger.admission",
  revision: "kalfa.ledger.revision",
  position: "kalfa.ledger.position",
  after: "kalfa.ledger.after",
  types: "kalfa.ledger.types",
  prefix: "kalfa.ledger.prefix",
  streamCount: "kalfa.ledger.stream_count",
  reader: "kalfa.ledger.reader",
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

/** What a transaction's span holds from its first moment. No operation type: none of the messaging ones fits a transaction, which reads and appends at once. */
export const transactionStart = {
  [Attribute.system]: "kalfa.ledger",
  [Attribute.operationName]: "transaction",
} as const;

/**
 * What a wait's span holds from its first moment (`kalfa.ledger.after` follows with the revision asked for). No operation type: a wait answers a revision and
 * no message, so `receive` does not fit it.
 */
export const waitStart = {
  [Attribute.system]: "kalfa.ledger",
  [Attribute.operationName]: "wait",
} as const;

/** What a list of streams' span holds from its first moment. No operation type: a list of names is no messaging operation. */
export const streamsStart = {
  [Attribute.system]: "kalfa.ledger",
  [Attribute.operationName]: "streams",
} as const;

/**
 * What a wake's span holds from its first moment: the Ledger object handing a reader the hint that its stream grew. No operation type: a wake carries no
 * message of the log.
 */
export const wakeStart = {
  [Attribute.system]: "kalfa.ledger",
  [Attribute.operationName]: "wake",
} as const;

/**
 * What a push's span holds from its first moment: the Ledger object sending the entries a follow is behind on to its connection, one delivery per span
 * (OpenTelemetry's messaging conventions give each delivery its own span).
 */
export const pushStart = {
  [Attribute.system]: "kalfa.ledger",
  [Attribute.operationName]: "push",
  [Attribute.operationType]: "send",
} as const;

/** The `error.type` of a call that died, since a defect has no `_tag` of its own: OpenTelemetry's value for an error with no name. */
export const otherError = "_OTHER";

/** What a failed call's span says: the error's tag, or `_OTHER` for a defect or an error with no tag. An interrupt alone says nothing. */
export const errorTypeOf = (cause: Cause.Cause<unknown>): Option.Option<string> => {
  if (Cause.hasInterruptsOnly(cause)) {
    return Option.none();
  }

  const error = Cause.findErrorOption(cause);

  return Option.isSome(error) && Predicate.hasProperty(error.value, "_tag")
    ? Option.some(String(error.value._tag))
    : Option.some(otherError);
};

/** Marks the current span with what `cause` says, when it says something. */
export const markFailed = <E>(cause: Cause.Cause<E>): Effect.Effect<void> =>
  Option.match(errorTypeOf(cause), {
    onNone: () => Effect.void,
    onSome: (type) => Effect.annotateCurrentSpan(Attribute.errorType, type),
  });

/**
 * Sets the attributes of the parts a check read and found right: the stream, the id, the type and the expected revision, each only when it is there. It
 * takes what the check read, never the caller's own entry, so a getter on the entry is read once, by the check.
 */
export const annotateChecked = (seen: Seen): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (seen.stream !== undefined) {
      yield* Effect.annotateCurrentSpan(Attribute.destination, seen.stream);
    }

    if (seen.id !== undefined) {
      yield* Effect.annotateCurrentSpan(Attribute.messageId, seen.id);
    }

    if (seen.type !== undefined) {
      yield* Effect.annotateCurrentSpan(Attribute.type, seen.type);
    }

    if (seen.expected !== undefined) {
      yield* Effect.annotateCurrentSpan(Attribute.expectedRevision, seen.expected);
    }
  });
