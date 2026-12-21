// The laws every journal passes (J1 to J6, J10, J12, U1, U2, U16, T3 and the takeover laws O1 to O4 and O10), seen through a program: a process cut off and started again on the place it
// opened runs again only the step that was cut, never a confirmed one; a defect leaves its step unconfirmed; a saved value that no longer fits is a
// defect at its first read; places do not mix; a recovered step's span says so; an init that did not end well runs again, once; a step run again
// reads its first delivery; and a tool's saved answer, a typed error among them, names its tool and parameters and is given back to a step
// run again, not done again; and T3, a timer that fell due while the process was down fires late, once (laws/timers.ts). A journal's own
// test file calls `suite` with its layer. Each law builds the
// journal fresh for each drawn run, and every stop is plain Effect: an input that ends, or `Fiber.interrupt`.
import { describe, expect, it } from "@effect/vitest";
import { Context, Effect, Exit, Fiber, Layer, Predicate } from "effect";

import { labelled } from "../internal/Labelled.test-support.ts";
import { Journal, type Opened } from "../Journal.ts";
import { deliver } from "../Step.ts";
import { deferredLaws } from "./deferred.test-support.ts";
import {
  after,
  before,
  changed,
  counting,
  cut,
  defectFor,
  defectOf,
  delivering,
  diedWith,
  draws,
  FIRST,
  fold,
  kept,
  later,
  live,
  makeWorld,
  type Move,
  opening,
  placeOf,
  refusals,
  rest,
  runsOf,
  sendings,
  SEED,
  shown,
  startings,
  starting,
  subject,
  touching,
  tracing,
  typed,
  untouched,
} from "./support.test-support.ts";
import { takeoverLaws } from "./takeover.test-support.ts";
import { timerLaws } from "./timers.test-support.ts";
import {
  answeredLines,
  countAfter,
  firstOutcomes,
  givenAt,
  gotBy,
  jobId,
  jobsOf,
  keyAt,
  toolDraws,
  toolLives,
} from "./tools.test-support.ts";

/** A kind of journal, as the laws reach it: a fresh, empty journal for each run of each law. */
export interface Subject<E = never> {
  readonly journal: () => Layer.Layer<Journal, E>;
}

/** How deep the suite goes: how many drawn runs each law checks. A slow journal may lower it. */
export interface SuiteOptions {
  readonly runs: number;
}

/** Builds the subject's journal and opens `count` places in it, in the law's scope, under the names `place-0`, `place-1` and on. */
const places = <E>(made: Subject<E>, count: number) =>
  Effect.gen(function* () {
    const journal = Context.get(yield* Layer.build(made.journal()), Journal);
    const opened: Array<Opened> = [];

    for (let index = 0; index < count; index += 1) {
      opened.push(yield* journal.open(`place-${index}`));
    }

    return opened;
  });

/** The one place a law needs. */
const place = <E>(made: Subject<E>) =>
  Effect.flatMap(places(made, 1), ([opened]) =>
    opened === undefined
      ? Effect.die(new Error("the journal opened no place"))
      : Effect.succeed(opened),
  );

/** The ids of a list of messages. */
const ids = (messages: ReadonlyArray<Move>) => messages.map((message) => message.id);

/**
 * The laws every journal passes, as one Vitest `describe` block named `name`. Each law draws its runs from a fixed seed and builds the
 * journal fresh for each.
 */
export const suite = <E>(
  name: string,
  made: Subject<E>,
  options: SuiteOptions = { runs: 100 },
): void => {
  const check = { arbitrary: { runs: options.runs, seed: SEED } };

  describe(`${name}: the laws every journal passes`, () => {
    // J1. Plant: confirm a delivery when its cell is interrupted, and (a) is red, step k never runs again; open a fresh, empty place for each
    // life, and (a) is red; fold pending messages with their work on boot, and (a) is red, step k runs twice in the second life; save the
    // message in its plain encoded form, and (f) is red, the recovered step's date fails to decode.
    it.effect.prop(
      "J1 property: only the unfinished step runs again: a process cut inside step k and started again on the same place runs step k's body exactly once more and no earlier body again; the recovered step reads the values after step k-1; the second life starts with step k's output, then one for each new step",
      { draw: draws },
      ({ draw }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* place(made);
            const world = yield* makeWorld;
            const program = counting(world)();
            const first = before(draw);
            const k = subject(draw, first.length, "wait");
            const next = later(draw, k.id + 1);

            yield* cut(program, world, opened, [...first, k]);

            const second = yield* live(program, opened, next);
            const from = after(first);
            const recovered = fold(from, k, 2);

            expect(
              ids(first).map((id) => runsOf(world, "counting", id)),
              "no body before step k runs again",
            ).toEqual(ids(first).map(() => 1));
            expect(runsOf(world, "counting", k.id), "step k's body ran once more").toBe(2);
            expect(
              world.ran[placeOf(world, "counting", k.id, 2)]?.reads,
              "the recovered step read the values after step k-1",
            ).toEqual(recovered.reads);
            expect(
              second.outputs,
              "the second life shows step k's values first, then each new step's",
            ).toEqual([recovered.after, ...shown(next, recovered.after)]);
            expect(Exit.isSuccess(second.exit), "the second life ends well").toBe(true);
          }),
        ),
      check,
    );

    // J2. Plant: leave a typed error unconfirmed (declare no failure and die for every failure), and (c) is red, the failed step runs and is
    // reported again; emit outputs at the start of every life, and (b) is red; report a typed error both in its step and after it, and (c) is
    // red, the first life hears each one twice.
    it.effect.prop(
      "J2 property: a confirmed step never runs again: a process whose every step was confirmed, one with a typed error among them, cut between steps and started again, runs no earlier body, reports each typed error once in the first life and nothing again, shows nothing before its first new step, and then shows the values a plain fold gives",
      { draw: draws },
      ({ draw }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* place(made);
            const world = yield* makeWorld;
            const program = counting(world)();
            const drawn = before(draw);
            const first = [...drawn, ...typed(draw, drawn.length)];
            const next = later(draw, first.length);

            const one = yield* cut(program, world, opened, first);
            const second = yield* live(program, opened, next);

            expect(
              ids(first).map((id) => runsOf(world, "counting", id)),
              "every body of the first life ran once",
            ).toEqual(ids(first).map(() => 1));
            expect(
              refusals(one.heard),
              "the first life reports each typed error once, in order",
            ).toEqual(ids(first.filter((message) => message.ending === "fail")));
            expect(second.heard, "the second life reports nothing").toEqual([]);
            expect(
              second.outputs,
              "it shows only its new steps, from the values the first life kept",
            ).toEqual(shown(next, after(first)));
            expect(
              yield* kept(opened),
              "the place keeps what a plain fold of every step gives",
            ).toEqual(after([...first, ...next]));
          }),
        ),
      check,
    );

    // J3. Plant: confirm a delivery whose cell died, and (d) is red, step k never runs again; report a recovered defect and go on, and (d) is
    // red.
    it.effect.prop(
      "J3 property: a defect leaves its step unconfirmed: a process that ended on a defect in step k runs step k's body again before any new step when started again; a defect on the first run only keeps the step's writes and goes on, and a defect every time ends the second life with the same defect, keeping nothing of step k",
      { draw: draws },
      ({ draw }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* place(made);
            const world = yield* makeWorld;
            const program = counting(world)();
            const first = before(draw);
            const k = subject(draw, first.length, draw.always ? "die" : "dieOnce");
            const next = later(draw, k.id + 1);

            const one = yield* live(program, opened, [...first, k]);

            expect(
              diedWith(one.exit, defectFor(k.id)),
              "the first life ended on step k's defect",
            ).toBe(true);

            const second = yield* live(program, opened, next);
            const from = after(first);

            expect(runsOf(world, "counting", k.id), "step k's body ran again").toBe(2);
            expect(
              ids(first).map((id) => runsOf(world, "counting", id)),
              "no earlier body ran again",
            ).toEqual(ids(first).map(() => 1));

            if (draw.always) {
              expect(
                diedWith(second.exit, defectFor(k.id)),
                "the second life ends with the same defect",
              ).toBe(true);
              expect(second.outputs, "and shows nothing").toEqual([]);
              expect(
                next.map((message) => runsOf(world, "counting", message.id)),
                "no new step ran",
              ).toEqual(next.map(() => 0));
              expect(yield* kept(opened), "nothing of step k is kept").toEqual(from);
            } else {
              const recovered = fold(from, k, 2).after;

              expect(
                placeOf(world, "counting", k.id, 2) <
                  placeOf(world, "counting", next[0]?.id ?? -1, 1),
                "step k ran again before the first new step",
              ).toBe(true);
              expect(second.outputs, "its writes are kept, and the process goes on").toEqual([
                recovered,
                ...shown(next, recovered),
              ]);
              expect(Exit.isSuccess(second.exit), "the second life ends well").toBe(true);
            }
          }),
        ),
      check,
    );

    // J4. Plant: decode every saved state at boot, and (g) is red, the second life fails before its first step; encode with the plain codec and
    // not the JSON one, and (e) is red, a date read in the second life is a defect; drop the JSON codec on read only, and (e) is red.
    it.effect.prop(
      "J4 property: a saved value that no longer fits is a defect at its first read: a second life whose program gives a saved state's name another schema starts, its steps before the first read of that state end well and show their outputs, a date written in the first life reads back as the same date, and the step that first reads it ends the life with a defect whose cause is the schema's issue, keeping nothing of that step",
      { draw: draws },
      ({ draw }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* place(made);
            const world = yield* makeWorld;
            const first = [...before(draw), ...typed(draw, draw.before.length)];
            const next = untouched(draw, first.length);
            const reading = touching(draw, first.length + next.length);

            const one = yield* live(counting(world)(), opened, first);

            expect(Exit.isSuccess(one.exit), "the first life ends well").toBe(true);

            const second = yield* live(changed(world)(), opened, [...next, reading]);
            const from = after(first);

            expect(second.outputs, "every step before the first read shows its output").toEqual(
              shown(next, from).map(rest),
            );
            expect(
              next.map((message) => world.ran[placeOf(world, "counting", message.id, 1)]?.reads),
              "and reads what was saved, the date included",
            ).toEqual(
              next.map(
                (message, index) => fold(after(next.slice(0, index), from), message, 1).reads,
              ),
            );
            expect(
              Predicate.isTagged(defectOf(second.exit), "SchemaError"),
              "the first read ends the life with the schema's issue as its defect",
            ).toBe(true);
            expect(yield* kept(opened), "nothing of that step is kept").toEqual(after(next, from));
          }),
        ),
      check,
    );

    // J5. Plant: key every opened place alike in one shared text journal, and (h) is red.
    it.effect.prop(
      "J5 property: places do not mix: two processes, of one program or of two, on two places of one journal, one cut inside a step and started again while the other runs beside it, each keep and show what a plain fold of their own messages gives, and the rerun runs no body of the other",
      { draw: draws, other: draws },
      ({ draw, other }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const [mine, theirs] = yield* places(made, 2);

            if (mine === undefined || theirs === undefined) {
              return yield* Effect.die(new Error("the journal opened fewer than two places"));
            }

            const world = yield* makeWorld;
            const beside = yield* makeWorld;
            const name = draw.same ? "counting" : "other";
            const first = before(draw);
            const k = subject(draw, first.length, "wait");
            const next = later(draw, k.id + 1);
            const theirMessages = [
              ...before(other, 100),
              ...later(other, 100 + other.before.length),
            ];

            const running = yield* live(counting(beside, name)(), theirs, theirMessages).pipe(
              Effect.forkScoped,
            );

            yield* cut(counting(world)(), world, mine, [...first, k]);

            const second = yield* live(counting(world)(), mine, next);
            const besideLife = yield* Fiber.join(running);
            const mineAfter = after([...first, k, ...next], FIRST, (message) =>
              message.id === k.id ? 2 : 1,
            );

            expect(second.outputs.at(-1), "the cut process shows its own values").toEqual(
              mineAfter,
            );
            expect(yield* kept(mine), "and keeps them").toEqual(mineAfter);
            expect(besideLife.outputs, "the other shows its own").toEqual(
              shown(theirMessages, FIRST),
            );
            expect(yield* kept(theirs), "and keeps its own").toEqual(after(theirMessages));
            expect(
              [...world.runs.keys()].filter(
                (key) => !key.startsWith("counting/") || Number(key.split("/")[1]) >= 100,
              ),
              "the rerun ran no body of the other",
            ).toEqual([]);
            expect(
              [...beside.runs.values()].filter((runs) => runs !== 1),
              "every body of the other ran once",
            ).toEqual([]);
          }),
        ),
      check,
    );

    // J6. Plant: set the attribute on every step, and (b) is red; never clear the booting flag after the life is ready, and (a) is red, the
    // next new step says recovered; set it when the log had records and not before the life is ready, and (b) is red.
    it.effect.prop(
      "J6 property: a recovered step's span says so: after a cut inside step k, the second life's step span for step k carries kalfa.program.recovered true, is a child of that life's run span and names the program; no other step span, in either life, carries the attribute, and after a cut between steps none does",
      { draw: draws },
      ({ draw }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* place(made);
            const world = yield* makeWorld;
            const program = counting(world)();
            const drawn = before(draw);
            const first = draw.inside ? [...drawn, subject(draw, drawn.length, "wait")] : drawn;
            const next = later(draw, first.length);
            const lifeOne = tracing();
            const lifeTwo = tracing();

            yield* cut(program, world, opened, first, lifeOne);
            yield* live(program, opened, next, lifeTwo);

            const steps = (made: ReturnType<typeof tracing>) =>
              made.spans().filter((span) => span.name === "program.step");
            const said = (span: ReturnType<ReturnType<typeof tracing>["spans"]>[number]) =>
              span.attributes.get("kalfa.program.recovered");
            const [run] = lifeTwo.spans().filter((span) => span.name === "program.run");
            const [recovered, ...others] = steps(lifeTwo);

            expect(steps(lifeOne).map(said), "no step of the first life says recovered").toEqual(
              steps(lifeOne).map(() => undefined),
            );

            if (draw.inside) {
              expect(
                recovered === undefined ? undefined : said(recovered),
                "step k's span says recovered",
              ).toBe(true);
              expect(recovered?.parent, "in the second life's run span").toBe(run?.spanId);
              expect(recovered?.attributes.get("kalfa.program.name"), "naming the program").toBe(
                "counting",
              );
              expect(others.map(said), "and no new step says it").toEqual(
                others.map(() => undefined),
              );
            } else {
              expect(steps(lifeTwo).map(said), "no step says recovered").toEqual(
                steps(lifeTwo).map(() => undefined),
              );
            }
          }),
        ),
      check,
    );

    // J10. Plant: answer a failed init with no writes, which confirms it, and (k) is red, it never runs again; confirm the init's delivery as
    // soon as it is owed, and (k) is red for a cut init; never say recovered on an init span, and (k) is red.
    it.effect.prop(
      "J10 property: an init that did not end well runs again: an init cut while it runs, or ended by a typed error or a defect, stops the first life before any step, and a second life on the same place runs it once more, with kalfa.program.recovered true on its span, before its first new step; an init that ended well never runs again, and no span of a first life says recovered; each second life shows the values a plain fold gives",
      { draw: draws, start: startings },
      ({ draw, start }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* place(made);
            const world = yield* makeWorld;
            const init = opening(draw, start);
            const program = starting(world, init)();
            const first = before(draw);
            const next = later(draw, first.length);
            const lifeOne = tracing();
            const lifeTwo = tracing();
            const well = start === "ok";

            const one =
              start === "wait"
                ? { ...(yield* cut(program, world, opened, first, lifeOne)), exit: undefined }
                : yield* live(program, opened, first, lifeOne);

            const second = yield* live(program, opened, next, lifeTwo);
            const runs = well ? 1 : 2;
            const started = fold(FIRST, init, runs).after;
            const from = well ? after(first, started) : started;
            const inits = (made: ReturnType<typeof tracing>) =>
              made.spans().filter((span) => span.name === "program.init");
            const said = (span: ReturnType<ReturnType<typeof tracing>["spans"]>[number]) =>
              span.attributes.get("kalfa.program.recovered");
            const [run] = lifeTwo.spans().filter((span) => span.name === "program.run");

            expect(
              runsOf(world, "counting", init.id),
              "the init ran once, or once more when it did not end well",
            ).toBe(runs);
            expect(
              ids(first).map((id) => runsOf(world, "counting", id)),
              "the first life's steps ran only after an init that ended well",
            ).toEqual(ids(first).map(() => (well ? 1 : 0)));
            expect(
              one.exit === undefined || Exit.isSuccess(one.exit),
              "a failed init ends the first life",
            ).toBe(start !== "failOnce" && start !== "dieOnce");
            expect(
              inits(lifeOne).map(said),
              "no init span of the first life says recovered",
            ).toEqual(inits(lifeOne).map(() => undefined));
            expect(
              inits(lifeTwo).map((span) => [said(span), span.parent]),
              "the second life's init span, when it runs again, says recovered, in that life's run span",
            ).toEqual(well ? [] : [[true, run?.spanId]]);
            expect(
              placeOf(world, "counting", init.id, runs) <
                placeOf(world, "counting", next[0]?.id ?? -1, 1),
              "the init ran before the first new step",
            ).toBe(true);
            expect(second.outputs, "the second life shows each new step's values").toEqual(
              shown(next, from),
            );
            expect(yield* kept(opened), "and keeps them").toEqual(after(next, from));
            expect(Exit.isSuccess(second.exit), "the second life ends well").toBe(true);
          }),
        ),
      check,
    );
    // J12. Plant: give a recovered step empty metadata, and (n) is red; give it a new delivery id, and (n) is red.
    it.effect.prop(
      "J12 property: a step run again reads its first delivery: after a cut inside step k, delivered with a drawn id and metadata or plain with an id made when it arrived, the second life's run of step k reads the same delivery id and metadata equal to what was handed in, its span names that id, and its output or its refusal answers that id",
      { draw: draws, sent: sendings },
      ({ draw, sent }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* place(made);
            const world = yield* makeWorld;
            const reads: Parameters<typeof delivering>[1] = [];
            const program = labelled(delivering(world, reads));
            const first = before(draw);
            const k = subject(draw, first.length, sent.refused ? "waitFail" : "wait");
            const next = later(draw, k.id + 1);
            const lifeTwo = tracing();

            yield* cut(program, world, opened, [
              ...first,
              sent.delivered ? deliver(k, { id: sent.id, metadata: sent.metadata }) : k,
            ]);

            const second = yield* live(program, opened, next, lifeTwo);
            const [once, again] = reads.filter((read) => read.id === k.id);
            const [step] = lifeTwo.spans().filter((span) => span.name === "program.step");

            expect(
              once?.delivery.id,
              "the first run reads the id handed in, or one made when it arrived",
            ).toBe(sent.delivered ? sent.id : once?.delivery.id);
            expect(again?.run, "step k ran again").toBe(2);
            expect(again?.delivery.id, "and read the same delivery id").toBe(once?.delivery.id);
            expect(again?.delivery.metadata, "and metadata equal to what was handed in").toEqual(
              sent.delivered ? sent.metadata : {},
            );
            expect(step?.attributes.get("kalfa.program.delivery"), "its span names that id").toBe(
              once?.delivery.id,
            );
            expect(second.outputs[0], "its output or its refusal answers that id").toMatchObject({
              _tag: sent.refused ? "refused" : "shown",
              answers: once?.delivery.id,
            });
          }),
        ),
      check,
    );

    /** A drawn tool run on a fresh place, as `toolLives` runs it. */
    const toolRun = (
      draw: Parameters<typeof jobsOf>[0],
      options: { readonly busyFirst: boolean },
    ) => Effect.flatMap(place(made), (opened) => toolLives(opened, draw, options));

    // U1. Plant: never call `keep`, and (t) is red, `execute` runs twice; number tea's answer ids by send order, not by use, and (w) or (c) is
    // red; take the use number when the answer comes, and (c) is red, two uses swap answers; save the plain encoded form, not the JSON one,
    // and (t) is red on `Stamp`.
    it.effect.prop(
      "U1 property: a saved answer is given back, not done again: for every drawn run of tool uses, cut after some answers once or twice, side by side or not, `execute` runs exactly once per key across all lives; every run of a step's body gets, at each use it reached, the success or typed error that use's first `execute` gave; and the place keeps the count a plain fold of those first answers gives",
      { draw: toolDraws },
      ({ draw }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const { opened, desk, far, drawn, last } = yield* toolRun(draw, { busyFirst: false });
            const jobs = [...drawn.first, drawn.k, ...drawn.next];

            expect(Exit.isSuccess(last.exit), "the last life ends well").toBe(true);
            expect(
              [...far.ran.values()].filter((runs) => runs !== 1),
              "execute ran once per key",
            ).toEqual([]);
            expect(far.conflicts, "no key was sent with two bodies").toBe(0);
            expect(
              jobs.flatMap((job) =>
                job.uses.map((_use, index) => keyAt(far, job.id, index) === undefined),
              ),
              "every use reached execute once",
            ).toEqual(jobs.flatMap((job) => job.uses.map(() => false)));

            for (const job of jobs) {
              const want = firstOutcomes(far, job);

              const runs = gotBy(desk, job.id);

              expect(
                runs,
                `job ${job.id}: each run got the first answer of each use it reached`,
              ).toEqual(
                runs.map((got) =>
                  got.map((outcome, index) => (outcome === undefined ? undefined : want[index])),
                ),
              );
              expect(
                runs.at(-1),
                `job ${job.id}: its last run got every use's first answer`,
              ).toEqual(want);
            }

            expect(desk.runs.get(drawn.k.id), "step k's body ran once per life it reached").toBe(
              drawn.j2 === undefined ? 2 : 3,
            );
            expect(
              (yield* kept(opened)).count,
              "the place keeps the count of the first answers",
            ).toBe(countAfter(far, jobs));
          }),
        ),
      check,
    );

    // U16. Plant: save `params: null`, and this is red; save another name for the tool, and this is red.
    it.effect.prop(
      "U16 property: a saved answer names its tool and holds its parameters: for every drawn run with cuts, the log holds one answer line per use, and each names the tool its use ran and holds `Schema.toCodecJson(parameters)` of what that use was given",
      { draw: toolDraws },
      ({ draw }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const { opened, drawn } = yield* toolRun(draw, { busyFirst: false });
            const jobs = [...drawn.first, drawn.k, ...drawn.next];
            const lines = yield* answeredLines(opened);

            expect(
              lines.map((line) => [line.id, line.use, line.tool, line.params]),
              "each line names its use's tool and holds the JSON form of what it was given",
            ).toEqual(
              lines.map((line) => {
                const job = jobs.find((found) => jobId(found.id) === line.id);
                const given = job === undefined ? undefined : givenAt(job, line.use - 1);

                return [line.id, line.use, given?.tool, given?.params];
              }),
            );
            expect(
              new Set(lines.map((line) => `${line.id}/${line.use}`)).size,
              "one line per use",
            ).toBe(lines.length);
            expect(lines.length, "every use answered").toBe(
              jobs.reduce((sum, job) => sum + job.uses.length, 0),
            );
          }),
        ),
      check,
    );

    // U2. Plant: save only successes, and (u) is red, the rerun runs the busy use's `execute` again.
    it.effect.prop(
      "U2 property: a typed error is saved and given back: when step k's first use failed with Busy before the cut, every later run of step k's body gets the same Busy at that use, and its `execute` ran once",
      { draw: toolDraws },
      ({ draw }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const { desk, far, drawn } = yield* toolRun(draw, { busyFirst: true });
            const key = keyAt(far, drawn.k.id, 0);
            const runs = gotBy(desk, drawn.k.id);

            expect(runs.length, "step k's body ran again").toBeGreaterThan(1);
            expect(
              runs.map((got) => got[0]),
              "every run got the same Busy",
            ).toEqual(runs.map(() => firstOutcomes(far, drawn.k)[0]));
            expect(firstOutcomes(far, drawn.k)[0]?._tag, "and it is a typed error").toBe("busy");
            expect(key === undefined ? undefined : far.ran.get(key), "its execute ran once").toBe(
              1,
            );
          }),
        ),
      check,
    );

    deferredLaws(() => place(made));
    timerLaws(() => place(made), check);
    takeoverLaws(made, options.runs);
  });
};
