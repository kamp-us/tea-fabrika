/**
 * Listening as a declared piece: one program hears another program's events.
 *
 * The listener declares an input that takes `Listen.heard(event)`, keeps a `Listen.place` state, and shows it as an
 * output. `Listen.open` then carries each event of the sender to that input, under an id made of the event's place
 * in the sender's saved steps. The place moves in the same step that handles the event, so it is saved with it.
 */
import { Effect, Schema, type Scope, Stream } from "effect";
import type { Rpc, RpcGroup } from "effect/rpc";

import type { Process, Program } from "../../../../candidates/joined/kalfa/index.ts";
import { State } from "../../candidate2/kalfa.ts";

/** A place in the sender's record: step `at`, and the event's number in that step. */
export const Place = Schema.Struct({ at: Schema.Int, index: Schema.Int });
export type Place = typeof Place.Type;
export const past = (a: Place, b: Place) => a.at > b.at || (a.at === b.at && a.index > b.index);

/** The payload of an input that hears `event`. */
export const heard = <S extends Schema.Top>(event: S) => ({ ...Place.fields, event });

/** The listener's saved place for one feed. */
export const place = (name: string) =>
  State.make(`heard:${name}`, { schema: Place, defaultValue: () => ({ at: 0, index: -1 }) });

/** Runs `then` for an event that is new, and moves the place in the same step. An old one does nothing. */
export const take = <A, E, R>(
  cursor: Effect.Success<ReturnType<typeof place>>,
  from: Place,
  then: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    if (!past(from, yield* State.get(cursor))) return;
    yield* then;
    yield* State.set(cursor, { at: from.at, index: from.index });
  });

/** What a listener hears: the sender's event, the listener's input, and the output that shows the place. */
export interface Ears {
  readonly name: string;
  readonly event: string;
  readonly input: string;
  readonly place: string;
  /** Where the place is in that output, when the output holds more than the place. */
  readonly pick?: (view: any) => Place;
}
type Schemas = Record<string, Schema.Top>;
type Sender = { readonly declaration: { readonly events: Schemas } };
type Listener = {
  readonly declaration: { readonly inputs: RpcGroup.RpcGroup<any>; readonly outputs: Schemas };
};
type Inputs<To extends Listener> =
  To["declaration"]["inputs"] extends RpcGroup.RpcGroup<infer R> ? R : never;
/** The inputs of the listener that take this event with its place. */
type InputFor<R extends Rpc.Any, Event> = {
  [Tag in R["_tag"]]: Place & { readonly event: Event } extends Rpc.Payload<
    Extract<R, { readonly _tag: Tag }>
  >
    ? Tag
    : never;
}[R["_tag"]];
type PlaceOf<O extends Schemas> = {
  [K in keyof O & string]: O[K]["Type"] extends Place ? K : never;
}[keyof O & string];

/**
 * Declares a feed between two candidate 2 contracts, by their types alone. The event must be one of the sender's,
 * the input must take that event with its place, and the output must be a place.
 */
export const hears =
  <From extends Sender, To extends Listener>() =>
  <const Tag extends keyof From["declaration"]["events"] & string>(ears: {
    readonly name: string;
    readonly event: Tag;
    readonly input: InputFor<Inputs<To>, From["declaration"]["events"][Tag]["Type"]>;
    readonly place: PlaceOf<To["declaration"]["outputs"]>;
  }): Ears =>
    ears;

/**
 * Starts the feed, until the scope closes. It gives `caughtUp`: it ends when the listener has handled every event
 * the sender had said by the time it was asked. An event the listener refuses fails it, and nothing later is carried.
 */
export const open = (
  ears: Ears,
  from: Process.Process<Program.Any>,
  to: Process.Process<Program.Any>,
): Effect.Effect<{ readonly caughtUp: Effect.Effect<void, unknown> }, never, Scope.Scope> =>
  Effect.gen(function* () {
    // Each open names its messages anew, so an event refused by old code is tried again by new code. The place in
    // the listener's state, not the id, is what keeps an event from being handled twice.
    const opened = yield* Effect.orDie(to.store.place);
    const carry = (until: number | undefined) =>
      Effect.gen(function* () {
        const view = yield* to.view(ears.place);
        const cursor: Place = ears.pick === undefined ? (view as Place) : ears.pick(view);
        if (until !== undefined && cursor.at >= until) return;
        yield* from.store.said(cursor.at - 1 < 0 ? 0 : cursor.at - 1).pipe(
          Stream.takeUntil(({ at }) => until !== undefined && at >= until),
          Stream.runForEach(({ at, events }) =>
            Effect.forEach(
              [...events.entries()],
              ([index, said]) =>
                (from.program.renamed[said.tag] ?? said.tag) !== ears.event ||
                !past({ at, index }, cursor)
                  ? Effect.void
                  : to.send(ears.input, { at, index, event: said.event } as never, {
                      id: `hear:${ears.name}:${at}.${index}:${opened}`,
                    }),
              { discard: true },
            ),
          ),
        );
      });
    yield* Effect.forkScoped(Effect.ignore(carry(undefined)));
    return { caughtUp: Effect.flatMap(from.store.place, carry) };
  });
