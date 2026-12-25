/**
 * An input that fails with a failure it did not declare, on three kernels: the lab's, the joined one
 * (`../join/kernel`, with the rule that a step which dies is one refused message) and the `join2` worker's.
 */
import { Effect, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import * as Lab from "../../../../candidates/joined/kalfa/index.ts";
import { closeAll, folder, type Kernel, open } from "../../w-doors/kit.ts";
import * as Joined from "../join/kernel/index.ts";
import * as Joined2 from "../join2/kernel/index.ts";

afterEach(closeAll);

// The kit words a failure by the name `Bad` and calls any other one a defect, so the declared failure has that name.
class Full extends Schema.TaggedError<Full>()("Bad", { room: Schema.Number }) {}
class Other extends Schema.TaggedError<Other>()("Other", { why: Schema.String }) {}

const made = (kernel: Kernel) => {
  const { Program, State } = kernel;
  const Order = Program.make("order", {
    inputs: { add: { crates: Schema.Number }, declared: {}, undeclared: {}, bug: {} },
    replies: { add: Schema.Number },
    views: { total: Schema.Number },
    error: Full,
  } as never) as any;
  const OrderLive = Order.toLayer(
    Effect.gen(function* () {
      const total = yield* State.make("total", { schema: Schema.Number, defaultValue: () => 0 });
      yield* Order.view("total", State.get(total));
      return {
        add: ({ crates }: { crates: number }) =>
          State.updateAndGet(total, (now: number) => now + crates),
        declared: () => Effect.fail(new Full({ room: 0 })),
        // The types forbid this. A cast, a library or a wrong `mapError` puts it there all the same.
        undeclared: () => Effect.fail(new Other({ why: "not in the contract" })) as never,
        bug: () => Effect.die(new Error("a bug")),
      };
    }) as never,
  );
  return { Order, OrderLive };
};
const start = (kernel: Kernel, dir: string) => {
  const { Order, OrderLive } = made(kernel);
  return open(kernel, dir, Order, OrderLive);
};

const story = async (kernel: Kernel, poison: string) => {
  const dir = folder();
  let p = await start(kernel, dir);
  const before = await p.how("add", { crates: 1 });
  const said = await p.how(poison, {}, "poison");
  const next = await p.how("add", { crates: 1 });
  await p.kill();
  const reopened = await start(kernel, dir).then(
    async (again) => {
      p = again;
      return await again.how("add", { crates: 1 });
    },
    (error) => `not opened: ${String(error).slice(0, 60)}`,
  );
  return {
    before,
    said: said.slice(0, 40),
    next: next.slice(0, 30),
    reopened: reopened.slice(0, 30),
  };
};

const kernels = {
  "the lab's kernel": Lab as Kernel,
  "the joined kernel": Joined as unknown as Kernel,
  "the worker's kernel with the message id": Joined2 as unknown as Kernel,
};
const seen: Record<string, unknown> = {};

for (const [name, kernel] of Object.entries(kernels))
  describe(name, () => {
    it("control: a declared failure is an answer, and the process goes on", async () => {
      const told = await story(kernel, "declared");
      seen[`${name}, declared`] = told;
      expect(told.said).toBe("failed: Bad");
      expect(told.next).toBe("ok 2");
      expect(told.reopened).toBe("ok 3");
    });
    for (const poison of ["undeclared", "bug"])
      it(`${poison}: what the sender and the next caller hear`, async () => {
        const told = await story(kernel, poison);
        seen[`${name}, ${poison}`] = told;
        const stops = name === "the lab's kernel";
        expect(told.said).toBe(stops ? "STOPPED" : "refused: died");
        expect(told.next).toBe(stops ? "STOPPED" : "ok 2");
        expect(told.reopened).toBe(stops ? "STOPPED" : "ok 3");
      });
  });

it("writes what was seen", async () => {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(`${import.meta.dirname}/seen.json`, `${JSON.stringify(seen, null, 2)}\n`);
  expect(Object.keys(seen)).toHaveLength(9);
});
