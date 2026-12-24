// Sequence: ids that are never reused. Written against the kernel's public face only. Knows nothing of Notes.
import { Effect, Schema } from "effect";
import { emit, event, fold, read } from "../kernel.ts";

export const make = (name: string) => {
  const Took = event(
    `sequence/${name}/took`,
    Schema.Struct({ n: Schema.Number }),
  );
  // `whole`: it also counts commits that were undone, so an id handed out once never comes back.
  const last = fold(`sequence/${name}`, 0, { whole: true }).on(
    Took,
    (_, { n }) => n,
  );
  const next = Effect.gen(function* () {
    const n = (yield* read(last)) + 1;
    yield* emit(Took({ n }));
    return n;
  });
  return { next, last, Took };
};
