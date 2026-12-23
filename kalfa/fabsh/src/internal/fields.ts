import { Duration, Option, Predicate, Result, Schema, SchemaAST } from "effect";

import { Value } from "../Syntax.ts";
import { fault } from "./location.ts";
import { once } from "./programs.ts";

export type Field = Schema.Codec<unknown, unknown>;

const Name = Schema.Struct({ name: Schema.NonEmptyString });
const Selection = Schema.Struct({
  ...Name.fields,
  version: Schema.NonEmptyString,
  source: Schema.optionalKey(
    Schema.Struct({ room: Schema.NonEmptyString, registration: Schema.NonEmptyString }),
  ),
});
const StepData = Schema.Struct({
  program: Selection,
  args: Schema.Record(Schema.String, Schema.Unknown),
  bindings: Schema.Array(
    Schema.Struct({ role: Schema.NonEmptyString, actor: Schema.NonEmptyString }),
  ),
});

const Actor = Schema.Struct({
  ...Name.fields,
  to: Schema.optionalKey(
    Schema.Struct({
      name: Schema.NonEmptyString,
      id: Schema.NonEmptyString,
      computer: Schema.NonEmptyString,
      room: Schema.NonEmptyString,
    }),
  ),
});
/** An actor named with @ in a line. A host that looked the name up adds the process it meant. */
export const ActorName = Schema.declare(Schema.is(Actor), { identifier: "ActorName" });
/** The name and version of the visible program selected for an argument. */
export const ProgramSelection = Schema.declare(Schema.is(Selection), {
  identifier: "ProgramSelection",
});
export type ProgramSelection = typeof ProgramSelection.Type;
const readStep = Schema.decodeUnknownOption(StepData, { onExcessProperty: "error" });
/** One checked unnamed start and its local actor bindings. */
export const Step = Schema.declare(
  (value): value is typeof StepData.Type => Option.isSome(readStep(value)),
  { identifier: "Step" },
);
export type Step = typeof Step.Type;

type Shape = "actor" | "program" | "step" | "duration" | "number" | "text";

export const shapesOf = (field: Field) => shapes(SchemaAST.toType(field.ast));
const shapes = once((type: SchemaAST.AST): ReadonlySet<Shape> => {
  const shapes = new Set<Shape>();
  const pending = [type];
  const seen = new Set<SchemaAST.AST>();
  while (pending.length > 0) {
    const ast = pending.pop();
    if (ast === undefined || seen.has(ast)) continue;
    seen.add(ast);
    if (SchemaAST.isUnion(ast)) {
      for (const member of ast.types) pending.push(member);
    } else if (SchemaAST.isSuspend(ast)) {
      pending.push(SchemaAST.toType(ast.thunk()));
    } else if (SchemaAST.isDeclaration(ast)) {
      if (ast.run === DurationSchema) shapes.add("duration");
      else if (ast.run === Step.ast.run) shapes.add("step");
      else if (ast.run === ActorName.ast.run) shapes.add("actor");
      else if (ast.run === ProgramSelection.ast.run) shapes.add("program");
    } else if (
      SchemaAST.isNumber(ast) ||
      (SchemaAST.isLiteral(ast) && typeof ast.literal === "number")
    ) {
      shapes.add("number");
    } else if (
      SchemaAST.isString(ast) ||
      SchemaAST.isTemplateLiteral(ast) ||
      (SchemaAST.isLiteral(ast) && typeof ast.literal === "string")
    ) {
      shapes.add("text");
    }
  }
  return shapes;
});

const DurationSchema = Schema.Duration.ast.run;
const durationWord = /^(\d+)(sec|min)$/u;
const numberWord = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;

const duration = (text: string) => {
  const match = durationWord.exec(text);
  if (match?.[1] === undefined) return undefined;
  const millis = Number(match[1]) * (match[2] === "min" ? 60_000 : 1_000);
  if (!Number.isFinite(millis)) return undefined;
  if (Number.isSafeInteger(millis)) return Duration.millis(millis);
  const nanos = BigInt(match[1]) * (match[2] === "min" ? 60_000_000_000n : 1_000_000_000n);
  return Duration.nanos(nanos);
};

/** A value as a person writes it in a line: `30sec`, `5min`, a number or a text. */
export function valueText(value: unknown): string {
  if (Duration.isDuration(value)) {
    const seconds = Duration.toMillis(value) / 1000;
    if (!Number.isInteger(seconds)) return Duration.format(value);
    return seconds > 0 && seconds % 60 === 0 ? seconds / 60 + "min" : seconds + "sec";
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

const words: Record<Shape, string> = {
  actor: "Actor",
  program: "Program",
  step: "Step",
  duration: "Duration",
  number: "Number",
  text: "Text",
};
/** What a person writes for this argument, in a word, or none when no line can hold it. */
export const typeText = (field: Field): string | undefined =>
  [...shapesOf(field)].map((shape) => words[shape]).join(" or ") || undefined;

export const badValue = (value: Value) =>
  fault("value-type", "The value does not fit the declared field.", value.range, {
    expected: "declared value",
  });

export function decode(field: Field, value: Value, candidates: ReadonlyArray<unknown>) {
  const accepts = Schema.decodeUnknownResult(Schema.toType(field), { onExcessProperty: "error" });
  for (const candidate of candidates) {
    const checked = accepts(candidate);
    if (Result.isSuccess(checked)) return Result.succeed(checked.success);
  }
  return Result.fail(badValue(value));
}

export function ordinaryCandidates(
  value: Value,
  shapes: ReadonlySet<Shape>,
): ReadonlyArray<unknown> {
  return Value.match(value, {
    word: ({ text }) => {
      const candidates: Array<unknown> = [];
      if (shapes.has("duration")) {
        const time = duration(text);
        if (time !== undefined) candidates.push(time);
      }
      if (shapes.has("number") && numberWord.test(text)) {
        const number = Number(text);
        if (Number.isFinite(number)) candidates.push(number);
      }
      if (shapes.has("text")) candidates.push(text);
      return candidates;
    },
    quoted: ({ text }) => (shapes.has("text") ? [text] : []),
    actor: ({ text }) => (shapes.has("actor") ? [{ name: text }] : []),
    reference: () => [],
    step: () => [],
  });
}

// A type-only brand stays on the schema, not its AST. Keep the declared field
// when it has the expected type, including through a union of object variants.
export const declaredField = (value: unknown, type: SchemaAST.AST): value is Field =>
  Schema.isSchema(value) && value.ast === type;

export function inputFields(schema: Field): ReadonlyMap<string, Field> | undefined {
  const ast = SchemaAST.toType(schema.ast);
  if (!SchemaAST.isObjects(ast) || ast.indexSignatures.length !== 0) return undefined;
  const fields = new Map<string, Field>();
  for (const { name, type } of ast.propertySignatures) {
    if (typeof name !== "string") return undefined;
    const original = "fields" in schema && Predicate.isObject(schema.fields) && schema.fields[name];
    fields.set(name, declaredField(original, type) ? original : Schema.make<Field>(type));
  }
  return fields;
}
