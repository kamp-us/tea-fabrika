/**
 * Processes: a running program under a process name, with a new pid for each life, started, ended and found through one service.
 *
 * **Details**
 *
 * `Process.layerMemory` runs every child in one place, in memory: it keeps the registry of process names, each with its pid, place, program
 * and parent, runs each child with the services of the call that started it, and answers a start once the child is ready. Inside a step,
 * `Process.startChild`, `Process.terminateChild` and `Process.whereis` are tools the core declares, so a step run again gets the answers its
 * first run got and starts nothing new. Outside a program the plain service takes an id from the caller, and a repeat with the same id gets
 * the first answer. Nothing here checks who may start or end a process: a guard pipes onto the call.
 */
import { Context, type Duration, Effect, Layer, Option, Schema } from "effect";
import { runnableOf } from "./internal/parts.ts";
import { type CallOptions, makeRegistry, remember } from "./internal/registry.ts";
import * as schemas from "./internal/schemas.ts";
import { InTool, selfIn } from "./internal/self.ts";
import * as timers from "./internal/timers.ts";
import type { Journal } from "./Journal.ts";
import type * as Program from "./Program.ts";
import type * as State from "./State.ts";
import type { Supervisor } from "./Supervisor.ts";
import * as Tool from "./Tool.ts";

type Name = schemas.Name;

type Place = schemas.Place;

type Where = schemas.Where;

type StartAnswer = schemas.StartAnswer;

type NotChild = schemas.NotChild;

/** What a start takes: a program, or a supervised program. */
type Startable = Program.Any;

/** The args a program declares, or `never`. */
type ArgsOf<P> =
  P extends Program.Program<infer _N, infer A, infer _I, infer _O, infer _E, infer _R, infer _In>
    ? A
    : P extends Program.Supervised<infer _N, infer A, infer _I, infer _O, infer _E, infer _R, infer _In>
      ? A
      : never;

/** What a child's run needs from the call that starts it: its program's needs without states, and the Supervisor for a supervised one. */
export type RequirementsOf<P> =
  P extends Program.Program<infer _N, infer _A, infer _I, infer _O, infer _E, infer R, infer _In>
    ? Exclude<R, State.Any | State.Write>
    : P extends Program.Supervised<infer _N, infer _A, infer _I, infer _O, infer _E, infer R, infer _In>
      ? Exclude<R, State.Any | State.Write> | Supervisor
      : never;

/**
 * What a start takes: the process name, the program, its args only and exactly when the program declares them, and the shutdown time, how
 * long `terminateChild` waits for the child to finish before it is killed: five seconds when left out.
 *
 * @category models
 */
export type ChildSpec<P extends Startable> = {
  readonly name: Name;
  readonly program: P;
  readonly shutdown?: Duration.Input;
} & ([ArgsOf<P>] extends [never] ? { readonly args?: never } : { readonly args: ArgsOf<P> });

/**
 * Who calls the plain service: a process, by its name and pid, or the app when left out.
 *
 * @category models
 */
export type Caller = NonNullable<CallOptions["caller"]>;

/** One call as its span: its own span outside a step; inside a step the tool's span is the call's, and gets the attributes instead. */
const traced =
  (call: string, attributes: Readonly<Record<string, unknown>>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.flatMap(InTool, (inTool) =>
      inTool
        ? Effect.andThen(Effect.annotateCurrentSpan(attributes), effect)
        : Effect.withSpan(effect, call, { attributes }),
    );

/** The attributes of a call on `name` by `caller`. */
const attributesOf = (name: Name, caller: Caller | undefined) => ({
  "kalfa.program.process": name,
  ...(caller === undefined ? {} : { "kalfa.program.caller": caller.name }),
});

/** Puts the answer's pid on the call's span, when it has one. */
const annotatePid = (answer: StartAnswer) =>
  answer._tag === "started" || answer._tag === "already_started"
    ? Effect.annotateCurrentSpan("kalfa.program.pid", answer.pid)
    : Effect.void;

/**
 * The process service: start a child, end one, find a name's live pid. Outside a program each call that changes the table takes an id, and a
 * repeat with the same caller and id gets the first answer.
 *
 * @category services
 */
export class Process extends Context.Service<
  Process,
  {
    /** Starts a child under its process name, and answers once it is ready, or why it did not start. */
    readonly startChild: <P extends Startable>(
      child: ChildSpec<P>,
      options: CallOptions,
    ) => Effect.Effect<StartAnswer, never, RequirementsOf<P> | Journal>;
    /** Ends the caller's child: its input ends, then after its shutdown time it is killed. Answers once it has ended. */
    readonly terminateChild: (name: Name, options: CallOptions) => Effect.Effect<void, NotChild>;
    /** The live pid, place and program of a name, or none. */
    readonly whereis: (name: Name) => Effect.Effect<Option.Option<Where>>;
  }
>()("@kalfa/program/Process") {
  /**
   * Schema for a process name: parts of a lower-case letter or a digit, then lower-case letters, digits, `.`, `_`, `:` and `-`, joined by
   * `/`, as `tracker:1`, `ada/scout` and `ada/scout/helper`.
   */
  static readonly Name = schemas.Name;
  /** Schema for a pid: one life's id, new each time a process starts or starts again. */
  static readonly Pid = schemas.Pid;
  /** Schema for a place: where a process runs. The app's layer names it; no program reads its own. */
  static readonly Place = schemas.Place;
  /** Schema for what `whereis` answers for a name with a live process: its pid, its place and its program's name. */
  static readonly Where = schemas.Where;
  /**
   * Schema for what a start answers: `started` with the ready child's pid, `already_started` with the live pid, `already_present` when the
   * name is held with no live pid, or `not_started` with why, when the child's init failed.
   */
  static readonly StartAnswer = schemas.StartAnswer;
  /** The error of ending a process the caller did not start, or a name nothing runs under. */
  static readonly NotChild = schemas.NotChild;

  /** Every child in one place, in memory, named `memory` unless the app names it. All of it is lost when the app stops. */
  static readonly layerMemory = (options?: { readonly place?: Place | undefined }): Layer.Layer<Process> =>
    Layer.effect(
      Process,
      Effect.map(makeRegistry(options?.place ?? schemas.Place.make("memory")), (registry) =>
        remember(
          Process.of({
            startChild: (child, call) =>
              registry
                .start(child, call)
                .pipe(Effect.tap(annotatePid), traced("program.startChild", attributesOf(child.name, call.caller))),
            terminateChild: (name, call) =>
              registry.terminate(name, call).pipe(traced("program.terminateChild", attributesOf(name, call.caller))),
            whereis: (name) => registry.whereis(name).pipe(traced("program.whereis", attributesOf(name, undefined))),
          }),
          registry,
        ),
      ),
    );

  /** Inside a step: starts a child, as a tool, so a step run again gets the first answer and starts nothing new. */
  static readonly startChild = <P extends Startable>(
    child: ChildSpec<P>,
  ): Effect.Effect<StartAnswer, never, Process | RequirementsOf<P> | Journal> =>
    Tool.make("program.startChild", {
      parameters: StartParameters,
      success: schemas.StartAnswer,
      execute: (_params, key) =>
        Effect.flatMap(callerOf, (caller) =>
          Effect.flatMap(Process, (process) => process.startChild(child, { id: key, caller })),
        ).pipe(Effect.provideService(InTool, true)),
    })({ name: child.name, program: runnableOf(child.program).parts.name });

  /** Inside a step: ends the step's own child, as a tool. */
  static readonly terminateChild = (name: Name): Effect.Effect<void, NotChild, Process> => terminateTool(name);

  /** Inside a step: the live pid, place and program of a name, as a tool, so a step run again reads what its first run read. */
  static readonly whereis = (name: Name): Effect.Effect<Option.Option<Where>, never, Process> => whereisTool(name);

  /** Schema for a timer's ref: what a start answers, what its timeout carries and what a cancel names. */
  static readonly TimerRef = timers.TimerRef;
  /** Schema for the message a timer sends its own process: its ref, and the point it was set for as `at`. */
  static readonly Timeout = timers.Timeout;
  /**
   * Inside a step or an init: sets a timer on its own process, at a point (a `DateTime`) or after a length, and answers its ref. In a step the
   * point is fixed once, when the call is saved, so a step run again gets the same ref and point. The program must list `Process.Timeout`
   * among its inputs. A negative, infinite or `NaN` length is a defect.
   */
  static readonly startTimer = timers.startTimer;
  /** Inside a step or an init: ends one of its own process's timers. A ref that already fired, was canceled, or never was changes nothing. */
  static readonly cancelTimer = timers.cancelTimer;
}

/** What a start keeps on the journal beside its answer: the name and the program's name, never the program or its args. */
const StartParameters = Schema.Struct({ name: schemas.Name, program: Schema.String });

/** The step's own process, as the caller of a call made inside it. */
const callerOf: Effect.Effect<Caller> = Effect.contextWith((context: Context.Context<never>) => {
  const self = selfIn(context);

  return self === undefined ? Effect.die(new Error("a process call was used outside a step")) : Effect.succeed(self);
});

const terminateTool = Tool.make("program.terminateChild", {
  parameters: schemas.Name,
  error: schemas.NotChild,
  execute: (name, key) =>
    Effect.flatMap(callerOf, (caller) =>
      Effect.flatMap(Process, (process) => process.terminateChild(name, { id: key, caller })),
    ).pipe(Effect.provideService(InTool, true)),
});

const whereisTool = Tool.make("program.whereis", {
  parameters: schemas.Name,
  success: Schema.Option(schemas.Where),
  execute: (name) =>
    Effect.flatMap(Process, (process) => process.whereis(name)).pipe(Effect.provideService(InTool, true)),
});
