/**
 * Brief: its own program with its own record. It imports none of the notebook's code. It is told the notebook's
 * notes through its `hear` input, which `open.ts` feeds from the notebook's public `notes` output.
 */
import { Schema } from "effect";

import { fail, make, model } from "../../../rival/Machine.ts";
import * as Listen from "../Listen.ts";
import { Note } from "./notebook.ts";

const Match = Schema.Struct({ path: Schema.String, notes: Schema.Array(Schema.Number) });
const m = model({
  connected: Schema.Boolean,
  notes: Schema.Array(Note),
  /** How far Brief has heard the notebook. */
  heard: Listen.Place,
  last: Schema.Record(Schema.String, Match),
  /** Every match so far, with how many notes Brief knew then. `open.ts` uses it to order the announcements. */
  log: Schema.Array(Schema.Struct({ after: Schema.Number, match: Match })),
});
/** The declared feed: the notebook's `wrote` goes to Brief's `hear`. The place is a field of the model. */
export const ears: Listen.Ears = {
  name: "notebook",
  event: "wrote",
  input: "hear",
  place: "model",
  pick: (model: { heard: Listen.Place }) => model.heard,
};

export const brief = make("brief", {
  model: m.fields,
  init: () => ({ connected: false, notes: [], heard: { at: 0, index: -1 }, last: {}, log: [] }),
  events: { matched: Match },
  inputs: {
    /** Not a port input. `Listen` sends it for each `wrote` of the notebook. An old event does nothing. */
    hear: m.input({
      payload: Listen.heard(Note),
      success: Schema.Struct({}),
      run: (model, { event, ...from }) =>
        Listen.past(from, model.heard)
          ? {
              model: {
                heard: from,
                notes: [...model.notes.filter(({ id }) => id !== event.id), event].toSorted(
                  (a, b) => a.id - b.id,
                ),
              },
              answer: {},
            }
          : { model: {}, answer: {} },
    }),
    connect: m.input({
      payload: {},
      success: Schema.Struct({ heard: Schema.Number }),
      run: (model) => ({ model: { connected: true }, answer: { heard: model.notes.length } }),
    }),
    changed: m.input({
      payload: { path: Schema.String },
      success: Match,
      error: Schema.Struct({ _tag: Schema.Literal("NotConnected") }),
      run: (model, { path }) => {
        if (!model.connected) return fail({ _tag: "NotConnected" as const });
        const all = model.notes;
        const match = {
          path,
          notes: all
            .filter(({ text }) => text.includes(path))
            .map(({ id }) => id)
            .toSorted((a, b) => a - b),
        };
        return {
          model: {
            last: { ...model.last, [path]: match },
            log: [...model.log, { after: all.length, match }],
          },
          answer: match,
          events: [["matched", match]],
        };
      },
    }),
  },
  outputs: {
    about: m.output(
      Schema.NullOr(Match),
      (model, { path }: { path: string }) => model.last[path] ?? null,
    ),
    log: m.output(m.fields.log, (model) => model.log),
  },
});
