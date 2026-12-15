// PROTOTYPE, throwaway, never merged. A program's declaration with events, and `emit` at run time.
//
// The declaration is plain data a checker reads with no handlers loaded: args, inputs and events, each field with a
// kind (the stand-in for a brand, so a commit cannot fill a text). `program` turns it into a real `@kalfa/program`
// program. `emit` does two things in the step that calls it: it numbers the event and keeps it in a state, and it
// sends the event to the listener the process was started with, as one message.
//
// STAND-IN: the shipped package has no way for a parent to hear a child's events. Decision 0121's "a parent hears its
// children's outputs" is not built, and events are not in the package at all. So the listener's name comes in as a
// hidden arg, and `emit` uses `Process.send`, which is a tool, so a step run again sends nothing twice.
import { Cause, Effect, Schema } from "effect";
import { Process, Program, State } from "../../src/index.ts";

// ── fields and kinds ────────────────────────────────────────────────────────

export type Kind = "commit" | "text" | "count" | "ticket" | "agent";

export interface Field<A = unknown> {
  readonly kind: Kind;
  readonly schema: Schema.Codec<A, unknown, never, never>;
}

const text = (kind: Kind): Field<string> => ({ kind, schema: Schema.String as never });

/** The kinds a field can have. Two ends of an edge fit when the names and the kinds match. */
export const F = {
  commit: text("commit"),
  text: text("text"),
  ticket: text("ticket"),
  agent: text("agent"),
  count: { kind: "count", schema: Schema.Finite as never } as Field<number>,
};

export type Fields = Readonly<Record<string, Field<any>>>;

export type TypeOf<Fs extends Fields> = { readonly [K in keyof Fs]: Fs[K] extends Field<infer A> ? A : never };

/** What a checker reads of a program: its name, its args, its inputs and its events. */
export interface Declaration<
  Name extends string = string,
  Args extends Fields = Fields,
  In extends Readonly<Record<string, Fields>> = Readonly<Record<string, Fields>>,
  Ev extends Readonly<Record<string, Fields>> = Readonly<Record<string, Fields>>,
> {
  readonly name: Name;
  readonly args: Args;
  readonly inputs: In;
  readonly events: Ev;
  /** Args a caller may leave out. Only a script has them: `--by review.by = @scout`. */
  readonly optional?: ReadonlyArray<string>;
}

export const declare = <
  const Name extends string,
  const Args extends Fields,
  const In extends Readonly<Record<string, Fields>>,
  const Ev extends Readonly<Record<string, Fields>>,
>(
  name: Name,
  parts: { readonly args: Args; readonly inputs: In; readonly events: Ev },
): Declaration<Name, Args, In, Ev> => ({ name, ...parts });

// ── the messages every process here reads ───────────────────────────────────

/** The first message, sent once by whoever started the process. An init is not a step, so work starts here. */
export const Started = Schema.TaggedStruct("started", {});

const Value = Schema.Union([Schema.String, Schema.Finite]);
export const Values = Schema.Record(Schema.String, Value);
export type Values = typeof Values.Type;

/** One event as its listener hears it: who emitted it, its number in that process's life, its name and its fields. */
export const Heard = Schema.TaggedStruct("heard", {
  from: Schema.String,
  seq: Schema.Finite,
  event: Schema.String,
  fields: Values,
});
export type Heard = typeof Heard.Type;

/** Who sent a typed line. STAND-IN: the package carries no sender on a send, so it travels as plain data here. */
export const Sender = Schema.Struct({ name: Schema.String, kind: Schema.Literals(["person", "agent"]) });

/**
 * One typed line, `@name input --flag value`, as the named process gets it: the input's name, its fields, who sent it
 * and the line as typed. fabsh cannot read from outside what a name is, so every typed line has this one shape, and the
 * receiver checks it against its own inputs.
 */
export const Typed = Schema.TaggedStruct("typed", { name: Schema.String, fields: Values, by: Sender, line: Schema.String });
export type Typed = typeof Typed.Type;

/**
 * The hidden args: the name this process has in its flow, the process that hears its events, or none, and the person it
 * works for: who started its flow, or none for the room's own flow. STAND-IN: the package carries no starter on a start,
 * so it travels as plain data, as a typed line's sender does.
 */
export const hidden = { $as: Schema.String, $listener: Schema.NullOr(Schema.String), $for: Schema.NullOr(Schema.String) };

/**
 * One agent turn's cost, told to the listener when the turn ends, before the turn's events. `cost` is null when the
 * harness reports none (Codex), never zero. STAND-IN: the design says the flow sums each turn's cost, not how it hears
 * it. It is not an event, so no line of a script can name it.
 */
export const Spent = Schema.TaggedStruct("spent", { from: Schema.String, turn: Schema.Finite, cost: Schema.NullOr(Schema.Finite) });
export type Spent = typeof Spent.Type;

// ── emit ────────────────────────────────────────────────────────────────────

/** How many events this process has emitted. Private. */
export const Seq = State.make("events.seq", { schema: Schema.Finite, defaultValue: () => 0 });

/** Every event this process emitted, each one, in order. Private here; the real one is the runner's to keep. */
export const Emitted = State.make("events.log", {
  schema: Schema.Array(Schema.Struct({ seq: Schema.Finite, event: Schema.String, fields: Values })),
  defaultValue: () => [],
});

/** What a trace line is told. Kept outside every journal, so a step run again shows up twice: that is the point. */
export const trace: Array<string> = [];
export const say = (line: string) => Effect.sync(() => void trace.push(line));

const show = (fields: Values) => {
  const parts = Object.entries(fields).map(([k, v]) => `${k}: ${v}`);
  return parts.length === 0 ? "" : ` { ${parts.join(", ")} }`;
};
export const showEvent = (event: string, fields: Values) => `${event}${show(fields)}`;

/** A step that ends on a defect is named in the trace: a prototype that dies silently teaches nothing. */
export const sayCause = (as: string) => (cause: Cause.Cause<unknown>) =>
  Cause.pretty(cause).includes("Crash") ? Effect.void : say(`${as.padEnd(9)}!! a step died: ${Cause.pretty(cause).split("\n")[0]}`);

// ── faults, for the restart runs: which step body dies, and on which of its runs ──

export class Crash extends Error {
  override readonly name = "Crash";
}
const faults = new Map<string, number>();
const runs = new Map<string, number>();
export const resetFaults = (plan: Readonly<Record<string, number>>) => {
  faults.clear();
  runs.clear();
  for (const [key, times] of Object.entries(plan)) faults.set(key, times);
};
/** Dies at `point` of the step that handles `key`, on the first runs the plan names. A planned death says so first. */
export const dieAt = (key: string, point: string, words: string) =>
  Effect.suspend(() => {
    const at = `${key}@${point}`;
    if (!faults.has(at)) return Effect.void;
    const run = (runs.get(at) ?? 0) + 1;
    runs.set(at, run);
    if (run > faults.get(at)!) return Effect.void;
    return Effect.andThen(say(`          !! ${words}`), Effect.die(new Crash(at)));
  });

/** Emits one event from the process whose hidden args these are. */
export const emitAs = (hiddenArgs: { readonly $as: string; readonly $listener: string | null }) =>
  Effect.fn(function* (event: string, fields: Values) {
    const seq = (yield* Seq) + 1;
    yield* Seq.set(seq);
    yield* Emitted.update((log) => [...log, { seq, event, fields }]);
    yield* say(`${hiddenArgs.$as.padEnd(9)}emits ${showEvent(event, fields)}   #${seq}`);
    if (hiddenArgs.$listener === null) return;
    yield* Process.send(Process.Name.make(hiddenArgs.$listener), Heard.make({ from: hiddenArgs.$as, seq, event, fields })).pipe(
      Effect.catchTag("NoProcess", () => say(`${hiddenArgs.$as.padEnd(9)}has no listener alive, the event is kept only in its log`)),
    );
  });

/** Tells the listener what one turn of this process cost. A tool, like `emit`: a step run again tells it once. */
export const spentAs = (hiddenArgs: { readonly $as: string; readonly $listener: string | null }) =>
  Effect.fn(function* (turn: number, cost: number | null) {
    if (hiddenArgs.$listener === null) return;
    yield* Process.send(Process.Name.make(hiddenArgs.$listener), Spent.make({ from: hiddenArgs.$as, turn, cost })).pipe(Effect.catchTag("NoProcess", () => Effect.void));
  });

// ── a declaration becomes a program ─────────────────────────────────────────

type Emit<Ev extends Readonly<Record<string, Fields>>> = <K extends keyof Ev & string>(
  event: K,
  fields: TypeOf<Ev[K]>,
) => Effect.Effect<void, never, any>;

/** The hidden args, as a step reads them. */
export type HiddenArgs = { readonly $as: string; readonly $listener: string | null; readonly $for: string | null };

type HandlersOf<D extends Declaration> = {
  readonly [K in keyof D["inputs"] | "started"]?: (
    fields: K extends keyof D["inputs"] ? TypeOf<D["inputs"][K]> : Record<never, never>,
    given: { readonly args: TypeOf<D["args"]> & HiddenArgs; readonly as: string; readonly emit: Emit<D["events"]> },
  ) => Effect.Effect<void, never, any>;
};

const schemasOf = (fields: Fields) => Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.schema]));

/** The schema of every message a declared program reads: `started` and one tagged struct per input. */
export const inputSchema = (declaration: Declaration) =>
  Schema.Union([
    Started,
    Typed,
    ...Object.entries(declaration.inputs).map(([tag, fields]) => Schema.TaggedStruct(tag, schemasOf(fields) as any)),
  ] as any);

/** Any program made here, as a start takes it. Its types are erased: this is a prototype. */
export type Runnable = Program.Program<string, any, any, never, never, Process, any>;

/** What a program's init is given: its args, hidden ones too. A failed init stops the start: the start answers `not_started`. */
type InitOf<D extends Declaration> = (args: TypeOf<D["args"]> & HiddenArgs) => Effect.Effect<void, any, any>;

/** Gives a declaration its handlers, one per input, and an init when it has one, and makes the real program. */
export const program = <D extends Declaration>(declaration: D, handlers: HandlersOf<D>, init?: InitOf<D>): Runnable => {
  const made = (Program.make(declaration.name, { args: Schema.Struct({ ...schemasOf(declaration.args), ...hidden }) as any }) as any).pipe(
    Program.inputs(inputSchema(declaration) as any, (message: any, { args }: any) => {
      // A typed line names the input in its `name`. The receiver is the gate: a name it does not take is refused here.
      const typed = message._tag === "typed";
      const handler = (handlers as any)[typed ? message.name : message._tag];
      if (handler === undefined) return typed ? say(`${String(args.$as).padEnd(9)}refuses [${message.line}]: it takes no input ${message.name}`) : Effect.void;
      const { _tag, ...rest } = message;
      const fields = typed ? message.fields : rest;
      return handler(fields, { args, as: args.$as, emit: emitAs(args) }).pipe(Effect.tapCause(sayCause(args.$as)));
    }),
  );
  return init === undefined ? made : made.pipe((Program.init as any)(({ args }: any) => init(args)));
};
