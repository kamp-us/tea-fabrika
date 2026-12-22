import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Process, Program } from "@kalfa/program";
import { Effect, Option, Schema } from "effect";

import { job, line } from "./Confirmation.test-support.ts";
import { signals } from "./Control.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery, disk, fileOf, seed, started } from "./node.test-support.ts";
import { Computer, open } from "./node.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";

it.effect.prop(
  "F13 SQLite keeps questions and the original decision through an operator change",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const file = yield* fileOf;
      const name = Process.Name.make("t" + draw.id);
      const program = Program.make("worker").pipe(Program.inputs(Schema.Int, () => Effect.void));
      const options = {
        file,
        programs: [program],
        senders: [f.guest],
        computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
      } as const;
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const { door, sendDoor } = yield* f.bind(options.senders);
      const room = "public";
      const action = draw.order ? "stop" : "kill";
      const to = yield* Effect.scoped(
        Effect.gen(function* () {
          const r = yield* open(options);
          const { id } = started(
            yield* r
              .start({ name, room, id: delivery("start") }, { name, program })
              .pipe(Effect.provideService(Door, door)),
          );
          const to = { name, id, room, computer: f.computer };
          const accepted = yield* r
            .submit(to, delivery("work"), draw.word)
            .pipe(Effect.provideService(SendDoor, sendDoor));
          expect(accepted._tag).toBe("accepted");
          const seen = yield* Effect.repeat(
            Effect.andThen(
              Effect.yieldNow,
              r.find(room).pipe(Effect.provideService(SendDoor, sendDoor)),
            ),
            { until: (rows) => !!rows[0]?.outcome, times: 2000 },
          );
          expect(seen[0]?.outcome).toMatchObject({ _tag: "answered" });
          const ask = job(to, action, "ask", { _tag: "ask" });
          expect((yield* r.control(line(ask), "exec", ask))._tag).toBe("confirmationRequired");
          return to;
        }),
      );
      const yes = job(to, action, "answer");
      const answer = yield* Effect.scoped(
        Effect.gen(function* () {
          const r = yield* open(options);
          return yield* r.control(line(yes), "prompt", yes);
        }),
      );
      expect(answer._tag).toBe("ending");
      yield* Effect.scoped(
        Effect.gen(function* () {
          const other = yield* open({ ...options, senders: [f.host] });
          expect(yield* other.whereis(name)).toEqual(Option.none());
          expect((yield* Effect.flip(other.control(line(yes), "prompt", yes))).reason).toBe(
            "conflict",
          );
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const saved = yield* disk(file);
          expect(yield* read(saved, signals)).toHaveLength(1);
          expect(yield* read(saved, "os/endings")).toHaveLength(1);
          expect(
            (yield* read(saved, "processes/" + name)).filter((r) => r.type === "released"),
          ).toHaveLength(1);
        }),
      );
      const r = yield* open(options);
      const history = yield* r.find(room).pipe(Effect.provideService(SendDoor, sendDoor));
      expect(history).toMatchObject([
        { decision: { _tag: "accepted" }, outcome: { _tag: "answered" } },
      ]);
      expect(
        yield* r.result(history[0]!.send).pipe(Effect.provideService(SendDoor, sendDoor)),
      ).toEqual(history[0]?.outcome);
      expect(yield* r.control(line(yes), "prompt", yes)).toEqual({ ...answer, _tag: "ended" });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
