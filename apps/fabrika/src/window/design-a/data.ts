import { Schema } from "effect";

// Design A, "in the ticket": a look tryout for the family-language guidelines study, on a
// throwaway branch. The work in flight lives in the ticket's activity: the ask, the running
// steps, what we do not know, and who signed each fact, with its build. Nothing new on the desk.
// The pipe line is `tracker | ticket | trace`. The page draws these views only when its address
// says `?design=a` (windows.tsx); shots-a.ts sends them.
//
// Each fact is typed once, here, and both faces read it: the window draws it, and an agent would
// read the same fields through a tool (P1). A step's state is a tagged union, so "unknown" is a
// case of its own, never a missing field (P4).
//
//   stateWord({_tag: "running", ...})   // {mark: "●", word: "running"}
//   stateWord({_tag: "unknown", ...})   // {mark: "?", word: "unknown"}

/** Who wrote a fact: a person, an agent acting for one, or a service such as CI. */
export const Writer = Schema.Union([
  Schema.TaggedStruct("person", { id: Schema.String }),
  Schema.TaggedStruct("agent", { id: Schema.String, for: Schema.String }),
  Schema.TaggedStruct("service", { id: Schema.String }),
]);
export type Writer = typeof Writer.Type;

/** The writer's build, as `@kalfa/telemetry/ledger`'s `BuildStamp` stamps an append. */
export const Build = Schema.Struct({ revision: Schema.String, version: Schema.String });
export type Build = typeof Build.Type;

/** Who wrote a fact, when, where on the ledger, and from which build. A write from before stamps has none. */
export const Signed = Schema.Struct({
  by: Writer,
  at: Schema.Finite,
  pos: Schema.Int,
  build: Schema.NullOr(Build),
});
export type Signed = typeof Signed.Type;

/** A step's state. `unknown` is its own case: the step stopped and what it decided was not kept. */
export const StepState = Schema.Union([
  Schema.TaggedStruct("done", { said: Schema.String, ended: Schema.Finite }),
  Schema.TaggedStruct("running", { said: Schema.String, quiet: Schema.NullOr(Schema.Finite) }),
  Schema.TaggedStruct("refused", { said: Schema.String, ended: Schema.Finite }),
  Schema.TaggedStruct("unknown", { said: Schema.String, lost: Schema.String, ended: Schema.Finite }),
]);
export type StepState = typeof StepState.Type;

/** One label and its value, as a description list draws it. `typed`: a word a person types, in mono. */
export const Pair = Schema.Struct({ term: Schema.String, value: Schema.String, typed: Schema.Boolean });
export type Pair = typeof Pair.Type;

/** One row of the ticket's activity: each is a fact on the ledger, signed. */
export const Row = Schema.Union([
  Schema.TaggedStruct("filed", { signed: Signed }),
  Schema.TaggedStruct("step", {
    signed: Signed,
    /** What ran: a pipeline stage or a CI check. */
    name: Schema.String,
    started: Schema.Finite,
    state: StepState,
    /** What the fact holds beyond its line, shown when the row opens. */
    detail: Schema.Array(Pair),
  }),
  Schema.TaggedStruct("ask", {
    signed: Signed,
    question: Schema.String,
    rec: Schema.Struct({ pick: Schema.String, sure: Schema.Int }),
    why: Schema.String,
    picks: Schema.NonEmptyArray(Schema.String),
  }),
]);
export type Row = typeof Row.Type;

export const Ticket = Schema.Struct({
  design: Schema.Literal("a"),
  /** The frame reads it for the title bar. */
  number: Schema.Int,
  /** The repository, when it is not this one. */
  repo: Schema.NullOr(Schema.String),
  title: Schema.String,
  body: Schema.String,
  /** What the side column lists beyond what the rows already say. */
  props: Schema.Array(Pair),
  rows: Schema.Array(Row),
  now: Schema.Finite,
});
export type Ticket = typeof Ticket.Type;

/** A ticket in the tracker's list: its newest state, in the same words the ticket uses. */
export const ListRow = Schema.Struct({
  number: Schema.Int,
  repo: Schema.NullOr(Schema.String),
  title: Schema.String,
  /** `turn`: it waits on the person. The rest are a step's states. */
  state: Schema.Literals(["turn", "done", "running", "refused", "unknown"]),
  said: Schema.String,
  at: Schema.Finite,
});
export type ListRow = typeof ListRow.Type;

export const List = Schema.Struct({
  design: Schema.Literal("a"),
  rows: Schema.Array(ListRow),
  /** The ticket the list sends down its pipe. */
  picked: Schema.Int,
  now: Schema.Finite,
});
export type List = typeof List.Type;

/** One span of a ticket's runs on the trace's axis. `to`: `null` while it runs. */
export const Span = Schema.Struct({
  name: Schema.String,
  by: Writer,
  from: Schema.Finite,
  to: Schema.NullOr(Schema.Finite),
  state: Schema.Literals(["turn", "done", "running", "refused", "unknown"]),
});
export type Span = typeof Span.Type;

export const Trace = Schema.Struct({
  design: Schema.Literal("a"),
  number: Schema.Int,
  title: Schema.String,
  spans: Schema.Array(Span),
  now: Schema.Finite,
});
export type Trace = typeof Trace.Type;

// ---------------------------------------------------------------- words, pure

export type State = ListRow["state"];

/** The family's state words, each with its mark: the color is never alone (P6, WCAG 1.4.1). */
export const STATE: Readonly<Record<State, { readonly mark: string; readonly word: string }>> = {
  turn: { mark: "◆", word: "your turn" },
  done: { mark: "✓", word: "done" },
  running: { mark: "●", word: "running" },
  refused: { mark: "✕", word: "refused" },
  unknown: { mark: "?", word: "unknown" },
};

const pad = (n: number) => String(n).padStart(2, "0");

/** A clock time, as the ledger's UTC: `10:09`. */
export const clock = (at: number): string => {
  const d = new Date(at);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

/** A span of time in words: `35 min`, `2 h 5 min`, `40 s`. */
export const span = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));

  if (s < 60) {
    return `${s} s`;
  }

  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 === 0 ? "" : ` ${m % 60} min`}`;
};

/** A writer's name, as rows say it. */
export const nameOf = (by: Writer): string => by.id;

/** A writer in words for a screen reader and the signature line: `lane, owner's agent`. */
export const signerOf = (by: Writer): string => {
  switch (by._tag) {
    case "person":
      return by.id;
    case "agent":
      return `${by.id}, ${by.for}'s agent`;
    case "service":
      return `${by.id}, a service`;
  }
};

/** The build as the signature line says it: `build 9bbd88e`, or that the write has none. */
export const buildWords = (build: Build | null): string =>
  build === null ? "no build stamp" : `build ${build.revision.slice(0, 7)}`;

/** Where the ticket stands, from its newest row: the side column's Status. */
export const statusOf = (rows: readonly Row[]): State => {
  const last = rows.at(-1);

  if (last === undefined || last._tag === "filed") {
    return "done";
  }

  if (last._tag === "ask") {
    return "turn";
  }

  return last.state._tag;
};

/** The status as the side column says it. */
export const statusWords = (state: State): string =>
  state === "turn" ? "Waits on you" : STATE[state].word.slice(0, 1).toUpperCase() + STATE[state].word.slice(1);
