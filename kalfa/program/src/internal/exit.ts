import { Cause, Exit } from "effect";
import { classOf, type Ended } from "./schemas.ts";

/**
 * Why a pid ended, from how its run ended and whether a terminate asked it to stop: the one place an exit reason is made. A run that ended well
 * is `shutdown` when asked and `normal` when not; a die anywhere, beside an interrupt or a typed error too, is `defect` with the first die's
 * class; a typed error alone is `defect` with its class; interrupts alone are `killed`. A reason names a class, never a message.
 */
export const classifyExit = (exit: Exit.Exit<unknown, unknown>, asked: boolean): Ended => {
  if (Exit.isSuccess(exit)) {
    return asked ? { _tag: "shutdown" } : { _tag: "normal" };
  }

  const died = exit.cause.reasons.find(Cause.isDieReason);

  if (died !== undefined) {
    return { _tag: "defect", class: classOf(died.defect) };
  }

  const failed = exit.cause.reasons.find(Cause.isFailReason);

  return failed === undefined ? { _tag: "killed" } : { _tag: "defect", class: classOf(failed.error) };
};
