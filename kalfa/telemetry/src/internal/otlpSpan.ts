import { Schema } from "effect";
import { Attribute, FinishedSpan } from "../FinishedSpan.ts";

class NumberLexeme {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

const decimal = /^(-?)([0-9]+)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?$/;
const integer = (input: string | NumberLexeme, minimum: bigint, maximum: bigint): bigint | undefined => {
  const parsed = decimal.exec(typeof input === "string" ? input : input.text);
  if (parsed === null) return undefined;
  const [, sign, whole, fraction = "", exponent = "0"] = parsed;
  if (typeof input === "string" && (parsed[3] !== undefined || parsed[4] !== undefined)) return undefined;
  let digits = (whole! + fraction).replace(/^0+/, "");
  if (digits.length === 0) return 0n;
  const shift = Number(exponent) - fraction.length;
  if (shift >= 0) {
    if (digits.length + shift > 20) return undefined;
    digits += "0".repeat(shift);
  } else {
    const cut = digits.length + shift;
    if (cut <= 0 || cut > 20 || /[1-9]/.test(digits.slice(cut))) return undefined;
    digits = digits.slice(0, cut);
  }
  const value = BigInt(sign + digits);
  return value >= minimum && value <= maximum ? value : undefined;
};

const time = (input: string | NumberLexeme) => integer(input, 0n, 0xffff_ffff_ffff_ffffn);
const int64 = (input: string | NumberLexeme) => integer(input, -(2n ** 63n), 2n ** 63n - 1n);
const exact = Schema.Union([Schema.String, Schema.instanceOf(NumberLexeme)]);
const Time = exact.check(Schema.makeFilter((input) => time(input) !== undefined));
const Int64 = exact.check(Schema.makeFilter((input) => int64(input) !== undefined));
const TraceId = Schema.String.check(Schema.isPattern(/^(?!0{32}$)[a-fA-F0-9]{32}$/));
const SpanId = Schema.String.check(Schema.isPattern(/^(?!0{16}$)[a-fA-F0-9]{16}$/));
const Flags = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff }));
const Double = Schema.Union([
  Schema.instanceOf(NumberLexeme),
  Schema.Literals(["NaN", "Infinity", "-Infinity"]),
  Schema.String.check(Schema.isPattern(decimal)),
]);

type KeyValue = { readonly key: string; readonly value?: AnyValue };
type AnyValue = {
  readonly stringValue?: string;
  readonly boolValue?: boolean;
  readonly intValue?: typeof Int64.Type;
  readonly doubleValue?: typeof Double.Type;
  readonly bytesValue?: string;
  readonly arrayValue?: { readonly values?: ReadonlyArray<AnyValue> };
  readonly kvlistValue?: { readonly values?: ReadonlyArray<KeyValue> };
};
const KeyValue = Schema.Struct({
  key: Schema.String,
  value: Schema.optionalKey(Schema.suspend((): Schema.Codec<AnyValue> => AnyValue)),
});
const AnyValue = Schema.Struct({
  stringValue: Schema.optionalKey(Schema.String),
  boolValue: Schema.optionalKey(Schema.Boolean),
  intValue: Schema.optionalKey(Int64),
  doubleValue: Schema.optionalKey(Double),
  bytesValue: Schema.optionalKey(Schema.String),
  arrayValue: Schema.optionalKey(
    Schema.Struct({
      values: Schema.optionalKey(Schema.Array(Schema.suspend((): Schema.Codec<AnyValue> => AnyValue))),
    }),
  ),
  kvlistValue: Schema.optionalKey(Schema.Struct({ values: Schema.optionalKey(Schema.Array(KeyValue)) })),
}).check(Schema.makeFilter((value) => Object.keys(value).length <= 1));

const Attributes = Schema.optionalKey(Schema.Array(KeyValue));
const Event = Schema.Struct({ name: Schema.String, timeUnixNano: Time, attributes: Attributes });
const Link = Schema.Struct({
  traceId: TraceId,
  spanId: SpanId,
  flags: Schema.optionalKey(Flags),
  attributes: Attributes,
});
const OtlpSpan = Schema.Struct({
  ...Link.fields,
  name: Schema.String,
  parentSpanId: Schema.optionalKey(Schema.Union([Schema.Literal(""), SpanId])),
  kind: Schema.optionalKey(Schema.Literals([0, 1, 2, 3, 4, 5])),
  startTimeUnixNano: Time,
  endTimeUnixNano: Time,
  events: Schema.optionalKey(Schema.Array(Event)),
  links: Schema.optionalKey(Schema.Array(Link)),
  status: Schema.optionalKey(Schema.Struct({ code: Schema.optionalKey(Schema.Literals([0, 1, 2])) })),
});

const keepScalar = (value: AnyValue) => {
  if (value.intValue !== undefined) {
    const exact = int64(value.intValue)!;
    const number = Number(exact);
    return BigInt(number) === exact ? number : undefined;
  }
  if (value.doubleValue !== undefined) {
    const number = Number(value.doubleValue instanceof NumberLexeme ? value.doubleValue.text : value.doubleValue);
    return Number.isFinite(number) ? number : undefined;
  }
  return value.stringValue ?? value.boolValue;
};
const isAttribute = Schema.is(Attribute);
const keepAttributes = (attributes: ReadonlyArray<KeyValue> = [], exception = false) => {
  const entries: Array<readonly [string, typeof Attribute.Type]> = [];
  for (const { key, value } of attributes) {
    if (
      value === undefined ||
      (exception && (key === "exception.type" || key === "exception.message" || key === "exception.stacktrace"))
    )
      continue;
    const kept = value.arrayValue === undefined ? keepScalar(value) : (value.arrayValue.values ?? []).map(keepScalar);
    if (isAttribute(kept)) entries.push([key, kept]);
  }
  return Object.fromEntries(entries);
};
const ref = ({ traceId, spanId, flags = 0 }: typeof Link.Type) => ({
  traceId: traceId.toLowerCase(),
  spanId: spanId.toLowerCase(),
  sampled: (flags & 1) === 1,
});
const kinds = ["internal", "internal", "server", "client", "producer", "consumer"] as const;
const decoder = new TextDecoder("utf-8", { fatal: true });
const decode = Schema.decodeUnknownSync(OtlpSpan);
const isFinished = Schema.is(FinishedSpan);

export const projectSpan = (bytes: Uint8Array): FinishedSpan | undefined => {
  const wire: unknown = JSON.parse(decoder.decode(bytes), (key, value: unknown, context?: { source: string }) => {
    if (typeof value !== "number" || context === undefined) return value;
    switch (key) {
      case "startTimeUnixNano":
      case "endTimeUnixNano":
      case "timeUnixNano":
      case "intValue":
      case "doubleValue":
        return new NumberLexeme(context.source);
      case "flags":
      case "kind":
      case "code": {
        const exact = new NumberLexeme(context.source);
        const whole = integer(exact, 0n, 0xffff_ffffn);
        return whole === undefined ? exact : Number(whole);
      }
      default:
        return value;
    }
  });
  const span = decode(wire);
  const identity = ref(span);
  const attributes = keepAttributes(span.attributes);
  const code = span.status?.code ?? 0;
  const finished: FinishedSpan = {
    ...identity,
    name: span.name,
    parent: span.parentSpanId ? { ...identity, spanId: span.parentSpanId.toLowerCase() } : null,
    kind: kinds[span.kind ?? 0],
    startTimeUnixNano: time(span.startTimeUnixNano)!,
    endTimeUnixNano: time(span.endTimeUnixNano)!,
    attributes,
    events: (span.events ?? []).map((event) => ({
      name: event.name,
      timeUnixNano: time(event.timeUnixNano)!,
      attributes: keepAttributes(event.attributes, event.name === "exception"),
    })),
    links: (span.links ?? []).map((link) => ({ ...ref(link), attributes: keepAttributes(link.attributes) })),
    outcome: {
      _tag:
        code === 2
          ? "failure"
          : code === 0 && attributes["effect.fiber.interrupted"] === true
            ? "interruption"
            : "success",
    },
  };
  return isFinished(finished) ? finished : undefined;
};
