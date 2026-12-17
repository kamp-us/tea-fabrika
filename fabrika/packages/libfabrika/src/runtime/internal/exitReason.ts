import { ExitReason } from "../../processes/ExitReason.ts";
import type { Failure, Phase } from "./recovery.ts";

/** @internal The crash word for an attempt's phase: a new letter's step, or a saved letter's fold. */
export const crashWord = (phase: Phase): "step" | "saved_letter" =>
  phase === "fresh" ? "step" : "saved_letter";

/**
 * The exit reason for one captured failure: its phase, and the class the runner already captured.
 * A class past the bound is kept whole, never cut to fit, so the exit boundary refuses it.
 * @internal
 */
export const fromFailure = (failure: Failure): ExitReason =>
  failure._tag === "interrupted"
    ? ExitReason.cases.crashed.make({ phase: "interrupted" })
    : ExitReason.cases.crashed.make(
        { phase: crashWord(failure._tag), error: failure.error },
        { disableChecks: true },
      );
