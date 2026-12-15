// PROTOTYPE, throwaway, never merged. From the text of a `.fab` script, or one typed line, to flow data.
//
// One reader for both: a script is its lines read top to bottom, and a typed line is a script of one line. A line that
// starts with white space carries on the line before it. `//` starts a comment.
import type { Edge, FlowData, Step, Target } from "./data.ts";
import type { Declarations } from "./data.ts";

export interface Use {
  readonly folder: string;
  readonly names: ReadonlyArray<string>;
}

export interface ArgLine {
  readonly name: string;
  /** `build.ticket`: the program and the arg whose type this arg borrows. */
  readonly like: { readonly program: string; readonly arg: string };
  readonly fallback: string | null;
}

/**
 * `inputs fix builder.fix`: an input the script itself takes, and the step's input it goes to. It is shaped like the
 * `args` line. NOT RULED: the exact spelling of this line. A mapping is written as on an edge, `{ notes: why }`, and
 * names the step's field first.
 */
export interface InputLine {
  readonly name: string;
  readonly to: string;
  readonly input: string;
  readonly wrote: Readonly<Record<string, string>>;
  readonly text: string;
}

export interface Script {
  readonly uses: ReadonlyArray<Use>;
  readonly args: ReadonlyArray<ArgLine>;
  readonly inputs: ReadonlyArray<InputLine>;
  readonly steps: ReadonlyArray<Step>;
  readonly edges: ReadonlyArray<Omit<Edge, "target" | "cap"> & { readonly target: Loose; readonly cap: { max: number; per: { step: string; event: string } | null; then: Loose } | null }>;
}

/** A target as written: the mapping holds only what the line wrote. `resolve` fills the rest from the declarations. */
export type Loose =
  | { readonly _tag: "send"; readonly to: string; readonly input: string; readonly wrote: Readonly<Record<string, string>> }
  | { readonly _tag: "end"; readonly ending: "done" | "stopped" }
  | { readonly _tag: "hole" };

export class ParseError extends Error {
  override readonly name = "ParseError";
}

/** The logical lines of a text: comments gone, a line that starts with white space joined to the one before. */
export const lines = (text: string): ReadonlyArray<string> => {
  const joined: Array<string> = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\/\/.*$/u, "").trimEnd();
    if (line.trim() === "") continue;
    if (/^\s/u.test(line) && joined.length > 0) joined[joined.length - 1] += ` ${line.trim()}`;
    else joined.push(line.trim());
  }
  return joined;
};

const target = (text: string, line: string): Loose => {
  const word = text.trim();
  if (word === "?") return { _tag: "hole" };
  if (word === "done!" || word === "stopped!") return { _tag: "end", ending: word === "done!" ? "done" : "stopped" };
  if (word === "done" || word === "stopped") throw new ParseError(`[${line}] an ending takes a bang: ${word}!`);
  const send = /^@([\w/-]+)\.(\w+)(?:\s*\{(.*)\})?$/u.exec(word);
  if (send === null) throw new ParseError(`[${line}] the right of an arrow is @name.input, done!, stopped! or ?, not: ${word}`);
  const wrote = Object.fromEntries(
    (send[3] ?? "")
      .split(",")
      .map((pair) => pair.trim())
      .filter((pair) => pair !== "")
      .map((pair) => pair.split(":").map((part) => part.trim()) as [string, string]),
  );
  return { _tag: "send", to: send[1]!, input: send[2]!, wrote };
};

const edge = (line: string, id: string): Script["edges"][number] => {
  const whole = /^@([\w/-]+):\s*(\w+)\s*->\s*(.+)$/u.exec(line);
  if (whole === null) throw new ParseError(`[${line}] an edge reads @name: event -> target`);
  const [main, then] = whole[3]!.split(/\s+then\s*->\s*/u) as [string, string | undefined];
  const capped = /^(.+?)\s+max\s+(\d+)(?:\s+per\s+@([\w/-]+):\s*(\w+))?$/u.exec(main);
  if (capped === null && then !== undefined) throw new ParseError(`[${line}] then needs a cap before it`);
  if (capped !== null && then === undefined) throw new ParseError(`[${line}] a cap needs a then: where the event goes once it is used up`);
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
            then: target(then!, line),
          },
  };
};

const flags = (words: ReadonlyArray<string>, line: string): Record<string, string> => {
  const found: Record<string, string> = {};
  for (let at = 0; at < words.length; at += 2) {
    const flag = words[at]!;
    const value = words[at + 1];
    if (!flag.startsWith("--") || value === undefined) throw new ParseError(`[${line}] args are spelled --name value`);
    found[flag.slice(2)] = value;
  }
  return found;
};

const step = (line: string): Step => {
  const words = line.split(/\s+/u);
  const as = words.indexOf("as");
  // PICK: a name is optional, so a step with no `as` is taken and gets its program's name. Nothing in a file can then
  // tell two unnamed steps of one program apart, so the checker's taken-name rule catches the second.
  const name = as === -1 ? words[0]! : words[as + 1];
  if (name === undefined || (as !== -1 && as !== words.length - 2)) throw new ParseError(`[${line}] as takes one name, at the end`);
  return { program: words[0]!, name, args: flags(words.slice(1, as === -1 ? undefined : as), line) };
};

const argLines = (line: string): ReadonlyArray<ArgLine> => {
  const found: Array<ArgLine> = [];
  const pattern = /--(\w+)\s+(\w+)\.(\w+)(?:\s*=\s*(\S+))?/gu;
  for (const match of line.matchAll(pattern)) {
    found.push({ name: match[1]!, like: { program: match[2]!, arg: match[3]! }, fallback: match[4] ?? null });
  }
  if (found.length === 0) throw new ParseError(`[${line}] an args line reads --name program.arg`);
  return found;
};

const pairs = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split(",")
      .map((pair) => pair.trim())
      .filter((pair) => pair !== "")
      .map((pair) => pair.split(":").map((part) => part.trim()) as [string, string]),
  );

const inputLines = (line: string): ReadonlyArray<InputLine> => {
  const found: Array<InputLine> = [];
  const pattern = /(\w+)\s+([\w-]+)\.(\w+)(?:\s*\{([^}]*)\})?/gu;
  for (const match of line.slice("inputs ".length).matchAll(pattern)) {
    found.push({ name: match[1]!, to: match[2]!, input: match[3]!, wrote: pairs(match[4] ?? ""), text: `inputs ${match[0].replace(/\s+/gu, " ")}` });
  }
  if (found.length === 0) throw new ParseError(`[${line}] an inputs line reads: inputs name step.input`);
  return found;
};

/** Reads a script's text. */
export const parse = (text: string): Script => {
  const uses: Array<Use> = [];
  const args: Array<ArgLine> = [];
  const inputs: Array<InputLine> = [];
  const steps: Array<Step> = [];
  const edges: Array<Script["edges"][number]> = [];
  for (const line of lines(text)) {
    const use = /^from\s+"([^"]+)"\s+use\s+(.+)$/u.exec(line);
    if (use !== null) uses.push({ folder: use[1]!, names: use[2]!.split(",").map((name) => name.trim()) });
    else if (line.startsWith("args ")) args.push(...argLines(line));
    // Like `args`, the word starts a line of its own, so no program can be named `inputs`.
    else if (line.startsWith("inputs ")) inputs.push(...inputLines(line));
    else if (line.startsWith("@")) edges.push(edge(line, `e${edges.length + 1}`));
    else steps.push(step(line));
  }
  return { uses, args, inputs, steps, edges };
};

/**
 * A script and the args it was started with become flow data: `$name` in a step line is filled in, and each send's
 * mapping is made whole, so every field the input takes names the event field that fills it.
 */
export const resolve = (script: Script, given: Readonly<Record<string, string>>, programs: Declarations): FlowData => {
  const values: Record<string, string> = {};
  for (const arg of script.args) {
    const value = given[arg.name] ?? arg.fallback;
    if (value === null) throw new ParseError(`the script needs --${arg.name}`);
    values[arg.name] = value;
  }
  for (const name of Object.keys(given)) {
    if (!script.args.some((arg) => arg.name === name)) throw new ParseError(`the script takes no --${name}`);
  }
  const steps = script.steps.map((one) => ({
    ...one,
    args: Object.fromEntries(
      Object.entries(one.args).map(([flag, value]) => {
        if (!value.startsWith("$")) return [flag, value];
        const filled = values[value.slice(1)];
        if (filled === undefined) throw new ParseError(`${value} is not one of the script's args`);
        return [flag, filled];
      }),
    ),
  }));
  const whole = (loose: Loose): Target => {
    if (loose._tag !== "send") return loose;
    const program = steps.find((one) => one.name === loose.to)?.program;
    const input = program === undefined ? undefined : programs[program]?.inputs[loose.input];
    // An unknown step or input keeps the written mapping; the checker names the mistake.
    const fields = input === undefined ? Object.keys(loose.wrote) : Object.keys(input);
    return { _tag: "send", to: loose.to, input: loose.input, take: Object.fromEntries(fields.map((field) => [field, loose.wrote[field] ?? field])) };
  };
  const edges = script.edges.map((one) => ({
    ...one,
    target: whole(one.target),
    cap: one.cap === null ? null : { ...one.cap, then: whole(one.cap.then) },
  }));
  // A flow's input is made whole the same way: every field the step's input takes names the field that fills it.
  const inputs = script.inputs.map((one) => {
    const program = steps.find((step) => step.name === one.to)?.program;
    const inner = program === undefined ? undefined : programs[program]?.inputs[one.input];
    const fields = inner === undefined ? Object.keys(one.wrote) : [...new Set([...Object.keys(inner), ...Object.keys(one.wrote)])];
    return { name: one.name, to: one.to, input: one.input, text: one.text, take: Object.fromEntries(fields.map((field) => [field, one.wrote[field] ?? field])) };
  });
  // The budget is a room setting, not the script's: the flow that starts the script fills it in.
  return { steps, edges, inputs, budget: null };
};
