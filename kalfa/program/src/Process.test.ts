// N1 and R1 to R13: process names, pids, children and the registry. Every law runs in memory on every pull request: the memory journal, or a
// journal in memory that keeps one place per name, the memory records, `Process.layerMemory`, and Effect's TestClock. A child is fed by the
// plain service's send, with a new id each time.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Fiber, Layer, Option, Schema, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";

import { ENDS, keptRecords, layerWith, recordingFacts, runEnd } from "./Facts.test-support.ts";
import { Journal, Process, Program } from "./index.ts";
import {
  badNames,
  type Bench,
  between,
  bossSupervised,
  callRun,
  callRuns,
  calm,
  counting,
  type Cut,
  CUTS,
  End,
  goodNames,
  INIT_CALLS,
  kid,
  Lab,
  makeLab,
  nameOf,
  Nest,
  nester,
  notesOf,
  open,
  pick,
  pidOf,
  Poke,
  policyOf,
  registryOf,
  reuseName,
  runsOf,
  SECRET,
  SEED,
  type Seen,
  send,
  servicesOf,
  settle,
  Spawn,
  TICKET_NAMES,
  tracker,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import { recording } from "./Recording.test-support.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

// ---- N1: the process name

// N1. Plant: let a part be empty (`*` for its first character), and (b) is red, the empty name; drop the `^`, and (b) `a//a` is red; drop the
// `$`, and (b) a trailing `/` is red.
it.effect.prop(
  "N1 property: the process name schema takes every drawn good name, 1 to 4 parts of today's pattern joined by `/`, and the three ticket names, and refuses every drawn bad name: empty, an empty part, a leading or trailing `/`, a part that starts with `.`, `-`, `:` or `_`, a capital, a space, a non-ASCII letter, a `/` alone",
  { good: goodNames, bad: badNames },
  ({ good, bad }) =>
    Effect.sync(() => {
      const takes = Schema.is(Process.Name);

      expect(takes(good), `takes ${good}`).toBe(true);
      expect(takes(bad), `refuses ${JSON.stringify(bad)}`).toBe(false);

      for (const name of TICKET_NAMES) {
        expect(takes(name), `takes ${name}`).toBe(true);
      }
    }),
  check(300),
);

// ---- R1 to R3: a drawn run of calls against the plain model

/** How many children started, by their init's runs. */
const launchedIn = (bench: Bench) => runsOf(bench, "alpha/init") + runsOf(bench, "beta/init");

// R1. Plant: answer `started` without looking for a live name, and a start of a live name is red; key the table by the program's name, and a
// second name of one program is red; leave a terminated name held, so its next start answers `already_present`, and it is red.
it.effect.prop(
  "R1 property: the table follows the model: for every drawn run of starts, terminates and whereis calls over three names, the app and two parents, and four ids, each answer, `started`, `already_started`, `already_present`, `NotChild` or `whereis`'s pid, place and program, equals the plain model's, and the program beside each live name is the one it was started with",
  { calls: callRuns },
  ({ calls }) =>
    Effect.gen(function* () {
      const { pairs } = yield* callRun(calls);

      for (const [index, pair] of pairs.entries()) {
        expect(pair.real, `call ${index}: ${JSON.stringify(pair.call)}`).toEqual(pair.want);
      }
    }),
  check(100),
);

// R2. Plant: skip the parent check, and the NotChild line is red; check the parent by pid, and R6 is red.
it.effect.prop(
  "R2 property: `terminateChild` on a name the caller did not start, or that nothing holds, fails `NotChild` and leaves the name's live pid as it was; by its parent it succeeds, and the name has no live pid after",
  { calls: callRuns },
  ({ calls }) =>
    Effect.gen(function* () {
      const { pairs } = yield* callRun(calls);

      for (const [index, pair] of pairs.entries()) {
        if (pair.call.kind !== "terminate" || pair.repeat) {
          continue;
        }

        const own = pair.parentBefore !== undefined && pair.parentBefore === pair.call.caller;

        expect(pair.real, `call ${index}: by its parent or not`).toEqual({
          kind: "terminate",
          ok: own,
        });
        expect(pair.pidAfter, `call ${index}: the live pid after`).toEqual(
          own ? Option.none() : pair.pidBefore,
        );
      }
    }),
  check(100),
);

// R3. Plant: ignore the id, and a repeat start of a live name answers `already_started` and is red; key the answers by id alone, so two
// callers' equal ids meet, and the second caller's first start is red.
it.effect.prop(
  "R3 property: a repeat id is the first answer: with the plain service, a call with a caller and id used before answers what the first call answered and starts nothing, so the children started are exactly the model's starts; a new id on a live name gets `already_started`",
  { calls: callRuns },
  ({ calls }) =>
    Effect.gen(function* () {
      const { pairs, model, bench } = yield* callRun(calls);
      const firsts = new Map<string, Seen>();

      for (const [index, pair] of pairs.entries()) {
        if (pair.call.kind === "whereis") {
          continue;
        }

        const key = JSON.stringify([pair.call.kind, pair.call.caller, pair.call.id]);
        const first = firsts.get(key);

        if (first === undefined) {
          firsts.set(key, pair.real);
          expect(pair.real, `call ${index}: a first call answers as the model`).toEqual(pair.want);
        } else {
          expect(pair.real, `call ${index}: a repeat answers the first answer`).toEqual(first);
        }

        if (!pair.repeat && pair.call.kind === "start" && Option.isSome(pair.pidBefore)) {
          expect(pair.real, `call ${index}: a new id on a live name`).toEqual({
            kind: "start",
            answer: { _tag: "already_started", id: expect.any(String), pid: pair.pidBefore.value },
          });
        }
      }

      expect(launchedIn(bench), "the children started are the model's starts").toBe(model.launched);
    }),
  check(100),
);

// ---- R4: a restart is a new pid under the same name

// R4. Plant: reuse the first pid for every life, and the distinct line is red; leave the name `live` during the wait, and the whereis line is
// red; write the program's name as a record's process, and the records line is red.
it.effect.prop(
  "R4 property: a restart is a new pid under the same name: for a supervised child whose step dies d times, 1 to 3, under a policy that allows them, each life's pid, every life that died and the one live at the end, differs from every other, the records name the child's process name, and while a restart is owed `whereis` is none and a start answers `already_present`",
  { deaths: between(1, 3), spare: between(0, 2), drawn: goodNames },
  ({ deaths, spare, drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf(drawn);
      const program = Program.supervise(kid, { restart: policyOf(deaths + spare, "1 minute") });
      const first = yield* process.startChild(
        { name, program, args: calm(drawn, { stepDies: deaths }) },
        { id: "s" },
      );

      expect(first._tag, "the first life is ready").toBe("started");

      yield* send(name, Poke.make({ label: "seen" }));

      for (let death = 1; death <= deaths; death += 1) {
        yield* until(() => runsOf(lab.bench, `${drawn}/step`) >= death, `death ${death}`);
        yield* settle();

        expect(yield* pidOf(name), `death ${death}: whereis while a restart is owed`).toEqual(
          Option.none(),
        );
        expect(
          yield* process.startChild({ name, program, args: calm(drawn) }, { id: `owed-${death}` }),
          `death ${death}: a start while a restart is owed`,
        ).toEqual({ _tag: "already_present", id: "id" in first ? first.id : undefined });

        yield* TestClock.adjust("1 minute");
      }

      yield* untilEffect(pidOf(name), Option.isSome, "the last life is live");

      const live = yield* pidOf(name);
      const records = yield* Effect.flatMap(SupervisorMemory, (memory) => memory.records);
      const pids = [...records.map((record) => record.pid), ...Option.toArray(live)];

      expect(records.length, "one restart per death").toBe(deaths);
      expect(new Set(pids).size, "every life has its own pid").toBe(deaths + 1);
      expect(
        records.map((record) => [record.process, record.program]),
        "the records name the process and the program",
      ).toEqual(records.map(() => [drawn, "kid"]));
      expect(notesOf(lab.bench, "seen"), "the step that died ran to its end once").toEqual([1]);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(50),
);

// ---- R5 and R6: a parent's step run again

const CHILD = "kid:1";

/**
 * A supervised parent, started by the app, whose spawn step is cut where drawn (d) on its first run and runs again in a new life; then, in that
 * later life, a step that ends the child.
 */
const cutRun = (cut: Cut) => {
  const lab = makeLab();
  const wrapped = counting(cut === "afterExecute" ? CHILD : undefined);

  return Effect.gen(function* () {
    const process = yield* Process;
    const parent = nameOf("boss");

    yield* process.startChild({ name: parent, program: bossSupervised }, { id: "boss" });
    yield* send(parent, Spawn.make({ cut, child: CHILD }));
    yield* until(
      () => notesOf(lab.bench, "boss/answers").length >= (cut === "afterKept" ? 2 : 1),
      "the spawn step ended",
    );
    yield* untilEffect(pidOf(parent), Option.isSome, "the parent is live");

    const childBefore = yield* pidOf(nameOf(CHILD));
    const parentPid = yield* pidOf(parent);

    yield* send(parent, End.make({ child: CHILD }));
    yield* until(() => notesOf(lab.bench, "boss/end").length >= 1, "the end step ended");

    const records = yield* Effect.flatMap(SupervisorMemory, (memory) => memory.records);

    return {
      bench: lab.bench,
      starts: wrapped.starts.get(CHILD) ?? 0,
      childBefore,
      childAfter: yield* pidOf(nameOf(CHILD)),
      parentPid,
      records,
    };
  }).pipe(Effect.provide(servicesOf(lab, { process: wrapped.layer })));
};

/** How often the service ran the child's start, for each cut: again only when the tool kept no answer. */
const STARTS: Record<Cut, number> = { before: 1, afterExecute: 2, afterKept: 1 };

// R5. Plant: give the tool a fresh id on each run, and the cut after `execute` is red, `already_started`; drop the service's answers by id, and
// the same cut is red; never keep the tool's answer, and the cut after it was kept is red, two service starts.
it.effect.prop(
  "R5 property: a step run again after a stop gets the same answer and starts nothing new: for every cut of the parent's step, before the start, after the service answered but before the tool kept it, and after it was kept, every answer the parent read is the one `started` with the child's live pid, the child's init ran once, and the service ran the start again only when no answer was kept",
  { cut: pick(CUTS) },
  ({ cut }) =>
    Effect.gen(function* () {
      const seen = yield* cutRun(cut);
      const answers = notesOf(seen.bench, "boss/answers");

      expect(answers.length, "the parent read an answer").toBeGreaterThan(0);
      expect(
        answers.every((answer) => JSON.stringify(answer) === JSON.stringify(answers[0])),
        "every run read one answer",
      ).toBe(true);
      expect(answers[0], "the answer is the start, with the child's pid").toEqual({
        _tag: "started",
        id: expect.any(String),
        pid: Option.getOrUndefined(seen.childBefore),
      });
      expect(runsOf(seen.bench, `${CHILD}/init`), "the child started once").toBe(1);
      expect(seen.starts, "the service ran the start again only with no kept answer").toBe(
        STARTS[cut],
      );
    }),
  check(20),
);

// R6. Plant: end a parent's children when its life dies, and the outlived line is red; check `NotChild` against the parent's pid at the start,
// and the ended line is red.
it.effect.prop(
  "R6 property: a child outlives its parent's restart, and the parent's new pid may end it: for every cut, the child is live after the parent's step ran again in a new life, and a later step of the parent, under another pid than the life that died, ends it",
  { cut: pick(CUTS) },
  ({ cut }) =>
    Effect.gen(function* () {
      const seen = yield* cutRun(cut);

      expect(Option.isSome(seen.childBefore), "the child outlived the parent's restart").toBe(true);
      expect(
        seen.records.every((record) => Option.getOrUndefined(seen.parentPid) !== record.pid),
        "the parent ends it under a new pid",
      ).toBe(true);
      expect(seen.records.length, "the parent died once").toBe(1);
      expect(notesOf(seen.bench, "boss/end"), "the parent ended its child").toEqual(["ended"]);
      expect(seen.childAfter, "the child has no live pid after").toEqual(Option.none());
    }),
  check(20),
);

// ---- R7: a start answers once the child is ready

const START_KINDS = [
  "plain",
  "initHeals",
  "typed",
  "typedSupervised",
  "defect",
  "defectPast",
] as const;

// R7. Plant: answer `started` at the fork, and the typed and defect kinds are red; put the error's message in `class`, and the class lines are
// red; leave the name held after `not_started`, and the start-again line is red.
it.effect.prop(
  "R7 property: a start answers once the child is ready: a plain child, or a supervised one whose init dies 1 or 2 times first, answers `started` with the pid of its first ready life; an init that fails typed, supervised or not, answers `not_started` with `error` and the error's class; an init that dies with no policy, or past its policy, answers `not_started` with `defect` and the class; no answer holds the message; and after `not_started` the name is free and starts again",
  { kind: pick(START_KINDS), k: between(1, 2), r: between(0, 2), drawn: goodNames },
  ({ kind, k, r, drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf(drawn);
      const healing = Program.supervise(kid, { restart: policyOf(2) });
      const pastPolicy = Program.supervise(kid, { restart: policyOf(r) });
      const start = (() => {
        switch (kind) {
          case "plain":
            return process.startChild({ name, program: kid, args: calm(drawn) }, { id: "s" });
          case "initHeals":
            return process.startChild(
              { name, program: healing, args: calm(drawn, { initDies: k }) },
              { id: "s" },
            );
          case "typed":
            return process.startChild(
              { name, program: kid, args: calm(drawn, { initTyped: true }) },
              { id: "s" },
            );
          case "typedSupervised":
            return process.startChild(
              { name, program: healing, args: calm(drawn, { initTyped: true }) },
              { id: "s" },
            );
          case "defect":
            return process.startChild(
              { name, program: kid, args: calm(drawn, { initDies: 99 }) },
              { id: "s" },
            );
          case "defectPast":
            return process.startChild(
              { name, program: pastPolicy, args: calm(drawn, { initDies: 99 }) },
              { id: "s" },
            );
        }
      })();
      const answer = yield* start;
      const where = yield* pidOf(name);

      expect(JSON.stringify(answer).includes(SECRET), "no answer holds the message").toBe(false);

      switch (kind) {
        case "plain":
        case "initHeals":
          expect(answer, "started, with the live pid").toEqual({
            _tag: "started",
            id: Option.getOrThrow(yield* process.whereis(name)).id,
            pid: Option.getOrUndefined(where),
          });
          expect(runsOf(lab.bench, `${drawn}/init`), "the init ran until it worked").toBe(
            kind === "plain" ? 1 : k + 1,
          );
          return;
        case "typed":
        case "typedSupervised":
          expect(answer, "not started: the typed error's class").toEqual({
            _tag: "not_started",
            reason: { _tag: "error", class: "Boom" },
          });
          expect(runsOf(lab.bench, `${drawn}/init`), "a typed error is never restarted").toBe(1);
          break;
        case "defect":
        case "defectPast":
          expect(answer, "not started: the defect's class").toEqual({
            _tag: "not_started",
            reason: { _tag: "defect", class: "Crash" },
          });
          expect(
            runsOf(lab.bench, `${drawn}/init`),
            "the init ran once, and once per restart",
          ).toBe(kind === "defect" ? 1 : r + 1);
          break;
      }

      expect(where, "no live pid").toEqual(Option.none());
      expect(
        (yield* process.startChild({ name, program: tracker }, { id: "again" }))._tag,
        "the name starts again",
      ).toBe("started");
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(50),
);

// ---- R8: terminate stops gently, then hard

// R8. Plant: interrupt at once, and the gentle kind is red, its write lost; never interrupt, and the hard kind is red, the call never answers;
// answer before the end, and the ended line is red.
it.effect.prop(
  "R8 property: `terminateChild` stops gently, then hard: a child mid-step whose step is let go before its shutdown time finishes the step, its write kept, and ends; one whose step never ends is interrupted once its shutdown time passes on the TestClock, and not before; the call answers only once the child has ended",
  { seconds: between(1, 10), at: between(0, 9), gentle: pick([true, false]), drawn: goodNames },
  ({ seconds, at, gentle, drawn }) => {
    const lab = makeLab();
    const journal = recording();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf(drawn);
      const args = calm(drawn, { hold: gentle ? "open" : "never" });

      yield* process.startChild(
        { name, program: kid, args, shutdown: `${seconds} seconds` },
        { id: "s" },
      );
      yield* send(name, Poke.make({ label: "seen" }));
      yield* until(
        () => notesOf(lab.bench, `${drawn}/entered`).length === 1,
        "the step is mid-way",
      );

      const stopping = yield* Effect.forkChild(process.terminateChild(name, { id: "t" }));
      const wait = gentle ? Math.min(at, seconds - 1) : seconds - 1;

      yield* settle();
      yield* TestClock.adjust(`${wait} seconds`);
      yield* settle();

      expect(
        stopping.pollUnsafe(),
        "the call waits for the child, up to its shutdown time",
      ).toBeUndefined();

      if (gentle) {
        yield* open(lab.bench, drawn);
      } else {
        yield* TestClock.adjust("1 second");
      }

      yield* until(
        () => stopping.pollUnsafe() !== undefined,
        "the call answered once the child ended",
      );
      yield* Fiber.join(stopping);

      expect(yield* pidOf(name), "the child has ended when the call answers").toEqual(
        Option.none(),
      );
      expect(notesOf(lab.bench, "seen"), "the step finished only when let go").toEqual(
        gentle ? [1] : [],
      );
      expect(
        journal.places[0]?.at(-1),
        gentle
          ? "its write is kept"
          : "the cut step's write is not kept: the last Model is the log's birth",
      ).toEqual(gentle ? { count: 1 } : {});
    }).pipe(Effect.provide(servicesOf(lab, { journal: journal.layer })));
  },
  check(50),
);

// ---- R9: a kill during a restart wait

// R9. Plant: write the `restart` record before the wait, and the records line is red; leave the name `restarting` after the kill, and the
// start-again line is red; overwrite the reason on the kill, and the `lastExit` line is red, `killed`.
it.effect.prop(
  "R9 property: a kill during a restart wait ends the name: a supervised child whose step died, ended while its policy waits ten minutes and killed once its shutdown time passes, has no new pid, no `restart` record and no second life, even after the wait would have ended, `lastExit` says `ended` with the dead pid and its defect, and its name starts again",
  { seconds: between(1, 5), drawn: goodNames },
  ({ seconds, drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf(drawn);
      const program = Program.supervise(kid, { restart: policyOf(1, "10 minutes") });

      const first = yield* process.startChild(
        { name, program, args: calm(drawn, { stepDies: 1 }), shutdown: `${seconds} seconds` },
        { id: "s" },
      );
      yield* send(name, Poke.make({ label: "seen" }));
      yield* until(() => runsOf(lab.bench, `${drawn}/step`) === 1, "the step died");
      yield* settle();

      const stopping = yield* Effect.forkChild(process.terminateChild(name, { id: "t" }));

      yield* settle();
      yield* TestClock.adjust(`${seconds} seconds`);
      yield* Fiber.join(stopping);
      yield* TestClock.adjust("10 minutes");
      yield* settle();

      const records = yield* Effect.flatMap(SupervisorMemory, (memory) => memory.records);

      expect(yield* pidOf(name), "no new pid").toEqual(Option.none());
      expect(records, "no restart record").toEqual([]);
      expect(runsOf(lab.bench, `${drawn}/init`), "no second life").toBe(1);
      expect(registryOf(process)?.lastExit(name), "ended, with the dead pid's defect").toEqual({
        _tag: "ended",
        last: first._tag === "started" ? first.pid : undefined,
        reason: { _tag: "defect", class: "Crash" },
      });
      expect(
        (yield* process.startChild({ name, program: tracker }, { id: "again" }))._tag,
        "the name starts again",
      ).toBe("started");
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

// ---- R10: two processes of one program

// R10. Plant: open the journal under the program's name for a child, and the counts line is red, the states mix.
it.effect.prop(
  "R10 property: two processes of one program side by side: two drawn names of `tracker`, each poked a drawn number of times in a drawn order, on a journal that keeps one place per name, each count goes 1, 2, and on by its own, and `whereis` gives each its own pid with the program `tracker`",
  {
    first: goodNames,
    second: goodNames,
    order: Arbitrary.array(pick([0, 1] as const), { minLength: 1, maxLength: 8 }),
  },
  ({ first, second, order }) => {
    const lab = makeLab();
    const names = first === second ? [first, `${second}/2`] : [first, second];

    return Effect.gen(function* () {
      const process = yield* Process;

      for (const [index, drawn] of names.entries()) {
        yield* process.startChild({ name: nameOf(drawn), program: tracker }, { id: `s-${index}` });
      }

      for (const which of order) {
        const drawn = names[which] ?? first;

        yield* send(nameOf(drawn), Poke.make({ label: drawn }));
      }

      const counts = names.map((_, which) => order.filter((one) => one === which).length);

      yield* until(
        () => names.every((drawn, which) => notesOf(lab.bench, drawn).length === counts[which]),
        "every poke was counted",
      );

      for (const [which, drawn] of names.entries()) {
        expect(notesOf(lab.bench, drawn), `${drawn} counts by its own`).toEqual(
          Array.from({ length: counts[which] ?? 0 }, (_, index) => index + 1),
        );
      }

      const wheres = yield* Effect.forEach(names, (drawn) => process.whereis(nameOf(drawn)));
      const found = wheres.flatMap((where) => Option.toArray(where));

      expect(
        found.map((where) => where.program),
        "both are tracker",
      ).toEqual(["tracker", "tracker"]);
      expect(new Set(found.map((where) => where.pid)).size, "each has its own pid").toBe(2);
    }).pipe(Effect.provide(servicesOf(lab, { journal: Journal.layerMemory })));
  },
  check(50),
);

// ---- R11: the place comes from the layer

const places = goodNames.pipe(
  Arbitrary.map((drawn) => Process.Place.make(drawn.replaceAll("/", "."))),
);

// R11. Plant: write `memory` in place of the option, and the place line is red.
it.effect.prop(
  "R11 property: the place comes from the layer: for two drawn places, each in its own layer, `whereis` answers each layer's own place, and a layer given none says `memory`",
  { one: places, two: places },
  ({ one, two }) =>
    Effect.gen(function* () {
      const where = (place: typeof one | undefined) => {
        const lab = makeLab();

        return Effect.gen(function* () {
          const process = yield* Process;
          const name = nameOf("tracker:1");

          yield* process.startChild({ name, program: tracker }, { id: "s" });

          return Option.map(yield* process.whereis(name), (found) => found.place);
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Journal.layerMemory,
              lab.layer,
              place === undefined ? Process.layerMemory() : Process.layerMemory({ place }),
            ),
          ),
        );
      };

      expect(yield* where(one), "the first layer's place").toEqual(Option.some(one));
      expect(yield* where(two), "the second layer's place").toEqual(Option.some(two));
      expect(yield* where(undefined), "no place given").toEqual(
        Option.some(Process.Place.make("memory")),
      );
    }),
  check(50),
);

// ---- R12: a guard pipes on

/** The stand-in guard's own error. */
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {},
) {}

/** A guard that refuses every call: it pipes onto the call, so the call never runs. */
const guard = <A, E, R>(call: Effect.Effect<A, E, R>) =>
  Effect.andThen(Effect.fail(new Refused()), call);

/** A program whose step starts a kid through the guard, and notes the guard's refusal. */
const guarded = Program.make("guarded").pipe(
  Program.inputs(Poke, function* (message) {
    const call = Process.startChild({
      name: nameOf(message.label),
      program: kid,
      args: calm(message.label),
    });
    const refused = yield* guard(call).pipe(
      Effect.as("started"),
      Effect.catchTag("Refused", () => Effect.succeed("refused")),
    );

    yield* Effect.flatMap(Lab, (lab) => lab.note("guarded", refused));
  }),
);

// R12. Plant: start the child when the plain call is built rather than run, and the line of the refused call run later is red.
it.effect.prop(
  "R12 property: a guard pipes on: a stand-in guard on the plain `startChild` and on `Process.startChild` in a step refuses with its own error, the child's init never runs, `whereis` is none, and the refused call, run later with no guard, is a first start",
  { drawn: goodNames },
  ({ drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf(drawn);
      const call = process.startChild({ name, program: kid, args: calm(drawn) }, { id: "s" });

      yield* settle();

      const refused = yield* Effect.flip(guard(call));

      expect(refused._tag, "the plain call: the guard's error").toBe("Refused");
      expect(yield* pidOf(name), "the plain call started nothing").toEqual(Option.none());
      expect(runsOf(lab.bench, `${drawn}/init`), "the plain call ran no init").toBe(0);
      expect(
        (yield* call)._tag,
        "the refused call never ran: run now, its id's first answer is a start",
      ).toBe("started");

      const inStep = `${drawn}/step`;

      yield* process.startChild({ name: nameOf("guarded"), program: guarded }, { id: "g" });
      yield* send(nameOf("guarded"), Poke.make({ label: inStep }));
      yield* until(() => notesOf(lab.bench, "guarded").length === 1, "the guarded step ended");

      expect(notesOf(lab.bench, "guarded"), "the step's call: the guard's error").toEqual([
        "refused",
      ]);
      expect(yield* pidOf(nameOf(inStep)), "the step's call started nothing").toEqual(
        Option.none(),
      );
      expect(runsOf(lab.bench, `${inStep}/init`), "the step's call ran no init").toBe(0);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

// ---- R13: the journal is opened under the process name

/** A journal key with its start, which no law can know, written `#start`: a started child's key is its process name, `#` and its start. */
const started = (key: string): string => {
  const [name, start, ...rest] = key.split("#");

  return start === undefined || start.length === 0 || rest.length > 0 ? key : `${name}#start`;
};

// R13. Plant: open a child's journal under its program's name, and the names line is red; open again on each restart, and it is red too; open
// a child's journal under its process name alone, and the names line is red.
it.effect.prop(
  "R13 property: the journal is opened under the process name: a recording journal sees a started child's process name with its start, a raw run's program name alone, and one open for a supervised child across its restarts",
  { drawn: goodNames, deaths: between(1, 2) },
  ({ drawn, deaths }) => {
    const lab = makeLab();
    const journal = recording();
    const supervisedName = `${drawn}/sup`;

    return Effect.gen(function* () {
      const process = yield* Process;
      const restarting = Program.supervise(kid, { restart: policyOf(deaths) });

      yield* process.startChild({ name: nameOf(drawn), program: tracker }, { id: "a" });
      yield* Stream.make(Poke.make({ label: "raw" })).pipe(tracker(), Stream.runDrain);
      yield* process.startChild(
        {
          name: nameOf(supervisedName),
          program: restarting,
          args: calm(supervisedName, { stepDies: deaths }),
        },
        { id: "b" },
      );
      yield* send(nameOf(supervisedName), Poke.make({ label: "sup" }));

      const restarted = Effect.flatMap(SupervisorMemory, (memory) => memory.records);

      yield* untilEffect(
        restarted,
        (records) => records.length >= 1,
        "the supervised child restarted",
      );
      yield* settle();

      expect(
        journal.names.map(started),
        "after a restart: one open per process, each under its name, a started child's with its start",
      ).toEqual([`${drawn}#start`, "tracker", `${supervisedName}#start`]);

      yield* until(() => notesOf(lab.bench, "sup").length === 1, "the supervised step lived");

      expect(journal.names.map(started), "after every restart: one open per process").toEqual([
        `${drawn}#start`,
        "tracker",
        `${supervisedName}#start`,
      ]);
    }).pipe(Effect.provide(servicesOf(lab, { journal: journal.layer })));
  },
  check(30),
);

// ---- R15: ending a child that is still starting

/** How a child still in its init is ended: its init let go before the shutdown time, killed once it passes, or the layer's scope closed. */
const STARTING_ENDS = ["released", "killed", "scopeCloses"] as const;

// R15. Plant: answer a child killed before ready with an `error`, and the killed and scope lines are red; answer a terminate before the child
// ended, and the released line is red.
it.effect.prop(
  "R15 property: ending a child that is still starting: a terminate while its init runs waits; an init let go before the shutdown time boots, the start answers `started` with its pid, then the child ends and the terminate answers; an init still running when the shutdown time passes, or when the layer's scope closes, is interrupted, and the start answers `not_started` with `defect` and the class `Interrupted`; either way the name is free and starts again",
  { seconds: between(1, 10), how: pick(STARTING_ENDS), drawn: goodNames },
  ({ seconds, how, drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const name = nameOf(drawn);
      const scope = yield* Scope.make();
      const services = yield* Layer.buildWithScope(servicesOf(lab), scope);
      const run = <A, E, R extends Process | Journal | Lab | SupervisorMemory>(
        effect: Effect.Effect<A, E, R>,
      ) => Effect.provideContext(effect, services);
      const starting = yield* Effect.forkChild(
        run(
          Effect.flatMap(Process, (process) =>
            process.startChild(
              {
                name,
                program: kid,
                args: calm(drawn, { initHold: true }),
                shutdown: `${seconds} seconds`,
              },
              { id: "s" },
            ),
          ),
        ),
      );

      yield* until(() => runsOf(lab.bench, `${drawn}/init`) === 1, "the init is running");

      if (how === "scopeCloses") {
        yield* Scope.close(scope, Exit.void);

        expect(yield* Fiber.join(starting), "interrupted before ready").toEqual({
          _tag: "not_started",
          reason: { _tag: "defect", class: "Interrupted" },
        });
        return;
      }

      const stopping = yield* Effect.forkChild(
        run(Effect.flatMap(Process, (process) => process.terminateChild(name, { id: "t" }))),
      );

      yield* settle();

      expect(stopping.pollUnsafe(), "the terminate waits while the child starts").toBeUndefined();

      if (how === "released") {
        yield* open(lab.bench, `${drawn}/init`);

        const answer = yield* Fiber.join(starting);

        expect(answer._tag, "the child booted: started").toBe("started");
      } else {
        yield* TestClock.adjust(`${seconds} seconds`);

        expect(yield* Fiber.join(starting), "interrupted before ready").toEqual({
          _tag: "not_started",
          reason: { _tag: "defect", class: "Interrupted" },
        });
      }

      yield* Fiber.join(stopping);

      expect(yield* run(pidOf(name)), "the child has ended").toEqual(Option.none());
      expect(
        (yield* run(
          Effect.flatMap(Process, (process) =>
            process.startChild({ name, program: tracker }, { id: "again" }),
          ),
        ))._tag,
        "the name starts again",
      ).toBe("started");
    });
  },
  check(30),
);

// ---- R16: a reused name starts with nothing

// R16. Plant: open a child's journal under its process name alone, and the count line is red: the second process counts on from the first. The
// same law runs on the journal on the memory Ledger in `JournalLedger.processes.test.ts`.
it.effect.prop(
  "R16 property: a reused name starts with nothing: on a journal that keeps one place per key, a `tracker` started under a drawn name, poked a drawn number of times and ended, then started again under the same name and poked once, counts 1, with a new pid; a supervised child keeps one place across its restarts (R13)",
  { drawn: goodNames, pokes: between(1, 3) },
  ({ drawn, pokes }) =>
    Effect.gen(function* () {
      const seen = yield* reuseName(Journal.layerMemory, drawn, pokes);

      expect(seen.first, "the first process counts 1, 2, and on").toEqual(
        Array.from({ length: pokes }, (_, index) => index + 1),
      );
      expect(seen.again, "the second process starts with nothing: it counts 1").toEqual([1]);
      expect(seen.newPid, "a new pid").toBe(true);
    }),
  check(30),
);

// ---- R17: a reused parent name gets no kept answer

/** What the first parent did under the call id the second one repeats. */
const KEPT_CALLS = ["start", "terminate"] as const;

// R17. Plant: keep the answers across a parent name's starts, and both lines are red: the second parent gets the first one's answer.
it.effect.prop(
  "R17 property: a reused parent name gets no kept answer: a parent that started or ended its child under an id, then ended, and a new parent started under its name that calls with the same id, gets a fresh answer: `already_started` with the live child's pid for a start, and a real end for a terminate",
  { drawn: goodNames, kept: pick(KEPT_CALLS) },
  ({ drawn, kept }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const parent = nameOf(drawn);
      const child = nameOf(`${drawn}/c`);
      const life = (answer: typeof Process.StartAnswer.Type) =>
        answer._tag === "started"
          ? Effect.succeed({ name: parent, pid: answer.pid })
          : Effect.die("no parent");
      const before = yield* life(
        yield* process.startChild({ name: parent, program: tracker }, { id: "p1" }),
      );
      const started = yield* process.startChild(
        { name: child, program: tracker },
        { id: "s", caller: before },
      );

      if (kept === "terminate") {
        yield* process.terminateChild(child, { id: "t", caller: before });
      }

      yield* process.terminateChild(parent, { id: "tp" });

      const after = yield* life(
        yield* process.startChild({ name: parent, program: tracker }, { id: "p2" }),
      );

      if (kept === "start") {
        expect(
          yield* process.startChild({ name: child, program: tracker }, { id: "s", caller: after }),
          "a fresh answer: the child is live",
        ).toEqual({
          _tag: "already_started",
          id: "id" in started ? started.id : undefined,
          pid: started._tag === "started" ? started.pid : undefined,
        });
        return;
      }

      yield* process.startChild({ name: child, program: tracker }, { id: "s2", caller: after });
      yield* process.terminateChild(child, { id: "t", caller: after });

      expect(yield* pidOf(child), "a fresh answer: the child really ended").toEqual(Option.none());
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

// ---- R18: a child's init is not its parent's step

// R18. Plant: let a child keep its parent's tool uses and `Self`, and the answer line is red: the init's call works and the child starts.
it.effect.prop(
  "R18 property: a child's init is not its parent's step: a child started from a step whose init makes a drawn process call, a start, a terminate or a whereis, dies as a tool used outside a step does, and its start answers `not_started` with `defect`",
  { call: pick(INIT_CALLS) },
  ({ call }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;

      yield* process.startChild({ name: nameOf("nester"), program: nester }, { id: "n" });
      yield* send(nameOf("nester"), Nest.make({ call }));
      yield* until(
        () => notesOf(lab.bench, "nester/answers").length === 1,
        "the nester's start answered",
      );

      expect(
        notesOf(lab.bench, "nester/answers"),
        "the child did not start: its init's call died",
      ).toEqual([{ _tag: "not_started", reason: { _tag: "defect", class: "Error" } }]);
      expect(yield* pidOf(nameOf("eager/target")), "the init's call started nothing").toEqual(
        Option.none(),
      );
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(10),
);

// ---- F14: the memory layer is unchanged

/** What one end shows the app on a process layer: the start's answer, the records' tags and counts, and nothing of any pid. */
const shownOn = (
  end: (typeof ENDS)[number],
  drawn: string,
  seconds: number,
  process: Layer.Layer<Process>,
) => {
  const kept = keptRecords();

  return Effect.map(
    runEnd(end, drawn, seconds, Layer.mergeAll(Journal.layerMemory, kept.layer, process)),
    (seen) => ({
      answer: seen.answer._tag === "not_started" ? seen.answer : seen.answer._tag,
      records: kept.records.map((record) => [
        record._tag,
        "restarts" in record ? record.restarts : undefined,
      ]),
    }),
  );
};

// F14. Plant: make the memory layer's port die on `started`, and every end that gets ready is red: the start answers `not_started`. The end
// whose `started` never answers is left out: it needs a port that hangs, which the memory layer is not.
it.effect.prop(
  "F14 property: memory is unchanged: for every drawn end, `Process.layerMemory` answers the start and keeps the records exactly as the same registry does with a port that hears every fact, so the facts change nothing the app sees, and the memory layer asks for no Ledger",
  {
    end: pick(ENDS.filter((end) => end !== "startedHangs")),
    drawn: goodNames,
    seconds: between(1, 5),
  },
  ({ end, drawn, seconds }) =>
    Effect.gen(function* () {
      const memory = yield* shownOn(end, drawn, seconds, Process.layerMemory());
      const port = recordingFacts();
      const heard = yield* shownOn(end, drawn, seconds, layerWith(port.facts));

      expect(memory, `${end}: what the app sees`).toEqual(heard);
      expectTypeOf(Process.layerMemory()).toEqualTypeOf<Layer.Layer<Process>>();
      expect(port.told.length > 0, `${end}: the port heard the run`).toBe(
        end !== "initTyped" && end !== "initDies",
      );
    }),
  check(50),
);

it.effect.prop(
  "R19 exact kill interrupts a booting child even after graceful shutdown began",
  { drawn: goodNames },
  ({ drawn }) => {
    const lab = makeLab();
    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf(drawn);
      const child = { name, program: kid, args: calm(drawn, { initHold: true }) };
      const boot = yield* Effect.forkChild(process.startChild(child, { id: "first" }));
      yield* until(() => runsOf(lab.bench, drawn + "/init") === 1, "init waits");
      const held = yield* process.startChild(child, { id: "other" });
      if (held._tag !== "already_present" || !held.id)
        return expect.fail("booting child has no stable id");
      const exact = { name, id: held.id };
      const gentle = yield* Effect.forkChild(process.terminateChild(exact, { id: "stop" }));
      yield* settle();
      expect(gentle.pollUnsafe()).toBeUndefined();
      const kill = yield* Effect.forkChild(
        process.terminateChild(exact, { id: "kill", signal: "kill" }),
      );
      yield* settle();
      expect(kill.pollUnsafe()).toBeDefined();
      yield* Fiber.join(kill);
      yield* Fiber.join(gentle);
      expect((yield* Fiber.join(boot))._tag).toBe("not_started");
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(10),
);
