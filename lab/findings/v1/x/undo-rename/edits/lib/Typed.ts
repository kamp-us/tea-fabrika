/**
 * Can leaving a writer out be a type error? Yes, when a write says in its type which state it writes.
 *
 * `Typed.make("draft", ...)` gives a state whose `set` and `update` need `Writes<"draft">`. `record` gives that only for the
 * places it names. A handler that writes elsewhere still needs something when it reaches the program, and a program takes
 * no handler that needs more than a step gives.
 *
 * It holds only for writes made through this file. `State.set` of the kernel writes any state and says nothing in its
 * type, so the check is sound only if the kernel's own `set` carries the name. That would be the kernel's to do.
 */
import { Context, Effect, Schema } from "effect";

import { State } from "../../../../../../candidates/joined/kalfa/index.ts";
import * as Recorded from "./Recorded.ts";

export interface Writes<out Name extends string> {
  readonly "~edits/Writes": Name;
}
const writes = <Name extends string>(name: Name) =>
  Context.Service<Writes<Name>, true>(`edits/Writes/${name}`);

export interface Typed<Name extends string, A> {
  readonly name: Name;
  readonly state: State.State<A>;
  readonly get: Effect.Effect<A, never, State.CurrentProcess>;
  readonly set: (value: A) => Effect.Effect<void, never, State.CurrentProcess | Writes<Name>>;
  readonly update: (
    f: (value: A) => A,
  ) => Effect.Effect<void, never, State.CurrentProcess | Writes<Name>>;
}

export const make = <const Name extends string, S extends Schema.Codec<any, any>>(
  name: Name,
  options: { readonly schema: S; readonly defaultValue: () => S["Type"] },
) =>
  Effect.map(State.make(name, options), (state): Typed<Name, S["Type"]> => ({
    name,
    state,
    get: State.get(state),
    set: (value) => Effect.andThen(writes(name), State.set(state, value)) as never,
    update: (f) => Effect.andThen(writes(name), State.update(state, f)) as never,
  }));

type Names<T> = T extends ReadonlyArray<Typed<infer Name, any>> ? Name : never;

export interface History<Name extends string> extends Pick<
  Recorded.History,
  "undo" | "redo" | "log"
> {
  readonly with: <const More extends ReadonlyArray<Typed<string, any>>>(
    ...more: More
  ) => Pick<History<Name | Names<More>>, "record" | "with">;
  /** The handler may write the named places, and nothing else that is written through this file. */
  readonly record: <I, A, E, R>(
    of: string,
    handler: (input: I) => Effect.Effect<A, E, R>,
  ) => (input: I) => Effect.Effect<A, E, Exclude<R, Writes<Name>> | Recorded.Needs>;
}

export const history = <const Places extends ReadonlyArray<Typed<string, any>>>(
  name: string,
  places: Places,
  options?: { readonly compare?: boolean },
) =>
  Effect.map(
    Recorded.make(
      name,
      places.map(({ state }) => Recorded.whole(state)),
      options,
    ),
    (plain): History<Names<Places>> => {
      const build = (
        inner: Pick<Recorded.History, "record" | "with">,
        names: ReadonlyArray<string>,
      ): Pick<History<any>, "record" | "with"> => ({
        with: (...more) =>
          build(inner.with(...more.map(({ state }) => state)), [
            ...names,
            ...more.map(({ name }) => name),
          ]),
        record: (of, handler) =>
          inner.record(of, (input: any) =>
            names.reduce(
              (effect: Effect.Effect<any, any, any>, name) =>
                Effect.provideService(effect, writes(name), true),
              handler(input),
            ),
          ) as never,
      });
      return {
        ...plain,
        ...build(
          plain,
          places.map(({ name }) => name),
        ),
      };
    },
  );
