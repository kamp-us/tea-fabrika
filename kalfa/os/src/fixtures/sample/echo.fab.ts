import { Program } from "@kalfa/program";

const { Schema } = Program;
const Words = Schema.NonEmptyString;
/** What this program asks of the project that runs it: the words back, whenever it is ready. */
export const repeat = {
  role: "echo",
  operation: "repeat",
  path: [],
  version: "1",
  input: Words,
  answer: Words,
  events: {},
} as const;
export class Echo extends Program.Service<Echo, Program.Provider<typeof repeat>>()(
  "test/sample/Echo",
) {}
const args = { words: Words };
const events = {
  echoed: Program.say(Schema.Struct(args).annotate({ final: true }), ({ words }) => ({
    _tag: "notice",
    text: "echo says " + words,
  })),
};
/** A job a person starts from a room. It says its words there once its host answered. */
export const declaration = Program.make("echo", {
  args,
  events,
  outputs: {},
  startup: { actions: [] },
  inputs: {
    "@wake": Schema.Record(Schema.String, Schema.Never).annotate({ actions: ["repeat"] }),
  },
  needs: [{ service: Echo, contract: repeat }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    "@wake": (_, { args }) =>
      Program.gen(function* () {
        const words = yield* (yield* Echo).call(args.words);
        yield* Program.emit(declaration, "echoed", { words });
      }),
  },
});
