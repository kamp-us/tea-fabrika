import { Clock, Console, Context, ErrorReporter, Metric, Random, References, Scope } from "effect";
import * as Scheduler from "effect/Scheduler";
import * as Tracer from "effect/Tracer";

import { Journal } from "../Journal.ts";
import { Supervisor } from "../Supervisor.ts";
import { Guard } from "./guard.ts";
import { AskWait } from "./refused.ts";
import type { Installation } from "./registry.ts";
import { EndOwner, Recipient, Writer } from "./self.ts";
import { withoutStep } from "./step.ts";

type Services = Context.Context<never>;

/**
 * The runtime's own parts of a process, by name, as they were when its registry opened. An installation's answer adds the program's
 * services to these, and `Process`.
 */
export const runtimeOf: (opened: Services) => Services = Context.pick(
  Journal,
  Supervisor,
  Scope.Scope,
  AskWait,
  Clock.Clock,
  Console.Console,
  ErrorReporter.CurrentErrorReporters,
  Metric.CurrentMetricAttributes,
  Metric.FiberRuntimeMetrics,
  Metric.MetricRegistry,
  Random.Random,
  References.CurrentLogAnnotations,
  References.CurrentLoggers,
  References.CurrentLogLevel,
  References.CurrentLogSpans,
  References.LogToStderr,
  References.MinimumLogLevel,
  References.TracerEnabled,
  References.TracerSpanAnnotations,
  References.TracerSpanLinks,
  References.TracerTimingEnabled,
  References.UnhandledLogLevel,
  Scheduler.MaxOpsBeforeYield,
  Scheduler.PreventSchedulerYield,
  Scheduler.Scheduler,
  Tracer.CurrentTraceLevel,
  Tracer.DisablePropagation,
  Tracer.MinimumTraceLevel,
  Tracer.Tracer,
) as never;

/** What a process of `program` starts from: its installation's answer and the runtime's parts, or else its caller's services. */
export const startsFrom = (
  installation: Installation | undefined,
  runtime: Services,
  program: object,
): ((caller: Services) => Context.Context<unknown>) => {
  const { contextOf } = installation ?? {};
  // The answer's type says nothing of what the program needs, as the caller's does not in `withoutStep`.
  return contextOf
    ? () => Context.merge(contextOf(program), runtime) as Context.Context<unknown>
    : withoutStep;
};

/**
 * What a program's own code runs with when somebody outside its process calls it, as a read of its outputs does: its installation's answer and
 * the clock, the log and the like. It gets no part of a running process, also when the answer holds one, and a scope of its own. A service of
 * the answer still does what it does.
 */
export const readsWith = (installation: Installation, runtime: Services, program: object) =>
  Context.omit(
    AskWait,
    EndOwner,
    Guard,
    Journal,
    Recipient,
    Scope.Scope,
    Supervisor,
    Writer,
  )(startsFrom(installation, runtime, program)(Context.empty()) as Services) as Services;

/**
 * What a life holds that goes on as another version of its program. What the registry gave this life stays, but for its `Writer`: the
 * supervisor names the new version there.
 */
export const goesOnWith = (
  installation: Installation | undefined,
  runtime: Services,
  program: object,
): ((life: Services) => Services) => {
  const start = startsFrom(installation, runtime, program);
  return (life) =>
    Context.merge(
      start(life),
      Context.pick(EndOwner, Guard, Recipient, Scope.Scope)(life),
    ) as Services;
};
