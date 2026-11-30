// A1 to A5 and A8 to A10, the laws of the pure core on `Slots` alone, with no host and no Ledger worth the name: the memory ledger is only A4's road for the facts. Each draws its whole
// class: every run makes a history of each kind of the plan's (c), (d) and (e), walks a model beside it, and reads what `Slots` answers through its public calls. They
// run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Ledger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Array as Arr, Effect, Equal, Hash, Match, Option, Result, Schema, Stream } from "effect";
import { EndingNumber } from "./Build.ts";
import { asBuildId, buildText, SEED } from "./BuildHost.test-support.ts";
import type { NoSuchBuild, UnknownClass } from "./Errors.ts";
import { Canceled, Ended, Seated, type Fact, fromEntry, Requested, toEntry } from "./Fact.ts";
import { Read } from "./Read.ts";
import { startedValues } from "./Settings.test-support.ts";
import {
  cancelFact,
  seatFact,
  endings,
  endingSettings,
  endFact,
  endingTexture,
  fold,
  histories,
  historyTexture,
  missed,
  observe,
  refusedCancels,
  refusedFacts,
  requestFact,
  type Row,
  valuesFor,
} from "./Slots.test-support.ts";
import { Slots } from "./Slots.ts";

/** What a state of the model must answer as: an ended build is a verdict, and A5 says which. */
const TAGS: Readonly<Record<Row["state"], ReadonlyArray<string>>> = {
  waiting: ["Waiting"],
  running: ["Running"],
  ended: ["Passed", "Failed"],
  canceled: ["Canceled"],
};

/** What a refusal names: the class it did not list, or the build it does not have. */
const refusedValue = Match.type<UnknownClass | NoSuchBuild>().pipe(
  Match.tag("UnknownClass", (error) => error.class),
  Match.tag("NoSuchBuild", (error) => error.build),
  Match.exhaustive,
);

const isRequested = Schema.is(Requested);

const isSeated = Schema.is(Seated);

const isCanceled = Schema.is(Canceled);

const isEndingFact = Schema.is(Schema.Union([Ended, Canceled]));

/** The model's seat: with a free slot, the waiting build of the highest class and the oldest of it, or none. */
const modelSeat = (rows: ReadonlyArray<Row>, slots: number): string =>
  rows.filter((row) => row.state === "running").length >= slots
    ? "none"
    : (rows.filter((row) => row.state === "waiting").toSorted((a, b) => a.rank - b.rank || a.age - b.age)[0]?.build ??
      "none");

const seatText = (slots: Slots): string =>
  Option.match(slots.seat(), { onNone: () => "none", onSome: (seated) => seated.build });

/** The number `after` names: none for 0. */
const afterOf = (n: number) => (n === 0 ? Option.none() : Option.some(EndingNumber.make(n)));

// A1. Plant: seat the lowest class first (rank the classes in the other order): (c) and (d) red; take the newest request of a class first: (c) red; ignore the slot count
// (seat while a slot is taken): (c) red; count ended builds as running: (c) and (d) red; seat nothing while a build waits behind an ended one.
it.effect.prop(
  "A1 seating: after any history the running builds number at most the slots, seat gives the highest class and the oldest request of it, and none exactly when slots are full or nothing waits",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const all = histories(drawn);
      const valuesAt = yield* valuesFor(all);

      for (const history of all) {
        expect(missed(history), `the generator reaches ${history.name}`).toBeUndefined();

        // What is wrong at one place of the history, each in words: collected, so a run makes one assertion for a history and not thousands.
        const problems: Array<string> = [];

        const check = (slots: Slots, rows: ReadonlyArray<Row>, place: string) => {
          for (const row of rows) {
            const built = Option.getOrUndefined(slots.build(asBuildId(row.build)));

            if (built === undefined || !TAGS[row.state].includes(built._tag)) {
              problems.push(`${place}: a ${row.state} build is answered as ${built?._tag ?? "unknown"}`);
            }
          }

          const running = rows.filter((row) => row.state === "running");
          const waiting = rows.filter((row) => row.state === "waiting");
          const answer = slots.seat();

          if (running.length > history.raw.slots) {
            problems.push(`${place}: ${running.length} running for ${history.raw.slots} slots`);
          }

          if (running.length >= history.raw.slots || waiting.length === 0) {
            if (Option.isSome(answer)) {
              problems.push(`${place}: a seat while slots are full or nothing waits`);
            }

            return;
          }

          const seated = Option.getOrUndefined(answer);
          const chosen = waiting.find((row) => row.build === seated?.build);

          if (seated?._tag !== "Seated" || chosen === undefined) {
            problems.push(`${place}: a free slot and a waiting build give no seat of a waiting build`);

            return;
          }

          if (waiting.some((row) => row.rank < chosen.rank)) {
            problems.push(`${place}: a waiting build of a higher class is passed over`);
          }

          if (waiting.some((row) => row.rank === chosen.rank && row.age < chosen.age)) {
            problems.push(`${place}: an older request of the same class is passed over`);
          }
        };

        let slots = Slots.empty(valuesAt(history));
        check(slots, [], "at the start");

        for (const [index, step] of history.steps.entries()) {
          const applied = slots.apply(step.fact);

          expect(Result.isSuccess(applied), `${history.name}: fact ${index} is taken`).toBe(true);
          slots = Result.isSuccess(applied) ? applied.success.slots : slots;
          check(slots, step.after, `after fact ${index}`);
        }

        expect(problems, `${history.name}: seating`).toEqual([]);
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// A2. Plant: take a class that is not listed (leave out the class check): (e) red; let a seat of a running build pass as a no-op: (e) red; let an ending of a waiting build pass: (e) red;
// answer a refusal with the new value changed anyway.
it.effect.prop(
  "A2 refusals: each fact of the refused kinds answers its error and leaves the value as it was, and every fact of a history answers success",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const all = histories(drawn);
      const valuesAt = yield* valuesFor(all);
      let refusals = 0;

      for (const history of all) {
        let slots = Slots.empty(valuesAt(history));

        for (const [index, step] of history.steps.entries()) {
          const applied = slots.apply(step.fact);

          expect(Result.isSuccess(applied), `${history.name}: fact ${index} answers success`).toBe(true);
          slots = Result.isSuccess(applied) ? applied.success.slots : slots;
        }

        for (const refused of history.name === "a build in each state" ? refusedFacts(history, drawn) : []) {
          refusals += 1;

          const stranger = [buildText(`${drawn.pool.slice(10, 30)}.stranger`)];
          const before = observe(slots, history.rows, stranger);
          const answer = slots.apply(refused.fact);

          expect(Result.isFailure(answer), `${refused.label} is refused`).toBe(true);
          expect(
            Result.isFailure(answer) ? answer.failure._tag : undefined,
            `${refused.label} answers ${refused.error}`,
          ).toBe(refused.error);
          expect(
            Result.isFailure(answer) ? refusedValue(answer.failure) : undefined,
            `${refused.label} names the ${refused.field} it refused`,
          ).toBe(refused.value);
          expect(observe(slots, history.rows, stranger), `${refused.label} leaves the value as it was`).toEqual(before);
        }
      }

      expect(refusals, "the generator reaches the six refused facts and the unlisted class, in every run").toBe(7);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// A3. Plant: answer a `Start` for a request; answer no `Start` for a seat; start the jobs that count only; reuse the old value's array and push into it, so the value apply was
// called on changes; answer a `Start` for an ending.
it.effect.prop(
  "A3 work: apply of a seat answers exactly one Start of its build, its commit and its job names, every other fact answers no work, and apply never changes the value it was called on",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const all = histories(drawn);
      const valuesAt = yield* valuesFor(all);

      for (const history of all) {
        let slots = Slots.empty(valuesAt(history));

        for (const [index, step] of history.steps.entries()) {
          const strangers = isRequested(step.fact) ? [buildText(step.fact.request)] : [];
          const before = observe(slots, step.before, strangers);
          const applied = slots.apply(step.fact);

          expect(
            observe(slots, step.before, strangers),
            `${history.name}: apply of fact ${index} leaves the value it was called on as it was`,
          ).toEqual(before);
          expect(Result.isSuccess(applied), `${history.name}: fact ${index} answers success`).toBe(true);

          if (!Result.isSuccess(applied)) {
            return;
          }

          const fact = step.fact;

          // The work a seat asks for, as tuples: the kind, the build, the commit and each job's name, in the request's order.
          const wanted = isSeated(fact)
            ? step.before
                .filter((row) => row.build === fact.build)
                .map((row) => ["Start", row.build, row.commit, row.jobs.map((job) => job.name)])
            : [];

          expect(
            applied.success.work.map((work) => [work._tag, work.build, work.commit, [...work.jobs]]),
            `${history.name}: the work of fact ${index} (${fact._tag})`,
          ).toEqual(wanted);
          slots = applied.success.slots;
        }
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

/** The facts of a history as the Ledger gives them back: written as entries into a memory ledger, read again, and decoded. */
const replayed = (facts: ReadonlyArray<Fact>) =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;

    for (const fact of facts) {
      const { id, entry } = toEntry(fact);

      yield* ledger.append("ci/replay", id, entry);
    }

    const entries = yield* Stream.runCollect(ledger.read("ci/replay", Schema.decodeUnknownSync(Revision)(0)));

    return [...entries].map((entry) => fromEntry(entry));
  }).pipe(Effect.provide(MemoryLedger.layer()), Effect.orDie);

// A4. Plant: keep the builds in a set that has no order (the waiting builds come out in another order, A1 sees it too); give the value a counter that each fold bumps, so two folds
// differ; encode `jobs` without `counts`, so a fact read back is no fact: (c) red; make every two values Equal, which the one fact left out catches.
it.effect.prop(
  "A4 replay: folding the same facts twice gives Equal values, and so does folding them after toEntry, the memory ledger and fromEntry, and a value that lacks a fact is not Equal",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const all = histories(drawn);
      const valuesAt = yield* valuesFor(all);

      for (const history of all) {
        const start = Slots.empty(valuesAt(history));
        const facts = history.steps.map((step) => step.fact);
        const once = fold(start, facts);
        const twice = fold(start, facts);
        const read = yield* replayed(facts);

        const back = fold(
          start,
          read.flatMap((each) => (Result.isSuccess(each) ? [each.success] : [])),
        );

        expect(read.every(Result.isSuccess), `${history.name}: every fact is read back`).toBe(true);
        expect(
          history.name !== "endings out of order" || facts.some(isCanceled),
          `${history.name}: the replayed facts hold a cancel`,
        ).toBe(true);
        expect(
          Result.isSuccess(once) && Result.isSuccess(twice) && Result.isSuccess(back),
          `${history.name}: the folds take the facts`,
        ).toBe(true);

        if (Result.isSuccess(once) && Result.isSuccess(twice) && Result.isSuccess(back)) {
          expect(Equal.equals(once.success, twice.success), `${history.name}: folds of the same facts are Equal`).toBe(
            true,
          );
          expect(Hash.hash(once.success), `${history.name}: and have one hash`).toBe(Hash.hash(twice.success));
          expect(
            Equal.equals(once.success, back.success),
            `${history.name}: a fold of the facts read back is Equal to the direct fold`,
          ).toBe(true);

          const last = history.steps.at(-1);

          if (last?.changed === true) {
            const short = fold(start, facts.slice(0, -1));

            expect(
              Result.isSuccess(short) && Equal.equals(once.success, short.success),
              `${history.name}: a value that lacks the last fact is not Equal`,
            ).toBe(false);
          }
        }
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// A5. Plant: treat a missing job as passed: (h) red; count every job: (f) red; pass when any counting job passed: (g) red; let a job that does not count decide (fail the build when
// it failed): (f) red; answer the report of another build; answer Passed for a build that was never seated.
it.effect.prop(
  "A5 verdict: Read.build of an ended build answers Passed exactly when every counting job passed, a missing counting job fails, a job that does not count changes nothing, and an unknown build answers NoSuchBuild",
  { drawn: endingTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const raw = endingSettings(drawn);
      const values = yield* startedValues(raw);
      const klass = raw.classes[0] ?? "";
      const own = `${drawn.pool}.own`;
      const other = `${drawn.pool}.other`;

      for (const ending of endings(drawn)) {
        const facts = [
          requestFact(other, "b".repeat(40), klass, raw.jobs),
          requestFact(own, drawn.commit, klass, raw.jobs),
          seatFact(buildText(own)),
          endFact(buildText(own), ending.report),
        ];

        // The value after each fact, oldest first.
        const states: Array<Slots> = [];

        for (const fact of facts) {
          const applied = (states.at(-1) ?? Slots.empty(values)).apply(fact);

          if (Result.isSuccess(applied)) {
            states.push(applied.success.slots);
          }
        }

        expect(states.length, `${ending.label}: every fact is taken`).toBe(4);

        const answer = (index: number, id: string) => Read.build(asBuildId(id)).answer(Arr.getUnsafe(states, index));

        const now = answer(3, buildText(own));
        const waiting = answer(1, buildText(own));
        const running = answer(2, buildText(own));
        const untouched = answer(3, buildText(other));
        const unknown = answer(3, buildText(`${drawn.pool}.nobody`));

        expect(Result.isSuccess(now) ? now.success._tag : "refused", `${ending.label}`).toBe(ending.verdict);
        expect(
          Result.isSuccess(now) && "jobs" in now.success ? now.success.jobs : undefined,
          `${ending.label}: the report is kept whole`,
        ).toEqual(ending.report);
        expect(
          Result.isSuccess(now) ? [now.success.commit, now.success.class] : [],
          `${ending.label}: the commit and the class`,
        ).toEqual([drawn.commit, klass]);
        expect(
          Result.isSuccess(waiting) ? waiting.success._tag : "refused",
          `${ending.label}: a build asked for waits`,
        ).toBe("Waiting");
        expect(
          Result.isSuccess(running) ? running.success._tag : "refused",
          `${ending.label}: a build seated runs`,
        ).toBe("Running");
        expect(
          Result.isSuccess(untouched) ? untouched.success._tag : "refused",
          `${ending.label}: another build is not touched by the ending`,
        ).toBe("Waiting");
        expect(Result.isFailure(unknown) ? unknown.failure._tag : "answered", `${ending.label}: an unknown build`).toBe(
          "NoSuchBuild",
        );
        expect(
          Result.isFailure(unknown) ? unknown.failure.build : undefined,
          `${ending.label}: names the build it was asked for`,
        ).toBe(buildText(`${drawn.pool}.nobody`));
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// A8. Plant: number the endings in request order, from `builds`: (ab) red; leave canceled builds out of the endings: (ab) red; give the n-th again for
// `after` n: (ad) red.
it.effect.prop(
  "A8 numbered endings: after any history and after every fact, endings(after) gives the endings kept after the one numbered after, numbered on from it with no gap, in the order their facts were applied, for after none, each number reached, the last and one past it; an item of one number is Equal after every later fact; and the count is the number of ended and canceled builds",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const all = histories(drawn);
      const valuesAt = yield* valuesFor(all);
      let most = 0;

      for (const history of all) {
        expect(missed(history), `the generator reaches ${history.name}`).toBeUndefined();

        const problems: Array<string> = [];
        const kept: Array<string> = [];
        const first = new Map<number, unknown>();
        let slots = Slots.empty(valuesAt(history));

        const check = (rows: ReadonlyArray<Row>, place: string) => {
          const count = rows.filter((row) => row.state === "ended" || row.state === "canceled").length;

          if (kept.length !== count) {
            problems.push(`${place}: ${kept.length} endings kept for ${count} ended or canceled builds`);
          }

          // (ad): none, each number reached, the last, and one past the last.
          for (let after = 0; after <= kept.length + 1; after += 1) {
            const items = slots.endings(afterOf(after));
            const numbers = items.map((item) => item.number);
            const builds = items.map((item) => item.ending.build);
            const wanted = kept.slice(after);

            if (JSON.stringify(numbers) !== JSON.stringify(wanted.map((_, index) => after + index + 1))) {
              problems.push(`${place}: after ${after} numbers ${numbers.join(",")}`);
            }

            if (JSON.stringify(builds) !== JSON.stringify(wanted)) {
              problems.push(`${place}: after ${after} the builds are not those kept, in order`);
            }

            for (const item of items) {
              const now = Option.getOrUndefined(slots.build(item.ending.build));

              if (now === undefined || !Equal.equals(now, item.ending)) {
                problems.push(`${place}: ending ${item.number} is not where its build stands`);
              }
            }
          }

          for (const item of slots.endings(Option.none())) {
            const seen = first.get(item.number);

            if (seen === undefined) {
              first.set(item.number, item);
            } else if (!Equal.equals(seen, item)) {
              problems.push(`${place}: ending ${item.number} changed`);
            }
          }
        };

        check([], "at the start");

        for (const [index, step] of history.steps.entries()) {
          const applied = slots.apply(step.fact);

          expect(Result.isSuccess(applied), `${history.name}: fact ${index} is taken`).toBe(true);
          slots = Result.isSuccess(applied) ? applied.success.slots : slots;

          if (isEndingFact(step.fact)) {
            kept.push(step.fact.build);
          }

          check(step.after, `after fact ${index}`);
        }

        most = Math.max(most, kept.length);
        expect(problems, `${history.name}: numbered endings`).toEqual([]);
      }

      expect(most, "a history reaches four endings or more").toBeGreaterThanOrEqual(4);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// A9. Plant: answer a canceled build as Failed: (ac) red; keep its slot taken: (ac) red; let a cancel of a waiting build pass: (ac) red.
it.effect.prop(
  "A9 canceled: apply of a cancel of a running build answers Canceled with its canceler, frees its slot so seat gives the next waiting build, and asks no work; a cancel of a waiting, ended, canceled or unknown build is NoSuchBuild and leaves the value as it was; Read.build of a canceled build is Canceled, never Passed or Failed",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const all = histories(drawn);
      const valuesAt = yield* valuesFor(all);
      let canceled = 0;
      let refusals = 0;

      for (const history of all) {
        const problems: Array<string> = [];
        let slots = Slots.empty(valuesAt(history));

        // Each cancel of a running build: one of the history's own, and one of each build running at its end.
        const cancelOf = (before: Slots, build: string, after: ReadonlyArray<Row>, place: string) => {
          const applied = before.apply(cancelFact(build));
          canceled += 1;

          if (Result.isFailure(applied)) {
            problems.push(`${place}: a cancel of a running build is refused`);

            return before;
          }

          const answer = Read.build(asBuildId(build)).answer(applied.success.slots);
          const now = Result.isSuccess(answer) ? answer.success : undefined;

          if (now?._tag !== "Canceled" || now.canceler !== "person") {
            problems.push(`${place}: a canceled build answers ${now?._tag ?? "nothing"}`);
          }

          if (applied.success.work.length > 0) {
            problems.push(`${place}: a cancel asks for work`);
          }

          if (seatText(applied.success.slots) !== modelSeat(after, history.raw.slots)) {
            problems.push(`${place}: seat after a cancel is not the next waiting build`);
          }

          return applied.success.slots;
        };

        for (const [index, step] of history.steps.entries()) {
          const fact = step.fact;

          if (isCanceled(fact)) {
            slots = cancelOf(slots, fact.build, step.after, `${history.name} fact ${index}`);
          } else {
            const applied = slots.apply(fact);
            slots = Result.isSuccess(applied) ? applied.success.slots : slots;
          }
        }

        for (const row of history.rows.filter((each) => each.state === "running")) {
          cancelOf(
            slots,
            row.build,
            history.rows.map((each) => (each === row ? { ...each, state: "canceled" as const } : each)),
            `${history.name} at the end`,
          );
        }

        for (const refused of history.name === "a build in each state" ? refusedCancels(history, drawn) : []) {
          refusals += 1;

          const before = observe(slots, history.rows, [refused.value]);
          const answer = slots.apply(refused.fact);

          if (
            Result.isSuccess(answer) ||
            answer.failure._tag !== "NoSuchBuild" ||
            answer.failure.build !== refused.value
          ) {
            problems.push(`${refused.label}: not NoSuchBuild of its build`);
          }

          if (JSON.stringify(observe(slots, history.rows, [refused.value])) !== JSON.stringify(before)) {
            problems.push(`${refused.label}: the value changed`);
          }
        }

        expect(problems, `${history.name}: cancels`).toEqual([]);
      }

      expect(refusals, "the generator reaches the four refused cancels in every run").toBe(4);
      expect(canceled, "and cancels of running builds").toBeGreaterThan(0);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// A10. Plant: answer Slots.empty of the fold's settings: (c) red.
it.effect.prop(
  "A10 Read.slots: its answer is the fold it is given, Equal to it, and it never fails",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const all = histories(drawn);
      const valuesAt = yield* valuesFor(all);

      for (const history of all) {
        let slots = Slots.empty(valuesAt(history));
        const problems: Array<string> = [];

        for (const [index, step] of [{ fact: undefined }, ...history.steps].entries()) {
          if (step.fact !== undefined) {
            const applied = slots.apply(step.fact);
            slots = Result.isSuccess(applied) ? applied.success.slots : slots;
          }

          const answer = Read.slots.answer(slots);

          if (Result.isFailure(answer) || !Equal.equals(answer.success, slots)) {
            problems.push(`${history.name} at ${index}: Read.slots is not the fold`);
          }
        }

        expect(problems, history.name).toEqual([]);
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
