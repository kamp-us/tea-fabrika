// PROTOTYPE, throwaway, never merged. A flow's data, and the pure part of running it.
//
// `handle` is the whole of what a flow does with one event: it takes the data, the flow's state and one heard event,
// and gives the new state and the list of things to do. No Effect, no process: the flow program in flow.ts only saves
// the state and does the list. The checker and the worst case below read the same data.
import type { Declaration, Values } from "./declare.ts";

// ── the data ────────────────────────────────────────────────────────────────

export type Target =
  /** `-> @reviewer.check { head: sha }`: `take` says which event field fills each input field. */
  | { readonly _tag: "send"; readonly to: string; readonly input: string; readonly take: Readonly<Record<string, string>> }
  /** `-> done!` or `-> stopped!` */
  | { readonly _tag: "end"; readonly ending: "done" | "stopped" }
  /** `-> ?` */
  | { readonly _tag: "hole" };

export interface Cap {
  readonly max: number;
  /** What refills the cap: `per @reviewer: changes`. */
  readonly per: { readonly step: string; readonly event: string } | null;
  /** Where the event goes once the cap is used up: `then -> stopped!`. */
  readonly then: Target;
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

export interface FlowData {
  readonly steps: ReadonlyArray<Step>;
  readonly edges: ReadonlyArray<Edge>;
}

// ── the state and the reducer ───────────────────────────────────────────────

export interface Hole {
  readonly from: string;
  readonly event: string;
  readonly fields: Values;
  /** The edge whose cap ran into `-> ?`, or none when no edge took the event at all. */
  readonly edge: string | null;
}

export interface FlowState {
  /** How many times each capped edge fired since its last refill. */
  readonly used: Readonly<Record<string, number>>;
  /** The number of the last event handled, per step: a second copy of a handled event is dropped. */
  readonly seen: Readonly<Record<string, number>>;
  readonly holes: ReadonlyArray<Hole>;
  readonly ended: { readonly ending: "done" | "stopped"; readonly why: string | null } | null;
}

export const first: FlowState = { used: {}, seen: {}, holes: [], ended: null };

export type Action =
  | { readonly _tag: "send"; readonly to: string; readonly input: string; readonly fields: Values; readonly note: string }
  | { readonly _tag: "hole"; readonly hole: Hole; readonly note: string }
  | { readonly _tag: "end"; readonly ending: "done" | "stopped"; readonly why: string | null; readonly note: string }
  | { readonly _tag: "note"; readonly note: string };

export interface HeardEvent {
  readonly from: string;
  readonly seq: number;
  readonly event: string;
  readonly fields: Values;
}

const fill = (take: Readonly<Record<string, string>>, fields: Values): Values =>
  Object.fromEntries(Object.entries(take).map(([input, event]) => [input, fields[event] as string | number]));

/** One heard event in, the new state and what to do out. */
export const handle = (
  data: FlowData,
  state: FlowState,
  heard: HeardEvent,
): { readonly state: FlowState; readonly actions: ReadonlyArray<Action> } => {
  if (state.ended !== null) {
    return { state, actions: [{ _tag: "note", note: `dropped: the flow has ended ${state.ended.ending}` }] };
  }
  if (heard.seq <= (state.seen[heard.from] ?? 0)) {
    return { state, actions: [{ _tag: "note", note: `dropped: event #${heard.seq} of ${heard.from} was handled before` }] };
  }

  const used: Record<string, number> = { ...state.used };
  const holes: Array<Hole> = [...state.holes];
  const actions: Array<Action> = [];
  let ended: FlowState["ended"] = null;

  // A cap named after this event is full again, before any edge on the event fires.
  for (const edge of data.edges) {
    if (edge.cap?.per?.step === heard.from && edge.cap.per.event === heard.event && (used[edge.id] ?? 0) > 0) {
      used[edge.id] = 0;
      actions.push({ _tag: "note", note: `the cap of [${edge.text}] is full again` });
    }
  }

  const go = (edge: Edge | null, target: Target, note: string) => {
    if (target._tag === "send") {
      actions.push({ _tag: "send", to: target.to, input: target.input, fields: fill(target.take, heard.fields), note });
    } else if (target._tag === "hole") {
      const hole = { from: heard.from, event: heard.event, fields: heard.fields, edge: edge?.id ?? null };
      holes.push(hole);
      actions.push({ _tag: "hole", hole, note });
    } else if (ended === null) {
      // PICK: `stopped!` takes `why` from the event when it carries one, and from the edge's own words when not.
      const said = typeof heard.fields["why"] === "string" ? (heard.fields["why"] as string) : null;
      ended = { ending: target.ending, why: target.ending === "stopped" ? (said ?? note) : null };
    }
  };

  const taking = data.edges.filter((edge) => edge.from === heard.from && edge.event === heard.event);
  if (taking.length === 0) go(null, { _tag: "hole" }, "no edge takes this event");

  for (const edge of taking) {
    if (edge.cap === null) {
      go(edge, edge.target, "");
    } else if ((used[edge.id] ?? 0) < edge.cap.max) {
      used[edge.id] = (used[edge.id] ?? 0) + 1;
      go(edge, edge.target, `cap ${used[edge.id]} of ${edge.cap.max}`);
    } else {
      go(edge, edge.cap.then, `${heard.from}: ${heard.event} came after its cap of ${edge.cap.max} was used up`);
    }
  }

  // Both edges fire first, then an ending takes effect.
  const done = ended as FlowState["ended"];
  if (done !== null) actions.push({ _tag: "end", ending: done.ending, why: done.why, note: "" });

  return { state: { used, seen: { ...state.seen, [heard.from]: heard.seq }, holes, ended: done }, actions };
};

// ── the checker ─────────────────────────────────────────────────────────────

export interface Diagnostic {
  readonly code: string;
  readonly message: string;
}

export type Declarations = Readonly<Record<string, Declaration>>;

/** Checks one script's data against the declarations of the programs it uses. A file leaves no event without a line. */
export const check = (data: FlowData, programs: Declarations, options: { readonly file: boolean }): ReadonlyArray<Diagnostic> => {
  const found: Array<Diagnostic> = [];
  const no = (code: string, message: string) => void found.push({ code, message });
  const stepOf = (name: string) => data.steps.find((step) => step.name === name);
  const declarationOf = (name: string) => {
    const step = stepOf(name);
    return step === undefined ? undefined : programs[step.program];
  };

  const names = new Set<string>();
  for (const step of data.steps) {
    if (names.has(step.name)) no("name-taken", `the name ${step.name} is taken`);
    names.add(step.name);
    const declaration = programs[step.program];
    if (declaration === undefined) {
      no("unknown-program", `no program ${step.program}`);
      continue;
    }
    for (const flag of Object.keys(step.args)) {
      if (!(flag in declaration.args)) no("unknown-flag", `${step.program} takes no --${flag}`);
    }
    for (const arg of Object.keys(declaration.args)) {
      if (!(arg in step.args) && !(declaration.optional ?? []).includes(arg)) no("missing-arg", `${step.program} needs --${arg}`);
    }
  }

  const fits = (edge: Edge, target: Target, eventFields: Readonly<Record<string, { kind: string }>>) => {
    if (target._tag !== "send") return;
    const input = declarationOf(target.to)?.inputs[target.input];
    if (stepOf(target.to) === undefined) return no("unknown-step", `[${edge.text}] no step ${target.to}`);
    if (input === undefined) return no("unknown-input", `[${edge.text}] ${target.to} takes no input ${target.input}`);
    for (const [field, wants] of Object.entries(input)) {
      const source = target.take[field] ?? field;
      const has = eventFields[source];
      if (has === undefined) no("edge-does-not-fit", `[${edge.text}] ${target.input} needs ${field}, and ${edge.event} carries no ${source}`);
      else if (has.kind !== wants.kind) no("edge-does-not-fit", `[${edge.text}] ${field} is a ${wants.kind}, and ${source} is a ${has.kind}`);
    }
  };

  for (const edge of data.edges) {
    const declaration = declarationOf(edge.from);
    if (stepOf(edge.from) === undefined) no("unknown-step", `[${edge.text}] no step ${edge.from}`);
    else if (declaration?.events[edge.event] === undefined) no("unknown-event", `[${edge.text}] ${edge.from} emits no ${edge.event}`);
    else {
      fits(edge, edge.target, declaration.events[edge.event]!);
      if (edge.cap !== null) fits(edge, edge.cap.then, declaration.events[edge.event]!);
    }
    if (edge.cap?.per != null && declarationOf(edge.cap.per.step)?.events[edge.cap.per.event] === undefined) {
      no("unknown-event", `[${edge.text}] per names ${edge.cap.per.step}: ${edge.cap.per.event}, which nothing emits`);
    }
  }

  if (options.file) {
    for (const step of data.steps) {
      for (const event of Object.keys(programs[step.program]?.events ?? {})) {
        if (!data.edges.some((edge) => edge.from === step.name && edge.event === event)) {
          no("event-without-line", `@${step.name}: ${event} has no line`);
        }
      }
    }
  }

  // Every loop has a cap: with the capped edges taken out, no path leads from a step back to itself.
  const arcs = data.edges.filter((edge) => edge.cap === null && edge.target._tag === "send");
  const reaches = (from: string, to: string, walked: Set<string>): boolean =>
    arcs.some((edge) => {
      const next = (edge.target as { to: string }).to;
      if (edge.from !== from || walked.has(edge.id)) return false;
      return next === to || reaches(next, to, new Set([...walked, edge.id]));
    });
  for (const step of data.steps) {
    if (reaches(step.name, step.name, new Set())) no("loop-without-cap", `a loop through ${step.name} has no cap`);
  }

  return found;
};

// ── the worst case, two ways ────────────────────────────────────────────────

/**
 * The worst case from the edges alone: how many times each capped edge can fire. An edge with `per` gets its `max`
 * once, and once more for each time the event named after `per` can be taken by a capped edge (the count stops at a
 * hole, and a cap with no such bound is "no bound").
 */
export const worstCase = (data: FlowData): { readonly total: number; readonly parts: ReadonlyArray<{ edge: Edge; times: number }> } => {
  const times = (edge: Edge, walked: ReadonlyArray<string>): number => {
    if (edge.cap === null) return Number.POSITIVE_INFINITY;
    if (walked.includes(edge.id)) return Number.POSITIVE_INFINITY;
    const per = edge.cap.per;
    if (per === null) return edge.cap.max;
    const refilling = data.edges.filter((other) => other.from === per.step && other.event === per.event);
    const refills = refilling.length === 0 ? Number.POSITIVE_INFINITY : Math.max(...refilling.map((other) => times(other, [...walked, edge.id])));
    return edge.cap.max * (1 + refills);
  };
  const parts = data.edges.filter((edge) => edge.cap !== null).map((edge) => ({ edge, times: times(edge, []) }));
  return { total: parts.reduce((sum, part) => sum + part.times, 0), parts };
};

/**
 * The worst case by trying every run: each input a step gets is answered by any one of the events its program can
 * emit, and the search keeps the run with the most sends through capped edges. It stops at an ending and at a hole.
 * It walks one message at a time, which is all `land.fab` needs: no event there fires two sends.
 */
export const worstCaseBySearch = (data: FlowData, programs: Declarations, start: string): { readonly most: number; readonly run: ReadonlyArray<string> } => {
  const capped = new Set(data.edges.filter((edge) => edge.cap !== null).map((edge) => edge.id));
  const seen = new Map<string, { most: number; run: ReadonlyArray<string> }>();

  const walk = (state: FlowState, at: string, depth: number): { most: number; run: ReadonlyArray<string> } => {
    const key = `${at}|${JSON.stringify(state.used)}`;
    const known = seen.get(key);
    if (known !== undefined) return known;
    if (depth > 500) throw new Error("the search does not end: a loop has no cap");

    let best: { most: number; run: ReadonlyArray<string> } = { most: 0, run: [] };
    const declaration = programs[data.steps.find((step) => step.name === at)!.program]!;
    for (const event of Object.keys(declaration.events)) {
      const before = state.used;
      const fields = Object.fromEntries(Object.keys(declaration.events[event]!).map((field) => [field, "x"]));
      const next = handle(data, { ...state, seen: {} }, { from: at, seq: 1, event, fields });
      const fired = Object.keys(next.state.used).filter((id) => capped.has(id) && (next.state.used[id] ?? 0) > (before[id] ?? 0)).length;
      const send = next.actions.find((action) => action._tag === "send");
      const stop = next.actions.some((action) => action._tag === "end" || action._tag === "hole") || send === undefined;
      const rest = stop ? { most: 0, run: [] } : walk(next.state, (send as { to: string }).to, depth + 1);
      if (fired + rest.most >= best.most) best = { most: fired + rest.most, run: [`${at}: ${event}`, ...rest.run] };
    }
    seen.set(key, best);
    return best;
  };

  return walk(first, start, 0);
};
