import { Program } from "@kalfa/program";

import { Echo, repeat } from "../sample/echo.fab.ts";

const { Schema } = Program;
const args = { words: Schema.NonEmptyString };
const events = {
  said: Program.say(Schema.Struct(args).annotate({ final: true }), ({ words }) => ({
    _tag: "notice",
    text: "says " + words,
  })),
};
/** The first step of a script. It asks its host once and says what it was given. */
export const declaration = Program.make("say", {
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
        yield* Program.emit(declaration, "said", { words });
      }),
  },
});
