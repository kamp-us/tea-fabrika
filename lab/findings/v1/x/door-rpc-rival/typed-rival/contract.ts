/** The contract of a machine that keeps its types: the same group as `../serve.ts` makes, with nothing given beside it. */
import type { Schema } from "effect";
import type { Rpc, RpcGroup } from "effect/rpc";

import { contract as untyped, type FromProcess } from "../serve.ts";
import type { Input, Machine, Output, Typed } from "./Machine.ts";

type Call<Name extends string, D> =
  D extends Typed<infer P, infer S, infer E> ? Rpc.Rpc<Name, P, S, E, typeof FromProcess> : never;

export const contract = <
  I extends Record<string, Input<any>>,
  O extends Record<string, Output<any>>,
>(
  machine: Machine<I, O>,
) =>
  untyped(machine, machine.declaration.questions) as unknown as RpcGroup.RpcGroup<
    | { [K in keyof I & string]: Call<K, I[K]> }[keyof I & string]
    | { [K in keyof O & string]: Call<`read:${K}`, O[K]> }[keyof O & string]
  >;
