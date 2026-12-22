// A1 to A4, the laws of the pure core on `Slots` alone, with no host and no Ledger worth the name: the memory ledger is only A4's road for the facts. Each draws its whole
// class: every run makes a history of each kind of the plan's (c), (d) and (e), walks a model beside it, and reads what `Slots` answers through its public calls. A5 and
// A8 to A10, the answers `Slots` gives: `Slots.answers.test.ts`. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Ledger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Arbitrary, Effect, Equal, Hash, Match, Option, Result, Schema, Stream } from "effect";

import { asBuildId, between, buildText } from "./BuildHost.test-support.ts";
import type { NoSuchBuild, UnknownClass } from "./Errors.ts";
import { Seated, type Fact, fromEntry, Requested, toEntry } from "./Fact.ts";
import {
  fold,
  histories,
  historyTexture,
  isCanceled,
  missed,
  observe,
  refusedFacts,
  requestFact,
  type Row,
  seatFact,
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
              problems.push(
                `${place}: a ${row.state} build is answered as ${built?._tag ?? "unknown"}`,
              );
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
            problems.push(
              `${place}: a free slot and a waiting build give no seat of a waiting build`,
            );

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
  { arbitrary: { runs: 200 } },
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

          expect(Result.isSuccess(applied), `${history.name}: fact ${index} answers success`).toBe(
            true,
          );
          slots = Result.isSuccess(applied) ? applied.success.slots : slots;
        }

        for (const refused of history.name === "a build in each state"
          ? refusedFacts(history, drawn)
          : []) {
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
          expect(
            observe(slots, history.rows, stranger),
            `${refused.label} leaves the value as it was`,
          ).toEqual(before);
        }
      }

      expect(
        refusals,
        "the generator reaches the six refused facts and the unlisted class, in every run",
      ).toBe(7);
    }),
  { arbitrary: { runs: 200 } },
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
          expect(Result.isSuccess(applied), `${history.name}: fact ${index} answers success`).toBe(
            true,
          );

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
            applied.success.work.map((work) => [
              work._tag,
              work.build,
              work.commit,
              [...work.jobs],
            ]),
            `${history.name}: the work of fact ${index} (${fact._tag})`,
          ).toEqual(wanted);
          slots = applied.success.slots;
        }
      }
    }),
  { arbitrary: { runs: 200 } },
);

/** The facts of a history as the Ledger gives them back: written as entries into a memory ledger, read again, and decoded. */
const replayed = (facts: ReadonlyArray<Fact>) =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;

    for (const fact of facts) {
      const { id, entry } = toEntry(fact);

      yield* ledger.append("ci/replay", id, entry);
    }

    const entries = yield* Stream.runCollect(
      ledger.read("ci/replay", Schema.decodeUnknownSync(Revision)(0)),
    );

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
          expect(
            Equal.equals(once.success, twice.success),
            `${history.name}: folds of the same facts are Equal`,
          ).toBe(true);
          expect(Hash.hash(once.success), `${history.name}: and have one hash`).toBe(
            Hash.hash(twice.success),
          );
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
  { arbitrary: { runs: 100 } },
);

// Plants: keep the order of the record; sort by the place but put a build on record again at the end; leave the place out of the kept entry.
it.effect.prop(
  "A11 places: requests a host gave places are kept in the order of their places and seated in it, whatever order they came on record in, and a request with no place comes after those before it",
  {
    drawn: historyTexture,
    rolls: Arbitrary.array(between(0, 999), { minLength: 2, maxLength: 9 }),
    seats: between(0, 8),
  },
  ({ drawn, rolls, seats }) =>
    Effect.gen(function* () {
      const history = histories(drawn)[0]!;
      const values = (yield* valuesFor([history]))(history);
      const [klass] = values.classes;
      const id = (n: number) => `place.${n}`;
      const requested = (n: number, place?: number) => {
        const fact = requestFact(id(n), "a".repeat(40), klass, [{ name: "job", counts: true }]);
        return place === undefined || !isRequested(fact)
          ? fact
          : Requested.make({ ...fact, place });
      };
      const order = rolls.map((roll, n) => ({ roll, n })).toSorted((a, b) => a.roll - b.roll);
      let slots = Slots.empty({ ...values, slots: values.slots });
      const take = (fact: Fact) => {
        const { id: entry, entry: made } = toEntry(fact);
        const back = fromEntry({
          id: entry,
          stream: "ci/a",
          revision: Revision.make(1),
          position: 1 as never,
          arrivedAt: 0,
          type: made.type,
          body: made.body,
          metadata: {},
        });
        slots = Result.getOrThrow(slots.apply(Result.getOrThrow(back))).slots;
      };
      const waiting = new Set<number>();
      // One from before the host gave places.
      const first = requestFact("old", "a".repeat(40), klass, [{ name: "job", counts: true }]);
      take(first);
      take(seatFact(buildText("old")));
      for (const [index, { n }] of order.entries()) {
        take(requested(n, 10 * (n + 1)));
        waiting.add(n);
        const next = slots.seat();
        // Some builds start while later requests still come on record.
        if (index < seats && Option.isSome(next)) {
          const oldest = Math.min(...waiting);
          expect(next.value.build).toBe(buildText(id(oldest)));
          take(seatFact(next.value.build));
          waiting.delete(oldest);
        }
      }
      take(requested(rolls.length));
      expect(slots.builds.map(({ asked }) => asked.build)).toEqual([
        buildText("old"),
        ...Array.from({ length: rolls.length + 1 }, (_, n) => buildText(id(n))),
      ]);
    }),
  { arbitrary: { runs: 100 } },
);
