// A5 and A8 to A10, the laws of what the pure core answers on `Slots` alone, with no host and no Ledger: a verdict, the numbered endings, a cancel and Read.slots. Each
// draws its whole class: every run makes a history of each kind of the plan's (c), (d) and (e), or an ending of each kind, walks a model beside it, and reads what `Slots`
// answers through its public calls. A1 to A4: `Slots.test.ts`. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Array as Arr, Effect, Equal, Option, Result, Schema } from "effect";

import { EndingNumber } from "./Build.ts";
import { asBuildId, buildText } from "./BuildHost.test-support.ts";
import { Canceled, Ended } from "./Fact.ts";
import { Read } from "./Read.ts";
import { startedValues } from "./Settings.test-support.ts";
import {
  cancelFact,
  seatFact,
  endings,
  endingSettings,
  endFact,
  endingTexture,
  histories,
  historyTexture,
  isCanceled,
  missed,
  observe,
  refusedCancels,
  requestFact,
  type Row,
  valuesFor,
} from "./Slots.test-support.ts";
import { Slots } from "./Slots.ts";

const isEndingFact = Schema.is(Schema.Union([Ended, Canceled]));

/** The model's seat: with a free slot, the waiting build of the highest class and the oldest of it, or none. */
const modelSeat = (rows: ReadonlyArray<Row>, slots: number): string =>
  rows.filter((row) => row.state === "running").length >= slots
    ? "none"
    : (rows
        .filter((row) => row.state === "waiting")
        .toSorted((a, b) => a.rank - b.rank || a.age - b.age)[0]?.build ?? "none");

const seatText = (slots: Slots): string =>
  Option.match(slots.seat(), { onNone: () => "none", onSome: (seated) => seated.build });

/** The number `after` names: none for 0. */
const afterOf = (n: number) => (n === 0 ? Option.none() : Option.some(EndingNumber.make(n)));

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

        const answer = (index: number, id: string) =>
          Read.build(asBuildId(id)).answer(Arr.getUnsafe(states, index));

        const now = answer(3, buildText(own));
        const waiting = answer(1, buildText(own));
        const running = answer(2, buildText(own));
        const untouched = answer(3, buildText(other));
        const unknown = answer(3, buildText(`${drawn.pool}.nobody`));

        expect(Result.isSuccess(now) ? now.success._tag : "refused", `${ending.label}`).toBe(
          ending.verdict,
        );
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
        expect(
          Result.isFailure(unknown) ? unknown.failure._tag : "answered",
          `${ending.label}: an unknown build`,
        ).toBe("NoSuchBuild");
        expect(
          Result.isFailure(unknown) ? unknown.failure.build : undefined,
          `${ending.label}: names the build it was asked for`,
        ).toBe(buildText(`${drawn.pool}.nobody`));
      }
    }),
  { arbitrary: { runs: 200 } },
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
          const count = rows.filter(
            (row) => row.state === "ended" || row.state === "canceled",
          ).length;

          if (kept.length !== count) {
            problems.push(
              `${place}: ${kept.length} endings kept for ${count} ended or canceled builds`,
            );
          }

          // (ad): none, each number reached, the last, and one past the last.
          for (let after = 0; after <= kept.length + 1; after += 1) {
            const items = slots.endings(afterOf(after));
            const numbers = items.map((item) => item.number);
            const builds = items.map((item) => item.ending.build);
            const wanted = kept.slice(after);

            if (
              JSON.stringify(numbers) !==
              JSON.stringify(wanted.map((_, index) => after + index + 1))
            ) {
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
  { arbitrary: { runs: 200 } },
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
        const cancelOf = (
          before: Slots,
          build: string,
          after: ReadonlyArray<Row>,
          place: string,
        ) => {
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
            history.rows.map((each) =>
              each === row ? { ...each, state: "canceled" as const } : each,
            ),
            `${history.name} at the end`,
          );
        }

        for (const refused of history.name === "a build in each state"
          ? refusedCancels(history, drawn)
          : []) {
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

          if (
            JSON.stringify(observe(slots, history.rows, [refused.value])) !== JSON.stringify(before)
          ) {
            problems.push(`${refused.label}: the value changed`);
          }
        }

        expect(problems, `${history.name}: cancels`).toEqual([]);
      }

      expect(refusals, "the generator reaches the four refused cancels in every run").toBe(4);
      expect(canceled, "and cancels of running builds").toBeGreaterThan(0);
    }),
  { arbitrary: { runs: 200 } },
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
  { arbitrary: { runs: 100 } },
);
