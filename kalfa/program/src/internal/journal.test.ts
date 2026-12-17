import type { FencedJournal } from "@demlik/tea/persistence";
// J11: the log's check on what it reads back. A text journal is outside the package, so a record of a process's log can come back in a shape the
// machine never wrote: another writer at the same key, or a damaged line. The law pins what a life does then: it ends with a defect before any
// step runs. It runs in memory on every pull request, on a stand-in text journal that spoils one record as it reads it.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";

import {
  before,
  counting,
  draws,
  later,
  live,
  makeWorld,
  pick,
  placeIn,
  runsOf,
  SEED,
  subject,
} from "../laws/support.test-support.ts";
import { memoryText } from "./journal.ts";

/**
 * The record the law spoils, by what the log reads it as, and how: the Model at birth becomes a number; the first message the machine took
 * loses its message; the first piece of work loses its message.
 */
const spoils = {
  state: { from: '"state":{', to: '"state":42,"was":{' },
  message: { from: '"msg":{"_tag":"input","message":', to: '"msg":{"_tag":"input","said":' },
  command: { from: '"effect":{"message":', to: '"effect":{"said":' },
} as const;

type Spoiled = keyof typeof spoils;

/** A text journal in memory that spoils, as it reads it back, the first record that matches `spoiled`. Appends go through untouched. */
const spoiling = (memory: FencedJournal, spoiled: Spoiled): FencedJournal => {
  const { from, to } = spoils[spoiled];

  return {
    read: async (stream, after) => {
      const read = await memory.read(stream, after);

      if (read._tag !== "read") {
        return read;
      }

      const at = read.entries.findIndex((entry) => entry.record.includes(from));

      return {
        ...read,
        entries: read.entries.map((entry, index) =>
          index === at ? { ...entry, record: entry.record.replace(from, to) } : entry,
        ),
      };
    },
    fenced: true,
    append: (stream, records) => memory.append(stream, records),
    appendFenced: (stream, records, expected) => memory.appendFenced(stream, records, expected),
    close: () => memory.close(),
  };
};

// J11. Plant: let the log's reader take any record, and (m) is red, the second life reads the spoiled record and goes on.
it.effect.prop(
  "J11 property: a record that does not fit is a defect at start: when the log hands back a Model, a message or a piece of work in a shape the machine never wrote, the next life ends with a defect, runs no step and shows nothing",
  { draw: draws, spoiled: pick(["state", "message", "command"] as const) },
  ({ draw, spoiled }) =>
    Effect.gen(function* () {
      const world = yield* makeWorld;
      const memory = memoryText();
      const first = [...before(draw), subject(draw, draw.before.length, "ok")];
      const next = later(draw, first.length);
      const program = counting(world)();

      const one = yield* live(program, yield* placeIn(memory, "journal/spoiled"), first);

      expect(Exit.isSuccess(one.exit), "the first life ends well").toBe(true);

      const second = yield* live(
        program,
        yield* placeIn(spoiling(memory, spoiled), "journal/spoiled"),
        next,
      );

      expect(
        Exit.isFailure(second.exit) && Cause.hasDies(second.exit.cause),
        "the second life ends with a defect",
      ).toBe(true);
      expect(
        next.map((message) => runsOf(world, "counting", message.id)),
        "no step of the second life ran",
      ).toEqual(next.map(() => 0));
      expect(second.outputs, "and it shows nothing").toEqual([]);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);
