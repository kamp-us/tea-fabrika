import { Schema } from "effect";

export const Scalar = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]);
export const Attribute = Schema.Union([
  Scalar,
  Schema.Array(Schema.String),
  Schema.Array(Schema.Finite),
  Schema.Array(Schema.Boolean),
]);
const Attributes = Schema.Record(Schema.String, Attribute);

const SpanRef = Schema.Struct({
  traceId: Schema.String,
  spanId: Schema.String,
  sampled: Schema.Boolean,
});
const Link = Schema.Struct({ ...SpanRef.fields, attributes: Attributes });
const Event = Schema.Struct({
  name: Schema.String,
  timeUnixNano: Schema.BigInt,
  attributes: Attributes,
});
export const FailureDetail = Schema.Struct({
  reason: Schema.NonEmptyString,
  explanation: Schema.optionalKey(Schema.NonEmptyString),
  retryable: Schema.optionalKey(Schema.Boolean),
});
const Outcome = Schema.TaggedUnion({
  success: {},
  failure: { detail: Schema.optionalKey(FailureDetail) },
  interruption: {},
});

export const FinishedSpan = Schema.Struct({
  ...SpanRef.fields,
  name: Schema.String,
  parent: Schema.NullOr(SpanRef),
  kind: Schema.Literals(["internal", "server", "client", "producer", "consumer"]),
  startTimeUnixNano: Schema.BigInt,
  endTimeUnixNano: Schema.BigInt,
  attributes: Attributes,
  links: Schema.Array(Link),
  events: Schema.Array(Event),
  outcome: Outcome,
});

export type FinishedSpan = typeof FinishedSpan.Type;
