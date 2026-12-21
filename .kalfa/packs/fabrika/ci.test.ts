import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, Effect, Layer, Result, Schema, Stream } from "effect";

import * as ci from "./ci.fab.ts";
import pack from "./package.json" with { type: "json" };

it("P1 scenario: the private pack depends only on Program", () => {
  expect(pack.name).toBe("@kalfa/fabrika");
  expect(pack.private).toBe(true);
  expect(pack.dependencies).toEqual({ "@kalfa/program": "workspace:*" });
  expect(pack.kalfa.uses.toSorted()).toEqual(["message", "process", "program"]);
});

it.effect.prop(
  "L1 only a checked delivery calls its declared operation with the commit and delivery id",
  { id: Program.DeliveryId, commit: Schema.NonEmptyString, reverse: Schema.Boolean },
  ({ id, commit, reverse }) =>
    Effect.gen(function* () {
      const description = yield* Effect.fromResult(Program.inspect(ci.declaration));
      expect(description.name).toBe("ci");
      expect(description.outputs).toEqual({});
      expect(description.inputs["@checked"]?.actions).toEqual([]);
      expect(description.inputs["@observed"]?.actions).toEqual([]);
      expectTypeOf<(typeof ci.checked.success.Type)["_tag"]>().toEqualTypeOf<
        "failed" | "passed" | "canceled"
      >();
      expect(Schema.is(ci.checked.success)({ _tag: "unchecked", commit })).toBe(false);
      expect(Object.keys(description.events).sort()).toEqual([
        "canceled",
        "failed",
        "passed",
        "unchecked",
      ]);
      for (const operation of ["observe", "check"]) {
        expect(description.inputs[operation]).toMatchObject({
          fields: { commit: { type: "commit" } },
          actions: [operation],
        });
        const contract = description.needs.find((need) => need.operation === operation);
        expect(Object.keys(contract?.events ?? {}).sort()).toEqual(
          operation === "check"
            ? ["canceled", "failed", "passed"]
            : ["canceled", "failed", "passed", "unchecked"],
        );
      }
      const calls: unknown[] = [];
      const observe = ci.Observe.of({
        contract: ci.observe,
        call: (input) =>
          Effect.sync(() => {
            calls.push(["observe", input]);
          }),
      });
      const check = ci.Check.of({
        contract: ci.check,
        call: (input) =>
          Effect.sync(() => {
            calls.push(["check", input]);
          }),
      });
      const program = yield* Effect.fromResult(
        Program.bind(
          { declaration: ci.declaration, implementation: ci.implementation },
          { name: "/packs/fabrika/ci" },
        ),
      );
      const messages = [
        { _tag: "check", data: { commit } },
        { _tag: "observe", data: { commit } },
      ] as const;
      const delivery = (input: (typeof messages)[number]) =>
        Stream.make(Program.deliver(input, { id })).pipe(
          program(),
          Stream.runDrain,
          Effect.provide(Journal.layerMemory),
        );
      expectTypeOf(delivery(messages[0])).toEqualTypeOf<
        Effect.Effect<void, Program.InvalidProgram, ci.Observe | ci.Check>
      >();
      expect(calls).toEqual([]);
      for (const message of reverse ? messages.toReversed() : messages) {
        const run = delivery(message);
        for (const service of [ci.Observe, ci.Check]) {
          const good = service === ci.Observe ? observe : check;
          for (const provider of [
            undefined,
            { ...good, contract: { ...good.contract } },
            { ...good, contract: { ...good.contract, input: Schema.Int } },
          ]) {
            const live = Layer.merge(
              Layer.succeed(
                Context.Service<ci.Observe, unknown>(ci.Observe.key),
                service === ci.Observe ? provider : observe,
              ),
              Layer.succeed(
                Context.Service<ci.Check, unknown>(ci.Check.key),
                service === ci.Check ? provider : check,
              ),
            );
            const answer = yield* Effect.result(Effect.provide(run, live));
            expect(Result.isFailure(answer) && answer.failure.reason).toBe("service");
            expect(calls).toEqual([]);
          }
        }
        yield* run.pipe(
          Effect.provideService(ci.Observe, observe),
          Effect.provideService(ci.Check, check),
        );
        expect(calls.splice(0)).toEqual([
          [
            message._tag,
            { commit, id, token: { tool: "ci." + message._tag, id: expect.any(String) } },
          ],
        ]);
      }
    }),
  { arbitrary: { runs: runsFor({ fast: 5, full: 20 }) } },
);
