import type { FencedJournal } from "@demlik/tea/persistence";
// The laws of what the engine writes around a step, each on a stand-in text journal in memory, so they run on every pull request. J7: a kept
// answer is kept once. A step's answer and its confirmation are two writes of the engine under the run, so a life cut between them leaves an
// answered step unconfirmed, and the next life runs its body again; the first answer stands, and the second run's writes are not folded on top
// of it. J9: a typed error is reported at least once, even when the life stops right after the engine confirmed its step. U14: a step whose
// answer was kept and whose confirmation was lost gets its tools' saved answers when it runs again.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Deferred, Effect, Exit, Option, Schema, Stream } from "effect";

import { Process, Program } from "../index.ts";
import { Ask, Add, book, desk, stopped } from "../laws/deferred.test-support.ts";
import {
  after,
  before,
  between,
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
import { labelled } from "./Labelled.test-support.ts";
import { logged } from "./machine.ts";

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

it.effect.prop(
  "N8 property: only a kept finish stops replay, retries and new mail",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      for (const stage of ["before", "between", "betweenUnfinished", "after"]) {
        for (const retryFinishes of [false, true]) {
          const record = book();
          const opened = yield* placeIn(
            stage.startsWith("between") ? losing(1) : memoryText(),
            "journal/end",
          );
          const first = desk(record, {
            after: stage === "betweenUnfinished" ? Effect.void : Process.finish,
          });
          const one = yield* live(
            first.run,
            stage === "before" ? stopped(opened, "step_ok", false) : opened,
            [Ask.make({ n })],
          );
          expect(Exit.isSuccess(one.exit), stage).toBe(stage === "after");
          expect(one.outputs).toEqual(stage === "after" ? [n] : []);
          const final = stage === "before" ? retryFinishes : stage !== "betweenUnfinished";
          const second = desk(record, { after: retryFinishes ? Process.finish : Effect.void });
          const mail = [Add.make({ n })];
          const two = yield* live(second.run, opened, mail);
          expect(Exit.isSuccess(two.exit)).toBe(true);
          expect(two.outputs, stage).toEqual(stage === "after" ? [] : final ? [n] : [n, 2 * n]);
          expect(record.quick).toHaveLength(2);
          expect(record.attempts).toHaveLength(final ? 1 : 2);
          if (final) {
            const missing = Program.make("desk").pipe(
              Program.inputs(Add, () => Effect.die("unexpected input")),
            );
            expect(Exit.isSuccess((yield* live(missing(), opened, mail)).exit)).toBe(true);
            const again = yield* live(second.run, opened, mail);
            expect(again.outputs).toEqual([]);
            expect(record.attempts).toHaveLength(1);
            expect(record.steps).toHaveLength(stage === "after" ? 1 : 2);
          }
          const fresh = yield* placeIn(memoryText(), "journal/new");
          expect((yield* live(second.run, fresh, mail)).outputs).toEqual([n]);
        }
      }
    }),
  { arbitrary: { runs: 8, seed: SEED } },
);

it.prop(
  "N9 property: saved answers and Models admit only a true finish and a checked delivery id",
  { id: Arbitrary.schema(Program.DeliveryId), n: between(1, 999) },
  ({ id, n }) => {
    const answer = (extra: object) =>
      logged.message.safeParse({
        _tag: "step_ok",
        at: n,
        cmd: { _tag: "step", message: { n }, states: {}, id, metadata: {} },
        value: { writes: { count: n }, ...extra },
      }).success;
    const model = (extra: object) =>
      logged.state.safeParse({ states: { count: n }, answers: {}, ...extra }).success;
    expect(answer({})).toBe(true);
    expect(answer({ finish: true })).toBe(true);
    expect(model({})).toBe(true);
    expect(model({ finished: id })).toBe(true);
    for (const finish of [false, 1, "true", null]) expect(answer({ finish })).toBe(false);
    for (const finished of ["", "a".repeat(256), id.slice(0, 150) + "/", n, null])
      expect(model({ finished })).toBe(false);
  },
);

it.effect.prop(
  "N8 property: a typed replay failure still shows the saved finishing answer",
  { n: between(1, 999), extra: between(1, 999) },
  ({ n, extra }) =>
    Effect.gen(function* () {
      const record = book();
      const opened = yield* placeIn(losing(1), "journal/replay");
      const id = Program.DeliveryId.make("final");
      const first = desk(record, { after: Process.finish });
      const cut = yield* live(first.run, opened, [Program.deliver(Ask.make({ n }), { id })]);
      expect(Exit.isFailure(cut.exit)).toBe(true);
      expect(cut.outputs).toEqual([]);
      const retry = desk(record, { after: Effect.fail("retry failed") });
      const two = yield* live(
        (mail: Stream.Stream<typeof Add.Type>) =>
          mail.pipe(labelled(retry.program), Stream.provideService(retry.Receiver, retry.service)),
        opened,
        [Add.make({ n: extra })],
      );
      expect(Exit.isSuccess(two.exit)).toBe(true);
      expect(two.outputs).toEqual([{ _tag: "shown", answers: id, value: n }]);
      expect(record.steps.map((step) => step.id)).toEqual([id, id]);
      expect(record.attempts).toHaveLength(1);
      expect((yield* live(retry.run, opened, [Add.make({ n: extra })])).outputs).toEqual([]);
    }),
  { arbitrary: { runs: 8, seed: SEED } },
);
