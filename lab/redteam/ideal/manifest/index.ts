/**
 * A variant that lists the states of a program. It sits on the patched kernel and changes no line of it.
 *
 * - `State.get(notes)` carries `Uses<"notes">` in `R`, so a handler that uses a state its program does not list does not
 *   compile. `R` is Effect's own way to say "this code needs that". Nothing is provided at run time.
 * - `say(event)` carries `Says<Event>` in `R`, so a library deep in a handler can say an event, and an input that does
 *   not list that event does not compile.
 * - A library exports one `part`: its inputs and its states together. Parts are joined by `Program.make`, not by object
 *   spread, so two inputs or two states with one name are refused when the program is made.
 * - On start, every name in the journal must be a listed state, an old name of one, or in `retired`.
 */
import { Context, Effect, Schema } from "effect";
import * as K from "../fixed/kalfa/index.ts";

export interface Uses<in out Name extends string> {
  readonly _uses: (_: Name) => Name;
}
export interface Says<in out E> {
  readonly _says: (_: E) => E;
}

export interface State<Name extends string, in out A> extends K.State.State<A> {
  readonly name: Name;
  readonly prefix?: true;
}
type AnyState = State<string, any>;
interface StateOptions<A> {
  readonly schema: Schema.Codec<A, any>;
  readonly initial: NoInfer<A>;
  readonly renamedFrom?: ReadonlyArray<string>;
  readonly forwardOnly?: boolean;
}
export const state = <const Name extends string, A>(name: Name, options: StateOptions<A>): State<Name, A> =>
  K.State.make(name, options) as State<Name, A>;
export const get = <Name extends string, A>(self: State<Name, A>): Effect.Effect<A, never, K.Step.Reads | Uses<Name>> => K.State.get(self) as any;
export const modify = <Name extends string, A, B>(
  self: State<Name, A>,
  f: (value: A) => readonly [B, A],
): Effect.Effect<B, never, K.Step.Reads | K.Step.Writes | Uses<Name>> => K.State.modify(self, f) as any;
export const update = <Name extends string, A>(self: State<Name, A>, f: (value: A) => A) => modify(self, (value) => [undefined, f(value)] as const);
export const set = <Name extends string, A>(self: State<Name, A>, value: A) => modify(self, () => [undefined, value] as const);

class Saying extends Context.Service<Saying, { readonly events: Array<{ readonly _tag: string }> }>()("redteam/manifest/Saying") {}
/** Says an event from anywhere inside a handler. The input that runs it must list the event. */
export const say = <E extends { readonly _tag: string }>(event: E): Effect.Effect<void, never, Says<E>> =>
  Effect.map(Saying, (saying) => void saying.events.push(event)) as any;

type NeedsOf<Eff> = [Eff] extends [never] ? never : Eff extends Effect.Effect<any, any, infer R> ? R : never;
type UsedBy<R> = R extends Uses<infer Name> ? Name : never;
type SaidBy<R> = R extends Says<infer E> ? E : never;

export interface Input<P extends Schema.Codec<any, any>, S extends K.Program.Event, E, R, Used extends string> extends K.Program.Input<P, S, E, R> {
  readonly _used?: (_: never) => Used;
}
type AnyInput = Input<any, any, any, any, any>;

export const input = <P extends Schema.Codec<any, any>, const S extends ReadonlyArray<K.Program.Event>, Eff extends Effect.Effect<any, any, any>>(
  options: { readonly payload: P; readonly says: S; readonly description?: string },
  handler: (
    payload: P["Type"],
  ) => Generator<Eff, K.Program.Said<S[number]>, never> &
    ([SaidBy<NeedsOf<Eff>>] extends [S[number]["Type"]] ? unknown : { readonly "this input says an event that is not in its `says`": SaidBy<NeedsOf<Eff>> }),
): Input<
  P,
  S[number],
  [Eff] extends [never] ? never : Eff extends Effect.Effect<any, infer E, any> ? E : never,
  Exclude<NeedsOf<Eff>, Uses<any> | Says<any>>,
  UsedBy<NeedsOf<Eff>>
> => ({
  payload: options.payload,
  says: options.says,
  description: options.description,
  handler: ((payload: P["Type"]) =>
    Effect.suspend(() => {
      const events: Array<{ readonly _tag: string }> = [];
      return Effect.gen(() => handler(payload) as Generator<any, any, never>).pipe(
        Effect.map((returned) => (events.length === 0 ? returned : [...events, ...(returned === undefined ? [] : [returned].flat())])),
        Effect.provideService(Saying, { events }),
      );
    })) as any,
});

export interface Part<Ins extends Readonly<Record<string, AnyInput>>, States extends ReadonlyArray<AnyState>> {
  readonly inputs: Ins;
  readonly states: States;
}
type UsedIn<Ins> = { [Key in keyof Ins]: Ins[Key] extends Input<any, any, any, any, infer Used> ? Used : never }[keyof Ins];
type Listed<Ins, States extends ReadonlyArray<AnyState>> = [Exclude<UsedIn<Ins>, States[number]["name"]>] extends [never]
  ? unknown
  : { readonly "states used and not listed": Exclude<UsedIn<Ins>, States[number]["name"]> };
type Joined<Parts extends ReadonlyArray<Part<any, any>>> = Parts extends readonly [infer Head extends Part<any, any>, ...infer Tail extends ReadonlyArray<Part<any, any>>]
  ? Head["inputs"] & Joined<Tail>
  : {};

export const part = <const Ins extends Readonly<Record<string, AnyInput>>, const States extends ReadonlyArray<AnyState>>(
  definition: { readonly states: States; readonly inputs: Ins } & Listed<Ins, States>,
): Part<Ins, States> => definition;

export interface Program<Ins extends K.Program.Inputs> extends K.Program.Program<Ins> {
  readonly states: ReadonlyArray<AnyState>;
  readonly retired: ReadonlyArray<string>;
}

export const make = <
  const Ins extends Readonly<Record<string, AnyInput>>,
  const States extends ReadonlyArray<AnyState>,
  const Parts extends ReadonlyArray<Part<any, any>> = readonly [],
>(
  name: string,
  definition: { readonly states: States; readonly inputs: Ins; readonly with?: Parts; readonly retired?: ReadonlyArray<string> } & Listed<Ins, States>,
): Program<Ins & Joined<Parts>> => {
  const parts: ReadonlyArray<Part<any, any>> = [definition, ...(definition.with ?? [])];
  const inputs: Record<string, AnyInput> = {};
  const states: Array<AnyState> = [];
  for (const each of parts) {
    for (const [key, value] of Object.entries(each.inputs as Record<string, AnyInput>)) {
      if (key in inputs) throw new Error(`"${name}" gets two inputs named "${key}". Rename one: { mine: library.inputs.${key} }.`);
      inputs[key] = value;
    }
    for (const state of each.states as ReadonlyArray<AnyState>) {
      const clash = states.find((other) => other !== state && other.name === state.name);
      if (clash !== undefined) throw new Error(`"${name}" gets two states named "${state.name}". Give one of the libraries its own name for it.`);
      if (!states.includes(state)) states.push(state);
    }
  }
  return { ...K.Program.make(name, inputs as any), states, retired: definition.retired ?? [] } as any;
};

export class UnknownState extends Schema.TaggedError<UnknownState>()("UnknownState", { state: Schema.String, message: Schema.String }) {}

/** Starts a process, and first checks that this code knows a home for every name in the journal. */
export const start = Effect.fnUntraced(function* <Ins extends K.Program.Inputs>(program: Program<Ins>, options: { readonly id: string }) {
  const process = yield* K.Process.make(program, options);
  const known = new Set([...program.states.flatMap((state) => [state.name, ...state.renamedFrom]), ...program.retired]);
  for (const step of yield* process.history)
    for (const { state } of step.writes)
      if (!known.has(state))
        return yield* new UnknownState({
          state,
          message: `process "${options.id}" has saved a state named "${state}", and "${program.name}" has none. If it has a new name, say renamedFrom: ["${state}"]. If it is gone, say retired: ["${state}"].`,
        });
  return process;
});
