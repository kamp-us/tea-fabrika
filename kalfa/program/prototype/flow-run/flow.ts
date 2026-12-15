// PROTOTYPE, throwaway, never merged.
//
// THE QUESTION: does the flow design hold when it runs? One generic program, `flow`, takes a script's data (steps and
// edges), starts each step as a child, hears each event its steps emit, and sends inputs as the edges say. The same
// program is the room's flow, which starts empty and takes one line at a time. Round 1 asked three things: `emit` at
// run time, a flow hearing each event once and in order (caps, `per`, a hole, both endings), and a restart in the
// middle that sends nothing twice. Round 2 adds four rulings: a flow takes its own inputs, nothing outside sends to its
// steps, a hole is answered by an input to the flow, and a step that is gone is never silence. Round 3 adds three: a run
// names two agents and review refuses its own builder, a turn with no answer is `stuck { why }`, and a run has a budget.
// Run it with: node prototype/flow-run/run.ts   (from kalfa/program)
import { Effect, Option, Schedule, Schema } from "effect";
import { Process, Program, State } from "../../src/index.ts";
import { SupervisorMemory } from "../../src/SupervisorMemory.ts";
import {
  type Action,
  answer,
  BUDGET,
  check,
  type Declarations,
  dollars,
  type Edge,
  ENDED,
  empty,
  errors,
  type FlowData,
  type FlowState,
  first,
  type HeardEvent,
  type Hole,
  handle,
  open,
  showHole,
  spend,
  type Step,
} from "./data.ts";
import { declare, dieAt, emitAs, F, Heard, hidden, type Runnable, Spent, Started, say, sayCause, showEvent, Typed } from "./declare.ts";
import { parse, resolve } from "./parse.ts";

/** What a flow can start: programs with their declarations, and scripts by the name a line starts them with. */
export interface Registry {
  readonly declarations: Declarations;
  readonly programs: Readonly<Record<string, Runnable>>;
  readonly scripts: Readonly<Record<string, string>>;
}

/** What `flow` itself declares: every flow emits `done` or `stopped`, and `refused` for a line or an input it turns down. */
export const Flow = declare("flow", {
  args: {},
  inputs: {},
  events: { done: {}, stopped: { why: F.text }, refused: { line: F.text, why: F.text } },
});

/** One line for the room's flow: a step to start, or an edge to wire. PLACEHOLDER names, the design has not named them. */
export const AddStep = Schema.TaggedStruct("step", { step: Schema.Any, line: Schema.String, by: Schema.String });
export const AddEdge = Schema.TaggedStruct("edge", { edge: Schema.Any, line: Schema.String });

const Data = State.make("flow.data", { schema: Schema.Any, defaultValue: (): FlowData => empty });
const Now = State.make("flow.state", { schema: Schema.Any, defaultValue: (): FlowState => first });
/** The monitor the flow holds on each step's live pid, so it can stop them before it ends its steps itself. */
const Refs = State.make("flow.refs", { schema: Schema.Any, defaultValue: (): Readonly<Record<string, string>> => ({}) });

/**
 * The declarations a flow's data is checked against. A step started from a script is a flow, so it declares what
 * `flow` declares, and the inputs its `inputs` lines name.
 */
export const declarationsOf = (registry: Registry, data: FlowData): Declarations =>
  Object.fromEntries(
    data.steps.map((step) => [step.program, registry.scripts[step.program] === undefined ? registry.declarations[step.program]! : scriptDeclaration(registry, step.program)]),
  );

/**
 * A script's declaration: its args, by the names on its `args` lines, the inputs on its `inputs` lines, each with the
 * fields of the step's input it goes to, and the events every flow emits. So a script reads like any other program.
 */
export const scriptDeclaration = (registry: Registry, name: string) => {
  const script = parse(registry.scripts[name]!);
  const args = Object.fromEntries(
    script.args.map((arg) => [arg.name, registry.declarations[arg.like.program]?.args[arg.like.arg] ?? F.text]),
  );
  const inputs = Object.fromEntries(
    script.inputs.map((one) => {
      const program = script.steps.find((step) => step.name === one.to)?.program;
      const inner = program === undefined ? undefined : registry.declarations[program]?.inputs[one.input];
      return [one.name, Object.fromEntries(Object.entries(inner ?? {}).map(([field, kind]) => [one.wrote[field] ?? field, kind]))];
    }),
  );
  return {
    ...declare(name, { args, inputs, events: Flow.events }),
    optional: script.args.filter((arg) => arg.fallback !== null).map((arg) => arg.name),
  };
};

const capsOf = (data: FlowData, state: FlowState) =>
  data.edges
    .filter((edge) => edge.cap !== null)
    .map((edge) => `${edge.from}:${edge.event} ${state.used[edge.id] ?? 0}/${edge.cap!.max}`)
    .join(", ");

/**
 * What became of a step whose pid died on a defect: its supervisor started it again, or the restarts ran out.
 *
 * STAND-IN: a down message does not say which. It carries the reason one pid ended, and a supervised death that will be
 * restarted reads the same as the last one. So the flow looks: a live pid under the name means it was started again,
 * and a `stop` record of the Supervisor means the policy ran out. A process cannot read those records in the real
 * package; here the memory Supervisor is handed in.
 */
const fateOf = (name: string) =>
  Effect.gen(function* () {
    const process = yield* Process;
    const supervisor = yield* SupervisorMemory;
    const restarts = Effect.map(supervisor.records, (records) => records.filter((one) => one._tag === "restart" && one.process === name).length);
    for (let tries = 0; tries < 200; tries += 1) {
      if (Option.isSome(yield* process.whereis(Process.Name.make(name)))) return { alive: true, restarts: yield* restarts } as const;
      const records = yield* supervisor.records;
      if (records.some((one) => one._tag === "stop" && one.process === name)) return { alive: false, restarts: yield* restarts } as const;
      yield* Effect.sleep("5 millis");
    }
    return { alive: false, restarts: yield* restarts } as const;
  });

export const makeFlow = (registry: Registry): Runnable => {
  const flow: Runnable = (
    Program.make("flow", { args: Schema.Struct({ self: Schema.String, data: Schema.Any, ...hidden }) }) as any
  ).pipe(
    Program.inputs(Schema.Union([Started, Heard, Spent, AddStep, AddEdge, Typed, Process.Down]) as any, (message: any, { args }: any) =>
      Effect.gen(function* () {
        const me: string = args.$as;
        const emit = emitAs(args);
        const nameOf = (step: string) => Process.Name.make(`${args.self}/${step}`);

        /** Watches a step's live pid: when it ends, the flow gets one down message. A restart is a new pid, so the flow watches again. */
        const watch = Effect.fn(function* (step: string) {
          const ref = yield* Process.monitor(nameOf(step));
          yield* Refs.update((refs: Readonly<Record<string, string>>) => ({ ...refs, [step]: ref }));
        });

        /** Starts one step for a person, and answers what the start answered. A step that refuses to start says why in its class. */
        const start = Effect.fn(function* (step: Step, person: string | null) {
          const script = registry.scripts[step.program];
          const budget = ((yield* Data) as FlowData).budget;
          const child =
            script === undefined
              ? { program: registry.programs[step.program]!, args: { ...step.args, $as: step.name, $listener: args.self, $for: person } }
              : {
                  program: supervised,
                  args: {
                    self: nameOf(step.name),
                    // A script's run gets the room's budget: the budget is a room setting.
                    data: { ...resolve(parse(script), step.args, registry.declarations), budget },
                    $as: step.name,
                    $listener: args.self,
                    $for: person,
                  },
                };
          const answer = yield* Process.startChild({ name: nameOf(step.name), ...child } as any) as Effect.Effect<any, never, any>;
          const why = answer._tag === "not_started" ? ` (${answer.reason.class})` : "";
          yield* say(`${me.padEnd(9)}starts ${step.name} from ${step.program}: ${answer._tag}${why}`);
          if (answer._tag === "started" || answer._tag === "already_started") yield* watch(step.name);
          return answer;
        });

        /** The first message. An init is not a step, so a program's work starts with `started`. */
        const begin = (step: string) => Process.send(nameOf(step), Started.make({})).pipe(Effect.ignore);

        /** A flow owns its steps, so its ending ends them. It stops watching first: these ends are its own doing. */
        const endSteps = Effect.fn(function* (steps: ReadonlyArray<string>, gone: Readonly<Record<string, string>>) {
          const refs: Readonly<Record<string, string>> = yield* Refs;
          for (const ref of Object.values(refs)) yield* Process.demonitor(ref as any);
          yield* Refs.set({});
          for (const step of steps) {
            const was = gone[step];
            const ended = yield* Process.terminateChild(nameOf(step)).pipe(
              Effect.as(was === undefined ? "ended" : "was gone already"),
              Effect.catchTag("NotChild", () => Effect.succeed(was === undefined ? "NOT ENDED, the flow is not its parent any more" : "was gone already")),
            );
            yield* say(`          ${step}: ${ended}`);
          }
        });

        /** Handles one event of one of this flow's steps: a step's own, or the runner's `ended`. */
        const take = Effect.fn(function* (heard: HeardEvent, label: string) {
          const data: FlowData = yield* Data;
          const before: FlowState = yield* Now;
          const result = handle(data, before, heard);
          yield* Now.set(result.state);
          const key = `${me}:${heard.from}#${heard.seq}`;
          yield* say(`${me.padEnd(9)}hears ${heard.from}: ${showEvent(heard.event, heard.fields)}   ${label}`);

          let sent = 0;
          for (const action of result.actions as ReadonlyArray<Action>) {
            if (action._tag === "note") {
              yield* say(`          ${action.note}`);
            } else if (action._tag === "send") {
              const lost = yield* Process.send(nameOf(action.to), { _tag: action.input, ...action.fields }).pipe(
                Effect.as(false),
                Effect.catchTag("NoProcess", () => Effect.succeed(true)),
              );
              if (lost) {
                // The step ended and its down message has not been handled yet. Still never lost silently: a hole.
                const now: FlowState = yield* Now;
                const hole: Hole = { id: now.holes.length + 1, from: heard.from, event: heard.event, fields: heard.fields, edge: null, to: action.to, answeredBy: null };
                yield* Now.set({ ...now, holes: [...now.holes, hole] });
                yield* say(`          · ${showHole(hole)}   ${action.to} is not running, so nothing can take ${action.input}`);
              } else {
                yield* say(`          -> ${action.to}.${showEvent(action.input, action.fields)}   ${action.note}`);
              }
              sent += 1;
              if (sent === 1) yield* dieAt(key, "after the first send", "the flow's process dies here (after the first send), and its supervisor starts it again");
            } else if (action._tag === "hole") {
              yield* say(`          · ${showHole(action.hole)}   ${action.note}`);
            } else {
              yield* say(`          -> ${action.ending}!${action.why === null ? "" : `   why: ${action.why}`}`);
              yield* emit(action.ending, action.why === null ? {} : { why: action.why });
              yield* endSteps(data.steps.map((step) => step.name), result.state.gone);
            }
          }
          const after: FlowState = yield* Now;
          const caps = capsOf(data, after);
          if (caps !== "") yield* say(`          caps: ${caps}`);
          yield* dieAt(key, "after every send", "the flow's process dies here (after every send), and its supervisor starts it again");
        });

        if (message._tag === "started") {
          const data: FlowData = { ...empty, ...args.data };
          yield* Data.set(data);
          yield* Now.update((state: FlowState) => ({ ...state, budget: data.budget }));
          if (data.steps.length > 0 && data.budget !== null) {
            yield* say(`${me.padEnd(9)}runs with a budget of ${dollars(data.budget)}, a room setting, checked each time a turn ends`);
          }
          // Every step is started before any gets its first message, so a step that refuses to start stops the run
          // before any turn.
          const running: Array<string> = [];
          const fresh: Array<string> = [];
          for (const step of data.steps) {
            const answer = yield* start(step, args.$for);
            if (answer._tag === "not_started") {
              const why = `${step.name} did not start (${answer.reason.class})`;
              yield* say(`${me.padEnd(9)}stops before any turn: ${why}. Nothing was spent: $0.00 of ${data.budget === null ? "no budget" : dollars(data.budget)}`);
              yield* Now.update((state: FlowState) => ({ ...state, ended: { ending: "stopped", why } }));
              yield* emit("stopped", { why });
              yield* endSteps(running, {});
              return;
            }
            if (answer._tag === "started" || answer._tag === "already_started") running.push(step.name);
            if (answer._tag === "started") fresh.push(step.name);
          }
          for (const step of fresh) yield* begin(step);
          return;
        }

        if (message._tag === "spent") {
          // One agent turn ended. The budget is checked here, between turns, and never in the middle of one.
          const before: FlowState = yield* Now;
          const result = spend(before, message);
          yield* Now.set(result.state);
          yield* say(`${me.padEnd(9)}hears ${message.from}'s turn ${message.turn} cost: ${message.cost === null ? "not reported" : dollars(message.cost)}`);
          for (const action of result.actions) {
            if (action._tag === "note") yield* say(`          ${action.note}`);
            else yield* say(`${me.padEnd(9)}asks ${args.$for ?? "a person"}: ${action.note} Answer @${me} ${BUDGET} --amount <dollars>, or stop ${me}`);
          }
          return;
        }

        if (message._tag === "step") {
          const data: FlowData = yield* Data;
          const step: Step = message.step;
          // The receiver is the real gate: a name can be taken between the sender's check and this step.
          if (data.steps.some((one) => one.name === step.name)) {
            yield* emit("refused", { line: message.line, why: `the name ${step.name} is taken` });
            return;
          }
          const next = { ...data, steps: [...data.steps, step] };
          const wrong = errors(check(next, declarationsOf(registry, next), { file: false }));
          if (wrong.length > 0) {
            yield* emit("refused", { line: message.line, why: wrong.map((one) => one.message).join("; ") });
            return;
          }
          yield* Data.set(next);
          // A line in the room is started for the person who typed it.
          const answer = yield* start(step, message.by);
          if (answer._tag === "started") yield* begin(step.name);
          if (answer._tag === "not_started") yield* emit("refused", { line: message.line, why: `${step.name} did not start (${answer.reason.class})` });
          return;
        }

        if (message._tag === "edge") {
          const data: FlowData = yield* Data;
          // The line arrives as written. The flow fills in the mapping and runs the same check a file gets, less the
          // "no event without a line" rule: at the prompt lines arrive one by one, so holes just happen.
          const one = resolve({ uses: [], args: [], inputs: [], steps: data.steps, edges: [message.edge] }, {}, registry.declarations);
          const edge: Edge = { ...one.edges[0]!, id: `e${data.edges.length + 1}` };
          const next = { ...data, edges: [...data.edges, edge] };
          const wrong = errors(check(next, declarationsOf(registry, next), { file: false }));
          if (wrong.length > 0) {
            yield* emit("refused", { line: message.line, why: wrong.map((one) => one.message).join("; ") });
            return;
          }
          yield* Data.set(next);
          yield* say(`${me.padEnd(9)}wires ${edge.text}`);
          return;
        }

        if (message._tag === "typed") {
          // An input to the flow itself. The flow asked, so the flow gets the answer: it knows who acted, and when.
          const said: Typed = message;
          const data: FlowData = yield* Data;
          const before: FlowState = yield* Now;
          const result = answer(data, before, said);
          yield* Now.set(result.state);
          yield* say(`${me.padEnd(9)}gets ${showEvent(said.name, said.fields)}   from ${said.by.name}, ${said.by.kind === "agent" ? "an agent" : "a person"}`);
          for (const reply of result.replies) {
            if (reply._tag === "refused") {
              yield* say(`          refused: ${reply.why}`);
              yield* emit("refused", { line: said.line, why: reply.why });
            } else if (reply._tag === "send") {
              yield* Process.send(nameOf(reply.to), { _tag: reply.input, ...reply.fields }).pipe(
                Effect.andThen(say(`          -> ${reply.to}.${showEvent(reply.input, reply.fields)}   ${reply.note ?? `passed on for ${said.by.name}`}`)),
                Effect.catchTag("NoProcess", () => say(`          ${reply.to} is not running, so nothing took ${reply.input}`)),
              );
            } else if (reply._tag === "answered") {
              yield* say(`          [${showHole(reply.hole)}] answered by ${reply.by}`);
            } else {
              yield* say(`          ${reply.note}`);
            }
          }
          if (open(before).length > 0) {
            const still = open(result.state);
            yield* say(`          open holes: ${still.length === 0 ? "none" : still.map(showHole).join(", ")}`);
          }
          return;
        }

        if (message._tag === "down") {
          // A pid the flow watches ended. Either its supervisor starts it again, or the step is gone for good.
          const prefix = `${args.self}/`;
          const whole = String(message.process);
          const step = whole.startsWith(prefix) ? whole.slice(prefix.length) : whole;
          const state: FlowState = yield* Now;
          if (state.ended !== null || state.gone[step] !== undefined) return;
          let reason: string = message.reason._tag;
          let after = "";
          if (reason === "defect" || reason === "noproc") {
            const fate = yield* fateOf(whole);
            if (fate.alive) {
              yield* say(`${me.padEnd(9)}hears that ${step} crashed and was started again (restart ${fate.restarts}): it goes on from its last finished step`);
              yield* watch(step);
              return;
            }
            reason = "defect";
            after = `, after ${fate.restarts} restarts`;
          }
          // PLACEHOLDER name `ended`: the one event the runner makes for a step, heard like any other event.
          yield* take({ from: step, seq: 0, event: ENDED, fields: { reason } }, `(made by the runner: the step is gone for good${after})`);
          return;
        }

        // An event of one of this flow's steps.
        const heard: Heard = message;
        yield* take(heard, `#${heard.seq}`);
      }).pipe(Effect.tapCause(sayCause(args.$as))),
    ),
  );

  // A flow that dies on a defect starts again on its own journal, so it goes on from its last finished step.
  const supervised = Program.supervise(flow as any, { restart: Schedule.recurs(3) }) as unknown as Runnable;
  return supervised;
};
