import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Program } from "@kalfa/program";
import { Recorder, runsFor } from "@kalfa/quality/vitest";
import { Effect, Result, Schema, Stream } from "effect";

import { brief } from "../tickets/read_ticket.fab.ts";
import { check, CheckPlan, declaration, implementation } from "./check_plan.fab.ts";

const start = Result.getOrThrow(Program.bind({ declaration, implementation }));

it("P1 type: the check takes a pickup brief and needs only its reader and Journal", () => {
  expectTypeOf<typeof declaration.inputs.check.Type>().toEqualTypeOf<{
    readonly brief: typeof brief.Type;
  }>();
  expectTypeOf(Stream.empty.pipe(start(), Stream.runDrain)).toEqualTypeOf<
    Effect.Effect<void, Program.InvalidProgram, CheckPlan | Journal>
  >();
});

it.effect.prop(
  "P1 a check starts idle and reads once for a replayed delivery",
  { id: Program.DeliveryId, value: brief, stamp: Schema.String },
  ({ id, value, stamp }) =>
    Effect.gen(function* () {
      const description = Result.getOrThrow(Program.inspect(declaration));
      expect(description).toMatchObject({
        name: "check_plan",
        startup: { actions: [] },
        inputs: { check: { actions: ["check_plan"] } },
        needs: [{ role: "work", operation: "check_plan", version: "1" }],
        events: { ready: { final: true }, blocked: { final: true } },
      });
      expect(Object.keys(description.inputs)).toEqual(["check"]);
      expect(Object.keys(description.events).sort()).toEqual(["blocked", "ready"]);
      expect(Object.keys(description.args)).toEqual([]);
      const delivery = { id, metadata: { stamp } };
      const step = Program.deliver({ _tag: "check", data: { brief: value } } as const, delivery);
      const answer = { _tag: "absent" } as const;
      const run = (stream = Stream.make(step, step)) =>
        stream.pipe(start(), Stream.runCollect, Effect.provide(Journal.layerMemory));
      yield* Effect.gen(function* () {
        expect(yield* run(Stream.empty)).toEqual([]);
        expect(yield* Recorder.calls(CheckPlan)).toEqual([]);
        expect(yield* run()).toEqual([{ answer }]);
        expect(yield* Recorder.calls(CheckPlan, "call")).toEqual([[{ ...delivery, brief: value }]]);
      }).pipe(
        Effect.provide(
          Recorder.layer(CheckPlan, {
            contract: check,
            call: () => Effect.succeed(answer),
          }),
        ),
      );
    }),
  { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } },
);
