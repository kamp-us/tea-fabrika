/** A Connection carries one kind of event of one process to one input of another. */
import { Effect, Schema } from "effect";
import * as Cell from "./Cell.ts";
import type { Process } from "./Process.ts";
import type * as Program from "./Program.ts";

/**
 * Runs for as long as its fiber lives. The receiver keeps, in a cell of its own, the number of the next event to hear.
 * It writes that number in the same step that handles the event, so an event is handled once, in order, and a
 * receiver that was down picks up where it stopped.
 */
export const run = <A extends Program.Any, B extends Program.Any>(options: {
  readonly from: Process<A>;
  readonly event: string;
  readonly to: Process<B>;
  readonly input: Program.InputName<B>;
}): Effect.Effect<never, unknown> => {
  const { from, to, event, input } = options;
  const cursor = Cell.make(`kalfa/heard/${from.id}/${event}/${input}`, { schema: Schema.Int, initial: 0 });
  return Effect.gen(function* () {
    const start = yield* to.transact(Cell.get(cursor));
    for (const each of yield* from.eventsFrom(start)) {
      const body = each.event as { readonly _tag?: unknown };
      const heard = Cell.set(cursor, each.index + 1);
      yield* to.transact(body._tag === event ? Effect.andThen(to.receive(input, each.event as never), heard) : heard);
    }
  }).pipe(Effect.forever);
};
