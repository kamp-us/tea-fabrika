/** A connection: one process's event becomes another process's input. It needs only the store, not the two processes. */
import { Effect, type Fiber, Schedule, Schema, type Scope } from "effect";

import { json } from "./internal/buffer.ts";
import { Line } from "./internal/records.ts";
import { post } from "./Process.ts";
import type * as Program from "./Program.ts";
import { Store } from "./Store.ts";

/**
 * Reads the sender's log in order and posts each matching event to the receiver under the id
 * `sender/record/event`. The receiver drops an id it has seen, so a redelivery after a restart changes nothing.
 * A receiver that is down still gets the input in its log, and takes it when it starts.
 */
export const make = <
  From extends Program.Any,
  E extends keyof From["events"] & string,
  To extends Program.Any,
  I extends keyof To["inputs"] & string,
>(options: {
  readonly from: { readonly program: From; readonly process: string };
  readonly event: E;
  readonly to: { readonly program: To; readonly process: string };
  readonly input: From["events"][E]["Type"] extends To["inputs"][I]["Type"] ? I : never;
}): Effect.Effect<Fiber.Fiber<never>, never, Store | Scope.Scope> =>
  Effect.gen(function* () {
    const store = yield* Store;
    const { from, to } = options;
    let cursor = 0;
    const deliver = Effect.gen(function* () {
      const lines = yield* store.read(from.process, cursor);
      for (const text of lines) {
        const record = yield* Effect.orDie(Schema.decodeUnknownEffect(Line)(text));
        if (record._tag === "step")
          for (const [at, said] of record.events.entries()) {
            if (said.name !== options.event) continue;
            const payload = yield* Effect.orDie(
              Schema.decodeUnknownEffect(json(from.program.events[options.event]))(said.payload),
            );
            yield* post(to.program, to.process, options.input as I, payload, {
              id: `${from.process}/${cursor}/${at}`,
            });
          }
        cursor++;
      }
      yield* store.wait(from.process, cursor);
    }).pipe(Effect.provideService(Store, store));
    return yield* Effect.forkScoped(
      Effect.forever(Effect.orDie(Effect.retry(deliver, Schedule.spaced("1 second")))),
    );
  });
