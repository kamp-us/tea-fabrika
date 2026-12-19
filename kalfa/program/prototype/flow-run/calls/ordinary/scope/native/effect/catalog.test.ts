// Research for #3764. A type-only check of RunnerOptions and a real memory start.
// Widening happens without a cast. All three starts use the very same program value.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Process, Program } from "@kalfa/program";
import type { RunnerOptions } from "@kalfa/program/cloudflare";
import { Context, Effect, Layer } from "effect";

class Changes extends Context.Service<Changes, { readonly ready: Effect.Effect<void> }>()(
  "research/catalog/Changes",
) {}

const watch = Program.make("watch").pipe(
  Program.init(function* () {
    const changes = yield* Changes;
    yield* changes.ready;
  }),
);
const specific = [watch] as const satisfies ReadonlyArray<Program.Plain>;
const widened: readonly [Program.Plain] = specific;

it("RunnerOptions requires services for the specific catalog and permits omission after widening", () => {
  type NeedsServices<C extends ReadonlyArray<Program.Plain>> =
    RunnerOptions<C, unknown> extends { readonly services: unknown } ? true : false;
  expectTypeOf<NeedsServices<typeof specific>>().toEqualTypeOf<true>();
  expectTypeOf<NeedsServices<typeof widened>>().toEqualTypeOf<false>();
  expect(specific[0]).toBe(widened[0]);
});

it.effect("a widened catalog lets a start omit the service, and the real init then fails", () =>
  Effect.gen(function* () {
    const host = yield* Process;
    const withService = host.startChild(
      { name: Process.Name.make("specific"), program: specific[0] },
      { id: "specific" },
    );
    const withoutService = host.startChild(
      { name: Process.Name.make("widened"), program: widened[0] },
      { id: "widened" },
    );
    const restored = host.startChild(
      { name: Process.Name.make("restored"), program: widened[0] },
      { id: "restored" },
    );
    expectTypeOf<Effect.Services<typeof withService>>().toEqualTypeOf<Changes | Journal>();
    expectTypeOf<Effect.Services<typeof withoutService>>().toEqualTypeOf<Journal>();
    const supply = Effect.provideService(Changes, Changes.of({ ready: Effect.void }));
    expect((yield* supply(withService))._tag).toBe("started");
    expect(yield* withoutService).toMatchObject({
      _tag: "not_started",
      reason: { _tag: "defect" },
    });
    expect((yield* supply(restored))._tag).toBe("started");
  }).pipe(Effect.provide(Layer.merge(Process.layerMemory(), Journal.layerMemory))),
);
