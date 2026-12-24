/** The prototype's `Connection`, with one change: the step checks its cursor again, so a second copy hears nothing twice. */
import { Effect, Schema } from "effect";
import type * as Program from "../../../contenders/tx/kernel/Program.ts";
import * as Cell from "./Cell.ts";
import type { Process } from "./Process.ts";

export const run = <A extends Program.Any, B extends Program.Any>(options: {
  readonly from: Process<A>;
  readonly event: string;
  readonly to: Process<B>;
  readonly input: Program.InputName<B>;
}): Effect.Effect<never, unknown> => {
  const { from, to, event, input } = options;
  const cursor = Cell.make(`kalfa/heard/${from.id}/${event}/${input}`, { schema: Schema.Int, initial: 0 });
  return Effect.gen(function* () {
    const start = yield* to.transact(Cell.get(cursor) as any) as Effect.Effect<number>;
    for (const each of yield* from.eventsFrom(start)) {
      const body = each.event as { readonly _tag?: unknown };
      yield* to.transact(
        Effect.gen(function* () {
          if ((yield* Cell.get(cursor)) !== each.index) return;
          yield* Cell.set(cursor, each.index + 1);
          if (body._tag === event) yield* to.receive(input, each.event as never);
        }) as any,
      );
    }
  }).pipe(Effect.forever) as Effect.Effect<never, unknown>;
};
