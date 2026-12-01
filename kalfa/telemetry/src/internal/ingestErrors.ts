import { Schema } from "effect";

export class Malformed extends Schema.TaggedError<Malformed, { readonly brand: unique symbol }>()("Malformed", {
  reason: Schema.Literals(["utf8", "json", "otlp"]),
  at: Schema.Int,
}) {}

export class TelemetryUnavailable extends Schema.TaggedError<TelemetryUnavailable, { readonly brand: unique symbol }>()(
  "TelemetryUnavailable",
  {
    reason: Schema.Defect(),
  },
) {
  override readonly cause = this.reason;
}
