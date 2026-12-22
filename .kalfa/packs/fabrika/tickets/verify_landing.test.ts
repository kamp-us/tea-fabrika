import { expect, it } from "@effect/vitest";
import { Journal, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Fiber, Result, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import * as landing from "./verify_landing.fab.ts";

const start = Result.getOrThrow(
  Program.bind({ declaration: landing.declaration, implementation: landing.implementation }),
);
const { args: Args, commit: Commit } = landing.verify.input.fields;

// Plants: end `rejected` on an unavailable answer; ask without the retry.
it.effect.prop(
  "V6 verify_landing asks about one commit until somebody can say, and tells that answer once",
  {
    id: Program.DeliveryId,
    args: Args,
    commit: Commit,
    answer: Schema.Union([
      landing.verify.answer.cases.checked,
      landing.verify.answer.cases.rejected,
    ]),
  },
  ({ id, args, commit, answer }) =>
    Effect.gen(function* () {
      const description = Result.getOrThrow(Program.inspect(landing.declaration));
      expect(description).toMatchObject({
        name: "verify_landing",
        startup: { actions: [] },
        inputs: { verify: { actions: ["verify_landing"] } },
        needs: [{ role: "tracker", operation: "verify_landing", version: "1" }],
        events: { checked: { final: true }, rejected: { final: true } },
      });
      const delivery = { id, metadata: { stamp: "stamp" } };
      const step = Program.deliver({ _tag: "verify", data: { commit } } as const, delivery);
      const calls: unknown[] = [];
      const running = yield* Stream.make(step, step).pipe(
        start(args),
        Stream.runCollect,
        Effect.provideService(landing.VerifyLanding, {
          contract: landing.verify,
          call: (input) =>
            Effect.sync(() => {
              calls.push(input);
              return calls.length < 3 ? ({ _tag: "unavailable" } as const) : answer;
            }),
        }),
        Effect.provide(Journal.layerMemory),
        Effect.forkChild,
      );
      for (let n = 0; n < 40 && !running.pollUnsafe(); n++) yield* TestClock.adjust("1 second");
      expect(running.pollUnsafe()).toBeDefined();
      expect(yield* Fiber.join(running)).toEqual([{ answer }]);
      const input = { ...delivery, args, commit };
      expect(calls).toEqual([input, input, input]);
    }),
  { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } },
);
