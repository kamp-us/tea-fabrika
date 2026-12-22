import type { Program } from "@kalfa/program";
import { Result, Schema, SchemaAST } from "effect";

import {
  badValue,
  decode,
  inputFields,
  ordinaryCandidates,
  ProgramSelection,
  shapesOf,
  Step,
  type Field,
} from "./internal/fields.ts";
import { fault, locate } from "./internal/location.ts";
import { argsOf, described, sizeOf } from "./internal/programs.ts";
import { read, submittedStart } from "./internal/read.ts";
import { type Purse, spend, uncounted } from "./internal/work.ts";
import {
  Line,
  ProgramWord,
  Reading,
  Value,
  type Argument,
  type Entry,
  type Fault,
  type Pair,
  type Range,
  type SourceHandle,
  type Text,
  type UnnamedStart,
} from "./Syntax.ts";
import type { Traced } from "./Uses.ts";

export interface Selected {
  readonly declaration: Program.Declaration;
  readonly version: string;
  readonly source?: NonNullable<ProgramSelection["source"]>;
  /** A permitted location to include in refusals about this selection. */
  readonly origin?: Range;
  /** A nested script's uses, filled by its host. A leaf's come from its needs. */
  readonly uses?: ReadonlyArray<Traced>;
}

export interface Choices {
  readonly programs: ReadonlyMap<string, Selected>;
  readonly actors: ReadonlyMap<string, Selected>;
  /** Explicit names the host still needs to resolve, including program-or-text fields. */
  readonly imports?: ReadonlySet<string>;
}

const isReference = ProgramWord.isAnyOf(["reference"]);
const isStep = Value.isAnyOf(["step"]);
const hasReference = Value.isAnyOf(["reference"]);
const isWord = Value.isAnyOf(["word"]);

const Checked = Schema.TaggedUnion({
  start: { start: Step, alias: Schema.optionalKey(Schema.String) },
  summon: { start: Step, alias: Schema.optionalKey(Schema.String) },
  input: {
    actor: Schema.String,
    program: ProgramSelection,
    input: Schema.String,
    payload: Schema.Record(Schema.String, Schema.Unknown),
  },
  syntax: { reading: Reading },
});
export type Checked = typeof Checked.Type;

type Answer<A> = Result.Result<A, Fault>;
type Payload = Readonly<Record<string, unknown>>;

function select(
  name: Text,
  choices: ReadonlyMap<string, Selected>,
  program: boolean,
): Answer<Selected> {
  const selected = choices.get(name.text);
  if (selected === undefined)
    return Result.fail(
      fault(
        program ? "unknown-program" : "unknown-actor",
        "There is no selection for this name.",
        name.range,
      ),
    );
  const inspected = described(selected.declaration);
  if (
    Result.isFailure(inspected) ||
    (program && inspected.success.name !== name.text) ||
    selected.version.length === 0
  ) {
    return Result.fail(
      fault("declaration", "The selected declaration or version is invalid.", name.range, {
        related: selected.origin === undefined ? [] : [selected.origin],
      }),
    );
  }
  return Result.succeed(selected);
}

const identity = ({ declaration, version, source }: Selected): ProgramSelection => ({
  name: declaration.name,
  version,
  ...(source ? { source: { room: source.room, registration: source.registration } } : {}),
});

function repeated(name: Text, first: Range): Fault {
  return fault("duplicate", "Supply this name once.", name.range, { related: [first] });
}

function bindingsOf(bindings: ReadonlyArray<Pair>): Answer<Step["bindings"]> {
  const seen = new Map<string, Range>();
  for (const { field } of bindings) {
    const first = seen.get(field.text);
    if (first !== undefined) return Result.fail(repeated(field, first));
    seen.set(field.text, field.range);
  }
  return Result.succeed(
    bindings.map(({ field, value }) => ({ role: field.text, actor: value.text })),
  );
}

interface Call {
  readonly args: ReadonlyArray<Argument>;
  readonly fields: ReadonlyMap<string, Field>;
  readonly subject: Text;
  readonly range: Range;
  readonly selected: Selected;
  readonly payload: Field;
}

interface StartCall extends Call {
  readonly bindings: Step["bindings"];
}

// One start takes about as long as reading this many lines.
const STARTED = 20;
// Freezing a start's values goes down into each step inside another. So a step costs more the deeper it sits, and a script is
// refused for its size long before that way down gets too long.
const NESTED = 20;
function startCall(start: UnnamedStart, choices: Choices, work: Purse): Answer<StartCall> {
  const { program } = start;
  if (isReference(program)) {
    return Result.fail(
      fault(
        "reference",
        "A script must resolve this program reference before checking the start.",
        program.range,
      ),
    );
  }
  const found = select(program, choices.programs, true);
  if (Result.isFailure(found)) return Result.fail(found.failure);
  const bindings = bindingsOf(start.bindings ?? []);
  if (Result.isFailure(bindings)) return Result.fail(bindings.failure);
  const selected = found.success;
  const { fields, schema } = argsOf(selected.declaration);
  // Checking a start reads each argument of its program, given or not.
  spend(work, STARTED + 2 * fields.size);
  return Result.succeed({
    args: start.args,
    fields,
    payload: schema,
    subject: program,
    range: start.range,
    selected,
    bindings: bindings.success,
  });
}

const withOrigin = (problem: Fault, selected: Selected): Fault =>
  selected.origin === undefined
    ? problem
    : { ...problem, related: [...problem.related, selected.origin] };

// Inspection, and a start that leaves a default out, put this marker in a frame. Never hand it to a child or codec.
export const unresolved = Symbol("unresolved argument");
function finish(call: Call, values: ReadonlyMap<string, unknown>): Answer<Payload> {
  const entries: Array<[string, unknown]> = [];
  for (const [name, field] of call.fields) {
    if (values.has(name)) {
      entries.push([name, values.get(name)]);
      continue;
    }
    if (!SchemaAST.isOptional(SchemaAST.toType(field.ast))) {
      const last = call.args.at(-1)?.value.range ?? call.subject.range;
      return Result.fail(
        fault(
          "required-argument",
          "Supply the required arguments.",
          locate(last.source)(last.end, last.end),
          { expected: "argument", related: [call.subject.range] },
        ),
      );
    }
  }
  const payload = Object.fromEntries(entries);
  if (entries.some(([, value]) => value === unresolved)) return Result.succeed(payload);
  const accepted = Schema.decodeUnknownResult(Schema.toType(call.payload), {
    onExcessProperty: "error",
  })(payload);
  return Result.isFailure(accepted)
    ? Result.fail(
        fault("payload", "The arguments do not fit the declaration together.", call.range),
      )
    : Result.succeed(payload);
}

type ReturnTo = { readonly field: Field; readonly arg: Argument; readonly child: StartCall };
type Frame = {
  readonly call: Call;
  readonly values: Map<string, unknown>;
  readonly names: Map<string, Range>;
  readonly returnTo?: ReturnTo;
  index: number;
};

const frame = (call: Call, returnTo?: ReturnTo): Frame => ({
  call,
  values: new Map(),
  names: new Map(),
  index: 0,
  ...(returnTo === undefined ? {} : { returnTo }),
});

const step = (call: StartCall, args: Payload): Step => ({
  program: identity(call.selected),
  bindings: call.bindings,
  args,
});

function argumentsFor(
  root: Call,
  choices: Choices,
  work: Purse,
  substitutions?: Payload | typeof unresolved,
): Answer<Payload> {
  // A child becomes a candidate only after its own declarations and fields pass.
  const parents: Array<Frame> = [];
  let current = frame(root);
  while (true) {
    const { call, values, names, returnTo } = current;
    const argument = call.args[current.index++];
    if (argument === undefined) {
      const finished = finish(call, values);
      if (Result.isFailure(finished))
        return Result.fail(withOrigin(finished.failure, call.selected));
      const parent = parents.pop();
      if (parent === undefined || returnTo === undefined) return finished;
      if (Object.values(finished.success).includes(unresolved)) {
        current = parent;
        current.values.set(returnTo.arg.name.text, unresolved);
        continue;
      }
      const child = step(returnTo.child, finished.success);
      const decoded = decode(returnTo.field, returnTo.arg.value, [child]);
      if (Result.isFailure(decoded))
        return Result.fail(withOrigin(decoded.failure, parent.call.selected));
      current = parent;
      current.values.set(returnTo.arg.name.text, decoded.success);
      continue;
    }

    const { name, value } = argument;
    const first = names.get(name.text);
    if (first !== undefined) return Result.fail(withOrigin(repeated(name, first), call.selected));
    names.set(name.text, name.range);
    const field = call.fields.get(name.text);
    if (field === undefined) {
      return Result.fail(
        withOrigin(
          fault("unknown-argument", "The declaration has no field with this name.", name.range),
          call.selected,
        ),
      );
    }
    spend(work, 10 + sizeOf(field) + NESTED * parents.length);
    const shapes = shapesOf(field);
    if (isStep(value)) {
      if (!shapes.has("step")) return Result.fail(withOrigin(badValue(value), call.selected));
      const child = startCall(value.start, choices, work);
      if (Result.isFailure(child)) return Result.fail(child.failure);
      parents.push(current);
      current = frame(child.success, { field, arg: argument, child: child.success });
      continue;
    }
    if (
      hasReference(value) &&
      (substitutions === unresolved || substitutions?.[value.text] === unresolved)
    ) {
      values.set(name.text, unresolved);
      continue;
    }
    let candidates =
      substitutions !== unresolved &&
      hasReference(value) &&
      substitutions &&
      Object.hasOwn(substitutions, value.text)
        ? [substitutions[value.text]]
        : ordinaryCandidates(value, shapes);
    if (isWord(value) && shapes.has("program")) {
      const selected = select(value, choices.programs, true);
      if (Result.isSuccess(selected)) candidates = [identity(selected.success), ...candidates];
      else if (candidates.length === 0 || choices.imports?.has(value.text))
        return Result.fail(selected.failure);
    }
    const decoded = decode(field, value, candidates);
    if (Result.isFailure(decoded)) return Result.fail(withOrigin(decoded.failure, call.selected));
    values.set(name.text, decoded.success);
  }
}

/** Inspect each literal and required field, including in nested calls with unresolved arguments. */
export function inspectCall(start: UnnamedStart, choices: Choices, work: Purse): Answer<void> {
  return Result.flatMap(startCall(start, choices, work), (call) =>
    Result.map(argumentsFor(call, choices, work, unresolved), () => undefined),
  );
}

export function checkCall(
  start: UnnamedStart,
  choices: Choices,
  substitutions?: Payload,
  work: Purse = uncounted(),
): Answer<Step> {
  return Result.flatMap(startCall(start, choices, work), (call) =>
    Result.map(argumentsFor(call, choices, work, substitutions), (args) => step(call, args)),
  );
}

/** Check a start from a reading after rereading the complete original submission. */
export function checkStart(start: UnnamedStart, choices: Choices): Answer<Step> {
  return Result.flatMap(submittedStart(start), (original) => checkCall(original, choices));
}

function checkInput(
  node: Extract<Line, { readonly _tag: "input" }>,
  choices: Choices,
): Answer<Checked> {
  const found = select(node.actor, choices.actors, false);
  if (Result.isFailure(found)) return Result.fail(found.failure);
  const selected = found.success;
  const inputs = selected.declaration.inputs;
  const payload = Object.hasOwn(inputs, node.input.text) ? inputs[node.input.text] : undefined;
  const fields = payload === undefined ? undefined : inputFields(payload);
  if (payload === undefined || fields === undefined) {
    return Result.fail(
      withOrigin(
        fault(
          payload === undefined ? "unknown-input" : "input-schema",
          payload === undefined
            ? "The actor does not declare this input."
            : "This input needs a declared struct.",
          node.input.range,
        ),
        selected,
      ),
    );
  }
  return Result.map(
    argumentsFor(
      {
        args: node.args,
        fields,
        subject: node.input,
        range: node.range,
        selected,
        payload,
      },
      choices,
      uncounted(),
    ),
    (payload): Checked => ({
      _tag: "input",
      actor: node.actor.text,
      program: identity(selected),
      input: node.input.text,
      payload,
    }),
  );
}

/** Read the submission in full before checking any concrete call. Files retain syntax for the script checker. */
export function check(
  source: string,
  entry: Entry,
  choices: Choices,
  handle?: SourceHandle,
): Answer<Checked> {
  const reading = read(source, entry, handle);
  const problem = reading.faults[0];
  if (problem !== undefined) return Result.fail(problem);
  const node = reading.nodes[0];
  if (entry === "script" || node === undefined) return Result.succeed({ _tag: "syntax", reading });
  return Line.matchOrElse(
    node,
    {
      start: (start) =>
        Result.map(checkCall(start, choices), (checked): Checked => ({
          _tag: "start",
          start: checked,
          ...(start.alias === undefined ? {} : { alias: start.alias.text }),
        })),
      summon: ({ start }) =>
        Result.map(checkCall(start, choices), (checked): Checked => ({
          _tag: "summon",
          start: checked,
          ...(start.alias === undefined ? {} : { alias: start.alias.text }),
        })),
      input: (input) => checkInput(input, choices),
    },
    (): Answer<Checked> => Result.succeed({ _tag: "syntax", reading }),
  );
}
