/**
 * Processes: a running program under a process name, with a new pid for each life, started, ended, found and sent to through one service.
 *
 * **Details**
 *
 * `Process.layerMemory` runs every child in one place, in memory: it keeps the registry of process names, each with its pid, place, program
 * and parent, runs each child with the services of the call that started it, and answers a start once the child is ready. On the Ledger, a
 * host that installs programs can say what each one gets: a child then takes nothing from the call that started it. Inside a step,
 * `Process.startChild`, `Process.terminateChild`, `Process.whereis` and `Process.send` are tools the core declares, so a step run again gets
 * the answers its first run got and starts or sends nothing new. Outside a program the plain service takes an id from the caller, and a
 * repeat gets the first answer. Changing a send under the same id fails with SendConflict. A live process receives mail or, if restart is
 * owed, keeps it. Other names fail with NoProcess. In memory, the target checks a message against its inputs when the message
 * arrives. `Process.link` and `Process.unlink` tie and untie the step's own pid to another, and `Process.exit` sends an exit signal; a
 * program traps exits by listing `Process.Exit` among its inputs. A process watches another with `Process.monitor`: when the watched pid
 * ends, the watcher gets one down message, a `Process.Down` it lists among its inputs, with the pid's exit reason. Nothing here checks who
 * may start, end, send to, link, signal or watch a process: a guard pipes onto the call.
 */
import { Context, type Duration, Effect, Layer, Option, Schema } from "effect";

import { hostWork } from "./internal/hostWork.ts";
import { runnableOf } from "./internal/parts.ts";
import {
  type CallOptions,
  type StartOptions,
  type Termination,
  type MonitorOptions,
  makeRegistry,
  type Registry,
  remember,
  registries,
} from "./internal/registry.ts";
import * as schemas from "./internal/schemas.ts";
import { InTool, selfIn } from "./internal/self.ts";
import { finish } from "./internal/step.ts";
import * as timers from "./internal/timers.ts";
import { verifySend } from "./internal/tool.ts";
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

type Pid = schemas.Pid;

type ExitSignal = schemas.ExitSignal;

type LinkAnswer = schemas.LinkAnswer;

type SendError = schemas.SendError;

type Ref = schemas.Ref;

/** What a start takes: a program, or a supervised program. */
type Startable = Program.Any;

/** The args a program declares, or `never`. */
type ArgsOf<P> =
  P extends Program.Program<infer _N, infer A, infer _I, infer _O, infer _E, infer _R, infer _In>
    ? A
    : P extends Program.Supervised<
          infer _N,
          infer A,
          infer _I,
          infer _O,
          infer _E,
          infer _R,
          infer _In
        >
      ? A
      : never;

/** What a child's run needs from the call that starts it: its program's needs without states, and the Supervisor for a supervised one. */
export type RequirementsOf<P> =
  P extends Program.Program<infer _N, infer _A, infer _I, infer _O, infer _E, infer R, infer _In>
    ? Exclude<R, State.Any | State.Write>
    : P extends Program.Supervised<
          infer _N,
          infer _A,
          infer _I,
          infer _O,
          infer _E,
          infer R,
          infer _In
        >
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
  /** A flow owns its steps through restarts. Root keeps its children even after restart exhaustion. */
  readonly role?: "flow" | "root";
  readonly room?: string;
  readonly version?: string;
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
    ).pipe(hostWork);

/** The attributes of a call on `name` by `caller`. */
const attributesOf = (name: Name, caller: Caller | undefined) => ({
  "kalfa.program.process": name,
  ...(caller === undefined ? {} : { "kalfa.program.caller": caller.name }),
});

/** The attributes of a monitor call by `caller`: its target's name, when it has one, and the caller's. */
const monitorAttributes = (caller: Caller, name?: Name) => ({
  ...(name === undefined ? {} : { "kalfa.program.process": name }),
  "kalfa.program.caller": caller.name,
});

/** The attributes of a call on `pid` by `caller`. */
const pidAttributesOf = (pid: Pid, caller: Caller | undefined) => ({
  "kalfa.program.pid": pid,
  ...(caller === undefined ? {} : { "kalfa.program.caller": caller.name }),
});

/** Puts the answer's pid on the call's span, when it has one. */
const annotatePid = (answer: StartAnswer) =>
  answer._tag === "started" || answer._tag === "already_started"
    ? Effect.annotateCurrentSpan("kalfa.program.pid", answer.pid)
    : Effect.void;

/**
 * The process service: start a child, end one, find a name's live pid, send a name a message, watch a name's pid and stop watching. Outside
 * a program each call that changes the table takes an id, and a repeat with the same caller and id gets the first answer.
 *
 * @category services
 */
export class Process extends Context.Service<
  Process,
  {
    /** Starts a child under its process name, and answers once it is ready, or why it did not start. */
    readonly startChild: <P extends Startable>(
      child: ChildSpec<P>,
      options: StartOptions,
    ) => Effect.Effect<StartAnswer, never, RequirementsOf<P> | Journal>;
    /**
     * Queues one shutdown Exit for a live child that traps exits, then closes the child's input in all cases.
     * Kills the child if its shutdown time runs out, or immediately with signal "kill". Answers once it has ended.
     */
    readonly terminateChild: (
      name: schemas.Target,
      options: Termination,
    ) => Effect.Effect<void, NotChild>;
    /** The live pid, place and program of a name, or none. */
    readonly whereis: (name: Name) => Effect.Effect<Option.Option<Where>>;
    /**
     * Ties the caller's pid to the live pid of `name`, both ways: when either ends, the other gets its exit signal. A second link is nothing,
     * and so is a link to oneself. Answers `noproc` at once for a name with no live process. A caller this place does not run is a defect.
     */
    readonly link: (name: Name, caller: Caller) => Effect.Effect<LinkAnswer>;
    /** Unties the caller's pid and `pid`, both ways. A tie that is not there is nothing; an Exit already in a mailbox stays. */
    readonly unlink: (pid: Pid, caller: Caller) => Effect.Effect<void>;
    /**
     * Sends an exit signal to `pid`: `shutdown` is read as an Exit by a process that traps exits and ends any other, `kill` ends it at once.
     * Answers once it is sent, not once the process ended. A pid that is not live gets nothing. A repeat with the same caller and id sends
     * nothing.
     */
    readonly exit: (pid: Pid, signal: ExitSignal, options: CallOptions) => Effect.Effect<void>;
    /**
     * Hands one message to the process under `name`, after every earlier message from the same caller, or keeps it while a restart is owed.
     * A send waits for a pending restart decision. Any other name fails with NoProcess. Reusing the id for another request fails with SendConflict.
     */
    readonly send: (
      name: Name,
      message: unknown,
      options: CallOptions,
    ) => Effect.Effect<void, SendError>;
    /**
     * Watches the live pid of a name for the caller, a process that lists `Process.Down`: when that pid ends, the caller gets one down message
     * with the answered ref; with no live pid, it gets `noproc` at once. A caller that cannot read a down message dies here.
     */
    readonly monitor: (name: schemas.Observed, options: MonitorOptions) => Effect.Effect<Ref>;
    /** Stops the caller's monitor, so its down message never comes. One that fired or never was does nothing; another's is a defect. */
    readonly demonitor: (ref: Ref, options: { readonly caller: Caller }) => Effect.Effect<void>;
  }
>()("@kalfa/program/Process") {
  /**
   * Schema for a process name: parts of a lower-case letter or a digit, then lower-case letters, digits, `.`, `_`, `:` and `-`, joined by
   * `/`, as `tracker:1`, `ada/scout` and `ada/scout/helper`.
   */
  static readonly Name = schemas.Name;
  /** The id a process keeps through every restart. */
  static readonly Id = schemas.Id;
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
  /**
   * Schema for why a pid ended: `normal`, `shutdown` after someone asked, `killed`, `defect` named by the error's class, never its message, or
   * `taken_over`, seen only in the Supervisor's records.
   */
  static readonly ExitReason = schemas.ExitReason;
  /** Schema for what `exit` sends: `shutdown` asks, `kill` stops at once and cannot be trapped. */
  static readonly ExitSignal = schemas.ExitSignal;
  /**
   * Schema for the exit message, tagged `exit`: the pid that ended or sent the signal, left out when the app sent it, and the exit reason. A
   * program that lists it among its inputs traps exits: a linked pid's end, or a `shutdown`, is a message it reads, not its end.
   */
  static readonly Exit = schemas.Exit;
  /** Schema for what a link answers: `linked` with the live pid, or `noproc`. */
  static readonly LinkAnswer = schemas.LinkAnswer;
  /** Schema for what a link or a monitor answers when the name had no live process. Never an exit reason. */
  static readonly NoProc = schemas.NoProc;
  /** The error of a send to a name with no live process and no restart owed: never started, not started yet, ended, or out of restarts. */
  static readonly NoProcess = schemas.NoProcess;
  /** A retry changed its message or destination. */
  static readonly SendConflict = schemas.SendConflict;
  /** Schema for a monitor's or a timer's ref: the id a monitor or a start answers with, carried by its down or timeout message. */
  static readonly Ref = schemas.Ref;
  /**
   * Schema for the down message: the ref, the process name, the pid and its exit reason when a monitored pid ended, or the ref, the process
   * name and `noproc`, with no pid, when the name had no live process. A program lists it among its inputs to monitor.
   */
  static readonly Down = schemas.Down;

  /** Every child in one place, in memory, named `memory` unless the app names it. All of it is lost when the app stops. */
  static readonly layerMemory = (options?: {
    readonly place?: Place | undefined;
  }): Layer.Layer<Process> =>
    Layer.effect(
      Process,
      Effect.map(makeRegistry(options?.place ?? schemas.Place.make("memory")), (registry) =>
        serviceOver(registry),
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

  /** Start a flow's steps in order. On failure unwind exactly this attempt's acquisitions. */
  static readonly startChildren = <const P extends readonly Startable[]>(children: {
    readonly [K in keyof P]: ChildSpec<P[K]>;
  }): Effect.Effect<
    Option.Option<ReadonlyArray<{ name: Name; id: schemas.Id }>>,
    never,
    Process | Journal | RequirementsOf<P[number]>
  > =>
    Effect.gen(function* () {
      const service = yield* Process;
      const acquired: Array<{ name: Name; id: schemas.Id }> = [];
      for (const child of children) {
        const answer = yield* Process.startChild(child);
        if (answer._tag !== "started" || answer.id === undefined) break;
        acquired.push({ name: child.name, id: answer.id });
      }
      let ready = acquired.length === children.length;
      for (const target of acquired) {
        if (!ready) break;
        const live = yield* service.whereis(target.name);
        ready = Option.isSome(live) && live.value.id === target.id;
      }
      if (ready) return Option.some(acquired);
      for (const target of acquired.toReversed()) {
        yield* Process.terminateChild(target).pipe(Effect.catchTag("NotChild", () => Effect.void));
      }
      return Option.none();
    });

  /** Inside a step: ends the step's own child, as a tool. */
  static readonly terminateChild = (name: schemas.Target): Effect.Effect<void, NotChild, Process> =>
    terminateTool(name);

  /** Inside a step: the live pid, place and program of a name, as a tool, so a step run again reads what its first run read. */
  static readonly whereis = (name: Name): Effect.Effect<Option.Option<Where>, never, Process> =>
    whereisTool(name);

  /**
   * Inside a step: ties the step's own pid to the live pid of `name`. A plain call, not a tool: a link belongs to a pid, so a step run again
   * on a new pid links that pid, and a second link is nothing.
   */
  static readonly link = (name: Name): Effect.Effect<LinkAnswer, never, Process> =>
    Effect.flatMap(callerOf, (caller) =>
      Effect.flatMap(Process, (process) => process.link(name, caller)),
    );

  /** Inside a step: unties the step's own pid and `pid`. A plain call, as `link` is. */
  static readonly unlink = (pid: Pid): Effect.Effect<void, never, Process> =>
    Effect.flatMap(callerOf, (caller) =>
      Effect.flatMap(Process, (process) => process.unlink(pid, caller)),
    );

  /** Inside a step: sends an exit signal to `pid`, as a tool, so a step run again sends nothing twice. */
  static readonly exit = (pid: Pid, signal: ExitSignal): Effect.Effect<void, never, Process> =>
    exitTool({ pid, signal });

  /**
   * Inside a step: sends a message to the process under `name`, as a tool, so a step run again sends nothing twice. The tool keeps the name,
   * never the message, whose JSON form is the target's to make.
   */
  static readonly send = (name: Name, message: unknown): Effect.Effect<void, SendError, Process> =>
    Tool.make("program.send", {
      parameters: schemas.Name,
      error: schemas.SendError,
      [verifySend]: (key) =>
        Effect.gen(function* () {
          const registry = registries.get(yield* Process);
          if (!registry?.verify) return;
          const caller = yield* callerOf;
          // Even a recorded refusal must match the original request. A missing receipt cannot start work.
          yield* registry
            .verify(name, message, { id: key, caller })
            .pipe(Effect.catchTag("NoProcess", () => Effect.void));
        }),
      execute: (_name, key) =>
        Effect.flatMap(callerOf, (caller) =>
          Effect.flatMap(Process, (process) => process.send(name, message, { id: key, caller })),
        ).pipe(Effect.provideService(InTool, true)),
    })(name);

  /** Inside a step: watches a name's live pid, as a tool, so a step run again gets the first ref and makes no second monitor. */
  static readonly monitor = (name: schemas.Observed): Effect.Effect<Ref, never, Process> =>
    monitorTool(name);

  /** Inside a step: stops the step's own monitor, as a tool. */
  static readonly demonitor = (ref: Ref): Effect.Effect<void, never, Process> => demonitorTool(ref);

  /**
   * Inside an input handler, marks this step as the last. The handler continues. On success, the process keeps its writes,
   * shows its final output and ends without taking another message. A failed step drops the request.
   */
  static readonly finish: Effect.Effect<void, never, Program.Step> = finish;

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

/**
 * The process service over a registry: its calls, each with its span, and `whereis` and `send` the table's, or the ones handed in. Every
 * layer of the service builds it here, so they differ only in their registry's facts and inputs, where `whereis` reads and where `send` writes.
 */
export const serviceOver = (
  registry: Registry,
  whereis: (name: Name) => Effect.Effect<Option.Option<Where>> = registry.whereis,
  send: Registry["send"] = registry.send,
): Process["Service"] =>
  remember(
    Process.of({
      startChild: (child, call) =>
        registry
          .start(child, call)
          .pipe(
            Effect.tap(annotatePid),
            traced("program.startChild", attributesOf(child.name, call.caller)),
          ),
      terminateChild: (name, call) =>
        registry
          .terminate(name, call)
          .pipe(
            traced(
              "program.terminateChild",
              attributesOf(typeof name === "string" ? name : name.name, call.caller),
            ),
          ),
      whereis: (name) =>
        whereis(name).pipe(traced("program.whereis", attributesOf(name, undefined))),
      link: (name, caller) =>
        registry.link(name, caller).pipe(traced("program.link", attributesOf(name, caller))),
      unlink: (pid, caller) =>
        registry.unlink(pid, caller).pipe(traced("program.unlink", pidAttributesOf(pid, caller))),
      exit: (pid, signal, call) =>
        registry.exit(pid, signal, call).pipe(
          traced("program.exit", {
            ...pidAttributesOf(pid, call.caller),
            "kalfa.program.signal": signal,
          }),
        ),
      send: (name, message, call) =>
        send(name, message, call).pipe(traced("program.send", attributesOf(name, call.caller))),
      monitor: (name, call) =>
        registry.monitor(name, call).pipe(
          Effect.tap((ref) => Effect.annotateCurrentSpan("kalfa.program.ref", ref)),
          traced(
            "program.monitor",
            monitorAttributes(call.caller, typeof name === "string" ? name : name.name),
          ),
        ),
      demonitor: (ref, call) =>
        registry.demonitor(ref, call).pipe(
          traced("program.demonitor", {
            ...monitorAttributes(call.caller),
            "kalfa.program.ref": ref,
          }),
        ),
    }),
    registry,
  );

/** What a start keeps on the journal beside its answer: the name and the program's name, never the program or its args. */
const StartParameters = Schema.Struct({ name: schemas.Name, program: Schema.String });

/** The step's own process, as the caller of a call made inside it. */
const callerOf: Effect.Effect<Caller> = Effect.contextWith((context: Context.Context<never>) => {
  const self = selfIn(context);

  return self === undefined
    ? Effect.die(new Error("a process call was used outside a step"))
    : Effect.succeed(self);
});

const terminateTool = Tool.make("program.terminateChild", {
  parameters: schemas.Target,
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
    Effect.flatMap(Process, (process) => process.whereis(name)).pipe(
      Effect.provideService(InTool, true),
    ),
});

const exitTool = Tool.make("program.exit", {
  parameters: Schema.Struct({ pid: schemas.Pid, signal: schemas.ExitSignal }),
  execute: ({ pid, signal }, key) =>
    Effect.flatMap(callerOf, (caller) =>
      Effect.flatMap(Process, (process) => process.exit(pid, signal, { id: key, caller })),
    ).pipe(Effect.provideService(InTool, true)),
});

const monitorTool = Tool.make("program.monitor", {
  parameters: schemas.Observed,
  success: schemas.Ref,
  execute: (name, key) =>
    Effect.flatMap(callerOf, (caller) =>
      Effect.flatMap(Process, (process) => process.monitor(name, { id: key, caller })),
    ).pipe(Effect.provideService(InTool, true)),
});

const demonitorTool = Tool.make("program.demonitor", {
  parameters: schemas.Ref,
  execute: (ref) =>
    Effect.flatMap(callerOf, (caller) =>
      Effect.flatMap(Process, (process) => process.demonitor(ref, { caller })),
    ).pipe(Effect.provideService(InTool, true)),
});
