import { it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Schema } from "effect";
import { Atom } from "effect/reactivity";
import { expect } from "vitest";
import * as Process from "../kernel.ts";
import * as Sequence from "../lib/sequence.ts";
import { active, ids, Missing, Notes, notes } from "../programs/notes.ts";
import { eventsOnDisk, life, makeDisk } from "./harness.ts";

class Boom extends Schema.TaggedError<Boom>()("Boom", {}) {}

it.effect("T1 all or nothing: a step writes two states, says an event, then fails. Nothing is visible", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(Notes, "a");
        yield* process.send("save", { text: "kept" });
        const bytes = new Map(disk.bytes);
        const exit = yield* Effect.exit(
          process.step(
            Effect.gen(function* () {
              yield* Notes.inputs.save.handler({ text: "lost" }); // writes `notes` and `notes/ids/next`, says `saved`
              expect((yield* Atom.get(notes)).length).toBe(2); // the step sees its own writes
              return yield* new Boom();
            }),
          ),
        );
        expect(Exit.isFailure(exit)).toBe(true);
        expect(process.get(notes).map((note) => note.text)).toEqual(["kept"]);
        expect(process.get(ids.state)).toBe(2);
        expect(disk.bytes).toEqual(bytes);
        expect((yield* process.send("save", { text: "next" })).events).toMatchObject([{ note: { id: 2 } }]);
      }),
    );
  }),
);

it.effect("T2 crash at every storage call: the step is whole or absent, the input is redelivered, the event is said once", () =>
  Effect.gen(function* () {
    // How many storage writes does one `save` make? Find out, then crash at each of them.
    const probe = makeDisk();
    yield* life(probe, Effect.flatMap(Process.open(Notes, "a"), (process) => process.send("save", { text: "x" }, { id: "m1" })));
    expect(probe.writes).toBe(1); // two states and one event are ONE storage call
    for (let crashAt = 1; crashAt <= probe.writes; crashAt++) {
      const disk = makeDisk();
      disk.failAt = crashAt;
      const died = yield* Effect.exit(
        life(disk, Effect.flatMap(Process.open(Notes, "a"), (process) => process.send("save", { text: "x" }, { id: "m1" }))),
      );
      expect(Exit.isFailure(died)).toBe(true);
      expect(disk.bytes.size).toBe(0); // not at all
      // Restart. The sender never got an answer, so it sends m1 again.
      yield* life(
        disk,
        Effect.gen(function* () {
          const process = yield* Process.open(Notes, "a");
          expect(process.get(notes)).toEqual([]);
          const again = yield* process.send("save", { text: "x" }, { id: "m1" });
          expect(again.duplicate).toBe(false);
          expect(process.get(notes).length).toBe(1);
          expect(eventsOnDisk(disk).length).toBe(1);
        }),
      );
    }
    // The other side of the one write: the bytes landed and the process died before it answered.
    const disk = makeDisk();
    yield* life(disk, Effect.flatMap(Process.open(Notes, "a"), (process) => process.send("save", { text: "x" }, { id: "m1" })));
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(Notes, "a");
        const again = yield* process.send("save", { text: "x" }, { id: "m1" });
        expect(again.duplicate).toBe(true); // T6 too: the first answer comes back, nothing runs
        expect(again.events).toMatchObject([{ _tag: "saved", note: { id: 1 } }]);
        expect(process.get(notes).length).toBe(1);
        expect(eventsOnDisk(disk).length).toBe(1);
      }),
    );
  }),
);

it.live("T3 interruption: before, between and after the writes, and during a host call. Never half a step", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(Notes, "a");
        const other = Sequence.make("other");
        for (const point of ["before", "between", "after", "host"] as const) {
          const reached = yield* Deferred.make<void>();
          const stop = Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never));
          const fiber = yield* Effect.forkChild(
            process.step(
              Effect.gen(function* () {
                if (point === "before") yield* stop;
                yield* ids.next;
                if (point === "between") yield* stop;
                yield* other.next;
                if (point === "host") yield* stop; // a host call that never comes back
                yield* Process.say(Missing.make({ id: 0 }));
                if (point === "after") yield* stop;
              }),
            ),
          );
          yield* Deferred.await(reached);
          yield* Fiber.interrupt(fiber);
          expect([point, process.get(ids.state), process.get(other.state), disk.bytes.size]).toEqual([point, 1, 1, 0]);
        }
        // The lock was given back each time: the next step runs.
        yield* process.send("save", { text: "ok" });
        expect(process.get(active).length).toBe(1);
      }),
    );
  }),
);

it.live("T3b an interrupt that lands during the storage write does not split the step", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(Notes, "a");
        const fiber = yield* Effect.forkChild(process.send("save", { text: "x" }));
        yield* Fiber.interrupt(fiber); // may land anywhere
        const stored = disk.bytes.size;
        expect(process.get(notes).length).toBe(stored); // memory and disk agree: both 0 or both 1
        expect(process.get(ids.state)).toBe(1 + stored);
      }),
    );
  }),
);

it.effect("T6 the same message twice under one id is applied once, also in one life", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(Notes, "a");
        const first = yield* process.send("save", { text: "x" }, { id: "m1" });
        const second = yield* process.send("save", { text: "x" }, { id: "m1" });
        expect([first.duplicate, second.duplicate]).toEqual([false, true]);
        expect(second.events).toEqual(first.events);
        expect(process.get(notes).length).toBe(1);
        // No id, no protection: that is the sender's choice.
        yield* process.send("save", { text: "x" });
        expect(process.get(notes).length).toBe(2);
      }),
    );
  }),
);
