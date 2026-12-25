/**
 * Library 2, one that must say an event from inside another program's step: it announces each round number of uses
 * (`milestone`). A handler returns its events, so the library can only wrap the whole handler and add to the list.
 */
import { Effect, Schema } from "effect";
import { Program } from "../../../candidates/record/program/index.ts";
import { State } from "../../../candidates/record/state/index.ts";

export class Milestone extends Schema.TaggedClass<Milestone>()("milestone", { of: Schema.String, count: Schema.Int }) {}
export const Protocol = Program.make("announce", { inputs: {}, events: [Milestone] });

export const make = <const Name extends string>(name: Name, options: { readonly every: number }) => {
  const count = State.make(`Announce/${name}`, { schema: Schema.Int, defaultValue: () => 0 }).annotate(State.ForwardOnly, true);
  const around =
    <Payload, Event, E, R>(handler: (payload: Payload) => Effect.Effect<Event | ReadonlyArray<Event>, E, R>) =>
    (payload: Payload): Effect.Effect<ReadonlyArray<Event | Milestone>, E, R | State.Write<`Announce/${Name}`>> =>
      Effect.gen(function* () {
        const said = yield* handler(payload);
        const events: ReadonlyArray<Event> = Array.isArray(said) ? said : [said as Event];
        const n = yield* State.modify(count, (n) => [n + 1, n + 1]);
        return n % options.every === 0 ? [...events, new Milestone({ of: name, count: n })] : events;
      }) as any;
  return { states: [count] as const, around };
};
