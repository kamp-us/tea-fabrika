/**
 * The other way: a read that declares `error:` does not compile. One type and one use of it, over candidate 2 as it
 * is. A program made with `strict` is the same program at run time.
 */
import type { Rpc, RpcGroup } from "effect/rpc";

import { Program } from "../../candidate2/kalfa.ts";

/** A group of reads with a declared error has a field that nothing can fill. */
export type NoError<Q extends Rpc.Any> = [Rpc.Error<Q>] extends [never]
  ? unknown
  : { readonly "a read cannot declare an error: answer null, or make it an input": never };

export const strict = <Q extends Rpc.Any>(reads: RpcGroup.RpcGroup<Q> & NoError<Q>) => reads;
export { Program };
