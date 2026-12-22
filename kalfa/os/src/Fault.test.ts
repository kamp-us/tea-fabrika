// OF1 to OF3: trouble of the host that a program's step meets is never the program's end.
import { expect, it } from "@effect/vitest";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { facts as flowFacts, setup } from "./RoomFlow.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { failure } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

const name = Process.Name.make("relay");
const passing = (times: number) =>
  Effect.repeat(Effect.andThen(TestClock.adjust("1 second"), Effect.yieldNow), { times });

/** Waits for what other fibers do, on a slow machine too: the check that follows fails when it never comes. */
const reached = Effect.fnUntraced(function* <E, R>(is: Effect.Effect<boolean, E, R>) {
  for (let n = 0; n < 2_000 && !(yield* is); n += 1) {
    yield* TestClock.adjust("1 second");
    yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
  }
});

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
          () => Effect.andThen(reached(Effect.sync(() => sent > 0)), passing(20)),
          () => Effect.sync(() => void (sent += 1)),
        );
        expect(sent).toBe(1);
        expect(yield* f.facts).toEqual(["starting", "started", "started"]);
      }).pipe(Effect.scoped),
    depth,
  );

// OF3. Plants: take the mark off the flow's choice, or off what it records, and the room's flow is over for good.
for (const where of ["chooses the program", "records the start"] as const)
  it.effect.prop(
    `OF3 trouble of the host while a room's flow ${where} saves no end, and the start goes on once it is gone`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw);
        let down = true;
        let met = 0;
        const trouble = Effect.suspend(() => {
          met += 1;
          return Effect.die(new Error("the connection broke"));
        });
        const source: typeof f.ledger = {
          ...f.ledger,
          append: (stream, ...rest) =>
            down && where === "records the start" && stream === "os/steps"
              ? trouble
              : f.ledger.append(stream, ...rest),
          transaction: (step) =>
            // (a process's own step has both; the host's guard reads with no `Step`)
            Effect.contextWith((has: Context.Context<never>) =>
              down &&
              where === "chooses the program" &&
              Option.isSome(Context.getOption(has, Program.Step)) &&
              Context.get(has, ProcessLedger.Recipient)
                ? trouble
                : f.ledger.transaction(step),
            ),
        };
        const flow = Effect.map(flowFacts(f.ledger), (rows) =>
          rows.filter((row) => row.stream.includes("rooms/")).map((row) => row.type),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* f.memory(Effect.succeed(true), source);
            yield* (yield* host.prompt()).line(f.first, f.key);
            yield* reached(Effect.sync(() => met > 0));
            yield* passing(60);
          }),
        );
        expect(met).toBeGreaterThan(0);
        expect(yield* flow).not.toContain("ended");
        down = false;
        const recorded = read(f.ledger, "os/steps");
        expect(yield* recorded).toHaveLength(0);
        yield* Effect.scoped(
          Effect.andThen(
            f.memory(),
            Effect.andThen(reached(Effect.map(recorded, (rows) => rows.length > 0)), passing(20)),
          ),
        );
        expect(yield* recorded).toHaveLength(1);
        expect(yield* flow).not.toContain("ended");
        expect((yield* flow).at(-1)).toBe("started");
      }).pipe(Effect.scoped),
    depth,
  );
