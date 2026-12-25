/**
 * A copy of `../../w-sender/kalfa.ts` where the saved sender is a list, oldest first. The saved payload of each
 * input is `{ from, body }`. `from` is what the receiving host wrote: the names it was handed, then the name on its
 * own wire. The author reads it with `yield* Senders`. `Chain` is the same list for the wiring's own use (`Peer.ts`
 * reads it when a step sends on), so that an author who gives `Senders` another value changes nothing that is sent.
 */
import { Context, Effect, Schema } from "effect";
import { type Rpc, RpcGroup } from "effect/rpc";

import { Program as Candidate2, State } from "../../candidate2/kalfa.ts";

export { State };
type Names = ReadonlyArray<string>;
/** Who sent the message of this step, oldest first, as the hosts said. Empty when no host vouched. */
export const Senders = Context.Reference<Names>("kalfa/x/Senders", { defaultValue: () => [] });
/** The same list, for the wiring. An author's page has no reason to import it. */
export const Chain = Context.Reference<Names>("kalfa/x/Chain", { defaultValue: () => [] });
const Envelope = (body: Schema.Top) => Schema.Struct({ from: Schema.Array(Schema.String), body });
type Sent = { readonly from: Names; readonly body: unknown };
const stamped = <A, E, R>(effect: Effect.Effect<A, E, R>, from: Names) =>
  Effect.provideService(Effect.provideService(effect, Senders, from), Chain, from);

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
