// PROTOTYPE, throwaway, never merged. A flow's data, and the pure part of running it.
//
// `handle` is the whole of what a flow does with one event: it takes the data, the flow's state and one heard event,
// and gives the new state and the list of things to do. `answer` is the same for one input a person or an agent sends
// to the flow itself. No Effect, no process: the flow program in flow.ts only saves the state and does the list. The
// checker and the worst case below read the same data.
import type { Declaration, Values } from "./declare.ts";

// ── the data ────────────────────────────────────────────────────────────────

export type Target =
  /** `-> @builder.fix { notes: why }`: `take` says which event field fills each input field. */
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

/**
 * One input the flow itself takes, and where it goes inside: `inputs fix builder.fix`. Nothing outside a flow sends to
 * its steps, so this line is the only way in. `take` says which field of the flow's input fills each field of the
 * step's input, as on an edge.
 */
export interface FlowInput {
  readonly name: string;
  readonly to: string;
  readonly input: string;
  readonly take: Readonly<Record<string, string>>;
  readonly text: string;
}

export interface FlowData {
  readonly steps: ReadonlyArray<Step>;
  readonly edges: ReadonlyArray<Edge>;
  readonly inputs: ReadonlyArray<FlowInput>;
  /** The run's dollar budget, a room setting, or none (the checker's and the search's data). */
  readonly budget: number | null;
}

export const empty: FlowData = { steps: [], edges: [], inputs: [], budget: null };

/**
 * The one event the runner makes for a step, which no program declares: the step is gone for good.
 * PLACEHOLDER name, the design has not named it.
 */
export const ENDED = "ended";
const endedFields = { reason: { kind: "text" } } as const;

// ── the state and the reducers ──────────────────────────────────────────────

export interface Hole {
  readonly id: number;
  readonly from: string;
  readonly event: string;
  readonly fields: Values;
  /** The edge whose cap ran into `-> ?`, or none when no edge took the event at all. */
  readonly edge: string | null;
  /** The step this event was waiting to be sent to, when there is one. An answer sent to that step closes the hole. */
  readonly to: string | null;
  /** Who answered it, or none while it is open. */
  readonly answeredBy: string | null;
}

export interface FlowState {
  /** How many times each capped edge fired since its last refill. */
  readonly used: Readonly<Record<string, number>>;
  /** The number of the last event handled, per step: a second copy of a handled event is dropped. */
  readonly seen: Readonly<Record<string, number>>;
  readonly holes: ReadonlyArray<Hole>;
  /** The steps that are gone for good, each with the reason its last life ended. */
  readonly gone: Readonly<Record<string, string>>;
  readonly ended: { readonly ending: "done" | "stopped"; readonly why: string | null } | null;
  /** Each agent turn's cost, by turn id (the step and its turn), or null when its harness reported none. */
  readonly costs: Readonly<Record<string, number | null>>;
  /** The budget now: the room setting at start, or the amount a person named when asked. */
  readonly budget: number | null;
  /** The budget question, while it waits for a person. */
  readonly asking: { readonly spent: number; readonly budget: number } | null;
  /** The sends held while the budget question waits: no new turn starts. */
  readonly held: ReadonlyArray<Extract<Action, { _tag: "send" }>>;
}

export const first: FlowState = { used: {}, seen: {}, holes: [], gone: {}, ended: null, costs: {}, budget: null, asking: null, held: [] };

export const open = (state: FlowState): ReadonlyArray<Hole> => state.holes.filter((hole) => hole.answeredBy === null);
export const showHole = (hole: Hole) => `@${hole.from}: ${hole.event} -> ?`;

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
  // The runner's `ended` has no number: a step is gone once, so a second one is dropped by the `gone` list.
  const runnerMade = heard.event === ENDED;
  if (runnerMade && state.gone[heard.from] !== undefined) {
    return { state, actions: [{ _tag: "note", note: `dropped: ${heard.from} was already gone` }] };
  }
  if (!runnerMade && heard.seq <= (state.seen[heard.from] ?? 0)) {
    return { state, actions: [{ _tag: "note", note: `dropped: event #${heard.seq} of ${heard.from} was handled before` }] };
  }

  const used: Record<string, number> = { ...state.used };
  const holes: Array<Hole> = [...state.holes];
  const gone: Record<string, string> = runnerMade ? { ...state.gone, [heard.from]: String(heard.fields["reason"]) } : { ...state.gone };
  const actions: Array<Action> = [];
  let ended: FlowState["ended"] = null;

  // A cap named after this event is full again, before any edge on the event fires.
  for (const edge of data.edges) {
    if (edge.cap?.per?.step === heard.from && edge.cap.per.event === heard.event && (used[edge.id] ?? 0) > 0) {
      used[edge.id] = 0;
      actions.push({ _tag: "note", note: `the cap of [${edge.text}] is full again` });
    }
  }

  const dig = (edge: Edge | null, to: string | null, note: string) => {
    const hole: Hole = { id: holes.length + 1, from: heard.from, event: heard.event, fields: heard.fields, edge: edge?.id ?? null, to, answeredBy: null };
    holes.push(hole);
    actions.push({ _tag: "hole", hole, note });
  };

  const go = (edge: Edge | null, target: Target, note: string) => {
    if (target._tag === "send") {
      // A send to a step that is gone is never lost silently: it is a hole, and a person decides.
      if (gone[target.to] !== undefined) dig(edge, target.to, `${target.to} is gone (${gone[target.to]}), so nothing can take ${target.input}`);
      else actions.push({ _tag: "send", to: target.to, input: target.input, fields: fill(target.take, heard.fields), note });
    } else if (target._tag === "hole") {
      // The hole remembers where the event was going before the cap ran out, so an answer sent there closes it.
      dig(edge, edge !== null && edge.target._tag === "send" ? edge.target.to : null, note);
    } else if (ended === null) {
      // PICK: `stopped!` takes `why` from the event when it carries one, and from the edge's own words when not.
      const said = typeof heard.fields["why"] === "string" ? (heard.fields["why"] as string) : null;
      const own = note !== "" ? note : runnerMade ? `${heard.from} ended (${gone[heard.from]})` : `${heard.from}: ${heard.event}`;
      ended = { ending: target.ending, why: target.ending === "stopped" ? (said ?? own) : null };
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

  // The budget question waits: no new turn starts, so every send is held until a person answers. An ending still ends.
  // PICK: the flow holds every send, a ci check too, and not only those that start an agent's turn.
  const held = [...state.held];
  const out = actions.map((action): Action => {
    if (action._tag !== "send" || state.asking === null) return action;
    held.push(action);
    const fields = Object.entries(action.fields).map(([k, v]) => `${k}: ${v}`).join(", ");
    return { _tag: "note", note: `held: ${action.to}.${action.input}${fields === "" ? "" : ` { ${fields} }`}, no new turn starts while the budget question waits` };
  });

  const seen = runnerMade ? state.seen : { ...state.seen, [heard.from]: heard.seq };
  return { state: { ...state, used, seen, holes, gone, ended: done, held }, actions: out };
};

// ── the budget ──────────────────────────────────────────────────────────────

/** One agent turn's cost, as its step tells the flow when the turn ends. Null: its harness reports none. */
export interface TurnCost {
  readonly from: string;
  readonly turn: number;
  readonly cost: number | null;
}

export const dollars = (amount: number) => `$${amount.toFixed(2)}`;

/** What the run has spent: the sum of the costs that were reported, and the turns whose cost was not. */
export const spentOf = (state: FlowState) => {
  const all = Object.entries(state.costs);
  const total = Math.round(all.reduce((sum, [, cost]) => sum + (cost ?? 0), 0) * 100) / 100;
  return { total, unreported: all.filter(([, cost]) => cost === null).map(([id]) => id) };
};

/** The run's spending as a person reads it. A cost that was not reported is named, never counted as zero. */
export const showSpent = (state: FlowState) => {
  const { total, unreported } = spentOf(state);
  const of = state.budget === null ? "" : ` of ${dollars(state.budget)}`;
  if (unreported.length === 0) return `spent ${dollars(total)}${of}`;
  return `spent at least ${dollars(total)}${of}; ${unreported.join(", ")} not reported, not counted as $0`;
};

/**
 * One turn's cost in. The budget is checked here, when a turn has ended, and never in the middle of one. When the total
 * passes the budget, the flow asks a person once, and holds every send until the answer. A turn id seen before is not
 * billed twice: a step started again after a crash rejoins its turn.
 */
export const spend = (
  state: FlowState,
  paid: TurnCost,
): { readonly state: FlowState; readonly actions: ReadonlyArray<{ readonly _tag: "note" | "ask"; readonly note: string }> } => {
  const id = `${paid.from} turn ${paid.turn}`;
  if (id in state.costs) return { state, actions: [{ _tag: "note", note: `not billed twice: ${id} was counted before` }] };
  const next: FlowState = { ...state, costs: { ...state.costs, [id]: paid.cost } };
  const check = { _tag: "note", note: `budget check: ${showSpent(next)}` } as const;
  const { total } = spentOf(next);
  if (next.budget === null || total <= next.budget || next.asking !== null || next.ended !== null) return { state: next, actions: [check] };
  return {
    state: { ...next, asking: { spent: total, budget: next.budget } },
    actions: [check, { _tag: "ask", note: `${dollars(total)} spent of ${dollars(next.budget)}. Go on?` }],
  };
};

/** PLACEHOLDER name: the input that answers the budget question, `budget --amount 20`. The design has not named it. */
export const BUDGET = "budget";

/** Who sent an input. STAND-IN: the package carries no sender, so it travels as plain data in the message. */
export interface Sender {
  readonly name: string;
  readonly kind: "person" | "agent";
}

/** One input sent to the flow itself: its name, its fields, who sent it and the line as typed. */
export interface Said {
  readonly name: string;
  readonly fields: Values;
  readonly by: Sender;
  readonly line: string;
}

export type Reply =
  | { readonly _tag: "send"; readonly to: string; readonly input: string; readonly fields: Values; readonly note?: string }
  | { readonly _tag: "refused"; readonly why: string }
  | { readonly _tag: "answered"; readonly hole: Hole; readonly by: string }
  | { readonly _tag: "note"; readonly note: string };

/**
 * One input to the flow itself in, the new state and what to do out. A hole is the flow's question, so the answer
 * comes to the flow: an input from a person closes the hole that was waiting to send to the same step, and an input
 * from an agent is refused while any hole is open.
 */
export const answer = (
  data: FlowData,
  state: FlowState,
  said: Said,
): { readonly state: FlowState; readonly replies: ReadonlyArray<Reply> } => {
  const refuse = (why: string) => ({ state, replies: [{ _tag: "refused", why } as const] });
  if (state.ended !== null) return refuse(`the flow has ended ${state.ended.ending}`);
  if (said.name === BUDGET) return answerBudget(state, said);
  if (state.asking !== null) return refuse(`it waits on its budget question, and no new turn starts while it waits`);
  const input = data.inputs.find((one) => one.name === said.name);
  if (input === undefined) {
    const takes = data.inputs.map((one) => one.name).join(", ");
    return refuse(`it takes no input ${said.name}${takes === "" ? ": this script takes no inputs at all" : `, only ${takes}`}`);
  }
  const waiting = open(state);
  if (waiting.length > 0 && said.by.kind === "agent") {
    return refuse(`it is waiting on a person at [${waiting.map(showHole).join("], [")}], and an agent cannot fill a hole`);
  }
  const wanted = Object.values(input.take);
  for (const field of wanted) if (said.fields[field] === undefined) return refuse(`${said.name} needs --${field}`);
  for (const field of Object.keys(said.fields)) if (!wanted.includes(field)) return refuse(`${said.name} takes no --${field}`);
  // PICK: a person's input for a step that is gone is refused with words. An edge's send to a gone step is a hole.
  if (state.gone[input.to] !== undefined) return refuse(`${input.to} is gone (${state.gone[input.to]}), so nothing can take ${said.name}`);

  const replies: Array<Reply> = [{ _tag: "send", to: input.to, input: input.input, fields: fill(input.take, said.fields) }];
  const closing = waiting.filter((hole) => hole.to === input.to);
  for (const hole of closing) replies.push({ _tag: "answered", hole, by: said.by.name });
  if (closing.length === 0 && waiting.length > 0) {
    const many = waiting.length === 1 ? "1 hole stays open" : `${waiting.length} holes stay open`;
    replies.push({ _tag: "note", note: `${many}: none was waiting to send to ${input.to}` });
  }
  const holes = state.holes.map((hole) => (closing.includes(hole) ? { ...hole, answeredBy: said.by.name } : hole));
  return { state: { ...state, holes }, replies };
};

/**
 * The answer to the budget question: a person names a new amount, and the held sends go out. Stopping the run is
 * `stop`, as for any hole. Changing the budget when nothing asks waits: the design has not built it.
 */
const answerBudget = (state: FlowState, said: Said): { readonly state: FlowState; readonly replies: ReadonlyArray<Reply> } => {
  const refuse = (why: string) => ({ state, replies: [{ _tag: "refused", why } as const] });
  if (state.asking === null) return refuse("no budget question is open, and changing the budget on the line waits");
  if (said.by.kind === "agent") return refuse("it is waiting on a person, and an agent cannot answer the budget question");
  const amount = Number(said.fields["amount"]);
  if (!Number.isFinite(amount)) return refuse(`${BUDGET} needs --amount, in dollars`);
  if (amount <= state.asking.spent) return refuse(`${dollars(amount)} is not more than the ${dollars(state.asking.spent)} spent: name more, or stop the flow`);
  const replies: Array<Reply> = [
    { _tag: "note", note: `[budget question] answered by ${said.by.name}: go on, the budget is ${dollars(amount)}` },
    ...state.held.map((send) => ({ _tag: "send", to: send.to, input: send.input, fields: send.fields, note: "held until the answer" }) as const),
  ];
  return { state: { ...state, budget: amount, asking: null, held: [] }, replies };
};

// ── the checker ─────────────────────────────────────────────────────────────

export interface Diagnostic {
  readonly code: string;
  readonly message: string;
  /** A warning is printed and the script still runs. */
  readonly level: "error" | "warning";
}

export const errors = (found: ReadonlyArray<Diagnostic>) => found.filter((one) => one.level === "error");
export const warnings = (found: ReadonlyArray<Diagnostic>) => found.filter((one) => one.level === "warning");

export type Declarations = Readonly<Record<string, Declaration>>;

/** Checks one script's data against the declarations of the programs it uses. A file leaves no event without a line. */
export const check = (data: FlowData, programs: Declarations, options: { readonly file: boolean }): ReadonlyArray<Diagnostic> => {
  const found: Array<Diagnostic> = [];
  const no = (code: string, message: string) => void found.push({ code, message, level: "error" });
  const warn = (code: string, message: string) => void found.push({ code, message, level: "warning" });
  const stepOf = (name: string) => data.steps.find((step) => step.name === name);
  const declarationOf = (name: string) => {
    const step = stepOf(name);
    return step === undefined ? undefined : programs[step.program];
  };
  /** A step's events: what its program declares, and the runner's own `ended`. */
  const eventOf = (name: string, event: string) => (event === ENDED ? endedFields : declarationOf(name)?.events[event]);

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
      // If the receiver accepts the whole union, it accepts any one of its declared cases.
      else if (has.kind !== wants.kind && !("parent" in has && has.parent === wants))
        no("edge-does-not-fit", `[${edge.text}] ${field} is a ${wants.kind}, and ${source} is a ${has.kind}`);
    }
  };

  for (const edge of data.edges) {
    const fields = eventOf(edge.from, edge.event);
    if (stepOf(edge.from) === undefined) no("unknown-step", `[${edge.text}] no step ${edge.from}`);
    else if (fields === undefined) no("unknown-event", `[${edge.text}] ${edge.from} emits no ${edge.event}`);
    else {
      fits(edge, edge.target, fields);
      if (edge.cap !== null) fits(edge, edge.cap.then, fields);
    }
    if (edge.cap?.per != null && eventOf(edge.cap.per.step, edge.cap.per.event) === undefined) {
      no("unknown-event", `[${edge.text}] per names ${edge.cap.per.step}: ${edge.cap.per.event}, which nothing emits`);
    }
  }

  // The flow's own inputs: each goes to one input of one step, and every field that input takes is filled.
  const taken = new Set<string>();
  for (const input of data.inputs) {
    if (taken.has(input.name)) no("input-taken", `[${input.text}] the script already takes an input ${input.name}`);
    taken.add(input.name);
    const inner = declarationOf(input.to)?.inputs[input.input];
    if (stepOf(input.to) === undefined) no("unknown-step", `[${input.text}] no step ${input.to}`);
    else if (inner === undefined) no("unknown-input", `[${input.text}] ${input.to} takes no input ${input.input}`);
    else {
      for (const field of Object.keys(input.take)) {
        if (!(field in inner)) no("unknown-field", `[${input.text}] ${input.to}.${input.input} has no field ${field}`);
      }
    }
  }

  if (options.file) {
    for (const step of data.steps) {
      // The runner's `ended` needs no line: with none, a step that is gone is a hole.
      for (const event of Object.keys(programs[step.program]?.events ?? {})) {
        if (!data.edges.some((edge) => edge.from === step.name && edge.event === event)) {
          no("event-without-line", `@${step.name}: ${event} has no line`);
        }
      }
    }
    // A `-> ?` waits for a person, and a person can only send what the script takes. With no input that reaches the
    // step the event was going to, the only answer left is to stop the flow.
    for (const edge of data.edges) {
      const asks = edge.target._tag === "hole" || edge.cap?.then._tag === "hole";
      if (!asks) continue;
      const to = edge.target._tag === "send" ? edge.target.to : null;
      const reachable = to === null ? data.inputs.length > 0 : data.inputs.some((input) => input.to === to);
      if (!reachable) {
        warn("hole-without-answer", `[${edge.text}] a person can only answer this -> ? by stopping the flow: the script takes no input${to === null ? "" : ` that goes to ${to}`}`);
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
