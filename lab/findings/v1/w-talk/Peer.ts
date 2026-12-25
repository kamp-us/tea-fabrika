/**
 * A library that turns another program's contract into typed asks. `notebook.save({ text })` inside a step asks for
 * outside work: the message goes out after the step is kept, under the request's own id, and the answer comes back
 * as a step of the asker.
 */
import { Context, Effect } from "effect";
import type { Rpc, RpcGroup } from "effect/rpc";

import { Command } from "../../../candidates/joined/kalfa/index.ts";
import type { InStep } from "../../author/kalfa.ts";

/** What the host gives: how a message reaches the process that plays `peer`. `id` names the message. */
export class Wire extends Context.Service<
  Wire,
  (
    peer: string,
    kind: "input" | "read",
    tag: string,
    payload: unknown,
    id: string,
  ) => Effect.Effect<unknown, unknown>
>()("@kalfa/w-talk/Wire") {}

type In<R extends Rpc.Any, Tag extends string> = Extract<R, { readonly _tag: Tag }>;
type Contract<R extends Rpc.Any, Q extends Rpc.Any> = {
  readonly declaration: {
    readonly inputs: RpcGroup.RpcGroup<R>;
    readonly reads?: RpcGroup.RpcGroup<Q> | undefined;
  };
};
/** What the asker does with each answer, in a step of its own. An ask with no entry here cannot be made. */
export type Answers<R extends Rpc.Any> = {
  readonly [Tag in R["_tag"]]?: (
    answer: Rpc.Success<In<R, Tag>>,
    payload: Rpc.Payload<In<R, Tag>>,
  ) => Effect.Effect<void, never, InStep>;
};
export type Asks<R extends Rpc.Any, A> = {
  readonly [Tag in keyof A & R["_tag"]]: (
    payload: Rpc.Payload<In<R, Tag>>,
  ) => Effect.Effect<void, never, InStep>;
};

export const make = <R extends Rpc.Any, Q extends Rpc.Any, const A extends Answers<R | Q>>(
  peer: string,
  contract: Contract<R, Q>,
  answers: A,
) =>
  Effect.gen(function* () {
    const asks: Record<string, (payload: unknown) => Effect.Effect<void, never, any>> = {};
    const add = function* (kind: "input" | "read", group: RpcGroup.RpcGroup<any> | undefined) {
      for (const rpc of (group?.requests.values() ?? []) as Iterable<Rpc.AnyWithProps>) {
        const then = (answers as Record<string, any>)[rpc._tag];
        if (then === undefined) continue;
        const command = yield* Command.make(`${peer}.${rpc._tag}`, {
          payload: (rpc.payloadSchema as any).fields,
          success: rpc.successSchema as any,
          run: (payload: unknown, { id }: { readonly id: string }) =>
            Effect.orDie(Wire.use((wire) => wire(peer, kind, rpc._tag, payload, id))),
          onSuccess: (answer: unknown, payload: unknown) => then(answer, payload),
        } as never);
        asks[rpc._tag] = (payload) => Command.request(command as never, payload as never);
      }
    };
    yield* add("input", contract.declaration.inputs);
    yield* add("read", contract.declaration.reads);
    return asks as unknown as Asks<R | Q, A>;
  });
