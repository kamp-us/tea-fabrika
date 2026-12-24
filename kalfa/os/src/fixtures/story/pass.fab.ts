import { Program } from "@kalfa/program";

import { Echo, repeat } from "../sample/echo.fab.ts";

const { Schema } = Program;
const said = { words: Schema.NonEmptyString };
const events = {
  passed: Program.say(Schema.Struct(said).annotate({ final: true }), ({ words }) => ({
    _tag: "notice",
    text: "passes " + words,
  })),
};
/** A later step of a script. It hears words, asks its host once and passes them on. */
export const declaration = Program.make("pass", {
  args: {},
  events,
  outputs: {},
  startup: { actions: [] },
  inputs: { on: Schema.Struct(said).annotate({ actions: ["repeat"] }) },
  needs: [{ service: Echo, contract: repeat }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    on: ({ words }) =>
      Program.gen(function* () {
        const again = yield* (yield* Echo).call(words + "-passed");
        yield* Program.emit(declaration, "passed", { words: again });
      }),
  },
});
