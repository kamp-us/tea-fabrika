import { Arbitrary, Effect, Predicate, Schema } from "effect";
import type { Tracer } from "effect";

export const depth = { arbitrary: { runs: 200, seed: 2221 } };
export const word = Arbitrary.schema(Schema.String.check(Schema.isBetweenLength(1, 20)));
export const name = Arbitrary.all([word, word]).pipe(
  Arbitrary.map(([pkg, call]) => `${pkg}.${call}`),
);
export const between = (minimum: bigint, maximum: bigint) =>
  Arbitrary.schema(Schema.BigInt.check(Schema.isBetweenBigInt({ minimum, maximum })));
export const spanId = between(1n, 2n ** 64n - 1n).pipe(
  Arbitrary.map((id) => id.toString(16).padStart(16, "0")),
);
export const traceId = between(1n, 2n ** 127n - 1n).pipe(
  Arbitrary.map((id) => id.toString(16).padStart(32, "0")),
);
export const revokedProxy = <A extends object>(target: A): A => {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
};
export const ref = ({
  traceId,
  spanId,
  sampled,
}: Pick<Tracer.AnySpan, "traceId" | "spanId" | "sampled">) => ({
  traceId,
  spanId,
  sampled,
});

export const contains = (
  value: unknown,
  match: (value: unknown) => boolean,
  seen = new WeakSet<object>(),
): boolean => {
  if (match(value)) return true;
  if (!Predicate.isObjectOrArray(value) || seen.has(value)) return false;
  seen.add(value);
  return Reflect.ownKeys(value).some((key) => {
    const property = Object.getOwnPropertyDescriptor(value, key);
    return property !== undefined && "value" in property && contains(property.value, match, seen);
  });
};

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
