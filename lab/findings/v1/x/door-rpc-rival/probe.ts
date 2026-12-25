/** The program of `../door-rpc/probe.ts` on the rival: odd fields, changed types and bugs, with a library in use. */
import { Schema } from "effect";

import * as Machine from "../../rival/Machine.ts";
import * as Undo from "../../rival/Undo.ts";

export class Odd extends Schema.TaggedError<Odd>()("Odd", {
  message: Schema.String,
  name: Schema.String,
  stack: Schema.String,
  cause: Schema.String,
  plain: Schema.String,
}) {}

const M = Machine.model({ texts: Schema.Array(Schema.String), last: Schema.DateFromString });
const bug = (text: string) => {
  throw new Error(text);
};

export const probe = Machine.make("probe", {
  model: M.fields,
  init: () => ({ texts: [], last: new Date(0) }),
  uses: [Undo.use("edits", { over: ["texts"] })],
  events: { spoke: Schema.Struct({ text: Schema.String }) },
  inputs: {
    say: M.input({
      payload: { text: Schema.String },
      success: Schema.Int,
      run: ({ texts }, { text }) => ({
        model: { texts: [...texts, text] },
        answer: texts.length + 1,
        events: [["spoke", { text }]],
      }),
    }),
    odd: M.input({
      payload: {},
      success: Schema.Int,
      error: Odd,
      run: () =>
        Machine.fail(new Odd({ message: "m", name: "n", stack: "s", cause: "c", plain: "p" })),
    }),
    die: M.input({ payload: {}, success: Schema.Int, run: () => bug("a bug in a handler") }),
    nothing: M.input({ payload: {}, success: Schema.Void, run: () => ({ answer: undefined }) }),
    until: M.input({
      payload: { at: Schema.DateFromString },
      success: Schema.String,
      run: (_, { at }) => ({ model: { last: at }, answer: at.toISOString() }),
    }),
    measure: M.input({
      payload: { size: Schema.Number },
      success: Schema.Number,
      run: (_, { size }) => ({ answer: size }),
    }),
  },
  outputs: {
    said: M.output(Schema.Array(Schema.String), ({ texts }) => texts),
    last: M.output(Schema.DateFromString, ({ last }) => last),
    year: M.output(Schema.Int, (_, { at }: { readonly at: Date }) => at.getUTCFullYear()),
    dies: M.output(Schema.Int, () => bug("a bug in a question")),
    // An answer that does not fit. The types would refuse it, so it is said to be a number.
    wrong: M.output(Schema.Int, () => "a text" as unknown as number),
    more: M.output(Schema.Struct({ a: Schema.Int }), () => ({ a: 1, secret: "s" })),
  },
});

/** The last two are the library's. Its author gives them no argument, and nothing says so but its code. */
export const questions = {
  said: Schema.Void,
  last: Schema.Void,
  year: Schema.Struct({ at: Schema.DateFromString }),
  dies: Schema.Void,
  wrong: Schema.Void,
  more: Schema.Void,
  nextUndo: Schema.Void,
  nextRedo: Schema.Void,
};
