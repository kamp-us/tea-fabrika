import { expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, type PlatformError, type Stream, type Terminal } from "effect";

import { notice, open } from "./terminal.test-support.ts";
import { type Row, run } from "./terminal.ts";

function adapt<E, R>(...args: Parameters<typeof run<E, R>>) {
  const rows: Stream.Stream<Row, E, R> = args[1];
  const result: Effect.Effect<void, E | PlatformError.PlatformError, R | Terminal.Terminal> = run<
    E,
    R
  >(args[0], rows);
  return result;
}

it("completion keeps the generic row adapter", () => {
  expectTypeOf(adapt).toBeFunction();
  expectTypeOf<Parameters<typeof run<never, never>>[1]>().toEqualTypeOf<Stream.Stream<Row>>();
});

it.effect("completion leaves extra fields on a typed notice alone", () =>
  Effect.gen(function* () {
    const s = yield* open();
    const extra = {
      ...notice("ordinary"),
      refresh: Effect.die("unexpected refresh"),
      invalidate: true,
    };
    const row: Row = extra;
    yield* s.show(row, notice("next"));
    expect(yield* s.until("ordinary")).toContain("ordinary");
    expect(yield* s.until("next")).toContain("next");
  }).pipe(Effect.scoped),
);
