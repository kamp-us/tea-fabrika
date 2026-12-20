// Reads only data. The declaration and handler modules are absent from this file.
import { Duration, Schema } from "effect";

const Time = Schema.Struct({
  seconds: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  nanos: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999_999_999 })),
});
const Source = Schema.Union([Time, Schema.Struct({ argument: Schema.NonEmptyString })]);
const operation = {
  protocol: Schema.NonEmptyString,
  input: Schema.NonEmptyString,
  event: Schema.NonEmptyString,
  continuing: Schema.Boolean,
};
const Declaration = Schema.Struct({
  program: Schema.NonEmptyString,
  args: Schema.Record(Schema.String, Schema.Unknown),
  inputs: Schema.Record(Schema.String, Schema.Unknown),
  events: Schema.Record(Schema.String, Schema.Unknown),
  outputs: Schema.Record(Schema.String, Schema.Unknown),
  watches: Schema.Array(
    Schema.Struct({ ...operation, role: Schema.NonEmptyString, maxAge: Source }),
  ),
});
const Selections = Schema.Record(
  Schema.String,
  Schema.Struct({
    ...operation,
    id: Schema.NonEmptyString,
    minRefreshInterval: Time,
  }),
);

function readTime(t: typeof Time.Type) {
  const ns = BigInt(t.seconds) * 1_000_000_000n + BigInt(t.nanos);
  if (ns === 0n) throw Error("A duration must be positive");
  return Duration.nanos(ns);
}

export function preflight(
  document: unknown,
  selected: unknown,
  args: Readonly<Record<string, unknown>> = {},
) {
  const program = Schema.decodeUnknownSync(Declaration, { onExcessProperty: "error" })(document);
  const bindings = Schema.decodeUnknownSync(Selections)(selected);
  const seen = new Set<string>();
  return program.watches.map((watch) => {
    const { role } = watch;
    if (seen.has(role)) throw Error(`Duplicate role ${role}`);
    seen.add(role);
    const live = Object.hasOwn(bindings, role) ? bindings[role] : undefined;
    if (!live) throw Error(`Missing listener for ${role}`);
    if (
      watch.protocol !== live.protocol ||
      watch.input !== live.input ||
      watch.event !== live.event ||
      watch.continuing !== live.continuing
    )
      throw Error(`Incompatible listener for ${role}`);
    const source = watch.maxAge;
    let maxAge: Duration.Duration;
    if ("argument" in source) {
      const key = source.argument;
      if (
        !Object.hasOwn(program.args, key) ||
        !Schema.is(Schema.Struct({ type: Schema.Literal("Duration") }))(program.args[key])
      )
        throw Error("Undeclared Duration argument: " + key);
      const value = Object.hasOwn(args, key) ? args[key] : undefined;
      if (!Duration.isDuration(value) || !Duration.isFinite(value) || !Duration.isPositive(value))
        throw Error("Expected a positive Duration for " + key);
      maxAge = value;
    } else {
      maxAge = readTime(source);
    }
    const minimum = readTime(live.minRefreshInterval);
    if (Duration.isLessThan(maxAge, minimum))
      throw Error(
        `${program.program} needs ${Duration.format(maxAge)}, ${live.id} minimum is ${Duration.format(minimum)}`,
      );
    return {
      role,
      program: program.program,
      listenerId: live.id,
      argument: "argument" in source ? source.argument : undefined,
      maxAge,
      protocol: watch.protocol,
      input: watch.input,
      event: watch.event,
      continuing: watch.continuing,
    };
  });
}
