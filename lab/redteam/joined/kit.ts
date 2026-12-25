/** The joined kernel's own test kit, by import. The attack is on the kernel, not on a harness. */
import { Cause, Exit } from "effect"
export * from "../../candidates/joined/breaks/kit.ts"
export * as Every from "../../candidates/joined/lib/Every.ts"
export * as Permission from "../../candidates/joined/lib/Permission.ts"
export * as RateLimit from "../../candidates/joined/lib/RateLimit.ts"
export * as Sequence from "../../candidates/joined/lib/Sequence.ts"
export * as Owned from "../../candidates/joined/forms/Owned.ts"
/** Why an exit failed, in words. */
export const why = (exit: Exit.Exit<unknown, unknown>): string =>
  Exit.isSuccess(exit) ? "done" : String((Cause.squash(exit.cause) as Error)?.message || JSON.stringify(Cause.squash(exit.cause)))
