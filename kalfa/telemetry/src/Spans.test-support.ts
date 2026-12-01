import { Effect } from "effect";

export const nestedSpans = <A, E, R>(
  names: { readonly root: string; readonly child: string },
  copies: number,
  whileOpen: Effect.Effect<A, E, R>,
) => {
  const child = Effect.fn(names.child)(function* () {
    return (yield* Effect.currentSpan).spanId;
  });

  return Effect.gen(function* () {
    const started = yield* whileOpen;
    const root = yield* Effect.currentSpan;
    const children = yield* Effect.all(
      Array.from({ length: copies }, () => child()),
      { concurrency: "unbounded" },
    );
    const finished = yield* whileOpen;
    return { root: root.spanId, children, started, finished };
  }).pipe(Effect.withSpan(names.root, { root: true }));
};
