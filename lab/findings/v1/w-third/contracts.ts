/** The contracts of Notes and Bank, and of the three libraries. Schemas only: this file imports no handler. */
import { Schema } from "effect";

import * as Contract from "./Contract.ts";

export const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
  pinned: Schema.Boolean,
});
export const List = Schema.Array(Note);
export class EmptyNote extends Schema.TaggedError<EmptyNote>()("EmptyNote", {}) {}
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}
export class TrailFull extends Schema.TaggedError<TrailFull>()("TrailFull", {}) {}

export const NotesOwn = Contract.make({
  inputs: {
    save: {
      payload: { text: Schema.String },
      success: Note,
      error: Schema.Union([EmptyNote, TrailFull]),
    },
    archive: { payload: { id: Schema.Int }, success: Note, error: Missing },
    pin: { payload: { id: Schema.Int, pinned: Schema.Boolean }, success: Note, error: Missing },
  },
  outputs: { active: { schema: List } },
  events: { saved: Schema.Struct({ id: Schema.Int }), archived: Schema.Struct({ id: Schema.Int }) },
});

const Choice = Schema.Union([
  Schema.TaggedStruct("Empty", {}),
  Schema.TaggedStruct("Blocked", { of: Schema.String, reason: Schema.String }),
  Schema.TaggedStruct("Ready", { of: Schema.String, edit: Schema.String }),
]);
export const Undo = Contract.make({
  inputs: {
    undo: {
      payload: { edit: Schema.String },
      success: Schema.Literals(["undone", "changed", "blocked"]),
    },
    redo: {
      payload: { edit: Schema.String },
      success: Schema.Literals(["redone", "changed", "blocked"]),
    },
  },
  outputs: { nextUndo: { schema: Choice }, nextRedo: { schema: Choice } },
});
export const AuditLine = Schema.Struct({
  name: Schema.String,
  keys: Schema.Array(Schema.String),
  missed: Schema.optionalKey(Schema.Int),
});
export const Audit = Contract.make({
  inputs: {},
  outputs: { trail: { schema: Schema.Array(AuditLine) } },
});
export const Search = Contract.make({
  inputs: {},
  outputs: { find: { schema: Schema.Array(Schema.Number), argument: Schema.String } },
});

/** The whole Notes page, as a caller sees it. */
export const Notes = Contract.merge(Contract.merge(Contract.merge(NotesOwn, Undo), Audit), Search);

export class Short extends Schema.TaggedError<Short>()("Short", { has: Schema.Int }) {}
export class NoAccount extends Schema.TaggedError<NoAccount>()("NoAccount", {
  id: Schema.String,
}) {}
export class Broken extends Schema.TaggedError<Broken>()("Broken", { rule: Schema.String }) {}
export const Bank = Contract.merge(
  Contract.make({
    inputs: {
      open: { payload: { id: Schema.String, amount: Schema.Int }, success: Schema.Int },
      transfer: {
        payload: { from: Schema.String, to: Schema.String, amount: Schema.Int },
        success: Schema.Int,
        error: Schema.Union([Short, NoAccount, Broken]),
      },
    },
    outputs: {
      total: { schema: Schema.Int },
      balance: { schema: Schema.UndefinedOr(Schema.Int), argument: Schema.String },
    },
  }),
  Undo,
);
