import { expect, it } from "@effect/vitest";
import { Effect, Option, Schema, Stream } from "effect";

import { Journal, Process, Program, Tool } from "./index.ts";
import { Guard } from "./internal/guard.ts";
import { on, SEED } from "./laws/support.test-support.ts";
import { ProcessLedger } from "./ledger.ts";

/** A host that checks senders. A hand-off keeps its sender only under one, for the guard to check again. */
const allowing: Guard = {
  timer: () => Effect.succeed({}),
  parked: Effect.void,
  begin: () => Effect.succeed(true),
  unsaved: () => Effect.succeed("failed"),
  input: () => Effect.succeed(true),
  retry: () => Effect.succeed(true),
  handoff: () => Effect.succeed(true),
  owner: {
    name: Process.Name.make("desk"),
    id: Process.Id.make("00000000-0000-4000-8000-000000000001"),
  },
};

// D10. Plants: send a saved hand-off again without its delivery's id, or without its sender.
it.effect.prop(
  "D10 property: a deferred hand-off sent again in a later life runs with the delivery and the sender of the step that made it, as on the first try",
  { n: Schema.Int, sender: Schema.NonEmptyString },
  ({ n, sender }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const opened = yield* Journal.use((journal) => journal.open("desk")).pipe(
          Effect.provide(Journal.layerMemory),
        );
        const seen: unknown[] = [];
        const later = Tool.deferred("later", {
          parameters: Schema.Int,
          execute: (value) =>
            Effect.gen(function* () {
              const step = yield* Effect.serviceOption(Program.Step);
              const delivery = yield* ProcessLedger.currentDelivery;
              seen.push({ value, step: Option.getOrUndefined(step), delivery });
            }),
        });
        const desk = Program.make("desk").pipe(
          Program.inputs(Schema.Union([Schema.Int, later.answer]), function* (input) {
            if (typeof input === "number") yield* later(input);
          }),
        );
        const id = Program.DeliveryId.make("ask-1");
        const metadata = { sender };
        const life = (inputs: Stream.Stream<Program.Delivery<number>>) =>
          inputs.pipe(
            desk(),
            Stream.runDrain,
            Effect.provide(on(opened)),
            Effect.provideService(Guard, allowing),
          );
        yield* life(Stream.make(Program.deliver(n, { id, metadata })));
        yield* life(Stream.empty);
        const once = { value: n, step: { id, metadata }, delivery: { name: "desk", id, metadata } };
        expect(seen).toEqual([once, once]);
      }),
    ),
  { arbitrary: { runs: 10, seed: SEED } },
);
