import { expect, expectTypeOf, it } from "@effect/vitest";
import { Cause, Context, Deferred, Effect, Exit, Fiber, References, Result, Schema, Stream } from "effect";
import type { Tracer } from "effect";
import * as Telemetry from "./index.ts";
import { bytes, closing, depth, observeTracer, opening, wireSpan } from "./Ingest.test-support.ts";
import { make } from "./MemoryStore.ts";

const requireIngest = () => expect(Telemetry.ingest, "Telemetry.ingest handles OTLP bytes").toBeTypeOf("function");
const sourceOf = (pieces: ReadonlyArray<string>) => {
  let pulls = 0;
  let closes = 0;
  const source = Stream.fromEffectRepeat(
    Effect.suspend(() => {
      const piece = pieces[pulls++];
      return piece === undefined ? Cause.done() : Effect.succeed(bytes(piece));
    }),
  ).pipe(
    Stream.ensuring(
      Effect.sync(() => {
        closes++;
      }),
    ),
  );
  return { source, reads: () => pulls, closes: () => closes };
};
const failureOf = <E>(exit: Exit.Exit<void, E>) => {
  expect(Exit.isFailure(exit)).toBe(true);
  if (Exit.isFailure(exit)) {
    const error = Cause.findError(exit.cause);
    if (Result.isSuccess(error)) return error.success;
  }
  throw new Error("Expected a typed failure");
};

it.effect.prop(
  "I4: await each write, keep its original failure, and close the source",
  {
    failAt: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
    key: Schema.String,
  },
  ({ failAt, key }) =>
    Effect.gen(function* () {
      requireIngest();
      const names = Array.from({ length: 6 }, (_, i) => `${key}-${i}`);
      const pieces = names.map((name, i) => (i === 0 ? opening : ",") + JSON.stringify(wireSpan(name))).concat(closing);
      for (const scenario of ["failure", "defect", "interrupt"] as const) {
        const feed = sourceOf(pieces);
        const entered = yield* Deferred.make<void>();
        const answer = yield* Deferred.make<void>();
        const offered: Array<string> = [];
        const reason = new Error(`reason-${key}`, { cause: new Error(`deeper-${key}`) });
        const failure = new Telemetry.TelemetryUnavailable({ reason });
        const store: Telemetry.Store<Telemetry.TelemetryUnavailable> = {
          write: (span) =>
            Effect.gen(function* () {
              const i = offered.push(span.name) - 1;
              if (i === failAt) {
                yield* Deferred.succeed(entered, undefined);
                yield* Deferred.await(answer);
                if (scenario === "defect") return yield* Effect.die(reason);
                return yield* failure;
              }
            }),
        };
        const fiber = yield* Telemetry.ingest(feed.source, store).pipe(Effect.forkChild);
        yield* Deferred.await(entered);
        expect(feed.reads()).toBe(failAt + 1);
        expect(offered).toEqual(names.slice(0, failAt + 1));
        expect(feed.closes()).toBe(0);
        if (scenario === "interrupt") {
          yield* Fiber.interrupt(fiber);
          const exit = yield* Fiber.await(fiber);
          expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
        } else {
          yield* Deferred.succeed(answer, undefined);
          const exit = yield* Fiber.await(fiber);
          if (scenario === "defect") {
            expect(Exit.isFailure(exit)).toBe(true);
            if (!Exit.isFailure(exit)) return;
            const defects = exit.cause.reasons.filter(Cause.isDieReason);
            expect(defects).toHaveLength(1);
            expect(defects[0]?.defect).toBe(reason);
          } else {
            expect(failureOf(exit)).toBe(failure);
            expect(failure.reason).toBe(reason);
            expect(failure.cause).toBe(reason);
          }
        }
        expect(feed.reads()).toBe(failAt + 1);
        expect(offered).toEqual(names.slice(0, failAt + 1));
        expect(feed.closes()).toBe(1);
      }
    }),
  depth,
);

it.effect.prop(
  "I5: one ingest span with safe counters and exit, never a write span",
  {
    key: Schema.Int,
  },
  ({ key }) =>
    Effect.gen(function* () {
      requireIngest();
      const span = JSON.stringify(wireSpan(`🧪${key}`));
      const prefix = opening + span;
      const marker = `generated-private-${key}`;
      const reason = new Error("store error", { cause: new Error(marker) });
      const failure = new Telemetry.TelemetryUnavailable({ reason });
      for (const scenario of ["success", "empty", "malformed", "write-failure", "disabled"] as const) {
        const { active, spans } = observeTracer();
        const memory = make();
        const probes: Array<{ active: Tracer.Tracer; enabled: boolean }> = [];
        const body = scenario === "empty" ? "{}" : prefix + (scenario === "malformed" ? ",!" : closing);
        const effect = Telemetry.ingest(Stream.make(bytes(body)), {
          write: Effect.fn("probe.write")(function* (record: Telemetry.FinishedSpan) {
            probes.push({ active: yield* Effect.tracer, enabled: yield* References.TracerEnabled });
            if (scenario === "write-failure") return yield* failure;
            yield* memory.store.write(record);
          }),
        });
        const exit = yield* effect.pipe(
          Effect.withTracer(active),
          Effect.withTracerEnabled(scenario !== "disabled"),
          Effect.exit,
        );
        expect(probes).toHaveLength(scenario === "empty" ? 0 : 1);
        for (const probe of probes) {
          expect(probe.active).toBe(active);
          expect(probe.enabled).toBe(false);
        }
        expect(yield* memory.read).toHaveLength(scenario === "empty" || scenario === "write-failure" ? 0 : 1);
        if (scenario === "disabled") {
          expect(spans).toEqual([]);
          expect(Exit.isSuccess(exit)).toBe(true);
          continue;
        }
        expect(spans.map((s) => s.name)).toEqual(["telemetry.ingest"]);
        const ended = spans[0]!;
        expect(ended.status._tag).toBe("Ended");
        const failed = scenario === "malformed" || scenario === "write-failure";
        expect(Object.fromEntries(ended.attributes)).toEqual({
          "kalfa.telemetry.spans": scenario === "empty" || scenario === "write-failure" ? 0 : 1,
          [failed ? "kalfa.telemetry.bytes.read" : "kalfa.telemetry.file.size"]: bytes(
            scenario === "write-failure" ? prefix : body,
          ).length,
        });
        if (ended.status._tag !== "Ended") return;
        const traced = ended.status.exit;
        expect(Exit.isFailure(traced)).toBe(failed);
        if (failed && Exit.isFailure(traced)) {
          expect(Cause.pretty(traced.cause)).not.toContain(marker);
          for (const error of Cause.prettyErrors(traced.cause, { includeCauseInStack: true })) {
            expect(error.message).not.toContain(marker);
            expect(error.stack).not.toContain(marker);
          }
          if (scenario === "write-failure") {
            expect(failureOf(exit)).toBe(failure);
            expect(failure.reason).toBe(reason);
            const tracedError = Cause.findError(traced.cause);
            expect(Result.isSuccess(tracedError)).toBe(true);
            if (Result.isSuccess(tracedError)) {
              expect(tracedError.success).not.toBe(failure);
              expect(tracedError.success).not.toBe(reason);
              expect(Reflect.get(Object(tracedError.success), "cause")).toBeUndefined();
            }
          }
        } else if (Exit.isSuccess(traced)) expect(traced.value).toBeUndefined();
      }
    }),
  depth,
);

it("I7 type: ingest preserves the Store API and declares only two errors", () => {
  requireIngest();
  class Data extends Context.Service<Data, Uint8Array>()("ingest.test.Data") {}
  const source = Stream.fromEffect(Data);
  expectTypeOf(Telemetry.ingest(source, make().store)).toEqualTypeOf<
    Effect.Effect<void, Telemetry.Malformed | Telemetry.TelemetryUnavailable, Data>
  >();
  expectTypeOf(Telemetry.tracer).parameter(0).toEqualTypeOf<Telemetry.Store>();
  expectTypeOf<Telemetry.Store["write"]>().returns.toEqualTypeOf<Effect.Effect<void>>();
  expectTypeOf(Telemetry.ingest(Stream.empty, make().store)).toEqualTypeOf<
    Effect.Effect<void, Telemetry.Malformed | Telemetry.TelemetryUnavailable>
  >();
});
