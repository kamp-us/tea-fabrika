/**
 * A program is a named record of inputs and the list of states it keeps. An input is a payload, the events it may say,
 * and a handler. A library that brings inputs or states exports one `Library` value, and a program takes it in `with`.
 */
import { Effect, Schema } from "effect";
import { type AnyFamily, type AnyState, type Reads, type Says, Writes } from "./Step.ts";

/** An event is any schema whose values carry a `_tag`, such as a `Schema.TaggedClass`. */
export type Event = Schema.Codec<{ readonly _tag: string }, any>;
type AnyCodec = Schema.Codec<any, any>;
/** Bare fields are a struct, as in upstream's `Rpc.make`. */
export type PayloadOf<P> = P extends AnyCodec ? P : P extends Schema.Struct.Fields ? Schema.Struct<P> : never;

export interface Input<Payload extends AnyCodec, SaysEvent extends Event, E, R> {
  readonly payload: Payload;
  readonly says: ReadonlyArray<SaysEvent>;
  readonly description: string | undefined;
  readonly handler: (payload: Payload["Type"]) => Effect.Effect<void, E, R>;
}
export type AnyInput = Input<any, any, any, any>;
export type Inputs = Readonly<Record<string, AnyInput>>;

export type SaysOf<I> = I extends Input<any, infer S, any, any> ? S : never;
export type ErrorOf<I> = I extends Input<any, any, infer E, any> ? E : never;
export type ServicesOf<I> = I extends Input<any, any, any, infer R> ? R : never;
/** What a process of these inputs needs from its host: every handler's requirement but the step itself. */
export type Services<Ins extends Inputs> = Exclude<ServicesOf<Ins[keyof Ins]>, Reads | Writes>;

type NeedsOf<Eff> = [Eff] extends [never] ? never : Eff extends Effect.Effect<any, any, infer R> ? R : never;
type FailsOf<Eff> = [Eff] extends [never] ? never : Eff extends Effect.Effect<any, infer E, any> ? E : never;
type SaidBy<R> = R extends Says<infer E> ? E : never;

/** Says an event. It is saved with the step or not at all. The input that runs this must list the event in `says`. */
export const say = <E extends { readonly _tag: string }>(event: E): Effect.Effect<void, never, Writes | Says<E>> =>
  Effect.flatMap(Writes, (writes) => writes.say(event)) as Effect.Effect<void, never, Writes | Says<E>>;

export const input = <const P, const S extends ReadonlyArray<Event>, Eff extends Effect.Effect<any, any, any>>(
  options: { readonly payload: P; readonly says: S; readonly description?: string },
  handler: (
    payload: PayloadOf<P>["Type"],
  ) => Generator<Eff, void, never> &
    ([SaidBy<NeedsOf<Eff>>] extends [S[number]["Type"]] ? unknown : { readonly "says an event that is not in `says`": SaidBy<NeedsOf<Eff>> }),
): Input<Extract<PayloadOf<P>, AnyCodec>, S[number], FailsOf<Eff>, Exclude<NeedsOf<Eff>, Says<any>>> => ({
  payload: (Schema.isSchema(options.payload) ? options.payload : Schema.Struct(options.payload as Schema.Struct.Fields)) as any,
  says: options.says,
  description: options.description,
  handler: (payload) => Effect.gen(() => handler(payload)) as any,
});

export type AnyStates = ReadonlyArray<AnyState | AnyFamily>;
/** What a library brings to a program: the states it keeps and the inputs it adds. */
export interface Library<Ins extends Inputs> {
  readonly states: AnyStates;
  readonly inputs: Ins;
}
type Joined<Libraries> = Libraries extends readonly [Library<infer Ins>, ...infer Rest] ? Ins & Joined<Rest> : {};

export interface Program<Ins extends Inputs> {
  readonly name: string;
  /** Raise it when the same shape gets a new meaning, which no check can see. Saved data newer than the code is refused. */
  readonly version: number;
  readonly inputs: Ins;
  readonly states: AnyStates;
  /** Names of states this program once had and no longer reads. */
  readonly retired: ReadonlyArray<string>;
}

export const make = <const Ins extends Inputs, const Libraries extends ReadonlyArray<Library<any>> = readonly []>(
  name: string,
  options: {
    readonly states: AnyStates;
    readonly inputs: Ins;
    readonly with?: Libraries;
    readonly retired?: ReadonlyArray<string>;
    readonly version?: number;
  },
): Program<Ins & Joined<Libraries>> => {
  const inputs: Record<string, AnyInput> = {};
  const states = new Map<string, AnyState | AnyFamily>();
  for (const part of [options, ...(options.with ?? [])] as ReadonlyArray<Library<Inputs>>) {
    for (const [key, value] of Object.entries(part.inputs)) {
      if (key in inputs) throw new Error(`"${name}" gets two inputs named "${key}"`);
      inputs[key] = value;
    }
    for (const state of part.states) {
      const other = states.get(state.name);
      if (other !== undefined && other !== state) throw new Error(`"${name}" gets two states named "${state.name}". Give one of them its own name.`);
      states.set(state.name, state);
    }
  }
  return { name, version: options.version ?? 1, inputs: inputs as any, states: [...states.values()], retired: options.retired ?? [] };
};
