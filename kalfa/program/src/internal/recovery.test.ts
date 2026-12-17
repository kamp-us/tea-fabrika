import type { FencedJournal } from "@demlik/tea/persistence";
// The laws of what the engine writes around a step, each on a stand-in text journal in memory, so they run on every pull request. J7: a kept
// answer is kept once. A step's answer and its confirmation are two writes of the engine under the run, so a life cut between them leaves an
// answered step unconfirmed, and the next life runs its body again; the first answer stands, and the second run's writes are not folded on top
// of it. J9: a typed error is reported at least once, even when the life stops right after the engine confirmed its step. U14: a step whose
// answer was kept and whose confirmation was lost gets its tools' saved answers when it runs again.
import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Option, Schema } from "effect";

import { Program } from "../index.ts";
import {
  after,
  before,
  counting,
  cut,
  draws,
  kept,
  later,
  live,
  makeWorld,
  outside,
  placeIn,
  refusals,
  runsOf,
  SEED,
  shown,
  subject,
} from "../laws/support.test-support.ts";
import {
  firstOutcomes,
  gotBy,
  Job,
  jobId,
  makeDesk,
  makeFar,
  runOf,
  toolDraws,
} from "../laws/tools.test-support.ts";
import { memoryText } from "./journal.ts";

/** The part of a line of the log this law reads: whether it confirms a delivery. */
const Line = Schema.fromJsonString(
  Schema.Struct({ record: Schema.Struct({ _tag: Schema.String }) }),
);

const confirms = (text: string): boolean =>
  Option.exists(Schema.decodeUnknownOption(Line)(text), (line) => line.record._tag === "confirmed");

/** A text journal in memory that refuses, once, the append that carries the `nth` confirmation, and nothing else. */
const losing = (nth: number): FencedJournal => {
  const memory = memoryText();
  let seen = 0;
  let refused = false;

  return {
    read: (stream, after) => memory.read(stream, after),
    fenced: true,
    append: (stream, records) => memory.append(stream, records),
    appendFenced: (stream, records, expected) => {
      const counted = records.filter(confirms).length;

      if (!refused && counted > 0 && seen + counted >= nth) {
        refused = true;

        return Promise.resolve({
          _tag: "journal_io",
          operation: "append",
          message: "lost",
          uncertain: false,
        });
      }

      seen += counted;

      return memory.appendFenced(stream, records, expected);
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
      const opened = yield* placeIn(losing(first.length + 1), "journal/lost");
      const program = counting(world)();

      yield* live(program, opened, [...first, k]);

      const second = yield* live(program, opened, next);
      const want = after([...first, k, ...next]);

      expect(runsOf(world, "counting", k.id), "step k's body ran once more").toBe(2);
      expect(
        first.map((message) => runsOf(world, "counting", message.id)),
        "no earlier body ran again",
      ).toEqual(first.map(() => 1));
      expect(second.outputs.at(-1), "the second life shows what the first answer gave").toEqual(
        want,
      );
      expect(yield* kept(opened), "and the place keeps it").toEqual(want);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

/**
 * A text journal in memory that keeps the append carrying the `nth` confirmation, tells `stopped`, and holds its answer until the law lets it
 * go: the law stops the life right after the engine confirmed that step.
 */
const stopping = (nth: number, stopped: Deferred.Deferred<void>) => {
  const memory = memoryText();
  let seen = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  const journal: FencedJournal = {
    read: (stream, after) => memory.read(stream, after),
    fenced: true,
    append: (stream, records) => memory.append(stream, records),
    appendFenced: async (stream, records, expected) => {
      const written = await memory.appendFenced(stream, records, expected);
      const before = seen;

      seen += records.filter(confirms).length;

      if (before < nth && seen >= nth) {
        Deferred.doneUnsafe(stopped, Effect.void);
        await held;
      }

      return written;
    },
    close: () => memory.close(),
  };

  return { journal, released: Effect.sync(release) };
};

// J9. Plant: report a typed error only after its step, when the life reads the step's end, and (l) is red, nobody hears step k's error.
it.effect.prop(
  "J9 property: a typed error is reported at least once: when step k ends with a typed error and the life stops right after the engine confirmed it, the two lives together report step k's error at least once, the second life runs no body again, and it shows the values a plain fold gives",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const world = yield* makeWorld;
      const first = before(draw);
      const k = subject(draw, first.length, "fail");
      const next = later(draw, k.id + 1);
      // Every step of the first life is confirmed once, a typed error too, so step k's confirmation is the one after theirs.
      const stopped = stopping(first.length + 1, world.entered);
      const opened = yield* placeIn(stopped.journal, "journal/stopped");
      const program = counting(world)();

      const one = yield* cut(program, world, opened, [...first, k], undefined, stopped.released);
      const second = yield* live(program, opened, next);

      expect(
        refusals([...one.heard, ...second.heard]).includes(k.id),
        "step k's typed error was reported",
      ).toBe(true);
      expect(
        [...first, k].map((message) => runsOf(world, "counting", message.id)),
        "no body of the first life ran again",
      ).toEqual([...first, k].map(() => 1));
      expect(second.outputs, "the second life shows only its new steps").toEqual(
        shown(next, after([...first, k])),
      );
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// U14. Plant: drop a delivery's answers when its own answer folds, and (l) is red, `execute` runs twice.
it.effect.prop(
  "U14 property: a step answered but not confirmed keeps its tool answers: when step k used tools, its answer was kept and its confirmation lost, a second life on the same place runs step k's body once more, every use gets its saved answer, and every `execute` ran once",
  { draw: toolDraws },
  ({ draw }) =>
    Effect.gen(function* () {
      const desk = yield* makeDesk;
      const far = yield* makeFar;
      const first = draw.before.map((uses, id) => Job.make({ id, uses, side: false }));
      const k = Job.make({ id: first.length, uses: draw.uses, side: false });
      const next = draw.later.map((uses, index) =>
        Job.make({ id: k.id + 1 + index, uses, side: false }),
      );
      const hand = (jobs: ReadonlyArray<Job>) =>
        jobs.map((job) => Program.deliver(job, { id: jobId(job.id) }));
      // Every step of the first life is confirmed once, so step k's confirmation is the one after theirs.
      const opened = yield* placeIn(losing(first.length + 1), "journal/lost");
      const run = runOf(desk, far);

      yield* live(run, opened, hand([...first, k]));
      yield* live(run, opened, hand(next));

      expect(desk.runs.get(k.id), "step k's body ran once more").toBe(2);
      expect(gotBy(desk, k.id), "both runs got the first answers").toEqual([
        firstOutcomes(far, k),
        firstOutcomes(far, k),
      ]);
      expect(
        [...far.ran.values()].filter((runs) => runs !== 1),
        "every execute ran once",
      ).toEqual([]);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
