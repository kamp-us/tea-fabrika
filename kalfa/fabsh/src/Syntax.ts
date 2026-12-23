import { Schema } from "effect";

export type Entry = "prompt" | "exec" | "script";

const SourceHandle = Schema.Struct({
  path: Schema.String,
  revision: Schema.optionalKey(Schema.String),
});
export type SourceHandle = typeof SourceHandle.Type;

export const Range = Schema.Struct({
  start: Schema.Natural,
  end: Schema.Natural,
  source: Schema.optionalKey(SourceHandle),
});
export type Range = typeof Range.Type;

const Expectation = {
  expected: Schema.optionalKey(Schema.String),
  actor: Schema.optionalKey(Schema.String),
  room: Schema.optionalKey(Schema.String),
};

export const Fault = Schema.Struct({
  code: Schema.String,
  explanation: Schema.String,
  range: Range,
  related: Schema.Array(Range),
  hint: Schema.optionalKey(Schema.String),
  ...Expectation,
});
export type Fault = typeof Fault.Type;

const Token = Schema.Struct({
  kind: Schema.Literals(["gap", "break", "comment", "post", "word", "quoted", "sign", "operator"]),
  range: Range,
  raw: Schema.String,
  text: Schema.String,
});
export type Token = typeof Token.Type;

const Text = Schema.Struct({ text: Schema.String, range: Range });
export type Text = typeof Text.Type;

export const ProgramWord = Schema.TaggedUnion({
  program: Text.fields,
  reference: Text.fields,
});
export type ProgramWord = typeof ProgramWord.Type;

const Pair = Schema.Struct({ field: Text, value: Text });
export type Pair = typeof Pair.Type;

export const Value = Schema.TaggedUnion({
  word: Text.fields,
  quoted: Text.fields,
  actor: Text.fields,
  reference: Text.fields,
  /** The bare `--yes`: it takes no value. */
  yes: Text.fields,
  step: { range: Range, start: Schema.suspend((): Schema.Codec<UnnamedStart> => UnnamedStart) },
});
export type Value = typeof Value.Type;

const Argument = Schema.Struct({ name: Text, value: Value });
export type Argument = typeof Argument.Type;

export interface UnnamedStart {
  readonly program: ProgramWord;
  readonly args: ReadonlyArray<Argument>;
  readonly bindings?: ReadonlyArray<Pair>;
  readonly range: Range;
}

const UnnamedStart = Schema.Struct({
  program: ProgramWord,
  args: Schema.Array(Argument),
  bindings: Schema.optionalKey(Schema.Array(Pair)),
  range: Range,
});

const Start = Schema.Struct({ ...UnnamedStart.fields, alias: Schema.optionalKey(Text) });
export type Start = typeof Start.Type;

const From = Schema.Struct({ actor: Text, event: Text, range: Range });
export type From = typeof From.Type;

const Send = { actor: Text, input: Text, map: Schema.optionalKey(Schema.Array(Pair)) };
export const Target = Schema.TaggedUnion({
  send: { ...Send, range: Range },
  question: { ...Send, range: Range },
  event: { event: Text, map: Schema.optionalKey(Schema.Array(Pair)), range: Range },
  ending: { event: Text, range: Range },
});
export type Target = typeof Target.Type;

const Cap = Schema.Struct({
  count: Text,
  refill: Schema.optionalKey(From),
  otherwise: Target,
  range: Range,
});
export type Cap = typeof Cap.Type;

const Arg = Schema.Struct({
  name: Text,
  /** The program's argument whose type it takes, when a person wrote one. */
  type: Schema.optionalKey(Schema.Struct({ program: Text, field: Text, range: Range })),
  /** Whom to ask, and for what, when a start leaves the argument out. */
  default: Schema.optionalKey(Schema.Struct({ actor: Text, field: Text, range: Range })),
});
export type Arg = typeof Arg.Type;

const Input = Schema.Struct({ name: Text, step: Text, input: Text, range: Range });
export type Input = typeof Input.Type;

const Output = Schema.Struct({ name: Text, fields: Schema.Array(Text), range: Range });
export type Output = typeof Output.Type;

const edge = { from: From, to: Target, cap: Schema.optionalKey(Cap), range: Range };
export const Line = Schema.TaggedUnion({
  start: Start.fields,
  summon: { start: Start, range: Range },
  input: { actor: Text, input: Text, args: Schema.Array(Argument), range: Range },
  edge,
  imports: { room: Text, names: Schema.Array(Text), range: Range },
  requirement: { actor: Text, range: Range },
  post: { text: Schema.String, range: Range },
  word: { action: Schema.Literals(["ps", "exit"]), range: Range },
  control: {
    action: Schema.Literals(["pause", "resume", "stop", "kill"]),
    actor: Text,
    yes: Schema.optionalKey(Text),
    range: Range,
  },
  cancel: { request: Text, range: Range },
  /** The connection to remove, or with none a question: what is connected here? */
  disconnect: { edge: Schema.optionalKey(Schema.TaggedStruct("edge", edge)), range: Range },
  args: { items: Schema.Array(Arg), range: Range },
  inputs: { items: Schema.Array(Input), range: Range },
  outputs: { items: Schema.Array(Output), range: Range },
});
export type Line = typeof Line.Type;

const Import = Schema.TaggedStruct("import", {
  room: Text,
  name: Text,
  group: Range,
  range: Range,
});
const { imports: _imports, ...normalizedCases } = Line.cases;
const Normalized = Schema.Union([Import, ...Object.values(normalizedCases)]);
export type Normalized = typeof Normalized.Type;

export const Reading = Schema.Struct({
  source: Schema.String,
  tokens: Schema.Array(Token),
  nodes: Schema.Array(Line),
  normalized: Schema.Array(Normalized),
  faults: Schema.Array(Fault),
});
export type Reading = typeof Reading.Type;

const Hint = Schema.Struct({
  range: Range,
  refusal: Schema.optionalKey(Fault),
  ...Expectation,
});
export type Hint = typeof Hint.Type;
