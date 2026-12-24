/** Test tools: the builder's kit, a drained scheduler, and one reader of saved entries. */
import { Effect } from "effect"
export { entries, faults, host, journal, life, looks, said } from "../../candidates/component/test/kit.ts"
/** Lets every ready fiber run. No clock moves. */
export const settle = Effect.gen(function*() { for (let n = 0; n < 400; n++) yield* Effect.yieldNow })
