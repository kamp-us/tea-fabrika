// PROTOTYPE, throwaway, never merged. The programs fabsh checks a line against, as declarations only: `Program.make`
// with args, inputs and outputs, and no handlers anywhere. fabsh never loads a program's handlers to check a line.
import { Context, Schema } from "effect";
import { State } from "../../src/index.ts";
import * as Input from "../input.ts";
import { Build } from "../variant-a-build.ts";
import * as Program from "../variant-a-program.ts";

// ── review ─────────────────────────────────────────────────────────────────

export const Verdict = Schema.TaggedUnion({
  reviewing: {},
  approved: { head: Schema.String },
  changes: { head: Schema.String, notes: Schema.Array(Schema.String) },
});
const VerdictNow = State.make("verdict", { schema: Verdict, defaultValue: () => Verdict.cases.reviewing.make({}) });

export const Review = Program.make("review", {
  args: Schema.Struct({ by: Schema.String }),
  inputs: [Input.make("check", { head: Schema.String })],
  outputs: { verdict: VerdictNow },
  main: "verdict.approved",
});

// ── ci ─────────────────────────────────────────────────────────────────────
// `red` carries notes as well as the failed count, so it fits build's `fix` (which needs head and notes) by width.

export const Result = Schema.TaggedUnion({
  running: {},
  green: { head: Schema.String },
  red: { head: Schema.String, notes: Schema.Array(Schema.String), failed: Schema.Finite },
});
const ResultNow = State.make("result", { schema: Result, defaultValue: () => Result.cases.running.make({}) });

export const Ci = Program.make("ci", {
  args: Schema.Struct({}),
  inputs: [Input.make("check", { head: Schema.String })],
  outputs: { result: ResultNow },
  main: "result.green",
});

// ── ask ────────────────────────────────────────────────────────────────────
// A person is asked about one push, so the question carries the head: green's value fits it.

export const Answer = Schema.TaggedUnion({ waiting: {}, yes: {}, no: {} });
const AnswerNow = State.make("answer", { schema: Answer, defaultValue: () => Answer.cases.waiting.make({}) });

export const Ask = Program.make("ask", {
  args: Schema.Struct({ who: Schema.String }),
  inputs: [Input.make("question", { head: Schema.String })],
  outputs: { answer: AnswerNow },
  main: "answer.yes",
});

// ── the programs fabsh knows, by name ──────────────────────────────────────

export class Programs extends Context.Service<Programs, ReadonlyMap<string, Program.Any>>()("prototype/fabsh/Programs") {}

export const known: ReadonlyMap<string, Program.Any> = new Map<string, Program.Any>([
  ["build", Build as unknown as Program.Any],
  ["review", Review as unknown as Program.Any],
  ["ci", Ci as unknown as Program.Any],
  ["ask", Ask as unknown as Program.Any],
]);
