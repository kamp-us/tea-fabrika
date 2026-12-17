/**
 * The wire of the Ledger object: each call's schema and each answer's schema, shared by `serve` and the stub. Each call is one plain record, and each answer
 * is an `Exit` written by `Schema.toCodecJson`, so what crosses an object call is JSON and a structured clone carries it whole. A failure's cause is hidden: it
 * writes `<redacted>` and reads back empty, so no storage error's text leaves the Ledger object. Each call may carry the caller's W3C `traceparent`, so the
 * Ledger object's spans are children of the stub's: the platform's own call carries no trace context.
 */
import { Schema } from "effect";

import { Entry, Placed } from "../../Entry.ts";
import { EmptyTypes, Failure, Refusal } from "../../Errors.ts";
import * as Checks from "../../internal/checks.ts";
import * as Parked from "../Parked.ts";

/** The caller's W3C trace context, as text: one that does not parse leaves the Ledger object's span a root, and is never a defect. */
const traceparent = Schema.optionalKey(Schema.String);

/** An append, as the stub sends it: `body` and `metadata` are the JSON text the checks made. */
export const AppendCall = Schema.Struct({
  stream: Schema.String,
  id: Schema.String,
  type: Schema.String,
  body: Schema.String,
  metadata: Schema.String,
  expectedRevision: Schema.optionalKey(Schema.Int),
  traceparent,
});

/** A read: the entries of `stream` after `after`, of these types when there are some. */
export const ReadCall = Schema.Struct({
  stream: Schema.String,
  after: Schema.Int,
  types: Schema.optionalKey(Schema.Array(Schema.String)),
  traceparent,
});

/** A name, as a stream's: text with no lone surrogate, never empty. */
const Named = Schema.String.check(Schema.makeFilter((value: string) => Checks.isName(value)));

/** A wait, from the reader a parked wait's wake goes to. */
export const WaitCall = Schema.Struct({
  stream: Schema.String,
  after: Schema.Int,
  reader: Named,
  traceparent,
});

/** A list of the streams that start with `prefix`. */
export const StreamsCall = Schema.Struct({ prefix: Schema.String, traceparent });

const defect = Schema.Defect();

/** What an append answers: a `Placed`, a refusal, a failure, or a defect. */
export const Appended = Schema.toCodecJson(
  Schema.Exit(Placed, Schema.Union([...Refusal.members, ...Failure.members]), defect),
);

/** What a wait answers at once: `Ready` with the head, or `Parked`, and the reader is woken once the stream grows. */
export const Waited = Schema.toCodecJson(Schema.Exit(Parked.Waited, Failure, defect));

/** One line of a read: an entry, or the end of the read as a failure or a defect. */
export const Line = Schema.toCodecJson(
  Schema.Exit(Entry, Schema.Union([EmptyTypes, ...Failure.members]), defect),
);

/** One line of a list: a stream's name, or the end of the list as a failure or a defect. */
export const Name = Schema.toCodecJson(Schema.Exit(Schema.NonEmptyString, Failure, defect));
