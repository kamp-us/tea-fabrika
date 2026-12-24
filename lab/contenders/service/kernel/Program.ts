/** A program: named inputs and events with their schemas, and one handler per input. A handler is one step. */
import { Effect, Schema } from "effect";

import { inStep, json } from "./internal/buffer.ts";
import type * as State from "./State.ts";

export type Fields = Readonly<Record<string, State.Codec<any>>>;

export interface Program<Name extends string, Inputs extends Fields, Events extends Fields, E> {
  readonly name: Name;
  readonly inputs: Inputs;
  readonly events: Events;
  /** The typed failures a handler may end with. A failed step saves nothing, and its input is consumed. */
  readonly error: State.Codec<E>;
  /** Names this program had before. A process made under one of them opens. */
  readonly formerly: ReadonlyArray<string>;
  /** Names of states this program no longer has. What is stored under them is taken out when a process opens. */
  readonly retired: ReadonlyArray<string>;
  /** Says an event. It is kept, in order, when the step ends well. */
  readonly say: <K extends keyof Events & string>(
    name: K,
    payload: Events[K]["Type"],
  ) => Effect.Effect<void, never, State.Write>;
}

export type Any = Program<string, any, any, any>;
export type Event<P extends Any> = {
  readonly [K in keyof P["events"] & string]: { readonly name: K; readonly payload: P["events"][K]["Type"] };
}[keyof P["events"] & string];
export type Error<P extends Any> = P["error"]["Type"];

export const make = <
  const Name extends string,
  Inputs extends Fields,
  Events extends Fields,
  ErrorSchema extends State.Codec<any> = typeof Schema.Never,
>(
  name: Name,
  options: {
    readonly inputs: Inputs;
    readonly events: Events;
    readonly error?: ErrorSchema;
    readonly formerly?: ReadonlyArray<string>;
    readonly retired?: ReadonlyArray<string>;
  },
): Program<Name, Inputs, Events, ErrorSchema["Type"]> => ({
  name,
  inputs: options.inputs,
  events: options.events,
  error: options.error ?? Schema.Never,
  formerly: options.formerly ?? [],
  retired: options.retired ?? [],
  say: (event, payload) =>
    inStep((buffer) =>
      Schema.encodeEffect(json(options.events[event] as State.Codec<unknown>))(payload).pipe(
        Effect.orDie,
        Effect.flatMap((encoded) => buffer.say({ name: event, payload: encoded })),
      ),
    ),
});

/** Wraps every step of a program. It runs inside the step, so what it reads and writes is saved with the step. */
export type Around = <A, E, R>(
  step: Effect.Effect<A, E, R>,
) => Effect.Effect<A, E, R | State.Any | State.Write>;

export type Handlers<P extends Any> = {
  readonly [K in keyof P["inputs"]]: (
    payload: P["inputs"][K]["Type"],
  ) => Effect.Effect<void, Error<P>, any>;
};

export interface Implementation<P extends Any, R> {
  readonly program: P;
  readonly inputs: Handlers<P>;
  readonly around: Around;
  readonly background: Effect.Effect<unknown, unknown, R> | undefined;
}

/** Gives a program its handlers. What the handlers need, beyond states, is what the process will need. */
export const implement = <P extends Any, H extends Handlers<P>, RB = never>(
  program: P,
  options: {
    readonly inputs: H;
    readonly around?: Around;
    /** A fiber that lives as long as the process. It reaches the process through `Process.Self`. */
    readonly background?: Effect.Effect<unknown, unknown, RB>;
  },
): Implementation<P, Effect.Services<ReturnType<H[keyof H]>> | RB> => ({
  program,
  inputs: options.inputs,
  around: options.around ?? ((step) => step),
  background: options.background,
});
