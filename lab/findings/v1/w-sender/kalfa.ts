/**
 * Candidate 2 with a sender. The sender is a field of the saved message, next to its body. The wiring makes it so:
 * each input's saved payload is `{ from, body }`. The author's contract and handlers see the body alone, and read the
 * sender with `yield* Sender`. Only a host can set `from`: see `door` in `host.ts`.
 *
 * No kernel line changes. In the kernel proper this would be `send(input, payload, { id, from })`.
 */
import { Context, Effect, Schema } from "effect";
import { type Rpc, RpcGroup } from "effect/rpc";

import { Program as Candidate2, State } from "../candidate2/kalfa.ts";

export { State };
/** Who sent the message of this step, as the host said. `undefined` when no host vouched: a timer, an answer, a start. */
export const Sender = Context.Reference<string | undefined>("kalfa/Sender", {
  defaultValue: () => undefined,
});
const Envelope = (body: Schema.Top) => Schema.Struct({ from: Schema.NullOr(Schema.String), body });
type Sent = { readonly from: string | null; readonly body: unknown };
const stamped = <A, E, R>(effect: Effect.Effect<A, E, R>, from: string | null) =>
  Effect.provideService(effect, Sender, from ?? undefined);

const make: typeof Candidate2.make = ((name: string, options: any) => {
  const rpcs = [...options.inputs.requests.values()] as ReadonlyArray<Rpc.AnyWithProps>;
  const sealed = RpcGroup.make(
    ...rpcs.map((rpc) => (rpc as any).setPayload(Envelope(rpc.payloadSchema))),
  );
  const base = Candidate2.make(name, { ...options, inputs: sealed as never });
  return {
    ...base,
    declaration: { ...base.declaration, inputs: options.inputs },
    toLayer: (build: Effect.Effect<any>) =>
      base.toLayer(
        Effect.map(build, (page) => {
          // A check (upstream middleware) is given the body as its payload, and the same sender as the handler.
          let checks = (page.middleware ?? Context.empty()) as Context.Context<any>;
          for (const key of new Set(rpcs.flatMap((rpc) => [...rpc.middlewares]))) {
            const check = Context.getUnsafe(checks, key as never) as (e: any, o: any) => any;
            checks = Context.add(
              checks,
              key as never,
              ((effect: any, o: { payload: Sent }) =>
                stamped(check(effect, { ...o, payload: o.payload.body }), o.payload.from)) as never,
            );
          }
          return {
            ...page,
            middleware: checks,
            inputs: Object.fromEntries(
              rpcs.map((rpc) => [
                rpc._tag,
                ({ body, from }: Sent) => stamped(page.inputs[rpc._tag](body), from),
              ]),
            ),
          };
        }) as never,
      ),
  };
}) as never;
export const Program = { make };
