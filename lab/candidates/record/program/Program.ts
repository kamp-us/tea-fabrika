/**
 * A program is a declared protocol: the inputs it takes and the events it says. It holds no code, so a page, a
 * connection or another program can import it alone. `implement` gives it handlers.
 *
 * A handler is an `Effect` that returns the events it says. It is one step: it is kept whole or not at all.
 */
import { type Effect, Pipeable, Schema } from "effect";
import type * as Command from "./Command.ts";
import { Journal, type State } from "../state/index.ts";

/** An event is any schema whose values carry a `_tag`, such as a `Schema.TaggedClass`. */
export type EventSchema = Schema.Codec<{ readonly _tag: string }, any>;
/** Fields, or a schema when the payload is more than a list of fields. */
export type Payload = Schema.Codec<any, any> | { readonly [field: string]: Schema.Codec<any, any> };
export type ToSchema<P> = P extends Schema.Top ? P : P extends Schema.Struct.Fields ? Schema.Struct<P> : never;
type Schemas = { readonly [input: string]: Schema.Top };

export interface Program<out Name extends string, out Inputs extends Schemas, out Event extends EventSchema, out Failure extends Schema.Codec<any, any>>
  extends Pipeable.Pipeable {
  readonly name: Name;
  readonly inputs: Inputs;
  readonly events: ReadonlyArray<Event>;
  readonly error: Failure;
  /** Today's name of each event that was renamed, by its old name. */
  readonly renamedEvents: { readonly [old: string]: string };
  /** Today's name of each input that was renamed, by its old name. */
  readonly renamedInputs: { readonly [old: string]: string };
  /** Events and inputs that are gone on purpose. */
  readonly retired: ReadonlyArray<string>;
}
export type Any = Program<string, any, any, any>;
export type EventOf<P extends Any> = P["events"][number]["Type"];

/** What a handler returns: one event, or a list. To say nothing it returns `[]`, so a forgotten `return` does not compile. */
export type Said<Event> = Event | ReadonlyArray<Event>;

export const toSchema = (payload: Payload): Schema.Codec<any, any> => (Schema.isSchema(payload) ? payload : Schema.Struct(payload as any)) as any;

/**
 * Declares a program. Payloads are fields or a schema. `error` is the schema of the typed errors a handler may fail
 * with: a handler that fails keeps nothing.
 */
export const make = <
  const Name extends string,
  const Inputs extends { readonly [input: string]: Payload },
  const Events extends ReadonlyArray<EventSchema> = readonly [],
  Failure extends Schema.Codec<any, any> = typeof Schema.Never,
>(
  name: Name,
  options: {
    readonly inputs: Inputs;
    readonly events?: Events;
    readonly error?: Failure;
    readonly renamedEvents?: { readonly [old: string]: NoInfer<Events[number]["Type"]["_tag"]> };
    readonly renamedInputs?: { readonly [old: string]: NoInfer<keyof Inputs & string> };
    /** Names of events and inputs that this program no longer has, on purpose. A connection that used one needs to know. */
    readonly retired?: ReadonlyArray<string>;
  },
): Program<Name, { readonly [K in keyof Inputs]: ToSchema<Inputs[K]> }, Events[number], Failure> => checked({
  ...Pipeable.Prototype,
  name,
  inputs: Object.fromEntries(
    Object.entries(options.inputs).map(([input, payload]) => [input, toSchema(payload)]),
  ) as any,
  events: options.events ?? [],
  error: (options.error ?? Schema.Never) as Failure,
  renamedEvents: options.renamedEvents ?? {},
  renamedInputs: options.renamedInputs ?? {},
  retired: options.retired ?? [],
});

/** The `_tag` that an event schema's values carry. */
export const tagOf = (schema: Schema.Codec<any, any>): string => {
  const ast: any = Schema.toEncoded(schema).ast;
  const tag = ast.propertySignatures?.find((each: any) => each.name === "_tag")?.type?.literal;
  if (typeof tag !== "string") throw new Error("an event needs a `_tag` with one literal value, as `Schema.TaggedClass` gives it");
  return tag;
};

/** Two things of one name, or an old name that is in use, would be read as each other. */
const checked = <P extends Any>(program: P): P => {
  const tags = new Map<string, EventSchema>();
  for (const event of program.events) {
    const tag = tagOf(event);
    if (tags.has(tag) && tags.get(tag) !== event) throw new Error(`"${program.name}" has two events named "${tag}"`);
    tags.set(tag, event);
  }
  const renames = (what: string, renamed: { readonly [old: string]: string }, has: (name: string) => boolean) => {
    for (const [old, name] of Object.entries(renamed)) {
      if (!has(name)) throw new Error(`"${program.name}" renames the ${what} "${old}" to "${name}", and has no ${what} of that name`);
      if (has(old)) throw new Error(`"${program.name}" renames the ${what} "${old}", and still has one of that name`);
    }
  };
  renames("event", program.renamedEvents, (name) => tags.has(name));
  renames("input", program.renamedInputs, (name) => Object.hasOwn(program.inputs, name));
  return program;
};

type Shared<P extends Any, Q extends Any> = Extract<keyof P["inputs"], keyof Q["inputs"]> & string;
/** Adds the inputs and events a library brings. Two inputs with one name do not compile. */
export const include =
  <const Q extends Any>(library: Q) =>
  <const P extends Any>(
    self: P & ([Shared<P, Q>] extends [never] ? unknown : `both programs have an input "${Shared<P, Q>}"`),
  ): Program<P["name"], P["inputs"] & Q["inputs"], P["events"][number] | Q["events"][number], P["error"] | Q["error"]> => {
    const twice = Object.keys(library.inputs).find((input) => input in self.inputs);
    if (twice !== undefined) throw new Error(`"${self.name}" and "${library.name}" both have an input "${twice}"`);
    return checked({
      ...Pipeable.Prototype,
      name: self.name,
      inputs: { ...self.inputs, ...library.inputs },
      events: [...self.events, ...library.events],
      error: Schema.Union([self.error, library.error]),
      renamedEvents: { ...self.renamedEvents, ...library.renamedEvents },
      renamedInputs: { ...self.renamedInputs, ...library.renamedInputs },
      retired: [...self.retired, ...library.retired],
    } as Any) as any;
  };

/** What a library instance may bring to a program: states, commands, and a step to take at each start. */
export interface Part {
  readonly states: ReadonlyArray<State.Declaration>;
  readonly commands?: ReadonlyArray<Command.Any>;
  readonly start?: Effect.Effect<Said<any>, never, any>;
  /** Old names of its states and commands, by their old name. So the programs that use it need not know. */
  readonly renamed?: { readonly [old: string]: string };
}
/** What can stand in `uses`. */
export type Use = State.Source | Command.Any | Part;

type CommandsIn<U> = U extends Command.Any ? U : U extends { readonly commands: ReadonlyArray<infer C extends Command.Any> } ? C : never;
type StartsIn<U> = U extends { readonly start: infer Start extends Effect.Effect<any, any, any> } ? Start : never;
/** What a handler may require: the states and commands its program lists, and nothing of the host. */
export type InStep<U> = State.Read<State.NamesOf<U>> | State.Write<State.NamesOf<U>> | Command.Request<CommandsIn<U>["name"]>;
export type Handlers<P extends Any, U> = {
  readonly [K in keyof P["inputs"]]: (payload: P["inputs"][K]["Type"]) => Effect.Effect<Said<EventOf<P>>, P["error"]["Type"], InStep<U>>;
};

type SaidBy<E> = E extends Effect.Effect<infer S, any, any> ? (S extends ReadonlyArray<infer X> ? X : S) : never;
type SaidIn<U> = CommandsIn<U>["~Event"] | SaidBy<StartsIn<U>>;
type Unsaid<P extends Any, U> = Exclude<SaidIn<U>, EventOf<P>>;
type NeedsIn<U> = CommandsIn<U>["~StepNeeds"] | Effect.Services<StartsIn<U>>;
type Unlisted<U> = Exclude<NeedsIn<U>, InStep<U>>;
/** Checks the parts against the program, and says what is wrong in words. */
type Fits<P extends Any, U> = [Unsaid<P, U>] extends [never]
  ? [Unlisted<U>] extends [never] ? unknown : { readonly "a command or library uses this, and `uses` does not list it": Unlisted<U> }
  : { readonly "a command or library says this, and the program's `events` do not list it": Unsaid<P, U> };

/** A program with its handlers. `Needs` is what its commands need from the host. */
export interface Implementation<out P extends Any, in out Names extends string, out Needs> {
  readonly program: P;
  readonly states: ReadonlyArray<State.Declaration>;
  readonly commands: ReadonlyMap<string, Command.Any>;
  readonly handlers: { readonly [input: string]: (payload: any) => Effect.Effect<Said<any>, any, any> };
  readonly starts: ReadonlyArray<Effect.Effect<Said<any>, never, any>>;
  readonly retired: ReadonlyArray<string>;
  readonly renamed: { readonly [old: string]: string };
  readonly "~Names"?: (_: Names) => Names;
  readonly "~Needs"?: Needs;
}

/** A new name may be that of a command alone. The rest are states. */
export const renamedStates = (states: ReadonlyArray<State.Declaration>, commands: ReadonlyMap<string, unknown>, renamed: { readonly [old: string]: string }) =>
  Object.fromEntries(Object.entries(renamed).filter(([, name]) => !commands.has(name) || states.some((state) => state.name === name)));

/**
 * Gives a program its handlers. `uses` lists by name every state, command and library instance they touch, in any
 * order. Two of one name throw here, when the module loads.
 */
export const implement = <P extends Any, const U extends ReadonlyArray<Use>>(
  program: P,
  options: {
    readonly uses: U & Fits<P, U[number]>;
    readonly handlers: Handlers<P, U[number]>;
    /** A step to take at each start of a process, such as moving data from an old state to a new one. */
    readonly start?: Effect.Effect<Said<EventOf<P>>, never, InStep<U[number]>>;
    /** Names of saved states and commands this code no longer has, on purpose. */
    readonly retired?: ReadonlyArray<string>;
    /** Saved states, commands and library instances that have a new name: `{ old: "new" }`. Undo goes on over it. */
    readonly renamed?: { readonly [old: string]: State.NamesOf<U[number]> | CommandsIn<U[number]>["name"] };
  },
): Implementation<P, State.NamesOf<U[number]>, CommandsIn<U[number]>["~Needs"]> => {
  const uses: ReadonlyArray<any> = options.uses;
  const states = uses.flatMap((use) => ("declaration" in use ? [use.declaration] : (use.states ?? [])));
  const commands = new Map<string, Command.Any>();
  for (const command of uses.flatMap((use) => ("run" in use ? [use] : (use.commands ?? []))) as ReadonlyArray<Command.Any>) {
    if (commands.has(command.name) && commands.get(command.name) !== command) throw new Error(`"${program.name}" uses two commands named "${command.name}"`);
    commands.set(command.name, command);
  }
  const renamed: { readonly [old: string]: string } = Object.assign({}, ...uses.map((use) => ("states" in use ? use.renamed : undefined)), options.renamed);
  for (const name of commands.keys())
    if (Object.hasOwn(renamed, name) || options.retired?.includes(name))
      throw new Error(`"${program.name}" uses the command "${name}", and also lists that name as renamed or retired. What waits under it would go to the wrong place`);
  Journal.declare(states, options.retired, renamedStates(states, commands, renamed));
  return {
    program,
    states,
    commands,
    handlers: options.handlers as any,
    starts: [...uses.flatMap((use) => ("start" in use ? [use.start] : [])), ...(options.start === undefined ? [] : [options.start])],
    retired: options.retired ?? [],
    renamed,
  };
};
