// CU1 to CU6: the listener's one catch-up, whoever calls it, and what a failed read does to a deadline. CU1 to CU4 and CU6 run `step` on
// recording ports, which leave out timers that really fire, the host and a real stop; CU5 runs the real program on one memory journal. The
// orders on a real project host, with a listener that really stops, are RC1 to RC5 in `fabrikalfa/app`.
import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, DateTime, Duration, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import * as listener from "./listener.fab.ts";
import type { Heard, Limits, Listening, Msg, Subject, WatchId } from "./listener.fab.ts";
import {
  about,
  accounts,
  answer,
  answers,
  argsOf,
  at,
  Before,
  befores,
  between,
  type Call,
  cancel,
  canonical,
  catchUp,
  catchUpOf,
  deliver,
  emitted,
  everies,
  failure,
  id,
  lab,
  limits,
  MINUTE,
  newLife,
  only,
  pick,
  readOf,
  type Redeliver,
  replyOf,
  REPO,
  reordered,
  requestOf,
  SECOND,
  SEED,
  started,
  subjectIn,
  watchMsg,
  watchOf,
} from "./listener.test-support.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: SEED },
});

const flip = Arbitrary.schema(Schema.Boolean);
const reviews = (number: number): Subject => ({ _tag: "reviews", repository: REPO, number });
const stepId = (text: string) => Program.DeliveryId.make(text);
const passes = (calls: ReadonlyArray<Call>) => only(calls, "redeliver").length;
/** The watches a step read, by name. */
const readBy = (calls: ReadonlyArray<Call>) =>
  only(calls, "read")
    .map((call) => call.read.watch)
    .toSorted();

/** The timer of an early watch's saved deadline. */
const deadlineOf = (model: Listening, watch: WatchId) => {
  const pace = model.watches[watch]?.pace;
  if (pace?._tag !== "early" || pace.deadline._tag !== "set") throw new Error("no deadline set");
  return { ref: pace.deadline.timer, due: DateTime.toEpochMillis(pace.deadline.due) };
};
const sharedOf = (model: Listening) => {
  if (model.catchUp._tag !== "armed") throw new Error("no catch-up timer");
  return { ref: model.catchUp.timer, due: DateTime.toEpochMillis(model.catchUp.due) };
};
const fired = (ref: ReturnType<typeof sharedOf>["ref"], step: string, now: number): Msg => ({
  _tag: "Timeout",
  ref,
  step: stepId(step),
  now: at(now),
});

// CU1. Plant: leave `redeliver` out of the timer's branch.
it.effect.prop(
  "CU1 property: for any mix of idle, reading, shared and early watches, the listener's own timer and the `catch_up` input ask the same reads, then one pass over the failed deliveries, and leave the same watches; only the timer arms the next one",
  {
    bounds: limits,
    watches: Arbitrary.array(
      Arbitrary.all({
        subject: subjectIn(REPO),
        every: everies,
        first: pick(["reading", "answered", "failed"] as const),
      }),
      { minLength: 0, maxLength: 5 },
    ),
    since: between(1, 10 * MINUTE),
    value: answers,
  },
  ({ bounds, watches, since, value }) =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      for (const [n, { subject, every, first }] of watches.entries()) {
        const w = id(`w${n}`);
        yield* f.send(watchMsg(w, subject, 0, every));
        if (first === "answered") yield* f.send(answer(readOf(w, w), value));
        if (first === "failed") yield* f.send(failure(readOf(w, w), 0));
      }
      const before = f.model();
      const now = Duration.toMillis(bounds.catchUp) + since;
      const run = (msg: Msg) =>
        Effect.gen(function* () {
          f.reopen(before);
          f.take();
          const { watches, ended } = yield* f.send(msg);
          return { calls: f.take(), watches, ended };
        });
      const input = yield* run(catchUp("c", now));
      const timer = yield* run(fired(sharedOf(before).ref, "c", now));
      const wanted = watches.flatMap(({ subject, every, first }, n) =>
        first === "reading"
          ? []
          : [
              {
                _tag: "read",
                read: readOf("c", id(`w${n}`)),
                request: requestOf(subject, every),
              },
            ],
      );
      expect(input.calls, "the input: every idle watch, then one pass").toEqual([
        ...wanted,
        { _tag: "redeliver" },
      ]);
      expect(
        timer.calls.filter((call) => call._tag !== "arm"),
        "the timer: the same",
      ).toEqual(input.calls);
      expect(
        only(timer.calls, "arm").map((call) => call.at),
        "and the next one",
      ).toEqual([now + Duration.toMillis(bounds.catchUp)]);
      expect(timer.watches).toEqual(input.watches);
      expect(timer.ended).toEqual(input.ended);
    }),
  check(60, 400),
);

// CU2. Plant: skip the pass over failed deliveries when no watch is idle, and the deadline-first order with 41 reading has none.
it.effect.prop(
  "CU2 property: a shared pass each `5min` and one watch each `30sec`, with every delivery dropped: an earlier wake reads only its own watch and asks for no failed delivery; when both wakes come together, in either order, late and repeated, the due watch is read once for both, there is one pass, and a change is told once",
  {
    changedAt: between(1, 9),
    order: pick(["deadline first", "catch-up first"] as const),
    late: between(0, 25 * SECOND),
    repeats: Arbitrary.array(pick(["deadline", "catch-up"] as const), { maxLength: 4 }),
    busy: flip,
    value: Arbitrary.schema(Schema.Int),
  },
  ({ changedAt, order, late, repeats, busy, value }) =>
    Effect.gen(function* () {
      const bounds: Limits = {
        repo: REPO,
        minimum: Duration.seconds(10),
        catchUp: Duration.minutes(5),
      };
      const f = yield* started(bounds);
      const [w41, w42] = [id("w41"), id("w42")];
      const was = { reviews: [] };
      const now = { reviews: [value] };
      yield* f.send(
        watchMsg(w41, reviews(41), 0),
        watchMsg(w42, reviews(42), 0, Duration.seconds(30)),
        answer(readOf("w41", w41), was),
        answer(readOf("w42", w42), was),
      );
      f.take();
      const told: Array<Schema.Json> = [];
      for (let wake = 1; wake < 10; wake += 1) {
        const { ref, due } = deadlineOf(f.model(), w42);
        expect(due, "each `every` after the last check").toBe(wake * 30 * SECOND);
        yield* f.send(fired(ref, `early${wake}`, due));
        const calls = f.take();
        expect(readBy(calls), `wake ${wake} reads only its own watch`).toEqual([w42]);
        expect(passes(calls), `wake ${wake} asks for no failed delivery`).toBe(0);
        yield* f.send(answer(readOf(`early${wake}`, w42), wake < changedAt ? was : now, due));
        for (const event of emitted(f.take()))
          if (event._tag === "answered") told.push(event.answer);
      }
      expect(told, "the change, once").toEqual([now]);

      // Minute five: both wakes.
      const both = {
        deadline: deadlineOf(f.model(), w42),
        "catch-up": sharedOf(f.model()),
      };
      expect(both.deadline.due, "both at once").toBe(both["catch-up"].due);
      const then = both.deadline.due + late;
      // (41 may be in a read of its own, which a delivery that did come asked for)
      if (busy) yield* f.send(deliver("d", about(reviews(41)), then));
      const firing = [
        ...(order === "deadline first"
          ? (["deadline", "catch-up"] as const)
          : (["catch-up", "deadline"] as const)),
        ...repeats,
      ];
      for (const [n, which] of firing.entries())
        yield* f.send(fired(both[which].ref, `five${n}`, then));
      const calls = f.take();
      expect(readBy(calls), "one read of each watch").toEqual([w41, w42]);
      expect(passes(calls), "one pass").toBe(1);
      const reads = only(calls, "read").map((call) => call.read);
      for (const read of [...reads, ...reads])
        yield* f.send(answer(read, read.watch === w41 ? now : reordered(now), then));
      expect(
        emitted(f.take()),
        "41's change once, and 42's same answer tells nothing",
      ).toMatchObject([{ _tag: "answered", watch: w41, answer: now }]);
      for (const which of repeats) yield* f.send(fired(both[which].ref, "very-late", then + 1));
      expect(f.take(), "a repeated wake after it does nothing").toEqual([]);
    }),
  check(40, 300),
);

/** When a read is asked and how it fails: woken before the deadline, or by the deadline, which may fire late, and the reply takes a while. */
const Failure = Arbitrary.all({
  by: pick(["a delivery", "the deadline"] as const),
  part: between(0, 99),
  late: pick([0, 0, 1, 700, 12_345]),
  took: pick([0, 0, 3, 999, 30_000]),
});

// CU3. Plants: put back `now + every`, and the first retry is late; drop the one-second floor, and a zero minimum tries again at the same
// instant; clamp a failure that comes before the deadline too, and the deadline moves.
it.effect.prop(
  "CU3 property: a failed read never moves the last successful check, or a deadline that is still ahead; at or after the deadline the next try waits as long as the watch is already late, at least the minimum and one second and at most `every`; a first read's failure waits `every`; a neighbor's record stays as it was, and a success starts the interval again",
  {
    minimum: pick([0, 0, 1, 10, 45]),
    longer: pick([0, 1, 20_000, 3_600_000]),
    failures: Arbitrary.array(Failure, { minLength: 1, maxLength: 7 }),
    first: flip,
    value: answers,
  },
  ({ minimum, longer, failures, first, value }) =>
    Effect.gen(function* () {
      const least = minimum * SECOND;
      // (an interval under a second is held to itself; every other one leaves the one-second floor room)
      const every = Math.max(least, 500) + longer;
      const f = yield* started({
        repo: REPO,
        minimum: Duration.millis(least),
        catchUp: Duration.hours(24),
      });
      const [w, other] = [id("w"), id("other")];
      yield* f.send(
        watchMsg(w, reviews(41), 0, Duration.millis(every)),
        watchMsg(other, reviews(42), 0, Duration.millis(every)),
        answer(readOf("other", other), value),
      );
      f.take();
      if (first) {
        yield* f.send(failure(readOf("w", w), 250));
        expect(
          only(f.take(), "arm").map((call) => call.at),
          "a first read's failure",
        ).toEqual([250 + every]);
        yield* f.send(catchUp("again", 300), answer(readOf("again", w), value, 300));
        yield* f.send(answer(readOf("again", other), value, 300));
      } else yield* f.send(answer(readOf("w", w), value));
      f.take();
      const seen = f.model().watches[w]!.seen;
      const neighbor = f.model().watches[other];
      const checked = first ? 300 : 0;
      let due = checked + every;
      let now = checked;
      for (const [n, { by, part, late, took }] of failures.entries()) {
        const { ref } = deadlineOf(f.model(), w);
        expect(deadlineOf(f.model(), w).due, `before failure ${n}`).toBe(due);
        if (by === "a delivery") {
          now += Math.floor(((due - now) * part) / 100);
          yield* f.send(deliver(`d${n}`, about(reviews(41)), now));
        } else {
          now = due + late;
          yield* f.send(fired(ref, `t${n}`, now));
        }
        const [asked] = only(f.take(), "read");
        now += took;
        yield* f.send(failure(asked!.read, now));
        const calls = f.take();
        if (now < due) {
          expect(calls, `failure ${n}, before the deadline, moves nothing`).toEqual([]);
        } else {
          const lateBy = now - (checked + every);
          due = now + Math.min(every, Math.max(least, SECOND, lateBy));
          expect(
            only(calls, "arm").map((call) => call.at),
            `failure ${n}, ${lateBy} late`,
          ).toEqual([due]);
          expect(
            only(calls, "disarm").map((call) => call.ref),
            `failure ${n}: the old timer`,
          ).toEqual([ref]);
        }
        expect(f.model().watches[w]!.seen, "the last successful check stays").toEqual(seen);
        expect(f.model().watches[other], "the neighbor stays").toEqual(neighbor);
      }
      const last = deadlineOf(f.model(), w);
      yield* f.send(fired(last.ref, "last", last.due));
      yield* f.send(answer(readOf("last", w), value, last.due + 5));
      expect(deadlineOf(f.model(), w).due, "a success starts the interval again").toBe(
        last.due + every,
      );
    }),
  check(100, 800),
);

// CU3. Plant: keep a deadline that is still ahead for a watch with no answer too, and a later failure moves nothing.
it.effect.prop(
  "CU3 property: a watch that never had an answer waits its whole `every` from each failure, before its deadline as at or after it",
  {
    minimum: pick([0, 0, 1, 10, 45]),
    longer: pick([0, 1, 20_000, 3_600_000]),
    failures: Arbitrary.array(Failure, { minLength: 1, maxLength: 7 }),
  },
  ({ minimum, longer, failures }) =>
    Effect.gen(function* () {
      const least = minimum * SECOND;
      const every = Math.max(least, 500) + longer;
      const f = yield* started({
        repo: REPO,
        minimum: Duration.millis(least),
        catchUp: Duration.hours(24),
      });
      const w = id("w");
      yield* f.send(
        watchMsg(w, reviews(41), 0, Duration.millis(every)),
        failure(readOf(w, w), 250),
      );
      f.take();
      let now = 250;
      let due = now + every;
      for (const [n, { by, part, late, took }] of failures.entries()) {
        const { ref } = deadlineOf(f.model(), w);
        expect(deadlineOf(f.model(), w).due, `before failure ${n}`).toBe(due);
        if (by === "a delivery") {
          now += Math.floor(((due - now) * part) / 100);
          yield* f.send(deliver(`d${n}`, about(reviews(41)), now));
        } else {
          now = due + late;
          yield* f.send(fired(ref, `t${n}`, now));
        }
        const [asked] = only(f.take(), "read");
        now += took;
        yield* f.send(failure(asked!.read, now));
        due = now + every;
        expect(
          only(f.take(), "arm").map((call) => call.at),
          `failure ${n}`,
        ).toEqual([due]);
      }
    }),
  check(100, 800),
);

// CU3. Plant: put back `now + every`.
it.effect(
  "CU3 vector: a minimum of 10 seconds and an interval of 30: reads that fail at once are tried again after 10, 10, 20, 30 and 30 seconds",
  () =>
    Effect.gen(function* () {
      const f = yield* started({
        repo: REPO,
        minimum: Duration.seconds(10),
        catchUp: Duration.hours(1),
      });
      const w = id("w");
      yield* f.send(watchMsg(w, reviews(41), 0, Duration.seconds(30)), answer(readOf(w, w), 1));
      const tries: Array<number> = [];
      for (let n = 0; n < 6; n += 1) {
        const { ref, due } = deadlineOf(f.model(), w);
        tries.push(due / SECOND);
        yield* f.send(fired(ref, `t${n}`, due), failure(readOf(`t${n}`, w), due));
      }
      expect(tries).toEqual([30, 40, 50, 70, 100, 130]);
    }),
);

/** One thing that happens around a new life. */
const Turn = Arbitrary.all({
  kind: pick(["new life", "new life", "catch-up", "delivery", "end", "end", "end"] as const),
  n: between(0, 100),
  how: pick(["answer", "failure", "cancel"] as const),
});

// CU4. Plants: read the idle watches at once, and 42 is asked before 41's old read has ended; leave the cancel out, and canceling 41 leaves 42
// unread; mark the reads on every `catch_up`, and a plain one reads twice; forget the wait when a delivery comes, and the pass is lost.
it.effect.prop(
  "CU4 property: a new life's catch-up with no read in flight reads every watch at once; with some, it asks no read until the last of those reads ends, by an answer, a failure or a cancel, and then every open watch is read once; the pass over failed deliveries does not wait; a delivery and a plain catch-up read as ever and do not lengthen the wait, except that a delivery about a watch whose old read is waited for gets its one more read from that pass; however many lives begin in the wait there is one pass after it",
  {
    watches: Arbitrary.array(flip, { minLength: 1, maxLength: 4 }),
    turns: Arbitrary.array(Turn, { minLength: 3, maxLength: 24 }),
  },
  ({ watches, turns }) =>
    Effect.gen(function* () {
      const f = yield* started({
        repo: REPO,
        minimum: Duration.seconds(10),
        catchUp: Duration.minutes(5),
      });
      // What the contract says of each open watch: its read in flight, whether a new life waits for it, whether a delivery wants one more.
      interface Open {
        reading?: string;
        waited: boolean;
        more: boolean;
      }
      const open = new Map<WatchId, Open>();
      for (const [n, idle] of watches.entries()) {
        const w = id(`w${n}`);
        yield* f.send(watchMsg(w, reviews(n + 1), 0));
        if (idle) yield* f.send(answer(readOf(w, w), "first"));
        open.set(w, { ...(idle ? {} : { reading: w }), waited: false, more: false });
      }
      f.take();
      /** Every watch not read since the newest life began, by the reads the ports saw. */
      const unread = new Set<WatchId>();
      const settle = (step: string, wanted: ReadonlyArray<WatchId>, why: string) => {
        const calls = f.take();
        expect(readBy(calls), why).toEqual([...wanted].toSorted());
        for (const { read } of only(calls, "read")) {
          expect(read.step, why).toBe(step);
          unread.delete(read.watch);
        }
        for (const w of wanted) open.set(w, { reading: step, waited: false, more: false });
        return passes(calls);
      };
      const idle = () => [...open].flatMap(([w, one]) => (one.reading === undefined ? [w] : []));
      const play = Effect.fnUntraced(function* (
        turn: typeof Turn extends Arbitrary.Arbitrary<infer A> ? A : never,
        n: number,
      ) {
        const step = `s${n}`;
        const now = n + 1;
        const all = [...open.keys()];
        const w = all[turn.n % Math.max(1, all.length)];
        if (turn.kind === "new life") {
          unread.clear();
          for (const each of all) unread.add(each);
          yield* f.send(newLife(step, now));
          const waiting = all.filter((each) => open.get(each)!.reading !== undefined);
          expect(
            settle(step, waiting.length === 0 ? all : [], `${step}: a new life`),
            "its pass over failed deliveries does not wait",
          ).toBe(1);
          for (const each of waiting) open.get(each)!.waited = true;
          return;
        }
        if (turn.kind === "catch-up") {
          yield* f.send(catchUp(step, now));
          expect(settle(step, idle(), `${step}: a plain catch-up`)).toBe(1);
          return;
        }
        if (w === undefined) return;
        const one = open.get(w)!;
        if (turn.kind === "delivery") {
          yield* f.send(deliver(step, about(reviews(Number(w.slice(1)) + 1)), now));
          const wanted = one.reading === undefined ? [w] : [];
          expect(settle(step, wanted, `${step}: a delivery`)).toBe(0);
          if (wanted.length === 0) one.more = true;
          return;
        }
        const { reading, waited, more } = one;
        if (reading === undefined && turn.how !== "cancel") return;
        yield* f.send(
          turn.how === "cancel"
            ? cancel(w, step, now)
            : turn.how === "answer"
              ? answer(readOf(reading!, w), n, now, stepId(step))
              : failure(readOf(reading!, w), now, "unavailable", stepId(step)),
        );
        if (turn.how === "cancel") {
          open.delete(w);
          unread.delete(w);
        } else open.set(w, { waited: false, more: false });
        const over = waited && [...open.values()].every((each) => !each.waited);
        expect(
          settle(
            step,
            over ? idle() : more && !waited && turn.how !== "cancel" ? [w] : [],
            `${step}: ${turn.how} of ${w}${over ? ", the last old read" : ""}`,
          ),
        ).toBe(0);
      });
      let n = 0;
      for (const turn of turns) yield* play(turn, n++);
      // Every read still in flight ends: each watch still open was then read after the newest life began.
      for (let left = 0; left < 12; left += 1) {
        const busy = [...open.keys()].findIndex((w) => open.get(w)!.reading !== undefined);
        if (busy === -1) break;
        yield* play({ kind: "end", n: busy, how: left % 2 === 0 ? "answer" : "failure" }, n++);
      }
      expect([...unread], "no watch is left unread").toEqual([]);
      expect(idle(), "and no read is owed").toEqual([...open.keys()]);
    }),
  check(150, 1200),
);

// CU5. Plant: call the member without the check of its contract, and a host without it ends the step.
it.effect.prop(
  "CU5 scenario: the real program, with a host that can ask for redeliveries, asks once for each `catch_up`, plain or a new life's, and each catch-up timer; with a host that has no such member, or one of another contract, `catch_up` still reads every watch and asks nothing",
  {
    host: pick(["can", "has no member", "has another contract"] as const),
    data: pick([{}, { again: true }] as const),
    subject: subjectIn(REPO),
  },
  ({ host, data, subject }) =>
    Effect.gen(function* () {
      let asked = 0;
      const member: Redeliver = {
        contract: host === "can" ? listener.redeliver : { ...listener.redeliver },
        call: () =>
          Effect.sync(() => {
            asked += 1;
          }),
      };
      const { calls, life } = yield* lab(
        argsOf(Duration.seconds(10), Duration.minutes(5)),
        undefined,
        host === "has no member" ? undefined : member,
      );
      const watches = ["w0", "w1"];
      yield* life(watches.map((w) => watchOf(w, { subject })));
      yield* life(calls.splice(0).map((call) => replyOf(call, null)));
      calls.splice(0);
      expect(asked, "a watch and a reply ask nothing").toBe(0);
      yield* life([catchUpOf("c", data)]);
      const reads = calls.splice(0);
      expect(reads.map((call) => call.read.watch).toSorted(), "every watch is read").toEqual(
        watches,
      );
      expect(asked, "one pass").toBe(host === "can" ? 1 : 0);
      yield* life(reads.map((call) => replyOf(call, null)));
      calls.splice(0);
      yield* TestClock.adjust(Duration.minutes(5));
      yield* life([]);
      expect(calls.length, "and the timer reads them too").toBe(2);
      expect(asked, "with a pass of its own").toBe(host === "can" ? 2 : 0);
    }).pipe(Effect.scoped),
  check(12, 60),
);

const past = Schema.toCodecJson(Before);
const present = Schema.toCodecJson(listener.Listening);

// CU6. Plants: make `again` a required key; or let it take only the new life's value, and a saved `true` does not decode.
it.effect.prop(
  "CU6 property: any state saved before a new life sent a catch-up, reads with a delivery's `again` and kept credits among them, reads under today's shape and is written back as equal JSON; a new life then loses no watch, and each one, with a delivery during its old read or not, is read once those reads have ended",
  {
    bounds: limits,
    before: befores,
    more: Arbitrary.array(flip, { minLength: 4, maxLength: 4 }),
    by: accounts,
    value: answers,
  },
  ({ bounds, before, more, by, value }) =>
    Effect.gen(function* () {
      // (today's keys of a watch, put on the JSON of the shape before them: `again` on its read, and its credit)
      // SAFETY: the shape's own encoder made it, and a watch's read is always an object with a tag.
      const text = (yield* Schema.encodeEffect(past)(before)) as Schema.JsonObject & {
        readonly watches: Readonly<
          Record<string, Schema.JsonObject & { readonly read: Schema.JsonObject }>
        >;
      };
      const saved = {
        ...text,
        watches: Object.fromEntries(
          Object.entries(text.watches).map(([w, watch], n) => [
            w,
            {
              ...watch,
              ...(watch.read._tag === "reading" && more[n % 4]
                ? { read: { ...watch.read, again: true } }
                : {}),
              ...(more[(n + 1) % 4]
                ? { credit: { delivery: "github:d", account: by, shows: { state: "Passed" } } }
                : {}),
            },
          ]),
        ),
      };
      const model = yield* Schema.decodeUnknownEffect(present)(saved);
      expect(yield* Schema.encodeEffect(present)(model), "written back").toEqual(saved);

      const f = yield* started(bounds);
      f.reopen(model);
      f.take();
      const all = Object.keys(before.watches).map(id);
      const busy = all.filter((w) => before.watches[w]!.read._tag === "reading");
      yield* f.send(newLife("life", 5 * MINUTE));
      const after = new Set(readBy(f.take()));
      expect([...after], "read at once only when no read is in flight").toEqual(
        busy.length === 0 ? all : [],
      );
      for (const w of busy) {
        const read = before.watches[w]!.read;
        if (read._tag !== "reading") continue;
        yield* f.send(answer(readOf(read.step, w), { changed: value }, 6 * MINUTE));
        const calls = f.take();
        const reads = readBy(calls);
        if (w !== busy.at(-1)) expect(reads, "not before the last old read").toEqual([]);
        for (const each of reads) after.add(each);
      }
      expect([...after].toSorted(), "every watch is read").toEqual(all.toSorted());
      expect(canonical(Object.keys(f.model().watches)), "no watch is lost").toBe(canonical(all));
    }),
  check(80, 500),
);

// Plants: require `again` in a message; require a cancel's step.
it.effect(
  "CU6 type: a pending `catch_up` of `{}` still fits the wider input, and `Heard` takes a cancel with no step",
  () =>
    Effect.gen(function* () {
      const input = Schema.toCodecJson(listener.declaration.inputs.catch_up);
      expect(yield* Schema.decodeUnknownEffect(input)({})).toEqual({});
      expect(yield* Schema.decodeUnknownEffect(input)({ again: true })).toEqual({ again: true });
      const old: ReadonlyArray<Heard> = [
        { _tag: "Cancel", id: id("w") },
        { _tag: "CatchUp", step: id("c"), now: at(1) },
      ];
      expect(old).toHaveLength(2);
    }),
);
