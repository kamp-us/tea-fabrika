// PROTOTYPE, throwaway, never merged. From the text of a `.fab` script, or one typed line, to flow data.
//
// One reader for both: a script is its lines read top to bottom, and a typed line is a script of one line. A line that
// starts with white space carries on the line before it. `//` starts a comment.
import type { Call, Edge, FlowData, Step, Target } from "./data.ts";
import type { Declarations } from "./data.ts";
import { lookup } from "./declare.ts";

interface Use {
  readonly folder: string;
  readonly names: ReadonlyArray<string>;
}

interface ArgLine {
  readonly name: string;
  /** `build.ticket`: the program and the arg whose type this arg borrows. */
  readonly like: { readonly program: string; readonly arg: string } | null;
  readonly fallback: string | null;
}

/**
 * `inputs fix builder.fix`: an input the script itself takes, and the step's input it goes to. It is shaped like the
 * `args` line. A mapping is written as on an edge, `{ notes: why }`, and
 * names the step's field first.
 */
interface InputLine {
  readonly name: string;
  readonly to: string;
  readonly input: string;
  readonly wrote: Readonly<Record<string, string>>;
  readonly text: string;
}

interface Script {
  readonly requires: ReadonlyArray<string>;
  readonly calls: ReadonlyArray<Call>;
  readonly uses: ReadonlyArray<Use>;
  readonly args: ReadonlyArray<ArgLine>;
  readonly inputs: ReadonlyArray<InputLine>;
  readonly outputs: ReadonlyArray<string>;
  readonly steps: ReadonlyArray<Step>;
  readonly edges: ReadonlyArray<
    Omit<Edge, "target" | "cap"> & {
      readonly target: Loose;
      readonly cap: {
        max: number;
        per: { step: string; event: string } | null;
        exhausted: Loose;
      } | null;
    }
  >;
}

/** A target as written: the mapping holds only what the line wrote. `resolve` fills the rest from the declarations. */
type Loose =
  | {
      readonly _tag: "send";
      readonly to: string;
      readonly input: string;
      readonly wrote: Readonly<Record<string, string>>;
    }
  | { readonly _tag: "end"; readonly ending: "done" | "stopped" }
  | {
      readonly _tag: "hole";
      readonly destination: { readonly to: string; readonly input: string } | null;
    }
  | {
      readonly _tag: "emit";
      readonly event: string;
      readonly wrote: Readonly<Record<string, string>>;
    };

class ParseError extends Error {
  override readonly name = "ParseError";
}

/** The logical lines of a text: comments gone, a line that starts with white space joined to the one before. */
const lines = (text: string): ReadonlyArray<string> => {
  const joined: Array<string> = [];
  for (const raw of text.split("\n")) {
    const line = raw
      .trimEnd()
      .replace(/\/\/.*$/u, "")
      .trimEnd();
    if (line.trim() === "") continue;
    if (/^\s/u.test(line) && joined.length > 0) joined[joined.length - 1] += ` ${line.trim()}`;
    else joined.push(line.trim());
  }
  return joined;
};

const target = (text: string, line: string): Loose => {
  const word = text.trim();
  if (word === "?") return { _tag: "hole", destination: null };
  const asked = /^\?(?:\s*->\s*|\s+)@([\w-]+)\.(\w+)$/u.exec(word);
  // The form without the second arrow is kept for the earlier prototype comparison.
  if (asked !== null) return { _tag: "hole", destination: { to: asked[1]!, input: asked[2]! } };
  if (word === "done!" || word === "stopped!")
    return { _tag: "end", ending: word === "done!" ? "done" : "stopped" };
  if (word === "done" || word === "stopped")
    throw new ParseError(`[${line}] an ending takes a bang: ${word}!`);
  const send = /^@([\w-]+)\.(\w+)(?:\s*\{(.*)\})?$/u.exec(word);
  const emit = /^(\w+)(?:\s*\{(.*)\})?$/u.exec(word);
  if (send === null && emit !== null)
    return { _tag: "emit", event: emit[1]!, wrote: pairs(emit[2] ?? "") };
  if (send === null)
    throw new ParseError(
      `[${line}] expected @name.input, ? -> @name.input, an event, done!, stopped!, or ? after a cap; got ${word}`,
    );
  const wrote = pairs(send[3] ?? "");
  return { _tag: "send", to: send[1]!, input: send[2]!, wrote };
};

const edge = (line: string, id: string): Script["edges"][number] => {
  const whole = /^@([\w/-]+):\s*(\w+)\s*->\s*(.+)$/u.exec(line);
  if (whole === null) throw new ParseError(`[${line}] an edge reads @name: event -> target`);
  const parts = whole[3]!.split(/\s+then\s*->\s*/u);
  if (parts.length > 2) throw new ParseError(`[${line}] an edge takes one then`);
  const [main, then] = parts as [string, string | undefined];
  const capped = /^(.+?)\s+max\s+(\d+)(?:\s+per\s+@([\w/-]+):\s*(\w+))?$/u.exec(main);
  if (capped === null && then !== undefined)
    throw new ParseError(`[${line}] then needs a cap before it`);
  if (capped !== null && (!Number.isSafeInteger(Number(capped[2])) || Number(capped[2]) < 1))
    throw new ParseError(`[${line}] max takes a positive integer`);
  if (capped !== null && then === undefined)
    throw new ParseError(`[${line}] a cap needs a then: where the event goes once it is used up`);
  return {
    id,
    from: whole[1]!,
    event: whole[2]!,
    text: line.replace(/\s+/gu, " "),
    target: target(capped === null ? main : capped[1]!, line),
    cap:
      capped === null
        ? null
        : {
            max: Number(capped[2]),
            per: capped[3] === undefined ? null : { step: capped[3], event: capped[4]! },
            exhausted: target(then!, line),
          },
  };
};

const flags = (words: ReadonlyArray<string>, line: string): Record<string, string> => {
  const found: Record<string, string> = Object.create(null);
  for (let at = 0; at < words.length; at += 2) {
    const flag = words[at]!;
    const value = words[at + 1];
    if (!/^--[\w-]+$/u.test(flag) || value === undefined || value.startsWith("--"))
      throw new ParseError(`[${line}] args are spelled --name value`);
    if (Object.hasOwn(found, flag.slice(2)))
      throw new ParseError(`[${line}] duplicate arg ${flag}`);
    found[flag.slice(2)] = value;
  }
  return found;
};

const step = (line: string): Step => {
  const words = line.split(/\s+/u);
  const as = words.indexOf("as");
  // The experiment models addressed steps only. An unnamed step is valid fabsh, but cannot be addressed.
  if (as === -1)
    throw new ParseError(
      `[${line}] unnamed steps are unsupported in this prototype; add as to reference a step`,
    );
  const name = words[as + 1];
  if (name === undefined || !/^[\w-]+$/u.test(name) || as !== words.length - 2)
    throw new ParseError(`[${line}] as takes one name, at the end`);
  return {
    program: words[0]!,
    name,
    args: flags(words.slice(1, as), line),
  };
};

const readList = (source: string, pattern: RegExp): ReadonlyArray<RegExpMatchArray> => {
  let consumed = 0;
  const matches = [...source.matchAll(pattern)];
  for (const match of matches) {
    if (source.slice(consumed, match.index).trim() !== "")
      throw new ParseError(`invalid declaration: ${source}`);
    consumed = match.index! + match[0].length;
  }
  if (source.slice(consumed).trim() !== "" || matches.length === 0)
    throw new ParseError(`invalid declaration: ${source}`);
  return matches;
};

const argLines = (line: string): ReadonlyArray<ArgLine> =>
  readList(
    line.slice("args ".length),
    /--(\w+)(?:\s+(\w+)\.(\w+))?(?:\s*=\s*((?!--)\S+))?(?=\s|$)/gu,
  ).map((match) => ({
    name: match[1]!,
    like: match[2] === undefined ? null : { program: match[2], arg: match[3]! },
    fallback: match[4] ?? null,
  }));

const pairs = (text: string): Record<string, string> => {
  const result: Record<string, string> = Object.create(null);
  if (!text.trim()) return result;
  for (const pair of text.split(",")) {
    const match = /^\s*(\w+)\s*:\s*(\w+)\s*$/u.exec(pair);
    if (!match || Object.hasOwn(result, match[1]!))
      throw new ParseError(`invalid field mapping: ${pair.trim()}`);
    result[match[1]!] = match[2]!;
  }
  return result;
};

const inputLines = (line: string): ReadonlyArray<InputLine> =>
  readList(line.slice("inputs ".length), /(\w+)\s+([\w-]+)\.(\w+)(?:\s*\{([^}]*)\})?/gu).map(
    (match) => ({
      name: match[1]!,
      to: match[2]!,
      input: match[3]!,
      wrote: pairs(match[4] ?? ""),
      text: `inputs ${match[0].replace(/\s+/gu, " ")}`,
    }),
  );

/** Reads a script's text. */
export const parse = (text: string): Script => {
  const requires: string[] = [];
  const calls: Call[] = [];
  const uses: Array<Use> = [];
  const args: Array<ArgLine> = [];
  const inputs: Array<InputLine> = [];
  const steps: Array<Step> = [];
  const outputs: Array<string> = [];
  const edges: Array<Script["edges"][number]> = [];
  for (const line of lines(text)) {
    const required = /^use\s+@([\w-]+)$/u.exec(line);
    if (required) {
      requires.push(required[1]!);
      continue;
    }
    const request = /^@([\w-]+)\s+(\w+)(.*)$/u.exec(line);
    if (request) {
      const parsed = step(request[2]! + request[3]!);
      calls.push({
        process: request[1]!,
        input: parsed.program,
        args: parsed.args,
        name: parsed.name,
      });
      continue;
    }
    const use = /^from\s+(\S+)\s+use\s+(.+)$/u.exec(line);
    if (use !== null)
      uses.push({ folder: use[1]!, names: use[2]!.split(",").map((name) => name.trim()) });
    else if (/^args\s/u.test(line)) args.push(...argLines(line));
    // Like `args`, the word starts a line of its own, so no program can be named `inputs`.
    else if (/^outputs\s/u.test(line))
      outputs.push(
        ...line
          .slice("outputs".length)
          .trim()
          .split(/[,\s]+/u),
      );
    else if (/^inputs\s/u.test(line)) inputs.push(...inputLines(line));
    else if (line.startsWith("@")) edges.push(edge(line, `e${edges.length + 1}`));
    else steps.push(step(line));
  }
  if (outputs.some((field) => !/^\w+$/u.test(field)) || new Set(outputs).size !== outputs.length)
    throw new ParseError("outputs must be distinct field names");
  return { uses, requires, calls, args, inputs, outputs, steps, edges };
};

/**
 * A script and the args it was started with become flow data: `$name` in a step line is filled in, and each send's
 * mapping is made whole, so every field the input takes names the event field that fills it.
 */
export const resolve = (
  script: Script,
  given: Readonly<Record<string, string>>,
  programs: Declarations,
): FlowData => {
  const values: Record<string, string> = Object.create(null);
  for (const arg of script.args) {
    const value = lookup(given, arg.name) ?? arg.fallback;
    if (value === null) throw new ParseError(`the script needs --${arg.name}`);
    values[arg.name] = value;
  }
  for (const name of Object.keys(given)) {
    if (!script.args.some((arg) => arg.name === name))
      throw new ParseError(`the script takes no --${name}`);
  }
  const fill = <S extends Call | Step>(one: S) => ({
    ...one,
    args: Object.fromEntries(
      Object.entries(one.args).map(([flag, value]) => {
        if (!value.startsWith("$")) return [flag, value];
        const filled = values[value.slice(1)];
        if (filled === undefined) throw new ParseError(`${value} is not one of the script's args`);
        return [flag, filled];
      }),
    ),
  });
  const steps = script.steps.map(fill);
  const calls = script.calls.map(fill);
  const whole = (loose: Loose, prior?: Loose): Target => {
    if (loose._tag === "hole") {
      const destination =
        loose.destination ??
        (prior?._tag === "send"
          ? { to: prior.to, input: prior.input }
          : prior?._tag === "hole"
            ? prior.destination
            : null);
      if (destination === null)
        throw new ParseError("ambiguous question: name its answer with ? -> @step.input");
      return { _tag: "hole", ...destination };
    }
    if (loose._tag === "emit") return { _tag: "emit", event: loose.event, take: loose.wrote };
    if (loose._tag !== "send") return loose;
    const program = steps.find((one) => one.name === loose.to)?.program;
    const input =
      program === undefined ? undefined : lookup(lookup(programs, program)?.inputs, loose.input);
    // An unknown step or input keeps the written mapping; the checker names the mistake.
    const fields =
      input === undefined
        ? Object.keys(loose.wrote)
        : [...new Set([...Object.keys(input), ...Object.keys(loose.wrote)])];
    return {
      _tag: "send",
      to: loose.to,
      input: loose.input,
      take: Object.fromEntries(fields.map((field) => [field, lookup(loose.wrote, field) ?? field])),
    };
  };
  const edges = script.edges.map((one) => ({
    ...one,
    target: whole(one.target),
    cap: one.cap === null ? null : { ...one.cap, exhausted: whole(one.cap.exhausted, one.target) },
  }));
  // A flow's input is made whole the same way: every field the step's input takes names the field that fills it.
  const inputs = script.inputs.map((one) => {
    const program = steps.find((step) => step.name === one.to)?.program;
    const inner =
      program === undefined ? undefined : lookup(lookup(programs, program)?.inputs, one.input);
    const fields =
      inner === undefined
        ? Object.keys(one.wrote)
        : [...new Set([...Object.keys(inner), ...Object.keys(one.wrote)])];
    return {
      name: one.name,
      to: one.to,
      input: one.input,
      text: one.text,
      take: Object.fromEntries(fields.map((field) => [field, lookup(one.wrote, field) ?? field])),
    };
  });
  // The budget is a room setting, not the script's: the flow that starts the script fills it in.
  return { steps, calls, edges, inputs, outputs: script.outputs, budget: null };
};
