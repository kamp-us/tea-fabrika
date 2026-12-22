// OF1 and OF2: trouble of the host that a program's step meets is never the program's end.
import { expect, it } from "@effect/vitest";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";

import { lab, read } from "./Send.test-support.ts";
import { failure } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

const name = Process.Name.make("relay");
const passing = (times: number) =>
  Effect.repeat(Effect.andThen(TestClock.adjust("1 second"), Effect.yieldNow), { times });

/** A program that passes each number on to the lab's process, in a project of its own lives. */
const relaying = Effect.fnUntraced(function* (draw: { id: number; word: number; order: boolean }) {
  const target = Process.Name.make("t" + draw.id);
  const relay = Program.make("relay").pipe(
    Program.inputs(Schema.Int, (n) => Effect.ignore(Process.send(target, n))),
  );
  const sink = Program.make("sink").pipe(Program.inputs(Schema.Json, () => Effect.void));
  const f = yield* lab(draw, [relay, sink]);
  type Door = typeof f.p.sendFrom;
  const life = <A, E, R>(
    use: (p: Effect.Success<ReturnType<typeof recovered>>) => Effect.Effect<A, E, R>,
    door: Door = f.p.sendFrom,
  ) =>
    Effect.flatMap(recovered(door), use).pipe(
      Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
      Effect.provideService(RemoteLedger, f.runner),
      Effect.scoped,
    );
  const recovered = (sendFrom: Door) =>
    ProcessLedger.recover({ programs: [relay], place: f.computer, sendFrom });
  const facts = Effect.map(read(f.ledger, ProcessLedger.streamOf(name)), (rows) =>
    rows.map((row) => row.type),
  );
  const start = (p: Effect.Success<ReturnType<typeof recovered>>) =>
    p.start({ name, program: relay, room: "public" }, { id: "relay" });
  const mail = f.runner.append("inbox/" + name, EntryId.make("m"), { type: "message", body: 1 });
  return { ...f, sink: f.start("public", "sink"), life, facts, start, mail };
});

// OF1. Plant: take the mark off the tool and off the process service, and the sender ends for good.
it.effect.prop(
  "OF1 a program that sends to a process that is down is not ended by it, however long it is down",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* relaying(draw);
      yield* f.life((p) =>
        Effect.gen(function* () {
          yield* f.start(p);
          const { pid } = yield* f.sink;
          yield* f.fact({
            _tag: "exited",
            pid,
            down: true,
            reason: { _tag: "defect", class: "Stop" },
          });
          yield* f.mail;
          yield* passing(120);
        }),
      );
      expect(yield* f.facts).toEqual(["starting", "started"]);
    }).pipe(Effect.scoped),
  depth,
);

// OF2. Plant: the same.
for (const reason of ["unavailable", "denied", "unauthenticated", "invalid"] as const)
  it.effect.prop(
    "OF2 a send the host answers with trouble saves no end, and the step goes on once it is gone, " +
      reason,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* relaying(draw);
        let sent = 0;
        yield* f.life(
          (p) =>
            Effect.gen(function* () {
              yield* f.start(p);
              yield* f.mail;
              yield* passing(20);
            }),
          () => Effect.die(failure(reason)),
        );
        expect(yield* f.facts).toEqual(["starting", "started"]);
        yield* f.life(
          () => passing(20),
          () => Effect.sync(() => void (sent += 1)),
        );
        expect(sent).toBe(1);
        expect(yield* f.facts).toEqual(["starting", "started", "started"]);
      }).pipe(Effect.scoped),
    depth,
  );
