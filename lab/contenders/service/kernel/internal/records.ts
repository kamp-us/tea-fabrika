/** What the log holds: one JSON line per record. A record this code does not know is refused, not skipped. */
import { Schema } from "effect";

/** A state's value as stored: the version of its shape, and the value in JSON form. */
export const Saved = Schema.Struct({ version: Schema.Int, value: Schema.Json });
export type Saved = typeof Saved.Type;

export const Said = Schema.Struct({ name: Schema.String, payload: Schema.Json });
export type Said = typeof Said.Type;

export const Input = Schema.TaggedStruct("input", {
  id: Schema.String,
  name: Schema.String,
  payload: Schema.Json,
});
export type Input = typeof Input.Type;

/**
 * One step, whole: the input it consumed, every write (null takes a state out), and every event. `base` is how long
 * the log was when the step began. A step counts only if no other step that counts was added since then, so two
 * runners of one process cannot both win: every reader of the log drops the same loser.
 */
export const Step = Schema.TaggedStruct("step", {
  key: Schema.String,
  base: Schema.Int,
  input: Schema.optionalKey(Schema.String),
  writes: Schema.Record(Schema.String, Schema.NullOr(Saved)),
  events: Schema.Array(Said),
  failure: Schema.optionalKey(
    Schema.Union([
      Schema.TaggedStruct("refused", { issue: Schema.String }),
      Schema.TaggedStruct("failed", { error: Schema.Json }),
    ]),
  ),
});
export type Step = typeof Step.Type;

export const Record = Schema.Union([
  Schema.TaggedStruct("process", { program: Schema.String }),
  Input,
  Step,
  Schema.TaggedStruct("answer", { input: Schema.String, key: Schema.String, value: Schema.Json }),
]);
export type Record = typeof Record.Type;

export const Line = Schema.fromJsonString(Record);

/** What a process knows: its log, folded. It changes only by folding the next record. */
export interface Model {
  length: number;
  program: string | undefined;
  states: ReadonlyMap<string, Saved>;
  /** The index of the last step that counted. */
  lastStep: number;
  /** The keys of the steps that lost. */
  readonly dropped: Set<string>;
  readonly pending: Array<Input>;
  readonly seen: Set<string>;
  readonly results: Map<string, Step>;
  readonly events: Array<Said & { readonly seq: string }>;
  readonly answers: Map<string, Schema.Json>;
}

export const empty = (): Model => ({
  length: 0,
  program: undefined,
  states: new Map(),
  lastStep: -1,
  dropped: new Set(),
  pending: [],
  seen: new Set(),
  results: new Map(),
  events: [],
  answers: new Map(),
});

export const fold = (model: Model, record: Record): void => {
  const index = model.length++;
  switch (record._tag) {
    case "process":
      model.program = record.program;
      return;
    case "input":
      if (model.seen.has(record.id)) return;
      model.seen.add(record.id);
      model.pending.push(record);
      return;
    case "answer":
      model.answers.set(`${record.input}/${record.key}`, record.value);
      return;
    case "step": {
      if (record.base <= model.lastStep) return void model.dropped.add(record.key);
      model.lastStep = index;
      const states = new Map(model.states);
      for (const [name, saved] of Object.entries(record.writes))
        if (saved === null) states.delete(name);
        else states.set(name, saved);
      model.states = states;
      record.events.forEach((said, at) => model.events.push({ ...said, seq: `${index}/${at}` }));
      if (record.input === undefined) return;
      model.results.set(record.input, record);
      const at = model.pending.findIndex((each) => each.id === record.input);
      if (at !== -1) model.pending.splice(at, 1);
    }
  }
};
