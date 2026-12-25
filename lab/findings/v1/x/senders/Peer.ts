/**
 * A copy of `../../w-talk/Peer.ts` that carries the senders of the asking step. The ask saves `{ from, body }` as
 * the request of its command, so the list is on the asker's record and a run after a reopen sends the same list.
 * The wire gets the list as `via`. The author's call is unchanged: `desk.file({ text })`.
 */
import { Context, Effect, Schema } from "effect";
import type { Rpc, RpcGroup } from "effect/rpc";

import { Command } from "../../../../candidates/joined/kalfa/index.ts";
import type { InStep } from "../../../author/kalfa.ts";
import { Chain } from "./kalfa.ts";

/** What the host gives: how a message reaches the process that plays `peer`. `via` is who sent the asking step. */
export class Wire extends Context.Service<
  Wire,
  (
    peer: string,
    tag: string,
    payload: unknown,
    id: string,
    via: ReadonlyArray<string>,
  ) => Effect.Effect<unknown, unknown>
>()("@kalfa/x-senders/Wire") {}

type In<R extends Rpc.Any, Tag extends string> = Extract<R, { readonly _tag: Tag }>;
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
type Sent = { readonly from: ReadonlyArray<string>; readonly body: unknown };

export const make = <R extends Rpc.Any, const A extends Answers<R>>(
  peer: string,
  contract: { readonly declaration: { readonly inputs: RpcGroup.RpcGroup<R> } },
  answers: A,
) =>
  Effect.gen(function* () {
    const asks: Record<string, (payload: unknown) => Effect.Effect<void, never, any>> = {};
    for (const rpc of contract.declaration.inputs.requests.values() as Iterable<Rpc.AnyWithProps>) {
      const then = (answers as Record<string, any>)[rpc._tag];
      if (then === undefined) continue;
      const command = yield* Command.make(`${peer}.${rpc._tag}`, {
        payload: { from: Schema.Array(Schema.String), body: rpc.payloadSchema as any },
        success: rpc.successSchema as any,
        run: ({ body, from }: Sent, { id }: { readonly id: string }) =>
          Effect.orDie(Wire.use((wire) => wire(peer, rpc._tag, body, id, from))),
        onSuccess: (answer: unknown, { body }: Sent) => then(answer, body),
      } as never);
      asks[rpc._tag] = (body) =>
        Effect.flatMap(Chain, (from) => Command.request(command as never, { from, body } as never));
    }
    return asks as unknown as Asks<R, A>;
  });
