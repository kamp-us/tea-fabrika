// PROTOTYPE, throwaway, never merged. A flow's checked data.

import { fieldFits, lookup, type Declaration, type Field, type Fields } from "./declare.ts";

// ── the data ────────────────────────────────────────────────────────────────

export type Target =
  /** `-> @builder.fix { notes: why }`: `take` says which event field fills each input field. */
  | {
      readonly _tag: "send";
      readonly to: string;
      readonly input: string;
      readonly take: Readonly<Record<string, string>>;
    }
  /** `-> done!` or `-> stopped!` */
  | { readonly _tag: "end"; readonly ending: "done" | "stopped" }
  /** `-> ? -> @builder.fix`, or a bare `then -> ?` with a known destination. */
  | { readonly _tag: "hole"; readonly to: string; readonly input: string }
  | {
      readonly _tag: "emit";
      readonly event: string;
      readonly take: Readonly<Record<string, string>>;
    };

interface Cap {
  readonly max: number;
  /** What refills the cap: `per @reviewer: changes`. */
  readonly per: { readonly step: string; readonly event: string } | null;
  /** Where the event goes once the cap is used up: `then -> stopped!`. */
  readonly exhausted: Target;
}

export interface Edge {
  readonly id: string;
  readonly from: string;
  readonly event: string;
  readonly target: Target;
  readonly cap: Cap | null;
  /** The line as written, for the trace and for a diagnostic. */
  readonly text: string;
}

export interface Step {
  readonly name: string;
  readonly program: string;
  readonly args: Readonly<Record<string, string>>;
}

// The compiler models a request independently from a child process.
export interface Call {
  readonly name: string;
  readonly process: string;
  readonly input: string;
  readonly args: Readonly<Record<string, string>>;
}
interface Request {
  readonly fields: Fields;
  readonly replies: Readonly<Record<string, Fields>>;
}
export type Project = Readonly<Record<string, Readonly<Record<string, Request>>>>;

export function signature(project: Project, call: Call) {
  return lookup(lookup(project, call.process), call.input);
}

/**
 * One input the flow itself takes, and where it goes inside: `inputs fix builder.fix`. Nothing outside a flow sends to
 * its steps, so this line is the only way in. `take` says which field of the flow's input fills each field of the
 * step's input, as on an edge.
 */
interface FlowInput {
  readonly name: string;
  readonly to: string;
  readonly input: string;
  readonly take: Readonly<Record<string, string>>;
  readonly text: string;
}

export interface FlowData {
  readonly calls: ReadonlyArray<Call>;
  readonly steps: ReadonlyArray<Step>;
  readonly edges: ReadonlyArray<Edge>;
  readonly inputs: ReadonlyArray<FlowInput>;
  readonly outputs: ReadonlyArray<string>;
  /** The run's dollar budget, a room setting, or none. */
  readonly budget: number | null;
}

export const empty: FlowData = {
  calls: [],
  steps: [],
  edges: [],
  inputs: [],
  outputs: [],
  budget: null,
};

/**
 * The one event the runner makes for a step, which no program declares: the step is gone for good.
 */
const ENDED = "ended";
const endedFields = { reason: { kind: "exit-reason" } } as const;

// The runner can report a permanent exit for either kind of child. Resolve
// it in one place so checking an arrow and projecting an output agree.
export function eventFields(
  data: FlowData,
  programs: Declarations,
  project: Project,
  name: string,
  event: string,
): Fields | undefined {
  const call = data.calls.find((item) => item.name === name);
  const step = data.steps.find((item) => item.name === name);
  const events = call
    ? signature(project, call)?.replies
    : step && lookup(programs, step.program)?.events;
  if (!events) return undefined;
  return event === ENDED ? endedFields : lookup(events, event);
}

// ── the checker ─────────────────────────────────────────────────────────────

export interface Diagnostic {
  readonly code: string;
  readonly message: string;
  /** A warning is printed and the script still runs. */
  readonly level: "error" | "warning";
}

export type Declarations = Readonly<Record<string, Declaration>>;

/** Checks one script's data against the declarations of the programs it uses. A file leaves no event without a line. */
export const check = (
  data: FlowData,
  programs: Declarations,
  options: { readonly file: boolean },
  project: Project = {},
): ReadonlyArray<Diagnostic> => {
  const found: Array<Diagnostic> = [];
  const no = (code: string, message: string) => void found.push({ code, message, level: "error" });
  const stepOf = (name: string) => data.steps.find((step) => step.name === name);
  const declarationOf = (name: string) => {
    const step = stepOf(name);
    return step === undefined ? undefined : lookup(programs, step.program);
  };
  const callOf = (name: string) => data.calls.find((c) => c.name === name);
  const eventOf = (name: string, event: string) =>
    eventFields(data, programs, project, name, event);

  const names = new Set<string>();
  for (const call of data.calls) {
    if (names.has(call.name)) no("name-taken", "duplicate request name " + call.name);
    names.add(call.name);
    const contract = signature(project, call);
    if (!contract) {
      no("unknown-request", "no such request @" + call.process + " " + call.input);
      continue;
    }
    for (const flag of Object.keys(call.args))
      if (!Object.hasOwn(contract.fields, flag))
        no("unknown-flag", "unknown request flag --" + flag);
    for (const flag of Object.keys(contract.fields))
      if (!Object.hasOwn(call.args, flag)) no("missing-arg", "missing request flag --" + flag);
    for (const reply of Object.keys(contract.replies))
      if (!data.edges.some((e) => e.from === call.name && e.event === reply))
        no("reply-without-line", "@" + call.name + ": " + reply + " has no line");
  }
  for (const step of data.steps) {
    if (names.has(step.name)) no("name-taken", `the name ${step.name} is taken`);
    names.add(step.name);
    const declaration = lookup(programs, step.program);
    if (declaration === undefined) {
      no("unknown-program", `no program ${step.program}`);
      continue;
    }
    for (const flag of Object.keys(step.args)) {
      if (!Object.hasOwn(declaration.args, flag))
        no("unknown-flag", `${step.program} takes no --${flag}`);
    }
    for (const arg of Object.keys(declaration.args)) {
      if (!Object.hasOwn(step.args, arg) && !(declaration.optional ?? []).includes(arg))
        no("missing-arg", `${step.program} needs --${arg}`);
    }
  }

  const fits = (edge: Edge, target: Target, eventFields: Readonly<Record<string, Field>>) => {
    if (target._tag !== "send" && target._tag !== "hole") return;
    const input = lookup(declarationOf(target.to)?.inputs, target.input);
    if (stepOf(target.to) === undefined)
      return no("unknown-step", `[${edge.text}] no step ${target.to}`);
    if (input === undefined)
      return no("unknown-input", `[${edge.text}] ${target.to} takes no input ${target.input}`);
    if (target._tag === "hole") return;
    for (const field of Object.keys(target.take))
      if (!Object.hasOwn(input, field))
        no("unknown-field", `[${edge.text}] ${target.input} takes no ${field}`);
    for (const [field, wants] of Object.entries(input)) {
      const source = target.take[field] ?? field;
      const has = lookup(eventFields, source);
      if (has === undefined)
        no(
          "edge-does-not-fit",
          `[${edge.text}] ${target.input} needs ${field}, and ${edge.event} carries no ${source}`,
        );
      // If the receiver accepts the whole union, it accepts any one of its declared cases.
      else if (!fieldFits(has, wants))
        no(
          "edge-does-not-fit",
          `[${edge.text}] ${field} is a ${wants.kind}, and ${source} is a ${has.kind}`,
        );
    }
  };

  for (const edge of data.edges) {
    const fields = eventOf(edge.from, edge.event);
    if (stepOf(edge.from) === undefined && !callOf(edge.from))
      no("unknown-step", `[${edge.text}] no step or call ${edge.from}`);
    else if (fields === undefined)
      no("unknown-event", `[${edge.text}] ${edge.from} emits no ${edge.event}`);
    else {
      fits(edge, edge.target, fields);
      if (edge.cap !== null) fits(edge, edge.cap.exhausted, fields);
    }
    if (edge.cap?.per != null && eventOf(edge.cap.per.step, edge.cap.per.event) === undefined) {
      no(
        "unknown-event",
        `[${edge.text}] per names ${edge.cap.per.step}: ${edge.cap.per.event}, which nothing emits`,
      );
    }
  }

  // The flow's own inputs: each goes to one input of one step, and every field that input takes is filled.
  const taken = new Set<string>();
  for (const input of data.inputs) {
    if (taken.has(input.name))
      no("input-taken", `[${input.text}] the script already takes an input ${input.name}`);
    taken.add(input.name);
    const inner = lookup(declarationOf(input.to)?.inputs, input.input);
    if (stepOf(input.to) === undefined) no("unknown-step", `[${input.text}] no step ${input.to}`);
    else if (inner === undefined)
      no("unknown-input", `[${input.text}] ${input.to} takes no input ${input.input}`);
    else {
      for (const field of Object.keys(input.take)) {
        if (!Object.hasOwn(inner, field))
          no("unknown-field", `[${input.text}] ${input.to}.${input.input} has no field ${field}`);
      }
    }
  }

  if (options.file) {
    for (const step of data.steps) {
      // The runner's `ended` needs no line.
      for (const event of Object.keys(lookup(programs, step.program)?.events ?? {})) {
        if (!data.edges.some((edge) => edge.from === step.name && edge.event === event)) {
          no("event-without-line", `@${step.name}: ${event} has no line`);
        }
      }
    }
  }

  // Every loop has a cap: with the capped edges taken out, no path leads from a step back to itself.
  const arcs = data.edges.flatMap((edge) => {
    const target = edge.cap === null ? edge.target : edge.cap.exhausted;
    return target._tag === "send" ? [{ ...edge, target }] : [];
  });
  const reaches = (from: string, to: string, walked: Set<string>): boolean =>
    arcs.some((edge) => {
      const next = edge.target.to;
      if (edge.from !== from || walked.has(edge.id)) return false;
      return next === to || reaches(next, to, new Set([...walked, edge.id]));
    });
  for (const step of data.steps) {
    if (reaches(step.name, step.name, new Set()))
      no("loop-without-cap", `a loop through ${step.name} has no cap`);
  }

  return found;
};
