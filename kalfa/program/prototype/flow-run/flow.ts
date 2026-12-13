// PROTOTYPE, throwaway, never merged.
//
// THE QUESTION: does the flow design hold when it runs? One generic program, `flow`, takes a script's data (steps and
// edges), starts each step as a child, hears each event its steps emit, and sends inputs as the edges say. The same
// program is the room's flow, which starts empty and takes one line at a time. Three things to learn: `emit` at run
// time, a flow hearing each event once and in order (caps, `per`, a hole, both endings), and a restart in the middle
// that sends nothing twice. Run it with: node prototype/flow-run/run.ts   (from kalfa/program)
import { Cause, Effect, Schedule, Schema } from "effect";
import { Process, Program, State } from "../../src/index.ts";
import { type Action, check, type Declarations, type Edge, type FlowData, type FlowState, first, handle, type Step } from "./data.ts";
import { declare, emitAs, F, Heard, hidden, type Runnable, Started, say, sayCause, showEvent } from "./declare.ts";
import { parse, resolve } from "./parse.ts";

/** What a flow can start: programs with their declarations, and scripts by the name a line starts them with. */
export interface Registry {
  readonly declarations: Declarations;
  readonly programs: Readonly<Record<string, Runnable>>;
  readonly scripts: Readonly<Record<string, string>>;
}

/** What `flow` itself declares: every flow emits `done` or `stopped`, and the room's flow emits `refused`. */
export const Flow = declare("flow", {
  args: {},
  inputs: {},
  events: { done: {}, stopped: { why: F.text }, refused: { line: F.text, why: F.text } },
});

/** One line for the room's flow: a step to start, or an edge to wire. PLACEHOLDER names, the design has not named them. */
export const AddStep = Schema.TaggedStruct("step", { step: Schema.Any, line: Schema.String });
export const AddEdge = Schema.TaggedStruct("edge", { edge: Schema.Any, line: Schema.String });

const Data = State.make("flow.data", { schema: Schema.Any, defaultValue: (): FlowData => ({ steps: [], edges: [] }) });
const Now = State.make("flow.state", { schema: Schema.Any, defaultValue: (): FlowState => first });

// ── faults, for the restart runs: which step body dies, and on which of its runs ──

class Crash extends Error {
  override readonly name = "Crash";
}
export const faults = new Map<string, number>();
const runs = new Map<string, number>();
export const resetFaults = (plan: Readonly<Record<string, number>>) => {
  faults.clear();
  runs.clear();
  for (const [key, times] of Object.entries(plan)) faults.set(key, times);
};
/** Dies at `point` of the step that handles `key`, on the first runs the plan names. */
const dieAt = (key: string, point: string) =>
  Effect.suspend(() => {
    const at = `${key}@${point}`;
    if (!faults.has(at)) return Effect.void;
    const run = (runs.get(at) ?? 0) + 1;
    runs.set(at, run);
    if (run > faults.get(at)!) return Effect.void;
    return Effect.andThen(say(`          !! the flow's process dies here (${point}), and its supervisor starts it again`), Effect.die(new Crash(at)));
  });

/**
 * The declarations a flow's data is checked against. A step started from a script is a flow, so it declares what
 * `flow` declares: `done`, `stopped` and `refused`.
 */
export const declarationsOf = (registry: Registry, data: FlowData): Declarations =>
  Object.fromEntries(
    data.steps.map((step) => [step.program, registry.scripts[step.program] === undefined ? registry.declarations[step.program]! : scriptDeclaration(registry, step.program)]),
  );

/** A script's declaration: its args, by the names on its `args` lines, and the events every flow emits. */
export const scriptDeclaration = (registry: Registry, name: string) => {
  const script = parse(registry.scripts[name]!);
  const args = Object.fromEntries(
    script.args.map((arg) => [arg.name, registry.declarations[arg.like.program]?.args[arg.like.arg] ?? F.text]),
  );
  return {
    ...declare(name, { args, inputs: {}, events: Flow.events }),
    optional: script.args.filter((arg) => arg.fallback !== null).map((arg) => arg.name),
  };
};

const capsOf = (data: FlowData, state: FlowState) =>
  data.edges
    .filter((edge) => edge.cap !== null)
    .map((edge) => `${edge.from}:${edge.event} ${state.used[edge.id] ?? 0}/${edge.cap!.max}`)
    .join(", ");

export const makeFlow = (registry: Registry): Runnable => {
  const flow: Runnable = (
    Program.make("flow", { args: Schema.Struct({ self: Schema.String, data: Schema.Any, ...hidden }) }) as any
  ).pipe(
    Program.inputs(Schema.Union([Started, Heard, AddStep, AddEdge]) as any, (message: any, { args }: any) =>
      Effect.gen(function* () {
        const me: string = args.$as;
        const emit = emitAs(args);
        const nameOf = (step: string) => Process.Name.make(`${args.self}/${step}`);

        const start = Effect.fn(function* (step: Step) {
          const script = registry.scripts[step.program];
          const child =
            script === undefined
              ? { program: registry.programs[step.program]!, args: { ...step.args, $as: step.name, $listener: args.self } }
              : {
                  program: supervised,
                  args: {
                    self: nameOf(step.name),
                    data: resolve(parse(script), step.args, registry.declarations),
                    $as: step.name,
                    $listener: args.self,
                  },
                };
          const answer = yield* Process.startChild({ name: nameOf(step.name), ...child } as any) as Effect.Effect<any, never, any>;
          yield* say(`${me.padEnd(9)}starts ${step.name} from ${step.program}: ${answer._tag}`);
          // The first message. An init is not a step, so a program's work starts with `started`.
          if (answer._tag === "started") yield* Process.send(nameOf(step.name), Started.make({})).pipe(Effect.ignore);
        });

        if (message._tag === "started") {
          const data: FlowData = args.data;
          yield* Data.set(data);
          for (const step of data.steps) yield* start(step);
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
          const wrong = check(next, declarationsOf(registry, next), { file: false });
          if (wrong.length > 0) {
            yield* emit("refused", { line: message.line, why: wrong.map((one) => one.message).join("; ") });
            return;
          }
          yield* Data.set(next);
          yield* start(step);
          return;
        }

        if (message._tag === "edge") {
          const data: FlowData = yield* Data;
          // The line arrives as written. The flow fills in the mapping and runs the same check a file gets, less the
          // "no event without a line" rule: at the prompt lines arrive one by one, so holes just happen.
          const one = resolve({ uses: [], args: [], steps: data.steps, edges: [message.edge] }, {}, registry.declarations);
          const edge: Edge = { ...one.edges[0]!, id: `e${data.edges.length + 1}` };
          const next = { ...data, edges: [...data.edges, edge] };
          const wrong = check(next, declarationsOf(registry, next), { file: false });
          if (wrong.length > 0) {
            yield* emit("refused", { line: message.line, why: wrong.map((one) => one.message).join("; ") });
            return;
          }
          yield* Data.set(next);
          yield* say(`${me.padEnd(9)}wires ${edge.text}`);
          return;
        }

        // An event of one of this flow's steps.
        const heard: Heard = message;
        const data: FlowData = yield* Data;
        const before: FlowState = yield* Now;
        const result = handle(data, before, heard);
        yield* Now.set(result.state);
        const key = `${me}:${heard.from}#${heard.seq}`;
        yield* say(`${me.padEnd(9)}hears ${heard.from}: ${showEvent(heard.event, heard.fields)}   #${heard.seq}`);

        let sent = 0;
        for (const action of result.actions as ReadonlyArray<Action>) {
          if (action._tag === "note") {
            yield* say(`          ${action.note}`);
          } else if (action._tag === "send") {
            yield* Process.send(nameOf(action.to), { _tag: action.input, ...action.fields }).pipe(
              Effect.catchTag("NoProcess", () => say(`          ${action.to} is not running, the input is lost`)),
            );
            yield* say(`          -> ${action.to}.${showEvent(action.input, action.fields)}   ${action.note}`);
            sent += 1;
            if (sent === 1) yield* dieAt(key, "after the first send");
          } else if (action._tag === "hole") {
            yield* say(`          · @${heard.from}: ${heard.event} -> ?   ${action.note}`);
          } else {
            yield* say(`          -> ${action.ending}!${action.why === null ? "" : `   why: ${action.why}`}`);
            yield* emit(action.ending, action.why === null ? {} : { why: action.why });
            // A flow owns its steps, so its ending ends them.
            for (const step of data.steps) {
              const ended = yield* Process.terminateChild(nameOf(step.name)).pipe(
                Effect.as("ended"),
                Effect.catchTag("NotChild", () => Effect.succeed("NOT ENDED, the flow is not its parent any more")),
              );
              yield* say(`          ${step.name}: ${ended}`);
            }
          }
        }
        const caps = capsOf(data, result.state);
        if (caps !== "") yield* say(`          caps: ${caps}`);
        yield* dieAt(key, "after every send");
      }).pipe(Effect.tapCause((cause) => (Cause.pretty(cause).includes("Crash") ? Effect.void : sayCause(args.$as)(cause)))),
    ),
  );

  // A flow that dies on a defect starts again on its own journal, so it goes on from its last finished step.
  const supervised = Program.supervise(flow as any, { restart: Schedule.recurs(3) }) as unknown as Runnable;
  return supervised;
};
