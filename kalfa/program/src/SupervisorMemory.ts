/**
 * The memory entry point of `@kalfa/program`: the Supervisor's records kept in memory, and read back in order.
 *
 * **Details**
 *
 * `SupervisorMemory.layer` gives the `Supervisor` and `SupervisorMemory` over one list, so what a supervised process records is what
 * `records` reads. The list is lost when the app stops. It holds nothing else: the memory journal is `Journal.layerMemory`, at the root.
 */
import { Context, Effect, Layer } from "effect";

import { type Entry, Supervisor } from "./Supervisor.ts";

/**
 * Service that reads back the Supervisor's records kept in memory, in the order they were made.
 *
 * @category services
 */
export class SupervisorMemory extends Context.Service<
  SupervisorMemory,
  {
    /** Every record so far, in order. */
    readonly records: Effect.Effect<ReadonlyArray<Entry>>;
  }
>()("@kalfa/program/SupervisorMemory") {
  /**
   * Layer that gives the `Supervisor` and `SupervisorMemory` over one list: what is recorded is what `records` reads.
   */
  static readonly layer: Layer.Layer<Supervisor | SupervisorMemory> = Layer.effectContext(
    Effect.sync(() => {
      const kept: Array<Entry> = [];

      return Context.make(
        Supervisor,
        Supervisor.of({
          record: (entry) =>
            Effect.sync(() => {
              kept.push(entry);
            }),
        }),
      ).pipe(
        Context.add(
          SupervisorMemory,
          SupervisorMemory.of({ records: Effect.sync(() => [...kept]) }),
        ),
      );
    }),
  );
}
