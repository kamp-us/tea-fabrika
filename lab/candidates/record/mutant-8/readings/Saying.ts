/**
 * The other reading of "how does a handler say an event": it calls `say`, and returns nothing. This is a wrapper of a
 * dozen lines on the public surface. `Saying.handler` gives a handler a list to say into, and returns it at the end.
 *
 * The price is in `test/readings.test.ts`: a handler that forgets to say anything compiles.
 */
import { Effect } from "effect";

export type Say<Event> = (event: Event) => Effect.Effect<void>;

export const handler =
  <Payload, Event, E, R>(body: (payload: Payload, say: Say<Event>) => Effect.Effect<unknown, E, R>) =>
  (payload: Payload): Effect.Effect<ReadonlyArray<Event>, E, R> =>
    Effect.suspend(() => {
      const said: Array<Event> = [];
      return Effect.as(body(payload, (event) => Effect.sync(() => void said.push(event))), said);
    });
