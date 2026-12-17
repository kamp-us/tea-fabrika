import { Cause, Exit, Schema } from "effect";

import { TakenOver } from "./owned.ts";
import { classOf, type ExitReason } from "./schemas.ts";

/** Whether a life died because its journal was opened again: a die of `TakenOver` anywhere in its Cause. */
const takenOver = Schema.is(TakenOver);

export const isTakenOver = (cause: Cause.Cause<unknown>): boolean =>
  cause.reasons.some((reason) => Cause.isDieReason(reason) && takenOver(reason.defect));

/**
 * Why a pid ended, from how its run ended and whether a terminate asked it to stop: the one place an exit reason is made. A die of `TakenOver`
 * anywhere is `taken_over`, ahead of every other rule: the process goes on where its journal was opened again. Else a run that ended well is
 * `shutdown` when asked and `normal` when not; a die anywhere, beside an interrupt or a typed error too, is `defect` with the first die's
 * class; a typed error alone is `defect` with its class; interrupts alone are `killed`. A reason names a class, never a message.
 */
export const classifyExit = (exit: Exit.Exit<unknown, unknown>, asked: boolean): ExitReason => {
  if (Exit.isSuccess(exit)) {
    return asked ? { _tag: "shutdown" } : { _tag: "normal" };
  }

  if (isTakenOver(exit.cause)) {
    return { _tag: "taken_over" };
  }

  const died = exit.cause.reasons.find(Cause.isDieReason);

  if (died !== undefined) {
    return { _tag: "defect", class: classOf(died.defect) };
  }

  const failed = exit.cause.reasons.find(Cause.isFailReason);

  return failed === undefined
    ? { _tag: "killed" }
    : { _tag: "defect", class: classOf(failed.error) };
};
