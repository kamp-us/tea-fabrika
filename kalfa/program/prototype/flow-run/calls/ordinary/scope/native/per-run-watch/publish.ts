// One explicitly registered declaration module per program. No handler imports.
// This publisher handles the single known review protocol in this experiment.
import { Context, Duration, Predicate, Schema } from "effect";

import { ReviewWatch } from "./ReviewWatch.ts";

type Fields = Readonly<Record<string, Schema.Top>>;
type Declaration = {
  name: string;
  args: Fields;
  inputs: Fields;
  events: Fields;
  outputs: Fields;
};

function isDeclaration(value: unknown): value is Declaration {
  return (
    Predicate.hasProperty(value, "Start") &&
    Context.isKey(value.Start) &&
    Predicate.hasProperty(value, "name") &&
    typeof value.name === "string" &&
    ["args", "inputs", "events", "outputs"].every((k) => Predicate.hasProperty(value, k))
  );
}

function fields(map: Fields) {
  return Object.fromEntries(
    Object.entries(map).map(([key, schema]) => [key, Schema.toJsonSchemaDocument(schema)]),
  );
}

export function duration(d: Duration.Duration) {
  if (!Duration.isFinite(d) || !Duration.isPositive(d))
    throw Error("Expected a positive finite duration");
  const [seconds, nanos] = Duration.toHrTime(d);
  if (!Number.isSafeInteger(seconds)) throw Error("Duration exceeds the portable range");
  return { seconds, nanos };
}

function only(map: Fields) {
  const keys = Object.keys(map);
  if (keys.length !== 1 || !keys[0]) throw Error("Expected one operation");
  return keys[0];
}

export function describeOperation(op: typeof ReviewWatch) {
  return {
    protocol: op.id,
    input: only(op.inputs),
    event: only(op.events),
    continuing: op.continuing,
  };
}

function durationField(field: Schema.Top) {
  return Schema.is(Schema.Struct({ id: Schema.Literal("effect/schema/Duration") }))(
    Schema.resolveAnnotations(field)?.representation,
  );
}

// A link must name the exact local argument, never another program's same-named field.
export function describeAge(args: Fields, source: unknown) {
  if (Duration.isDuration(source)) return duration(source);
  if (!Schema.isSchema(source)) throw Error("Expected a fixed Duration or an argument");
  const name = Schema.resolveAnnotationsKey(source)?.argument;
  if (
    typeof name !== "string" ||
    !Object.hasOwn(args, name) ||
    args[name] !== source ||
    !durationField(source)
  )
    throw Error("Expected this program's own Duration argument");
  return { argument: name };
}

function describeRole(tag: Context.Key<unknown, unknown>, args: Fields) {
  if (
    !("operation" in tag) ||
    tag.operation !== ReviewWatch ||
    !("role" in tag) ||
    typeof tag.role !== "string" ||
    !tag.role ||
    !("maxAge" in tag)
  ) {
    throw Error("An exported service has no known public contract");
  }
  return {
    role: tag.role,
    ...describeOperation(ReviewWatch),
    maxAge: describeAge(args, tag.maxAge),
  };
}

export function publish(entry: Record<string, unknown>) {
  const values = Object.values(entry);
  const programs = values.filter(isDeclaration);
  const program = programs[0];
  if (programs.length !== 1 || !program) throw Error("Expected one program per declaration entry");
  const watches = values.filter(Context.isKey).map((tag) => describeRole(tag, program.args));
  if (new Set(watches.map((w) => w.role)).size !== watches.length)
    throw Error("Duplicate role in declaration");
  return {
    program: program.name,
    args: Object.fromEntries(
      Object.entries(program.args).map(([name, field]) => [
        name,
        durationField(field) ? { type: "Duration" } : Schema.toJsonSchemaDocument(field),
      ]),
    ),
    inputs: fields(program.inputs),
    events: fields(program.events),
    outputs: fields(program.outputs),
    watches,
  };
}
