/** Lets a host say which outside work a program may ask for, and which states may change, step by step. */
import { Effect } from "effect"
import { Step } from "../kalfa/index.ts"

/** `why` gives a reason to refuse, or nothing. It sees every step: inputs, undo, answers from outside, the first requests. */
export const make = (name: string, why: (step: Step.Whole) => string | undefined) =>
  Step.after(name, (step) => {
    const reason = why(step)
    return reason === undefined ? Effect.void : Effect.fail(new Step.StepRefused({ reason }))
  })
