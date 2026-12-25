/**
 * Brief: its own program with its own record. It imports none of the notebook's code. It is told the notebook's
 * notes through its `hear` input, which `open.ts` feeds from the notebook's public `notes` output.
 */
import { Schema } from "effect";

import { fail, make, model } from "../../../rival/Machine.ts";

const Note = Schema.Struct({ id: Schema.Number, text: Schema.String });
const Match = Schema.Struct({ path: Schema.String, notes: Schema.Array(Schema.Number) });
const m = model({
  connected: Schema.Boolean,
  notes: Schema.Array(Note),
  last: Schema.Record(Schema.String, Match),
  /** Every match so far, with how many notes Brief knew then. `open.ts` uses it to order the announcements. */
  log: Schema.Array(Schema.Struct({ after: Schema.Number, match: Match })),
  /** How many of the notebook's announcements Brief has heard. Missing in a record from before `edit`. */
  seen: Schema.optionalKey(Schema.Number),
});
export const brief = make("brief", {
  model: m.fields,
  init: () => ({ connected: false, notes: [], last: {}, log: [] }),
  events: { matched: Match },
  inputs: {
    /** Not a port input. `open.ts` sends it with the notebook's notes and the count of its announcements before each `connect` and `changed`. */
    hear: m.input({
      payload: { notes: Schema.Array(Note), seen: Schema.Number },
      success: Schema.Struct({ heard: Schema.Number }),
      // The whole list replaces what Brief knew, so an edited note is heard too.
      run: (_, { notes, seen }) => ({ model: { notes, seen }, answer: { heard: notes.length } }),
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
            // Before `edit` every announcement was a `saved`, so the count of notes was the count heard.
            log: [...model.log, { after: model.seen ?? all.length, match }],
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
