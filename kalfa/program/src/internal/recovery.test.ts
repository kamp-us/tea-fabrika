import type { Journal as TextJournal } from "@demlik/tea/persistence";
// J7: a kept answer is kept once. A step's answer and its confirmation are two writes of the engine under the run, so a life cut between them
// leaves an answered step unconfirmed, and the next life runs its body again. The law pins what happens then: the first answer stands, and the
// second run's writes are not folded on top of it. It runs in memory on every pull request, on a stand-in text journal that refuses one append.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";
import {
  after,
  before,
  counting,
  draws,
  kept,
  later,
  live,
  makeWorld,
  outside,
  runsOf,
  SEED,
} from "../laws/support.ts";
import { fromJournal, memoryText } from "./journal.ts";

/** The part of a line of the log this law reads: whether it confirms a delivery. */
const Line = Schema.fromJsonString(Schema.Struct({ record: Schema.Struct({ _tag: Schema.String }) }));

const confirms = (text: string): boolean =>
  Option.exists(Schema.decodeUnknownOption(Line)(text), (line) => line.record._tag === "confirmed");

/** A text journal in memory that refuses, once, the append that carries the `nth` confirmation, and nothing else. */
const losing = (nth: number): TextJournal => {
  const memory = memoryText();
  let seen = 0;
  let refused = false;

  return {
    read: (stream, after) => memory.read(stream, after),
    append: (stream, records) => {
      const counted = records.filter(confirms).length;

      if (!refused && counted > 0 && seen + counted >= nth) {
        refused = true;

        return Promise.resolve({ _tag: "journal_io", operation: "append", message: "lost", uncertain: false });
      }

      seen += counted;

      return memory.append(stream, records);
    },
    close: () => memory.close(),
  };
};

// J7. Plant: admit the second life's answer under a fresh id, and (j) is red, step k's writes land twice. The engine owns the two writes, so
// this law also shows an engine bump that changes them.
it.effect.prop(
  "J7 property: a kept answer is kept once: when step k's answer was kept and its confirmation lost, a second life on the same place runs step k's body once more, folds none of that run's writes, and runs no earlier body again; the place keeps what the first answer gave",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const world = yield* makeWorld;
      const first = before(draw);
      const k = outside(draw, first.length);
      const next = later(draw, k.id + 1);
      // Every step of the first life is confirmed once, a typed error too, so step k's confirmation is the one after theirs.
      const opened = fromJournal(losing(first.length + 1), "journal/lost");
      const program = counting(world)();

      yield* live(program, opened, [...first, k]);

      const second = yield* live(program, opened, next);
      const want = after([...first, k, ...next]);

      expect(runsOf(world, "counting", k.id), "step k's body ran once more").toBe(2);
      expect(
        first.map((message) => runsOf(world, "counting", message.id)),
        "no earlier body ran again",
      ).toEqual(first.map(() => 1));
      expect(second.outputs.at(-1), "the second life shows what the first answer gave").toEqual(want);
      expect(yield* kept(opened), "and the place keeps it").toEqual(want);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
