import { Result } from "effect";

import type { Kind } from "../Prompt.ts";
import { Line, Value } from "../Syntax.ts";
import type {
  Arg,
  Argument,
  Cap,
  Entry,
  Fault,
  From,
  Hint,
  Input,
  Output,
  Pair,
  ProgramWord,
  Range,
  Reading,
  SourceHandle,
  Start,
  Target,
  Text,
  UnnamedStart,
} from "../Syntax.ts";
import { Cursor, isName, Refused } from "./cursor.ts";
import { fault, locate } from "./location.ts";
import { normalize } from "./normalize.ts";
import { scan } from "./scan.ts";

const does = {
  pause: "holds a job",
  resume: "lets a paused job go on",
  stop: "ends a job",
  kill: "ends a job at once",
} as const;
const controls = ["pause", "resume", "stop", "kill"] as const;
export const words = ["ps", "summon", ...controls, "disconnect", "exit"] as const;
const declarations = ["args", "inputs", "outputs"] as const;
const reserved = new Set<string>(["from", "use", ...words, ...declarations]);
const roomPath = /^(?:\/|~\/|\.\.?\/)|^\.{1,2}$/u;
const count = /^\d+$/u;
const isActor = (text: string) => text.startsWith("@");

const isEdge = Line.isAnyOf(["edge"]);
const isStep = Value.isAnyOf(["step"]);

type ReadingEntry = { readonly reading: Reading; readonly completion?: Cursor["completion"] };

export function parse(
  source: string,
  entry: Entry,
  handle?: SourceHandle,
  position?: number,
): ReadingEntry {
  const scanned = scan(source, handle);
  const cursor = new Cursor(scanned.tokens, source.length, handle, position);
  const { faults } = scanned;
  const nodes: Array<Line> = [];
  const place = ({ code, range }: Fault) => range.start + " " + code;
  const known = new Set(faults.map(place));

  while (cursor.peek().kind !== "end") {
    const token = cursor.peek();
    if (token.kind === "break") {
      if (entry !== "script") {
        const problem = fault("newline", "Submit one line at a time.", token.range);
        faults.push(problem);
        known.add(place(problem));
      }
      cursor.take();
      continue;
    }
    try {
      const node = line(cursor, entry, source);
      if (!cursor.lineEnd()) {
        const duplicate = isEdge(node) && node.cap !== undefined && cursor.at("then");
        cursor.reject(
          duplicate ? "second-fallback" : "trailing-text",
          duplicate ? "An edge has one fallback." : "End the line here.",
          { expected: "end of line" },
        );
      }
      nodes.push(node);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      const problem = error.fault;
      if (!known.has(place(problem))) {
        faults.push(problem);
        known.add(place(problem));
      }
      while (!cursor.lineEnd()) cursor.take();
    }
  }

  faults.sort((first, second) => first.range.start - second.range.start);
  const reading = { source, tokens: scanned.tokens, nodes, normalized: normalize(nodes), faults };
  return cursor.completion === undefined ? { reading } : { reading, completion: cursor.completion };
}

interface Submission {
  readonly source: string;
  readonly entry: Entry;
  readonly handle: SourceHandle | undefined;
  readonly offset: number;
}

const submissions = new WeakMap<UnnamedStart, Submission>();

function* startsIn(nodes: ReadonlyArray<Line>): Iterable<UnnamedStart> {
  for (const node of nodes) {
    const call = Line.matchOrElse(
      node,
      {
        start: (start) => ({ start, args: start.args }),
        summon: ({ start }) => ({ start, args: start.args }),
        input: ({ args }) => ({ start: undefined, args }),
      },
      () => undefined,
    );
    if (call === undefined) continue;
    if (call.start !== undefined) yield call.start;
    const pending = [...call.args];
    while (pending.length > 0) {
      const argument = pending.pop();
      if (argument === undefined || !isStep(argument.value)) continue;
      const { start } = argument.value;
      yield start;
      for (const child of start.args) pending.push(child);
    }
  }
}

/** Read the original text, including any faults, with one grammar for every entry. */
export function read(source: string, entry: Entry, handle?: SourceHandle): Reading {
  const origin = handle === undefined ? undefined : Object.freeze({ ...handle });
  const { reading } = parse(source, entry, origin);
  for (const start of startsIn(reading.nodes)) {
    submissions.set(start, { source, entry, handle: origin, offset: start.range.start });
  }
  return reading;
}

/** The line that a question names. Only a complete stop or kill matches one. A typed input matches by its job and its name, since a person adds the words. */
export function answerLine({ nodes, faults, source }: Reading) {
  const node = faults.length || nodes.length !== 1 ? undefined : nodes[0];
  if (node?._tag === "input") return "@" + node.actor.text + " " + node.input.text;
  return node?._tag === "control" && node.yes
    ? node.action + " @" + node.actor.text + " --yes"
    : source;
}
/** Whether a line answers what waits at another one. A person adds words to a script's input. A restart takes none. */
export const answers = (
  { kind, line }: { readonly kind: Kind; readonly line: string | undefined },
  reading: Reading,
) => {
  const node = reading.nodes[0];
  const words = node?._tag === "input" && node.args.length > 0;
  return answerLine(reading) === line && !(kind === "restart" && words);
};

export function submittedStart(start: UnnamedStart): Result.Result<UnnamedStart, Fault> {
  const submission = submissions.get(start);
  if (submission !== undefined) {
    const { source, entry, handle, offset } = submission;
    const { reading } = parse(source, entry, handle);
    const problem = reading.faults[0];
    if (problem !== undefined) return Result.fail(problem);
    for (const original of startsIn(reading.nodes)) {
      if (original.range.start === offset) return Result.succeed(original);
    }
  }
  return Result.fail(
    fault("unsubmitted-start", "Read the source before checking this start.", start.range),
  );
}

/** Ask the grammar what fits at a UTF-16 cursor in the original text. */
export function hint(source: string, entry: Entry, cursor: number, handle?: SourceHandle): Hint {
  const position = Number.isFinite(cursor)
    ? Math.max(0, Math.min(source.length, Math.trunc(cursor)))
    : 0;
  const { reading, completion } = parse(source, entry, handle, position);
  const refusal =
    reading.faults.find(({ range }) => range.start <= position && position <= range.end) ??
    reading.faults.find(
      ({ code, range }) =>
        code === "quote" &&
        reading.tokens.some(
          (token) =>
            token.kind === "quoted" &&
            token.range.start === range.start &&
            position <= token.range.end &&
            position >= range.start,
        ),
    );
  if (refusal !== undefined) {
    const { expected, actor, room, range } = refusal;
    return {
      range,
      refusal,
      ...(expected === undefined ? {} : { expected }),
      ...(actor === undefined ? {} : { actor }),
      ...(room === undefined ? {} : { room }),
    };
  }
  if (completion !== undefined) {
    const { call: _call, ...hint } = completion;
    return hint;
  }
  const range = locate(handle)(position, position);
  if (source.trim() === "" && entry === "prompt") return { range, expected: "waiting question" };
  return { range };
}

function line(cursor: Cursor, entry: Entry, source: string): Line {
  const first = cursor.peek();
  const done = () => cursor.span(first.range);
  if (first.kind === "post") {
    cursor.take();
    return { _tag: "post", text: first.text, range: first.range };
  }
  if (cursor.eat("from")) return imports(cursor, first.range);
  if (cursor.at("use")) {
    if (entry !== "script")
      cursor.reject("script-only", "Declare a required actor in a script.", { expected: "from" });
    cursor.take({ expected: "use" });
    const actor = cursor.name("@", { expected: "actor" });
    return { _tag: "requirement", actor, range: done() };
  }
  for (const kind of declarations) {
    if (!cursor.at(kind)) continue;
    if (entry !== "script") cursor.reject("script-only", "Use this declaration in a script.");
    cursor.take({ expected: kind });
    return declaration(cursor, kind, first.range);
  }
  if (isActor(first.text) && first.kind === "word") return addressed(cursor, entry);
  if (cursor.eat("summon")) return { _tag: "summon", start: start(cursor), range: done() };
  for (const action of controls) {
    if (!cursor.eat(action)) continue;
    if (action === "stop" && cursor.eat("--request")) {
      return { _tag: "cancel", request: cursor.name("", { expected: "request" }), range: done() };
    }
    const actor = cursor.name("@", { expected: "actor" });
    if (entry !== "script" && cursor.at(":")) {
      const { range } = edge(cursor, entry, actor);
      const connection = source.slice(range.start, range.end);
      throw new Refused(
        fault(
          "connection",
          `${action} ${does[action]}. To remove a connection: disconnect ${connection}`,
          range,
        ),
      );
    }
    const yes = action === "stop" || action === "kill" ? cursor.eat("--yes") : undefined;
    return {
      _tag: "control",
      action,
      actor,
      ...(yes === undefined ? {} : { yes: { text: yes.text, range: yes.range } }),
      range: done(),
    };
  }
  if (cursor.at("disconnect")) {
    if (entry === "script") cursor.reject("prompt-only", "Type disconnect at a room's prompt.");
    cursor.take({ expected: "disconnect" });
    if (cursor.lineEnd()) {
      cursor.offer({ expected: "actor" });
      return { _tag: "disconnect", range: done() };
    }
    const other = () =>
      cursor.reject(
        "connection",
        "disconnect takes a connection, such as disconnect @ci: passed -> @reviewer.check",
        { expected: "actor" },
      );
    if (!isActor(cursor.peek().text)) other();
    const actor = cursor.name("@", { expected: "actor" });
    if (!cursor.at(":")) other();
    return { _tag: "disconnect", edge: edge(cursor, entry, actor), range: done() };
  }
  for (const action of ["ps", "exit"] as const) {
    if (cursor.eat(action)) return { _tag: "word", action, range: done() };
  }
  return { _tag: "start", ...start(cursor) };
}

function imports(cursor: Cursor, start: Range): Line {
  const candidate = cursor.peek();
  if (!roomPath.test(candidate.text) || candidate.text.includes("//")) {
    cursor.reject("room", "Choose an absolute or relative room path.", {
      expected: "room",
      hint: "A dot selects the current room.",
    });
  }
  const room = cursor.word({ expected: "room" });
  cursor.want("use");
  const names = list(cursor, () => cursor.name("", { expected: "import", room: room.text }));
  return { _tag: "imports", room, names, range: cursor.span(start) };
}

function list<A>(cursor: Cursor, item: () => A): ReadonlyArray<A> {
  const items = [item()];
  while (cursor.eat(",")) items.push(item());
  return items;
}

function pairs(cursor: Cursor, actor: boolean): ReadonlyArray<Pair> {
  const open = cursor.want("{");
  const entries = cursor.at("}")
    ? []
    : list(cursor, () => {
        const field = cursor.name("", { expected: "field" });
        cursor.want(":");
        const value = actor
          ? cursor.name("@", { expected: "actor" })
          : cursor.name("", { expected: "field" });
        return { field, value };
      });
  cursor.want("}", [open.range]);
  return entries;
}

function program(cursor: Cursor): ProgramWord {
  const { text } = cursor.peek();
  if (reserved.has(text))
    cursor.reject("step", "A Step contains one unnamed program start.", { expected: "program" });
  return text.startsWith("$")
    ? { _tag: "reference", ...cursor.name("$", { expected: "argument reference" }) }
    : { _tag: "program", ...cursor.name("", { expected: "program" }) };
}

function start(cursor: Cursor): Start {
  const name = program(cursor);
  const args = argumentsOf(cursor, { program: name.text });

  const bindings = cursor.eat("with") ? pairs(cursor, true) : undefined;
  const alias = cursor.eat("as") ? cursor.name("", { expected: "new actor name" }) : undefined;
  return {
    program: name,
    args,
    ...(bindings === undefined ? {} : { bindings }),
    ...(alias === undefined ? {} : { alias }),
    range: cursor.span(name.range),
  };
}

function simpleValue(cursor: Cursor): Value {
  const token = cursor.peek();
  if (token.kind === "quoted") {
    cursor.take({ expected: "value" });
    return { _tag: "quoted", text: token.text, range: token.range };
  }
  if (isActor(token.text)) return { _tag: "actor", ...cursor.name("@", { expected: "value" }) };
  if (token.text.startsWith("$"))
    return { _tag: "reference", ...cursor.name("$", { expected: "value" }) };
  return { _tag: "word", ...cursor.word({ expected: "value" }) };
}

function argumentsOf(
  cursor: Cursor,
  owner: { program: string } | { actor: string; input: string },
): ReadonlyArray<Argument> {
  const args: Array<Argument> = [];
  // Each frame is an argument waiting for its child to close. No source string is parsed again.
  const stack: Array<{ name: Text; open: Range; program: ProgramWord; args: Array<Argument> }> = [];
  while (true) {
    const frame = stack.at(-1);
    const fields = frame?.args ?? args;
    cursor.call = frame
      ? { program: frame.program.text, args: fields }
      : { ...owner, args: fields };
    if (cursor.flag()) {
      const name = cursor.name("--", { expected: "argument name" });
      cursor.call = { ...cursor.call, field: name.text };
      if (cursor.lineEnd() || cursor.flag() || cursor.at(")")) {
        cursor.reject("missing-value", "Supply a value for this argument.", {
          expected: "value",
          related: [name.range],
        });
      }
      if (cursor.peek().range.start === name.range.end) {
        cursor.reject("gap", "Put a space before the value.", {
          expected: "value",
          related: [name.range],
        });
      }
      const open = cursor.eat("(");
      if (open !== undefined) {
        stack.push({ name, open: open.range, program: program(cursor), args: [] });
      } else {
        const value = simpleValue(cursor);
        fields.push({ name, value });
        if (!cursor.lineEnd() && !cursor.at(")") && cursor.peek().range.start === value.range.end) {
          cursor.reject("gap", "Put a space after the value.", { expected: "space" });
        }
      }
      continue;
    }
    if (cursor.lineEnd() || cursor.at(")"))
      cursor.offer({
        expected: !frame && "program" in owner ? "argument, with or as" : "argument name",
      });
    cursor.call = undefined;
    if (frame === undefined) return args;

    const bindings = cursor.eat("with") ? pairs(cursor, true) : undefined;
    if (cursor.at("as")) cursor.reject("named-step", "Leave the Step unnamed.", { expected: ")" });
    const start: UnnamedStart = {
      program: frame.program,
      args: frame.args,
      ...(bindings === undefined ? {} : { bindings }),
      range: cursor.span(frame.program.range),
    };
    const close = cursor.want(")", [frame.open]);
    const range = cursor.range(frame.open.start, close.range.end);
    stack.pop();
    (stack.at(-1)?.args ?? args).push({ name: frame.name, value: { _tag: "step", range, start } });
    if (!cursor.lineEnd() && !cursor.at(")") && cursor.peek().range.start === range.end) {
      cursor.reject("gap", "Put a space after the value.", { expected: "space" });
    }
  }
}

function namesAtDot(text: string): { owner: string; field: string } | undefined {
  const dot = text.indexOf(".");
  if (dot < 1) return undefined;
  const owner = text.slice(0, dot);
  const field = text.slice(dot + 1);
  return isName(owner) && isName(field) ? { owner, field } : undefined;
}

function qualified(cursor: Cursor, actor: boolean): { owner: Text; field: Text; range: Range } {
  const token = cursor.peek();
  const names = namesAtDot(actor ? token.text.slice(1) : token.text);
  const expected = actor ? "@actor.input" : "name.field";
  if (token.kind !== "word" || (actor && !isActor(token.text)) || names === undefined) {
    cursor.reject("qualified-name", "Give two names separated by a dot.", { expected });
  }
  cursor.take({ expected });
  const separator = token.range.start + names.owner.length + Number(actor);
  return {
    owner: { text: names.owner, range: cursor.range(token.range.start, separator) },
    field: { text: names.field, range: cursor.range(separator + 1, token.range.end) },
    range: token.range,
  };
}

function fromEvent(cursor: Cursor, actor: Text): From {
  const event = cursor.name("", { expected: "event", actor: actor.text });
  return { actor, event, range: cursor.span(actor.range) };
}

function target(cursor: Cursor): Target {
  const first = cursor.peek();
  const question = cursor.eat("?");
  if (question !== undefined) cursor.want("->", [question.range]);
  if (question !== undefined || isActor(cursor.peek().text)) {
    const { owner: actor, field: input } = qualified(cursor, true);
    const map = cursor.at("{") ? pairs(cursor, false) : undefined;
    return {
      _tag: question === undefined ? "send" : "question",
      actor,
      input,
      ...(map === undefined ? {} : { map }),
      range: cursor.span(first.range),
    };
  }
  const event = cursor.name("", { expected: "destination" });
  if (cursor.eat("!")) return { _tag: "ending", event, range: cursor.span(first.range) };
  const map = cursor.at("{") ? pairs(cursor, false) : undefined;
  return {
    _tag: "event",
    event,
    ...(map === undefined ? {} : { map }),
    range: cursor.span(first.range),
  };
}

function cap(cursor: Cursor, entry: Entry, start: Range): Cap {
  const candidate = cursor.peek().text;
  if (!count.test(candidate) || !Number.isSafeInteger(Number(candidate)) || Number(candidate) < 1) {
    cursor.reject("count", "Use a positive whole count.", { expected: "count" });
  }
  const countValue = cursor.word({ expected: "count" });
  let refill: From | undefined;
  if (cursor.eat("per")) {
    const actor = cursor.name("@", { expected: "actor" });
    cursor.want(":");
    refill = fromEvent(cursor, actor);
  }
  if (entry === "script" && cursor.peek().kind === "break" && cursor.at("then", 1)) cursor.take();
  cursor.want("then");
  cursor.want("->");
  const otherwise = target(cursor);
  return {
    count: countValue,
    ...(refill === undefined ? {} : { refill }),
    otherwise,
    range: cursor.span(start),
  };
}

function addressed(cursor: Cursor, entry: Entry): Line {
  const actor = cursor.name("@", { expected: "actor" });
  if (!cursor.at(":")) {
    const input = cursor.name("", { expected: "input", actor: actor.text });
    return {
      _tag: "input",
      actor,
      input,
      args: argumentsOf(cursor, { actor: actor.text, input: input.text }),
      range: cursor.span(actor.range),
    };
  }
  return edge(cursor, entry, actor);
}

function edge(cursor: Cursor, entry: Entry, actor: Text): Extract<Line, { _tag: "edge" }> {
  cursor.want(":");
  const from = fromEvent(cursor, actor);
  cursor.want("->");
  const to = target(cursor);
  const max = cursor.eat("max");
  const limit = max === undefined ? undefined : cap(cursor, entry, max.range);
  return {
    _tag: "edge",
    from,
    to,
    ...(limit === undefined ? {} : { cap: limit }),
    range: cursor.span(actor.range),
  };
}

function declaration(cursor: Cursor, kind: "args" | "inputs" | "outputs", start: Range): Line {
  const more = (ahead: number) => {
    if (kind === "args") return cursor.flag(ahead);
    const token = cursor.peek(ahead);
    if (token.kind !== "word" || !isName(token.text)) return false;
    if (kind === "outputs") return cursor.at("{", ahead + 1);
    const next = cursor.peek(ahead + 1);
    return next.kind === "word" && namesAtDot(next.text) !== undefined;
  };
  const items = <A>(item: () => A): ReadonlyArray<A> => {
    const found = [item()];
    if (cursor.peek().kind === "break" && more(1)) cursor.take();
    while (more(0)) {
      found.push(item());
      if (cursor.peek().kind === "break" && more(1)) cursor.take();
    }
    return found;
  };
  if (kind === "args") {
    const args = items<Arg>(() => {
      const name = cursor.name("--", { expected: "argument name" });
      const typed = !cursor.at("=") && !cursor.lineEnd() && !cursor.flag();
      const type = typed ? qualified(cursor, false) : undefined;
      const asked = cursor.eat("=") ? qualified(cursor, true) : undefined;
      return {
        name,
        ...(type && { type: { program: type.owner, field: type.field, range: type.range } }),
        ...(asked && { default: { actor: asked.owner, field: asked.field, range: asked.range } }),
      };
    });
    return { _tag: "args", items: args, range: cursor.span(start) };
  }
  if (kind === "inputs") {
    const inputs = items<Input>(() => {
      const name = cursor.name("", { expected: "input" });
      const { owner: step, field: input } = qualified(cursor, false);
      return { name, step, input, range: cursor.span(name.range) };
    });
    return { _tag: "inputs", items: inputs, range: cursor.span(start) };
  }
  const outputs = items<Output>(() => {
    const name = cursor.name("", { expected: "output" });
    const open = cursor.want("{");
    const fields = cursor.at("}") ? [] : list(cursor, () => cursor.name("", { expected: "field" }));
    cursor.want("}", [open.range]);
    return { name, fields, range: cursor.span(name.range) };
  });
  return { _tag: "outputs", items: outputs, range: cursor.span(start) };
}
