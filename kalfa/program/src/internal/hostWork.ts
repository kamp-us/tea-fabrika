import { TooBig } from "@kalfa/ledger";
import { Cause, Context, Effect, Predicate, Schema } from "effect";

/** The host refuses the sender of a tool's use. A program may turn it into a death of its own, so it counts as the host's by itself. */
export class HandoffDenied extends Schema.TaggedError<HandoffDenied>()("HandoffDenied", {}) {}
const isDenied = Schema.is(HandoffDenied);
/** The engine wraps what its journal threw. */
const isTooBig = (error: unknown): boolean =>
  Schema.is(TooBig)(error) || (Predicate.hasProperty(error, "cause") && isTooBig(error.cause));

/** Whose fault a defect is: written once, where it first crosses the border. */
const Fault = Context.Reference<"host" | "program" | undefined>("@kalfa/program/Fault", {
  defaultValue: () => undefined,
});
// The same, by the error itself, for a program that catches a defect and dies of it again.
const faults = new WeakMap<object, "host" | "program">();

const blame =
  (whose: (defect: unknown) => "host" | "program") =>
  <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.catchCause(work, (cause) =>
      Effect.failCause(
        Cause.fromReasons(
          cause.reasons.map((reason) => {
            if (!Cause.isDieReason(reason)) return reason;
            const { defect } = reason;
            const known = typeof defect === "object" && defect !== null ? defect : undefined;
            const fault = (known && faults.get(known)) ?? whose(defect);
            if (known) faults.set(known, fault);
            return reason.annotate(Context.make(Fault, fault));
          }),
        ),
      ),
    );

/**
 * The border where the host hands an operation to a program's code. A defect that leaves one is the host's own trouble, whatever its name, so
 * the program that called it has not failed: no end is saved, and its step runs again at the next open.
 */
export const hostWork = blame(() => "host");

/** The save of what a program made. It is the host's work too, but a thing too large to save is the program's fault. */
export const hostSave = blame((defect) => (isTooBig(defect) ? "program" : "host"));

/** The program's own work inside an operation of the host, such as a parameter its schema cannot save. */
export const ownWork = blame(() => "program");

/** Whether a defect that crossed the border, or a refusal of the host, is in the cause. */
export const isHostTrouble = (cause: Cause.Cause<unknown>): boolean =>
  cause.reasons.some((reason) => {
    if (!Cause.isDieReason(reason)) return false;
    const { defect } = reason;
    if (isDenied(defect)) return true;
    const known = typeof defect === "object" && defect !== null ? faults.get(defect) : undefined;
    return (reason.annotations.get(Fault.key) ?? known) === "host";
  });

const isProvider = Schema.is(
  Schema.Struct({
    contract: Schema.Unknown,
    call: Schema.declare((u): u is Call => typeof u === "function"),
  }),
);
type Call = (input: unknown) => Effect.Effect<unknown, unknown, unknown>;
const bordered = new WeakMap<object, object>();

/** The context a program's code runs in: every provider in it, from any host, is behind the border. */
export const behind = <R>(context: Context.Context<R>): Context.Context<R> => {
  const services = new Map(context.mapUnsafe);
  for (const [key, service] of services) {
    if (!isProvider(service)) continue;
    const held =
      bordered.get(service) ??
      Object.freeze({
        contract: service.contract,
        call: (input: unknown) => hostWork(Effect.suspend(() => service.call(input))),
      });
    bordered.set(service, held);
    services.set(key, held);
  }
  return Context.makeUnsafe(services);
};
