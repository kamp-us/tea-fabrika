/**
 * Brief on candidate 2. It uses "a notebook" through the contract alone: `Notes` here is the declaration, and no line
 * of this page calls the notebook's code. The host gives the wire.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../candidate2/kalfa.ts";
import { Notes } from "../candidate2/pages.ts";
import * as Peer from "./Peer.ts";

const Ids = Schema.Array(Schema.Number);
export const Brief = Program.make("brief", {
  inputs: RpcGroup.make(
    Rpc.make("note", { payload: { text: Schema.String } }),
    Rpc.make("look", { payload: { word: Schema.String } }),
    Rpc.make("retract", { payload: { id: Schema.Int } }),
    // The notebook's `saved` event, as it is.
    Rpc.make("heard", { payload: { id: Schema.Int } }),
  ),
  outputs: {
    saved: Ids,
    heard: Ids,
    found: Schema.Record(Schema.String, Ids),
  },
});

export const briefLayer = (
  how: { readonly answers?: "always" | "others"; readonly chokes?: number } = {},
) =>
  Brief.toLayer(
    Effect.gen(function* () {
      const saved = yield* State.make("saved", { schema: Ids, defaultValue: () => [] });
      const heard = yield* State.make("heard", { schema: Ids, defaultValue: () => [] });
      const found = yield* State.make("found", {
        schema: Schema.Record(Schema.String, Ids),
        defaultValue: () => ({}),
      });
      // The whole of "use another program": one call, and what to do with each answer.
      const notebook = yield* Peer.make("notebook", Notes, {
        save: (note) => State.update(saved, (all) => [...all, note.id]),
        archive: (note) => State.update(saved, (all) => all.filter((id) => id !== note.id)),
        find: (ids, { word }) => State.update(found, (all) => ({ ...all, [word]: ids })),
      });
      return {
        outputs: { saved: State.get(saved), heard: State.get(heard), found: State.get(found) },
        reads: {},
        inputs: {
          note: ({ text }) => notebook.save({ text }),
          look: ({ word }) => notebook.find({ word }),
          retract: ({ id }) => notebook.archive({ id }),
          heard: Effect.fnUntraced(function* ({ id }) {
            if (id === how.chokes)
              return yield* Effect.die(new Error("brief: a bug in the handler"));
            yield* State.update(heard, (all) => [...all, id]);
            if (how.answers === undefined) return;
            // The author's guard against a loop: do not answer a note that is Brief's own.
            if (how.answers === "others" && (yield* State.get(saved)).includes(id)) return;
            yield* notebook.save({ text: `seen ${id}` });
          }),
        },
      };
    }),
  );
