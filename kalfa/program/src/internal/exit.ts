import { Cause, Exit } from "effect";
import { classOf, type ExitReason } from "./schemas.ts";

/**
 * Why a run ended, from how it ended and whether someone asked it to stop: the only place an exit reason is made from a run's end. A run that
 * ended well is `shutdown` when asked and `normal` when not; a defect anywhere, even beside an interrupt, is that defect's class; a typed
 * error with no defect is its class too; an interrupt alone is `killed`.
 */
export const classifyExit = (exit: Exit.Exit<unknown, unknown>, asked: boolean): ExitReason => {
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
