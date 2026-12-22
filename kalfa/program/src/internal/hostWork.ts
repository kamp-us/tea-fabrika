import { Cause, Context, Effect } from "effect";

const HostTrouble = Context.Reference<boolean>("@kalfa/program/HostTrouble", {
  defaultValue: () => false,
});
const mark = Context.make(HostTrouble, true);

/**
 * The border where the host hands an operation to a program's code. A defect that leaves one is the host's own trouble, whatever its name, so
 * the program that called it has not failed: no end is saved, and its step runs again at the next open.
 */
export const hostWork = <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.catchCause(work, (cause) =>
    Effect.failCause(Cause.hasDies(cause) ? Cause.annotate(cause, mark) : cause),
  );

/** Whether a defect that crossed the border is in the cause. */
export const isHostTrouble = (cause: Cause.Cause<unknown>): boolean =>
  cause.reasons.some(
    (reason) => Cause.isDieReason(reason) && reason.annotations.has(HostTrouble.key),
  );
