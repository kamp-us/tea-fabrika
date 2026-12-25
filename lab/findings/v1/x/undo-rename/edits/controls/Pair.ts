/**
 * Two notebooks in one program that share one generator of ids, in two ways.
 *
 * - `state`: the generator is `Sequence.make`, an ordinary saved state. Each id is a write in the step that took it.
 * - `private`: the generator is a class that hides a `TxRef` behind a codec, and the only call is `yield* ids.next`. The
 *   program saves it as a state and never writes that state again.
 */
import { Array, Effect, Schema, SchemaGetter, TxRef } from "effect";

import { Program, State } from "../../../../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../../../../candidates/joined/lib/Sequence.ts";

export class Ids {
  readonly #ref: TxRef.TxRef<number>;
  constructor(ref: TxRef.TxRef<number>) {
    this.#ref = ref;
  }
  /** The next id. It never gives one twice, as long as this instance lives. */
  get next() {
    return Effect.tx(TxRef.modify(this.#ref, (n) => [n, n + 1]));
  }
  static restore = (next: number) => Effect.map(TxRef.make(next), (ref) => new Ids(ref));
  static schema = Schema.Int.pipe(
    Schema.decodeTo(Schema.instanceOf(Ids), {
      decode: SchemaGetter.transformEffect(Ids.restore),
      encode: SchemaGetter.transformEffect((ids: Ids) => Effect.tx(TxRef.get(ids.#ref))),
    }),
  );
}

export const Pair = Program.make("pair", {
  inputs: { left: { text: Schema.String }, right: { text: Schema.String } },
  replies: { left: Schema.Int, right: Schema.Int },
  views: {
    all: Schema.Struct({ left: Schema.Array(Schema.Int), right: Schema.Array(Schema.Int) }),
  },
});

export const layer = (how: "state" | "private") =>
  Pair.toLayer(
    Effect.gen(function* () {
      const left = yield* State.make("left", {
        schema: Schema.Array(Schema.Int),
        defaultValue: () => [],
      });
      const right = yield* State.make("right", {
        schema: Schema.Array(Schema.Int),
        defaultValue: () => [],
      });
      yield* Pair.view("all", Effect.all({ left: State.get(left), right: State.get(right) }));
      let next: Effect.Effect<number, never, any>;
      if (how === "state") {
        next = (yield* Sequence.make("ids")).next;
      } else {
        const ids = yield* State.make("ids", {
          schema: Ids.schema,
          defaultValue: () => Effect.runSync(Ids.restore(1)),
        });
        next = Effect.flatMap(State.get(ids), (ids) => ids.next);
      }
      const into = (book: State.State<ReadonlyArray<number>>) =>
        Effect.fnUntraced(function* () {
          const id = yield* next;
          yield* State.update(book, Array.append(id));
          return id;
        });
      return Pair.of({ left: into(left), right: into(right) });
    }),
  );
