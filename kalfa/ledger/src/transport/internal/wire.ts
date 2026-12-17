/**
 * The wire of the remote ledger over a connection: what the command's half sends and what the app's half answers, each one value in one Transport frame.
 *
 * **Details**
 *
 * The first value on a connection is `Open`, naming the log the connection reads and appends to. Each call after it carries a `ref` its sender made, and every
 * answer names the `ref` of its call, so calls run at the same time and answers come back in any order; a `Wake`, which names a stream and no `ref`, is the
 * one answer that is no call's. A read gives `Line`s then `Ended`, a list `Name`s then
 * `Ended`, and a follow `Line`s that never end, and `Ended` only when it fails; a `Follow` sent again under its `ref` asks again from its `after`. `Interrupt` stops a call. Ids, revisions and types cross as plain values, unbranded: the far Ledger checks them again. A failure's cause is hidden:
 * it writes `<redacted>` and reads back empty, so no storage error's text leaves the app.
 */
import { Schema } from "effect";

import { Entry, NewEntry, Placed, Revision } from "../../Entry.ts";
import { EmptyTypes, Failure, Refusal } from "../../Errors.ts";

/**
 * Which log a connection reads and appends to: the app's own, or the span log (decision 1882).
 *
 * @category models
 */
export const Log = Schema.Literals(["app", "spans"]);

export type Log = typeof Log.Type;

/** The number a call's sender gives it, unique on its connection. */
const Ref = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** The first value on a connection: the log it names, for its whole life. */
const Open = Schema.TaggedStruct("Open", { log: Log });

const Append = Schema.TaggedStruct("Append", {
  ref: Ref,
  stream: Schema.String,
  id: Schema.String,
  entry: NewEntry,
  expectedRevision: Schema.optionalKey(Schema.Int),
});

const Read = Schema.TaggedStruct("Read", {
  ref: Ref,
  stream: Schema.String,
  after: Schema.Int,
  types: Schema.optionalKey(Schema.Array(Schema.String)),
});

const Wait = Schema.TaggedStruct("Wait", { ref: Ref, stream: Schema.String, after: Schema.Int });

const Streams = Schema.TaggedStruct("Streams", { ref: Ref, prefix: Schema.String });

/** Every entry of the stream past `after`, then each new one, answered by `Line`s that never end, and by `Ended` only when it fails. */
const Follow = Schema.TaggedStruct("Follow", {
  ref: Ref,
  stream: Schema.String,
  after: Schema.Int,
});

/** Stops the call of this `ref`. A `ref` that runs no call is ignored. */
const Interrupt = Schema.TaggedStruct("Interrupt", { ref: Ref });

/** One of the five calls. */
const Call = Schema.Union([Append, Read, Wait, Streams, Follow]);

export type Call = typeof Call.Type;

/** Everything the command's half sends. */
export const Sent = Schema.Union([Open, Append, Read, Wait, Streams, Follow, Interrupt]);

export type Sent = typeof Sent.Type;

/** A value that names a `ref`, whatever else it holds: how a value that is no call, or no answer, is still tied to its call. */
export const Refd = Schema.Struct({ ref: Ref, _tag: Schema.optionalKey(Schema.String) });

const defect = Schema.Defect();

const Appended = Schema.TaggedStruct("Appended", {
  ref: Ref,
  exit: Schema.Exit(Placed, Schema.Union([...Refusal.members, ...Failure.members]), defect),
});

const Waited = Schema.TaggedStruct("Waited", {
  ref: Ref,
  exit: Schema.Exit(Revision, Failure, defect),
});

const Line = Schema.TaggedStruct("Line", { ref: Ref, entry: Entry });

const Name = Schema.TaggedStruct("Name", { ref: Ref, name: Schema.NonEmptyString });

/** The end of a read or a list: nothing more, or the failure or defect it ended with. */
const Ended = Schema.TaggedStruct("Ended", {
  ref: Ref,
  exit: Schema.Exit(Schema.Void, Schema.Union([EmptyTypes, ...Failure.members]), defect),
});

/**
 * A wake: the stream grew past a wait the connection's reader parked. A hint, with no `ref`: the command's half asks again for each wait it holds on that
 * stream, and the answer is always the far Ledger's own.
 */
const Wake = Schema.TaggedStruct("Wake", { stream: Schema.NonEmptyString, revision: Revision });

/** Everything the app's half answers. */
export const Answer = Schema.Union([Appended, Waited, Line, Name, Ended, Wake]);

export type Answer = typeof Answer.Type;
