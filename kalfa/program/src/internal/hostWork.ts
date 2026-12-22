import { Cause, Context, Effect, Predicate, Schema } from "effect";

/** The host refuses the sender of a tool's use. A program may turn it into a death of its own, so it counts as the host's by itself. */
export class HandoffDenied extends Schema.TaggedError<HandoffDenied>()("HandoffDenied", {}) {}
const isDenied = Schema.is(HandoffDenied);

/** What crossed the border: the host's work, the save of what a program made, or the program's own work inside the host's. */
type Whose = "host" | "save" | "program";

/** What the host that keeps the saves can tell of an error. The core knows no error of a Ledger by name. */
export interface SaveErrors {
  /** The save was refused for its size, and nothing of it was kept. */
  readonly tooLarge: (error: unknown) => boolean;
  /** The save, or a read, failed or is in doubt. */
  readonly failed: (error: unknown) => boolean;
}

/** Whether an error is too large to save: as it is, or inside the engine's error that wraps what its journal threw. */
const isTooLarge = (saves: SaveErrors, error: unknown): boolean => {
  const seen = new Set<unknown>();
  for (let at = error; !seen.has(at); at = at.cause) {
    if (saves.tooLarge(at)) return true;
    seen.add(at);
    if (!Predicate.hasProperty(at, "cause")) return false;
  }
  return false;
};

/** Whose fault a defect is: written once, where it first crosses the border. */
const Fault = Context.Reference<Whose | undefined>("@kalfa/program/Fault", {
  defaultValue: () => undefined,
});
// The same, by the error itself, for a program that catches a defect and dies of it again.
const faults = new WeakMap<object, Whose>();

const blame =
  (whose: Whose) =>
  <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.catchCause(work, (cause) =>
      Effect.failCause(
        Cause.fromReasons(
          cause.reasons.map((reason) => {
            if (!Cause.isDieReason(reason)) return reason;
            const { defect } = reason;
            const known = typeof defect === "object" && defect !== null ? defect : undefined;
            const fault = (known && faults.get(known)) ?? whose;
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
export const hostWork = blame("host");

/** The save of what a program made. It is the host's work too, but a thing too large to save is the program's fault. */
export const hostSave = blame("save");

/** The program's own work inside an operation of the host, such as a parameter its schema cannot save. */
export const ownWork = blame("program");

/** Whether a defect that crossed the border, or a refusal of the host, is in the cause. */
export const isHostTrouble = (saves: SaveErrors, cause: Cause.Cause<unknown>): boolean =>
  cause.reasons.some((reason) => {
    if (!Cause.isDieReason(reason)) return false;
    const { defect } = reason;
    if (isDenied(defect)) return true;
    const known = typeof defect === "object" && defect !== null ? faults.get(defect) : undefined;
    const whose = reason.annotations.get(Fault.key) ?? known;
    return whose === "host" || (whose === "save" && !isTooLarge(saves, defect));
  });

const isProvider = Schema.is(
  Schema.Struct({
    contract: Schema.Unknown,
    call: Schema.declare((u): u is Call => typeof u === "function"),
  }),
);
type Provider = { readonly contract: unknown; readonly call: Call };
type Call = (input: unknown) => Effect.Effect<unknown, unknown, unknown>;
const bordered = new WeakMap<object, object>();

/** A provider behind the border, and each provider it holds. Its other fields stay as they are. */
const border = (provider: Provider): object => {
  const known = bordered.get(provider);
  if (known) return known;
  const { call: _call, ...fields } = Object.getOwnPropertyDescriptors(provider);
  const held: object = Object.create(Object.getPrototypeOf(provider));
  bordered.set(provider, held);
  // A provider that is wrapped already, in a child's own steps, is not wrapped again.
  bordered.set(held, held);
  for (const [key, field] of Object.entries(fields))
    Object.defineProperty(
      held,
      key,
      isProvider(field.value) ? { ...field, value: border(field.value) } : field,
    );
  Object.defineProperty(held, "call", {
    enumerable: true,
    value: (input: unknown) => hostWork(Effect.suspend(() => provider.call(input))),
  });
  return held;
};

/** The context a program's code runs in: every provider in it, from any host, is behind the border. */
export const behind = <R>(context: Context.Context<R>): Context.Context<R> => {
  const services = new Map(context.mapUnsafe);
  for (const [key, service] of services)
    if (isProvider(service)) services.set(key, border(service));
  return Context.makeUnsafe(services);
};
