/**
 * Brief: its own program with its own record. It imports the notebook's note schema and none of its
 * code. It hears each note through `Listen`, and remembers the place it has heard up to.
 */
import { Schema } from "effect";

import { fail, make, model } from "../../../rival/Machine.ts";
import * as Listen from "../Listen.ts";
import { Note } from "./notebook.ts";

const Match = Schema.Struct({ path: Schema.String, notes: Schema.Array(Schema.Number) });
const m = model({
  connected: Schema.Boolean,
  notes: Schema.Array(Note),
  last: Schema.Record(Schema.String, Match),
  /** How far Brief has heard the notebook. Missing in a record from before `Listen`. */
  heard: Schema.optionalKey(Listen.Place),
  /**
   * Every match so far, with the place Brief had heard up to. `open.ts` uses it to order the announcements.
   * In a record from before `Listen` it is the count of notes Brief knew.
   */
  log: Schema.Array(
    Schema.Struct({ after: Schema.Union([Schema.Number, Listen.Place]), match: Match }),
  ),
});
/** The declared feed: the notebook's `wrote` goes to Brief's `hear`. The place is a field of the model. */
const start = { at: 0, index: -1 };
export const ears: Listen.Ears = {
  name: "notebook",
  event: "wrote",
  input: "hear",
  place: "model",
  pick: (model: { heard?: Listen.Place }) => model.heard ?? start,
};

export const brief = make("brief", {
  model: m.fields,
  init: () => ({ connected: false, notes: [], last: {}, log: [] }),
  events: { matched: Match },
  inputs: {
    /** Not a port input. `Listen` sends it for each `wrote` of the notebook. An old event does nothing. */
    hear: m.input({
      payload: Listen.heard(Note),
      success: Schema.Struct({}),
      run: ({ heard = start, notes }, { event, seal, ...from }) => {
        if (!Listen.byFeed({ ...from, seal })) throw new Error("only the feed may send this input");
        return Listen.past(from, heard)
          ? {
              model: {
                heard: from,
                notes: [...notes.filter(({ id }) => id !== event.id), event].toSorted(
                  (a, b) => a.id - b.id,
                ),
              },
              answer: {},
            }
          : { answer: {} };
      },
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
            log: [...model.log, { after: model.heard ?? start, match }],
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
