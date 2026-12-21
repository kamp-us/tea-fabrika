import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Process, Program } from "@kalfa/program";
import { Effect, Option, Schema } from "effect";

import { SendDoor } from "./index.ts";
import { delivery, fileOf, seed, started, waitFor } from "./node.test-support.ts";
import { Computer, open } from "./node.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";

it.effect.prop(
  "T11 the runner starts and sends for the complete ordered chain the project door checked",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { project, computer, host, guest, bind, neighbor, ledger } = yield* fixture(draw);
      const other = yield* neighbor;
      const senders = [host, guest] as const;
      const seen: Program.Step["Service"][] = [];
      const program = Program.make("target").pipe(
        Program.inputs(Schema.Int, function* () {
          seen.push(yield* Program.Step);
        }),
      );
      const options = {
        file: yield* fileOf,
        computer: Computer.cases.project.make({ project, place: computer }),
        programs: [program],
        senders,
      } as const;
      yield* Effect.scoped(open(options));
      yield* seed(options.file, ledger);
      const hostRunner = yield* open(options);
      const target = {
        name: Process.Name.make("worker" + draw.id),
        id: delivery("start"),
        room: "public",
      };
      const start = hostRunner.start(target, { name: target.name, program });
      const stale = yield* Effect.forEach(
        [[host, other], [host], [host, guest, other], [guest, host]],
        (chain) => bind(chain),
      );
      for (const { door } of stale)
        expect((yield* start.pipe(Effect.provideService(Door, door), Effect.flip)).reason).toBe(
          "unauthenticated",
        );
      expect(yield* hostRunner.whereis(target.name)).toEqual(Option.none());
      const { door, sendDoor } = yield* bind(senders);
      const first = started(yield* start.pipe(Effect.provideService(Door, door)));
      const to = { name: target.name, id: first.id };
      const send = hostRunner.send(to, delivery("go"), draw.word);
      for (const wrong of stale)
        expect(
          (yield* send.pipe(Effect.provideService(SendDoor, wrong.sendDoor), Effect.flip)).reason,
        ).toBe("unauthenticated");
      yield* send.pipe(Effect.provideService(SendDoor, sendDoor));
      yield* waitFor(() => seen.length === 1);
      expect(seen[0]?.metadata.identity).toEqual({ _tag: "stamped", senders });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
