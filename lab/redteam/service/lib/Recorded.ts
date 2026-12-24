/**
 * Can the types make it impossible to forget `Step.once`? For every host service that is declared in the requirements,
 * yes. `once` here is the prototype's own `Step.once` with one change of type: what the effect needs leaves marked as
 * `Recorded<R>`. `implement` takes a handler only when nothing but states and recorded services is left. No kernel
 * change, no code at run time.
 */
import type { Effect } from "effect";

import { Program, type State, Step } from "../../../contenders/service/kernel/index.ts";

declare const RecordedId: unique symbol;
export interface Recorded<out R> {
  readonly [RecordedId]: () => R;
}
export const once = Step.once as <A, E, R>(
  key: string,
  schema: State.Codec<A>,
  effect: Effect.Effect<A, E, R>,
) => Effect.Effect<A, E, Recorded<R> | State.Write>;

type Naked<R> = Exclude<R, State.Any | State.Write | Recorded<any>>;
type Unwrap<R> = R extends Recorded<infer S> ? S : never;
type Needs<F> = F extends (...args: any) => Effect.Effect<any, any, infer R> ? R : never;
/** The whole message a newcomer reads. */
export interface OutsideWorkMustBeRecorded<Service> {
  readonly "wrap the call in once(key, schema, effect), or a restart does it again": Service;
}
type Check<H> = { readonly [K in keyof H]: [Naked<Needs<H[K]>>] extends [never] ? H[K] : OutsideWorkMustBeRecorded<Naked<Needs<H[K]>>> };

export const implement = <P extends Program.Any, H extends Program.Handlers<P>>(
  program: P,
  options: { readonly inputs: H & Check<H>; readonly around?: Program.Around },
): Program.Implementation<P, Unwrap<Needs<H[keyof H]>>> => Program.implement(program, options as never) as never;
