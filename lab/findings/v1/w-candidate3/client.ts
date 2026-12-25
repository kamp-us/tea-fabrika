/**
 * A typed client for callers and tests. It is made from a program and an opened copy of it (`../test/kit.ts`), and
 * every ask, read and output is typed from the contract. The two casts a caller used to write live here, once.
 *
 * It is NOT upstream's `RpcClient` (`../w-rpc/client.ts` shows that one works). There was no time to join the two.
 */
import type { Rpc } from "effect/rpc";

import type { Opened } from "../test/kit.ts";

type In<R extends Rpc.Any, Tag extends string> = Extract<R, { readonly _tag: Tag }>;
/** A read that failed with its declared error. */
export class ReadFailed<E> extends Error {
  readonly error: E;
  constructor(error: E) {
    super(`a read failed: ${JSON.stringify(error)}`);
    this.error = error;
  }
}
export const client = <
  R extends Rpc.Any,
  Q extends Rpc.Any,
  O extends { readonly [name: string]: { readonly Type: unknown } },
>(
  _program: { readonly "~types": { readonly inputs: R; readonly reads: Q; readonly outputs: O } },
  opened: Opened,
) => ({
  /** Sends an input and gives its answer. A failure is thrown. */
  ask: <Tag extends R["_tag"]>(
    tag: Tag,
    payload: Rpc.Payload<In<R, Tag>>,
    message?: string,
  ): Promise<Rpc.Success<In<R, Tag>>> => opened.ask(tag, payload, message),
  /** Asks a read. It is no message. Its declared failure is thrown as `ReadFailed`. */
  query: async <Tag extends Q["_tag"]>(
    tag: Tag,
    payload: Rpc.Payload<In<Q, Tag>>,
  ): Promise<Rpc.Success<In<Q, Tag>>> => {
    const view = opened.p.view as unknown as (output: string, payload: unknown) => never;
    const answer = (await opened.run(view(`read:${tag}`, payload))) as
      | { readonly _tag: "Ok"; readonly value: Rpc.Success<In<Q, Tag>> }
      | { readonly _tag: "Failed"; readonly error: Rpc.Error<In<Q, Tag>> };
    if (answer._tag === "Failed") throw new ReadFailed(answer.error);
    return answer.value;
  },
  /** Reads an output. */
  read: <Name extends keyof O & string>(output: Name): Promise<O[Name]["Type"]> =>
    opened.read(output),
});
