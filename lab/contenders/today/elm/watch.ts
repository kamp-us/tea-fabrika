/** Watch in the Elm shape. The one call to the host takes two messages: the ask, and the answer. */
import { Cmd, Machine } from "@demlik/tea/effect";
import { Schema } from "effect";

const Change = Schema.Struct({ path: Schema.String, change: Schema.String });
export const Look = Cmd.make("look", {
  input: Schema.Struct({ folder: Schema.String }),
  ok: Schema.Array(Change),
  err: ["unavailable"],
});
const Model = Schema.Struct({ told: Schema.Record(Schema.String, Schema.String), said: Schema.Array(Change) });

export const machine = Machine.make({
  model: Model,
  msg: Schema.Union([Schema.TaggedStruct("poll", {}), Schema.TaggedStruct("noop", {})]),
  cmds: [Look],
  init: (loaded) => [loaded ?? { told: {}, said: [] }, []],
  update: {
    noop: (model) => [model, []],
    poll: (model) => [model, [Look({ folder: "repo" })]],
    // What is new is decided when the answer is in, from the model of that moment. Nothing here can run twice by halves.
    look_ok: (model, { value }) => {
      const fresh = value.filter(({ path, change }) => model.told[path] !== change);
      return [
        {
          told: { ...model.told, ...Object.fromEntries(fresh.map(({ path, change }) => [path, change])) },
          said: [...model.said, ...fresh],
        },
        [],
      ];
    },
    look_err: (model) => [model, []],
  },
});
