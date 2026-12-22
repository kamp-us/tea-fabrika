import { Failure, RevisionConflict, TooBig } from "@kalfa/ledger";
import { Cause, Exit, Redacted, Schema } from "effect";

import { isHostTrouble } from "./hostWork.ts";
import { TakenOver } from "./owned.ts";
import { classOf, type ExitReason } from "./schemas.ts";

/** Whether a life died because its journal was opened again: a die of `TakenOver` anywhere in its Cause. */
const takenOver = Schema.is(TakenOver);

export const isTakenOver = (cause: Cause.Cause<unknown>): boolean =>
  cause.reasons.some((reason) => Cause.isDieReason(reason) && takenOver(reason.defect));

/** The Ledger counts an entry before it keeps any of it, so a save refused for its size is certain: nothing of the step was kept. */
const tooLarge = (cause: Cause.Cause<unknown>): boolean =>
  cause.reasons.some((reason) => Cause.isDieReason(reason) && Schema.is(TooBig)(reason.defect));

// A save that lost its race too often is in doubt as well.
const isFailure = Schema.is(Schema.Union([Failure, RevisionConflict]));
/** Whether a Ledger failure is anywhere in a value: as it is, or inside the errors that wrap it. */
const holdsFailure = (value: unknown, seen = new Set<unknown>()): boolean => {
  if (typeof value !== "object" || value === null || seen.has(value)) return false;
  seen.add(value);
  if (isFailure(value)) return true;
  if (Redacted.isRedacted(value)) return holdsFailure(Redacted.value(value), seen);
  if (Cause.isCause(value))
    return value.reasons.some((reason) =>
      Cause.isDieReason(reason)
        ? holdsFailure(reason.defect, seen)
        : Cause.isFailReason(reason) && holdsFailure(reason.error, seen),
    );
  return (
    ("cause" in value && holdsFailure(value.cause, seen)) ||
    ("reason" in value && holdsFailure(value.reason, seen))
  );
};

/**
 * Whether the program's own fault ended its run: its code died, with `broke`, or the save of its new state was refused for its size. Trouble of
 * the host, in either cause, wins.
 */
export const isOwnFault = (
  broke: Cause.Cause<unknown> | undefined,
  end: Cause.Cause<unknown>,
): boolean =>
  (broke !== undefined || tooLarge(end)) &&
  [broke ?? end, end].every(
    (cause) => !isHostTrouble(cause) && !isTakenOver(cause) && !holdsFailure(cause),
  );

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
