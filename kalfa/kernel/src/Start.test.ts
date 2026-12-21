import { expect, it } from "@effect/vitest";
import { Journal, Process, Program, State } from "@kalfa/program";
import { Recorder, runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Effect, Fiber, Layer, Option, Schema } from "effect";

import { Door, start, StartRefused } from "./index.ts";

const draw = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999999 })));
const Last = State.make("last", {
  schema: Process.Name,
  defaultValue: () => Process.Name.make("empty"),
});
const child = Program.make("child").pipe(Program.inputs(Process.Name, () => Effect.void));

it.effect.prop(
  "K2 the door must allow the exact delivery before any work",
  { room: draw, name: draw, id: draw },
  ({ room, name, id }) =>
    Effect.gen(function* () {
      const target = {
        room: "room" + room,
        name: Process.Name.make("a/" + name),
        id: Program.DeliveryId.make("id:" + id),
      };
      const stamp = { sender: "signed" + id };
      const failed = Program.make("failed").pipe(
        Program.inputs(Process.Name, () => Effect.fail("refused")),
        Program.outputs(Process.Name, function* () {
          return yield* Last;
        }),
      );
      const unavailable = yield* start(target, failed).pipe(
        Effect.provideService(Door, { check: () => Effect.succeed(stamp) }),
        Effect.provide(Journal.layerMemory),
        Effect.flip,
      );
      expect(unavailable.reason).toBe("unavailable");
      for (const decision of ["allow", "deny", "interrupt"]) {
        const arrived = yield* Deferred.make<void>();
        const allowed = yield* Deferred.make<void, StartRefused>();
        const seen: Array<unknown> = [];
        const probe = Program.make("probe").pipe(
          Program.init(() =>
            Effect.sync(() => {
              seen.push("init");
            }),
          ),
          Program.inputs(Process.Name, function* (input) {
            const { id, metadata } = yield* Program.Step;
            seen.push({ input, id, metadata });
            yield* Process.startChild({ name: input, program: child });
            yield* Last.set(input);
          }),
          Program.outputs(Process.Name, function* () {
            seen.push("output");
            return yield* Last;
          }),
        );
        const journal = yield* Journal.pipe(Effect.provide(Journal.layerMemory));
        yield* Effect.gen(function* () {
          const supplied = { ...target, metadata: { sender: "claimed" } };
          const run = yield* start(supplied, probe).pipe(Effect.result, Effect.forkChild);
          yield* Deferred.await(arrived);
          supplied.name = Process.Name.make("other");
          supplied.id = Program.DeliveryId.make("other");
          expect(yield* Recorder.calls(Door, "check")).toEqual([[target]]);
          const registry = yield* Process;
          const untouched = Effect.gen(function* () {
            expect(yield* Recorder.calls(Journal)).toEqual([]);
            expect(seen).toEqual([]);
            expect(yield* registry.whereis(target.name)).toEqual(Option.none());
          });
          yield* untouched;
          if (decision === "allow") {
            yield* Deferred.succeed(allowed, undefined);
            const result = yield* Fiber.join(run);
            expect(result).toMatchObject({ _tag: "Success", success: [target.name] });
            expect((yield* Recorder.calls(Journal, "open"))[0]).toEqual(["probe"]);
            expect(seen).toEqual([
              "init",
              { input: target.name, id: target.id, metadata: stamp },
              "output",
            ]);
            expect(Option.isSome(yield* registry.whereis(target.name))).toBe(true);
          } else {
            if (decision === "interrupt") {
              yield* Fiber.interrupt(run);
              yield* Deferred.succeed(allowed, undefined);
            } else {
              const refusal = new StartRefused({ reason: "denied" });
              yield* Deferred.fail(allowed, refusal);
              expect(yield* Fiber.join(run)).toMatchObject({ _tag: "Failure", failure: refusal });
            }
            yield* untouched;
          }
          expect(yield* Recorder.calls(Door, "check")).toEqual([[target]]);
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Recorder.layer(Door, {
                check: () =>
                  Deferred.succeed(arrived, undefined).pipe(
                    Effect.andThen(Deferred.await(allowed)),
                    Effect.as(stamp),
                  ),
              }),
              Recorder.layer(Journal, journal),
              Process.layerMemory(),
            ),
          ),
        );
      }
    }),
  { arbitrary: { runs: runsFor({ fast: 5, full: 30 }) } },
);
