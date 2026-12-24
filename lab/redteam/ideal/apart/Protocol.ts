/**
 * Declaration and implementation apart, as an ordinary library over the builder's public surface: no kernel change.
 * `declare` is what a sender may import. `implement` gives back the builder's own `Program`.
 */
import { Effect, Schema } from "effect";
import { Program } from "../../../contenders/ideal/kalfa/index.ts";

export interface Message<P extends Schema.Codec<any, any>, S extends ReadonlyArray<Program.Event>> {
  readonly payload: P;
  readonly says: S;
  readonly description?: string;
}
export type Messages = Readonly<Record<string, Message<any, any>>>;
export interface Protocol<M extends Messages> {
  readonly name: string;
  readonly messages: M;
}
export const declare = <const M extends Messages>(name: string, messages: M): Protocol<M> => ({ name, messages });

type Handler<Msg> = Msg extends Message<infer P, infer S> ? (payload: P["Type"]) => Generator<any, Program.Said<S[number]>, never> : never;
type Yielded<H> = H extends (...args: any) => Generator<infer Y, any, any> ? Y : never;
type ErrorIn<H> = [Yielded<H>] extends [never] ? never : Yielded<H> extends Effect.Effect<any, infer E, any> ? E : never;
type NeedIn<H> = [Yielded<H>] extends [never] ? never : Yielded<H> extends Effect.Effect<any, any, infer R> ? R : never;

export const implement = <M extends Messages, H extends { readonly [K in keyof M]: Handler<M[K]> }>(
  protocol: Protocol<M>,
  handlers: H,
): Program.Program<{ readonly [K in keyof M]: Program.Input<M[K]["payload"], M[K]["says"][number], ErrorIn<H[K]>, NeedIn<H[K]>> }> =>
  Program.make(
    protocol.name,
    Object.fromEntries(Object.entries(protocol.messages).map(([key, message]) => [key, Program.input(message, (handlers as any)[key])])),
  ) as any;

/** A typed sender made from the declaration alone, over any way to carry text: another process, a socket, a queue. */
export const sender = <M extends Messages>(protocol: Protocol<M>, carry: (input: string, text: string) => Effect.Effect<string, unknown>) =>
  Object.fromEntries(
    Object.entries(protocol.messages).map(([key, message]) => {
      const line = Schema.fromJsonString(Schema.toCodecJson(message.payload as Schema.Codec<any, any>));
      const answer = Schema.fromJsonString(Schema.toCodecJson(Schema.Array(Schema.Union(message.says as ReadonlyArray<Program.Event>))));
      return [key, (payload: unknown) => Schema.encodeUnknownEffect(line)(payload).pipe(
        Effect.flatMap((text) => carry(key, text)),
        Effect.flatMap(Schema.decodeUnknownEffect(answer)),
      )];
    }),
  ) as { readonly [K in keyof M]: (payload: M[K]["payload"]["Type"]) => Effect.Effect<ReadonlyArray<M[K]["says"][number]["Type"]>, unknown> };
