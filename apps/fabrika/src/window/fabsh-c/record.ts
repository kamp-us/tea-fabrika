import { Schema } from "effect";

// Design C of the family-language study, "the shell": a visual tryout in today's app, on a
// throwaway branch. fabsh's scrollback is the view. Each process is one unit: the line you typed,
// one state word, and what was said back, each line signed. An ask is a line you answer in place,
// and the prompt stays yours.
//
// This file is the record both faces read (P1): the window draws it, and `fabsh --json` would hand
// an agent the same fields. The window never parses a string to find a state.
//
//   {line: "pipeline --ticket 7", by: you, state: {_tag: "turn"}, said: [steps, ask]}
//     fabsh$ pipeline --ticket 7                       ◆ your turn · 12 min · you
//       ✓ triage  ✓ plan  ◆ approval
//       ✦ lane  Approve plan v1?               [Approve plan v1]  No

/** Who made a fact: a person, or an agent acting for one (P5). */
export const Signer = Schema.Union([
  Schema.TaggedStruct("person", { name: Schema.String, you: Schema.Boolean }),
  Schema.TaggedStruct("agent", { name: Schema.String, for: Schema.String }),
  Schema.TaggedStruct("service", { name: Schema.String }),
]);
export type Signer = typeof Signer.Type;

/**
 * A unit's one state (P3, P4, P6). `unknown` is its own case, never a missing field: "reason
 * lost" and "may have gone through" are said as what is not known.
 */
export const State = Schema.Union([
  Schema.TaggedStruct("done", { took: Schema.String }),
  Schema.TaggedStruct("refused", { why: Schema.String }),
  Schema.TaggedStruct("running", { for: Schema.String }),
  Schema.TaggedStruct("started", { tile: Schema.String }),
  Schema.TaggedStruct("turn", { for: Schema.String }),
  Schema.TaggedStruct("unknown", {
    what: Schema.Literals(["reason lost", "may have gone through"]),
    took: Schema.String,
  }),
]);
export type State = typeof State.Type;

/** One stage of a run, with its own state word. `skipped` is a stage that never ran. */
export const Step = Schema.Struct({
  name: Schema.String,
  state: Schema.Literals(["done", "refused", "running", "turn", "unknown", "skipped"]),
  note: Schema.optional(Schema.String),
});
export type Step = typeof Step.Type;

/** A piece of text in a sentence: plain words, or typed words drawn in mono. */
export const Run = Schema.Union([Schema.String, Schema.TaggedStruct("code", { text: Schema.String })]);
export type Run = typeof Run.Type;

/** What a process said back, by its type (F5): a sentence, a row of steps, or an ask. */
export const Said = Schema.Union([
  Schema.TaggedStruct("sentence", { by: Signer, text: Schema.Array(Run), quiet: Schema.Boolean }),
  Schema.TaggedStruct("steps", { steps: Schema.Array(Step) }),
  Schema.TaggedStruct("ask", {
    by: Signer,
    key: Schema.String,
    question: Schema.String,
    yes: Schema.String,
    no: Schema.String,
    context: Schema.String,
    word: Schema.String,
  }),
]);
export type Said = typeof Said.Type;

/** A field of the record as an agent reads it, for the open unit (P1). */
export const Field = Schema.Struct({ key: Schema.String, value: Schema.String });

export const Unit = Schema.Struct({
  id: Schema.String,
  line: Schema.String,
  by: Signer,
  at: Schema.String,
  state: State,
  said: Schema.Array(Said),
  record: Schema.Array(Field),
});
export type Unit = typeof Unit.Type;

/** The view's data: whose scrollback it is, and its units, oldest first. */
export const Scrollback = Schema.Struct({
  owner: Signer,
  units: Schema.Array(Unit),
  /** A unit opened to its record when the view first draws, for a shot. */
  opened: Schema.NullOr(Schema.String),
  /** An ask already answered when the view first draws, for a shot. */
  answered: Schema.NullOr(Schema.String),
});
export type Scrollback = typeof Scrollback.Type;
