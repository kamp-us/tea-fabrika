// Local prototype on today's Kalfa API. Each call gets a fresh memory journal.
import { Effect, Schema, Stream } from "effect";

import { Journal, Program, State } from "../../../program/src/index.ts";
import { complete } from "./complete.mjs";

const Draft = Schema.Struct({ line: Schema.String, cursor: Schema.optionalKey(Schema.Int) });
const Ask = Schema.TaggedStruct("ask", Draft.fields);
const Kind = Schema.Literals([
  "room",
  "import",
  "program",
  "argument",
  "actor",
  "process",
  "input",
  "event",
  "destination",
]);
export const Answer = Schema.Union([
  Schema.TaggedStruct("choices", {
    kind: Kind,
    start: Schema.Int,
    end: Schema.Int,
    choices: Schema.NonEmptyArray(Schema.Struct({ name: Schema.String, insert: Schema.String })),
  }),
  Schema.TaggedStruct("hint", { hint: Schema.String }),
  Schema.TaggedStruct("no-match", { kind: Kind }),
  ...["empty", "none", "unavailable", "invalid"].map((tag) => Schema.TaggedStruct(tag, {})),
]);
const Last = State.make("reply", { schema: Answer, defaultValue: () => ({ _tag: "none" }) });
function completionProgram(view) {
  return Program.make("complete").pipe(
    Program.inputs(Ask, function* (request) {
      yield* Last.set(complete(request, view));
    }),
    Program.outputs(Answer, function* () {
      return yield* Last;
    }),
  );
}

export async function ask(draft, view) {
  const checked = Schema.decodeUnknownOption(Draft)(draft, { onExcessProperty: "error" });
  if (checked._tag === "None") return { _tag: "invalid" };
  const [answer] = await Stream.make(Ask.make(checked.value)).pipe(
    completionProgram(view)(),
    Stream.runCollect,
    Effect.provide(Journal.layerMemory),
    Effect.runPromise,
  );
  return Schema.decodeUnknownSync(Answer)(answer, { onExcessProperty: "error" });
}
