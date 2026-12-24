// Every: a durable "every so often". The due time is a cell, so it survives a restart. Public kernel face only.
import { Clock, Duration, Effect, Schema } from "effect";
import { Cell, type InStep, type Input, type Library, Program } from "../kernel.ts";

const Tick = Schema.Struct({ due: Schema.NullOr(Schema.Number) });

export interface Every extends Library {
  /** The inputs to spread into a program: one input, named as the timer, that runs `body` once per due time. */
  readonly on: <Eff extends Effect.Effect<any, any, InStep>>(
    body: () => Generator<Eff, void, never>,
  ) => Record<string, Input<typeof Tick.Type>>;
}

export const make = (name: string, options: { readonly every: Duration.Input }): Every => {
  const due = Cell.make(`every/${name}`, Schema.NullOr(Schema.Number), { initial: null });
  const every = Duration.toMillis(Duration.fromInputUnsafe(options.every));
  return {
    name: `every/${name}`,
    // The library's own fiber. It never writes: it sleeps until the due time and sends an input whose id is that time.
    background: (process) =>
      Effect.gen(function* () {
        while (true) {
          const at = yield* process.query(Cell.get(due));
          if (at !== null) {
            const now = yield* Clock.currentTimeMillis;
            if (now < at) yield* Effect.sleep(Duration.millis(at - now));
          }
          yield* process.sendEncoded({ id: `${name}/${at ?? "arm"}`, input: name, payload: JSON.stringify({ due: at }) });
          // If the due time did not move, that tick was handled before. Wait, so that this loop cannot spin.
          if ((yield* process.query(Cell.get(due))) === at) yield* Effect.sleep(Duration.millis(every));
        }
      }),
    on: (body) => ({
      [name]: Program.input(Tick, function* (tick) {
        if ((yield* Cell.get(due)) !== tick.due) return; // a late copy of an old tick
        const now = yield* Clock.currentTimeMillis;
        const next = tick.due === null ? now + every : tick.due + every;
        yield* Cell.set(due, next > now ? next : now + every); // time that passed while down is one tick, not many
        if (tick.due !== null) yield* (Effect.gen(body) as Effect.Effect<void, unknown, InStep>);
      }),
    }),
  };
};
