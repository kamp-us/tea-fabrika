import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";
import * as Process from "../kernel.ts";
import { Notes, notes, ids } from "../programs/notes.ts";
import { eventsOnDisk, life, makeDisk } from "./harness.ts";

const script = [
  ["save", { text: "tea" }],
  ["save", { text: "milk" }],
  ["find", { text: "t" }],
  ["archive", { id: 1 }],
  ["archive", { id: 9 }],
  ["save", { text: "oats" }],
  ["find", { text: "" }],
] as const;

const send = (process: Process.Process<typeof Notes.events, typeof Notes.inputs>, index: number) => {
  const [tag, payload] = script[index]!;
  return process.send(tag, payload as never, { id: `m${index}` });
};

it.effect("Law 1: a stop at any step is the same run as no stop. The state goes through text each time", () =>
  Effect.gen(function* () {
    const straight = makeDisk();
    yield* life(
      straight,
      Effect.gen(function* () {
        const process = yield* Process.open(Notes, "a");
        for (let index = 0; index < script.length; index++) yield* send(process, index);
      }),
    );
    for (let stopAt = 0; stopAt <= script.length; stopAt++) {
      const stopped = makeDisk();
      const part = (from: number, to: number) =>
        life(
          stopped,
          Effect.gen(function* () {
            const process = yield* Process.open(Notes, "a");
            for (let index = from; index < to; index++) yield* send(process, index);
            return [process.get(notes), process.get(ids.state)] as const;
          }),
        );
      yield* part(0, stopAt);
      // Only strings cross the stop.
      for (const value of stopped.bytes.values()) expect(typeof value).toBe("string");
      const end = yield* part(stopAt, script.length);
      expect(stopped.bytes).toEqual(straight.bytes);
      expect(eventsOnDisk(stopped)).toEqual(eventsOnDisk(straight));
      expect(end[1]).toBe(4);
    }
  }),
);

it.effect("Law 2: a restart runs no step again. Work that was recorded is never repeated", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    let ran = 0;
    const counted = Process.make("notes", {
      events: Notes.events,
      inputs: { save: Process.input(Notes.inputs.save.schema, (input) => Effect.andThen(Effect.sync(() => ran++), Notes.inputs.save.handler(input))) },
    });
    yield* life(disk, Effect.flatMap(Process.open(counted, "a"), (process) => process.send("save", { text: "x" }, { id: "m0" })));
    // Three restarts, and the same message again: the handler's code does not run. There is no replay in this model:
    // the state is read back, not built again by running code.
    for (let again = 0; again < 3; again++) {
      yield* life(disk, Effect.flatMap(Process.open(counted, "a"), (process) => process.send("save", { text: "x" }, { id: "m0" })));
    }
    expect(ran).toBe(1);
    // The gap is before the record lands: see "T5 BREAKS" in watch-brief.test.ts.
  }),
);
