// RQ1, LW1 to LW7, LW11 and the domain half of LW8: the watch bookkeeping, run through `step` with recording ports, so every timer, read
// and event it asks for is seen. The shell's laws, which run the real program on a memory journal, are in listener.test.ts.
import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, DateTime, Duration, Effect, Schema } from "effect";

import {
  fresh,
  type Heard,
  type Limits,
  type Listening,
  type Msg,
  type ReadId,
  Reason,
  show,
  type Subject,
  type WatchId,
} from "./listener.fab.ts";
import {
  answer,
  answers,
  at,
  between,
  type Call,
  cancel,
  canonical,
  catchUp,
  emitted,
  everies,
  everyOf,
  everyWatchOf,
  failure,
  hashOf,
  id,
  Interval,
  limits,
  MINUTE,
  newLife,
  only,
  OTHER,
  pick,
  readOf,
  refusal,
  REPO,
  reordered,
  requestOf,
  SECOND,
  SEED,
  started,
  subjectIn,
  watchMsg,
} from "./listener.test-support.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: SEED },
});

// LW1. Plant: compare answers with `JSON.stringify(a) === JSON.stringify(b)`, and a reordered equal answer emits again; or forget the answer
// once its age has passed (law M4 of ticket 3831), and the same answer is told a second time.
it.effect.prop(
  "LW1 property: a watch's first counted success emits one `answered`; a later success emits only when its answer differs by JSON equivalence, so a fresh equal answer with its keys in another order, or a change reverted between two reads, emits nothing, and the watch is renewed either way. Once an age has passed the last answer is not fresh and is still the last answer, also after a failed read or a new life, and nothing is told before the next one",
  {
    bounds: limits,
    subject: subjectIn(REPO),
    first: answers,
    second: answers,
    kind: pick(["reordered", "reverted", "changed"] as const),
    by: pick(["catch-up", "catch-up after a failed read", "new life"] as const),
    gap: between(1, 10 * MINUTE),
    age: between(1, 10 * MINUTE),
  },
  ({ bounds, subject, first, second, kind, by, gap, age }) =>
    Effect.gen(function* () {
      const listener = yield* started(bounds);
      const w = id("w");
      yield* listener.send(watchMsg(w, subject, 0), answer(readOf("w", w), first));
      expect(emitted(listener.take()), "the first answer, once").toEqual([
        { _tag: "answered", watch: w, answer: first, checked: at(0) },
      ]);
      const later =
        kind === "reordered"
          ? reordered(first)
          : kind === "reverted"
            ? structuredClone(first)
            : second;
      if (by === "catch-up after a failed read")
        yield* listener.send(catchUp("c0", gap), failure(readOf("c0", w), gap));
      const kept = listener.model();
      expect(fresh(kept, w, Duration.millis(age), at(age + 1)), "not fresh past its age").toBe(
        false,
      );
      expect(kept.watches[w]?.seen, "still the last answer").toEqual({
        _tag: "seen",
        answer: first,
        checked: at(0),
        hash: hashOf(first),
      });
      expect(emitted(listener.take()), "nothing told").toEqual([]);
      yield* listener.send(by === "new life" ? newLife("c1", gap) : catchUp("c1", gap));
      expect(
        only(listener.take(), "read").map((call) => call.read),
        "one new read",
      ).toEqual([readOf("c1", w)]);
      yield* listener.send(answer(readOf("c1", w), later));
      const differs = canonical(later) !== canonical(first);
      expect(emitted(listener.take()), "a later answer emits only when it differs").toEqual(
        differs ? [{ _tag: "answered", watch: w, answer: later, checked: at(gap) }] : [],
      );
      expect(listener.model().watches[w]?.seen, "renewed to the second read's ask").toEqual({
        _tag: "seen",
        answer: later,
        checked: at(gap),
        hash: hashOf(later),
      });
    }),
  check(40, 300),
);

/** Two subjects, sometimes equal: a watch's subject is drawn from them. */
const subjectPair = Arbitrary.all({
  one: subjectIn(REPO),
  two: subjectIn(REPO),
  equal: Arbitrary.schema(Schema.Boolean),
}).pipe(Arbitrary.map(({ one, two, equal }) => [one, equal ? one : two] as const));

// LW2. Plant: on a success, renew every watch whose subject equals the read's, and the other watches' records change.
it.effect.prop(
  "LW2 property: each watch keeps its own subject, last answer and last successful check; a counted success for one watch changes no other watch's record, even one with an equal subject",
  {
    bounds: limits,
    pair: subjectPair,
    picks: Arbitrary.array(between(0, 1), { minLength: 2, maxLength: 4 }),
    which: between(0, 3),
    value: answers,
    later: between(1, 10 * MINUTE),
  },
  ({ bounds, pair, picks, which, value, later }) =>
    Effect.gen(function* () {
      const listener = yield* started(bounds);
      const ids = picks.map((_, n) => id(`w${n}`));
      for (const [n, one] of ids.entries())
        yield* listener.send(watchMsg(one, pair[picks[n]!]!, 0));
      const chosen = ids[which % ids.length]!;
      const others = (model: Listening) =>
        ids.filter((one) => one !== chosen).map((one) => model.watches[one]);
      const before = others(listener.model());
      listener.take();
      yield* listener.send(answer(readOf(chosen, chosen), value));
      expect(others(listener.model()), "the first success renews no other watch").toEqual(before);
      yield* listener.send(catchUp("c1", later));
      const asked = others(listener.model());
      yield* listener.send(answer(readOf("c1", chosen), value));
      expect(others(listener.model()), "a later success renews no other watch").toEqual(asked);
      expect(
        emitted(listener.take()).map((event) => event.watch),
        "only the chosen watch answered",
      ).toEqual([chosen]);
      expect(listener.model().watches[chosen]?.subject).toEqual(pair[picks[which % ids.length]!]);
    }),
  check(40, 300),
);

/** (r) replies, as LW3 draws them, beside the one current reply. */
const ReplyKind = [
  "current",
  "replay",
  "older",
  "other",
  "canceled",
  "inflight",
  "failure",
] as const;

// LW3. Plant: match a reply by its `watch` alone, and an older read of the same watch renews it; or set `checked` when a read is
// asked, and a read still in flight renews it; or treat `unavailable` as too large, and it is told.
it.effect.prop(
  "LW3 property: only the reply that matches a watch's saved read renews it; a replay, an older read of the same watch, another watch's read, a canceled watch's late reply, a read still in flight and a failure leave its `checked` and events as they were, and `fresh` is false once the age has passed; the one failure that does more is an answer that is too large, which is told as `tooMany` and leaves the watch with no last check, never fresh",
  {
    bounds: limits,
    subjects: Arbitrary.all({ a: subjectIn(REPO), b: subjectIn(REPO), c: subjectIn(REPO) }),
    kind: pick(ReplyKind),
    reason: Arbitrary.schema(Reason),
    value: answers,
    age: between(1, 10 * MINUTE),
    gaps: Arbitrary.all({ mid: between(1, 10 * MINUTE), last: between(1, 10 * MINUTE) }),
  },
  ({ bounds, subjects, kind, reason, value, age, gaps }) =>
    Effect.gen(function* () {
      const listener = yield* started(bounds);
      const [a, b, c] = [id("a"), id("b"), id("c")];
      const mid = gaps.mid;
      const last = mid + gaps.last;
      yield* listener.send(
        watchMsg(a, subjects.a, 0),
        watchMsg(b, subjects.b, 0),
        watchMsg(c, subjects.c, 0),
        answer(readOf("a", a), value),
        answer(readOf("b", b), value),
        catchUp("c0", mid),
        answer(readOf("c0", a), value),
        answer(readOf("c0", b), value),
        { _tag: "Cancel", id: c },
        catchUp("c1", last),
      );
      listener.take();
      const reply: Msg | undefined = (() => {
        switch (kind) {
          case "current":
            return answer(readOf("c1", a), value);
          case "replay":
            return answer(readOf("a", a), value);
          case "older":
            return answer(readOf("c0", a), value);
          case "other":
            return answer(readOf("c1", b), value);
          case "canceled":
            return answer(readOf("c", c), value);
          case "inflight":
            return undefined;
          case "failure":
            return failure(readOf("c1", a), last, reason);
        }
      })();
      if (reply !== undefined) yield* listener.send(reply);
      const model = listener.model();
      expect(
        fresh(model, c, Duration.millis(age), at(last)),
        "a canceled watch is never fresh",
      ).toBe(false);
      const told = emitted(listener.take()).filter((event) => event.watch === a);
      if (kind === "failure" && reason === "tooMany") {
        expect(told, "too large, told once").toEqual([
          { _tag: "tooMany", watch: a, checked: at(last) },
        ]);
        expect(show(model)[a], "no last successful check").not.toHaveProperty("checked");
        expect(fresh(model, a, Duration.millis(age), at(last)), "not fresh").toBe(false);
        return;
      }
      const checked = kind === "current" ? last : mid;
      expect(model.watches[a]?.seen, "a's last successful check").toEqual({
        _tag: "seen",
        answer: value,
        checked: at(checked),
        hash: hashOf(value),
      });
      expect(told, "no event for a").toEqual([]);
      expect(fresh(model, a, Duration.millis(age), at(checked + age)), "fresh up to the age").toBe(
        true,
      );
      expect(
        fresh(model, a, Duration.millis(age), at(checked + age + 1)),
        "not fresh past it",
      ).toBe(false);
    }),
  check(60, 400),
);

// LW4. Plant: compare with `<=`, and an interval equal to the minimum is refused; or check against a fixed 10 seconds, and a drawn
// minimum is not the one held; or say the reason with no limit in it.
it.effect.prop(
  "LW4 property: an `every` below the started minimum is refused `interval` with that minimum and saves nothing; equal and longer are accepted; a subject of another repository is refused `repository`; a refused request asks no read, and is told the reason in words beside the limits",
  {
    bounds: limits,
    interval: pick(Interval),
    extra: between(0, 10 * MINUTE),
    elsewhere: Arbitrary.schema(Schema.Boolean),
    here: subjectIn(REPO),
    there: subjectIn(OTHER),
  },
  ({ bounds, interval, extra, elsewhere, here, there }) =>
    Effect.gen(function* () {
      const listener = yield* started(bounds);
      listener.take();
      const w = id("w");
      const every = everyOf(interval, bounds, extra);
      const before = listener.model();
      yield* listener.send(watchMsg(w, elsewhere ? there : here, 0, every));
      const calls = listener.take();
      const reason = elsewhere ? "repository" : interval === "below" ? "interval" : undefined;
      if (reason === undefined) {
        expect(only(calls, "read"), "one read").toEqual([
          { _tag: "read", read: readOf("w", w), request: requestOf(here, every) },
        ]);
        expect(emitted(calls)).toEqual([]);
        expect(Object.keys(listener.model().watches)).toEqual([w]);
      } else {
        expect(calls, "refused, and nothing else").toEqual([
          { _tag: "emit", event: refusal(w, reason, bounds.minimum) },
        ]);
        expect(listener.model(), "nothing saved").toEqual(before);
      }
    }),
  check(60, 400),
);

// RQ1. Plant: rebuild the request as `{ subject }` alone, and a read started by an early watch's timer loses its `every`.
it.effect.prop(
  "RQ1 property: every read asked, by the watch request, a deadline, the catch-up timer or the `catch_up` input, after a success or a failure, carries a request equal to the one that opened its watch, `every` included",
  {
    bounds: limits,
    watches: Arbitrary.array(Arbitrary.all({ subject: subjectIn(REPO), every: everies }), {
      minLength: 1,
      maxLength: 3,
    }),
    rounds: Arbitrary.array(
      Arbitrary.all({
        by: pick(["deadline", "catch-up timer", "catch_up"] as const),
        which: between(0, 2),
        success: Arbitrary.schema(Schema.Boolean),
        gap: between(1, MINUTE),
      }),
      { minLength: 1, maxLength: 4 },
    ),
    value: answers,
  },
  ({ bounds, watches, rounds, value }) =>
    Effect.gen(function* () {
      const listener = yield* started(bounds);
      const opened = new Map(
        watches.map(({ subject, every }, n) => [id(`w${n}`), requestOf(subject, every)] as const),
      );
      let now = 0;
      for (const [watch, request] of opened)
        yield* listener.send({ _tag: "Watch", id: watch, request, now: at(now) });
      const check = (by: string) => {
        const reads = only(listener.take(), "read");
        for (const { read, request } of reads)
          expect(request, `the read ${by} asked for ${read.watch}`).toEqual(opened.get(read.watch));
        return reads.map(({ read }) => read);
      };
      let reading = check("the watch request");
      expect(reading.length, "each request asks one read").toBe(opened.size);
      for (const [n, { by, which, success, gap }] of rounds.entries()) {
        for (const read of reading)
          yield* listener.send(success ? answer(read, value) : failure(read, now));
        now += gap;
        const model = listener.model();
        const early = everyWatchOf(model).flatMap((watch) => {
          const pace = model.watches[watch]!.pace;
          return pace._tag === "early" && pace.deadline._tag === "set" ? [pace.deadline.timer] : [];
        });
        const step = `s${n}`;
        const ref =
          by === "deadline" && early.length > 0
            ? early[which % early.length]
            : by === "catch-up timer" && model.catchUp._tag === "armed"
              ? model.catchUp.timer
              : undefined;
        yield* listener.send(
          ref === undefined
            ? catchUp(step, now)
            : { _tag: "Timeout", ref, step: Program.DeliveryId.make(step), now: at(now) },
        );
        reading = check(by);
        expect(reading.length, `${by} asks a read`).toBeGreaterThan(0);
      }
    }),
  check(40, 300),
);

/** The arm calls at a point, in millis. */
const armsAt = (calls: ReadonlyArray<Call>) => only(calls, "arm").map((call) => call.at);

// LW5. Plant: re-arm the catch-up in the `catch_up` input too, and the input arms a second timer; or arm a deadline when its read
// is asked, and the deadline is a fixed rate from the ask, not from the answer.
it.effect.prop(
  "LW5 property: one catch-up timer exists at any time, armed at start plus `catch-up-every` and re-armed only by its own timeout; each pass asks one read per idle watch and none for one already reading; the `catch_up` input reads the same and arms nothing; an early watch's deadline is its read's ask plus `every` after a success, and the failure's time plus `every` after a first read's failure",
  {
    bounds: limits,
    plans: Arbitrary.array(
      Arbitrary.all({
        interval: pick(["absent", "equal", "above"] as const),
        reply: pick(["none", "success", "failure"] as const),
        extra: between(0, MINUTE),
      }),
      { minLength: 1, maxLength: 4 },
    ),
    times: Arbitrary.all({ reply: between(0, MINUTE), input: between(1, MINUTE) }),
    late: between(0, 10 * MINUTE),
    value: answers,
  },
  ({ bounds, plans, times, late, value }) =>
    Effect.gen(function* () {
      const listener = yield* started(bounds);
      const catchUpEvery = Duration.toMillis(bounds.catchUp);
      const first = only(listener.take(), "arm");
      expect(
        first.map((call) => call.at),
        "the start arms one catch-up",
      ).toEqual([catchUpEvery]);
      const ids = plans.map((_, n) => id(`w${n}`));
      const everies = plans.map((plan) => everyOf(plan.interval, bounds, plan.extra));
      for (const [n, one] of ids.entries())
        yield* listener.send(
          watchMsg(one, { _tag: "checks", repository: REPO, commit: "a1" }, 0, everies[n]),
        );
      listener.take();
      // (replies come at `times.reply`; a success renews to the ask at 0, a failure to its own time)
      for (const [n, one] of ids.entries()) {
        const plan = plans[n]!;
        if (plan.reply === "none") continue;
        yield* listener.send(
          plan.reply === "success"
            ? answer(readOf(one, one), value)
            : failure(readOf(one, one), times.reply),
        );
        const every = everies[n];
        expect(armsAt(listener.take()), `${one}'s deadline`).toEqual(
          every === undefined
            ? []
            : [(plan.reply === "success" ? 0 : times.reply) + Duration.toMillis(every)],
        );
      }
      const idle = ids.filter((_, n) => plans[n]!.reply !== "none");
      const input = times.reply + times.input;
      yield* listener.send(catchUp("input", input));
      const byInput = listener.take();
      expect(
        only(byInput, "read").map((call) => call.read),
        "the input reads every idle watch once",
      ).toEqual(idle.map((one) => readOf("input", one)));
      expect(armsAt(byInput), "the input arms nothing").toEqual([]);
      const catchUpTimer = listener.model().catchUp;
      expect(catchUpTimer._tag).toBe("armed");
      if (catchUpTimer._tag !== "armed") return;
      const now = Math.max(input, catchUpEvery) + late;
      yield* listener.send({
        _tag: "Timeout",
        ref: catchUpTimer.timer,
        step: Program.DeliveryId.make("timer:c"),
        now: at(now),
      });
      const byTimer = listener.take();
      expect(only(byTimer, "read"), "every watch is reading: the pass asks none").toEqual([]);
      expect(armsAt(byTimer), "its own timeout re-arms it once").toEqual([now + catchUpEvery]);
      const armed = listener.model().catchUp;
      expect(
        armed._tag === "armed" && armed.timer !== catchUpTimer.timer,
        "a new catch-up timer",
      ).toBe(true);
    }),
  check(60, 400),
);

/** An early watch with one success at 0, so its deadline is set at `every`. */
const earlyWatch = (bounds: Limits, every: Duration.Duration, value: Schema.Json) =>
  Effect.gen(function* () {
    const listener = yield* started(bounds);
    const w = id("e");
    yield* listener.send(
      watchMsg(w, { _tag: "reviews", repository: REPO, number: 1 }, 0, every),
      answer(readOf("e", w), value),
    );
    const pace = listener.model().watches[w]?.pace;
    if (pace?._tag !== "early" || pace.deadline._tag !== "set") throw new Error("no deadline set");
    listener.take();
    return { listener, w, deadline: pace.deadline };
  });

// LW6. Plant: ignore the saved ref and take the first early watch with a deadline as the timer's owner, and a stale ref reads.
it.effect.prop(
  "LW6 property: a late deadline fires once and asks one read; the same deadline again, a stale deadline replaced after a renewal, one of an ended watch, and one while its watch is reading ask none",
  {
    bounds: limits,
    interval: pick(["equal", "above", "beyondCatchUp"] as const),
    extra: between(0, MINUTE),
    late: between(0, 10 * MINUTE),
    kind: pick(["late", "twice", "stale", "ended", "reading"] as const),
    value: answers,
  },
  ({ bounds, interval, extra, late, kind, value }) =>
    Effect.gen(function* () {
      const every = everyOf(interval, bounds, extra)!;
      const { listener, w, deadline } = yield* earlyWatch(bounds, every, value);
      const due = DateTime.toEpochMillis(deadline.due);
      const fire = (now: number, ref = deadline.timer, n = 1): Msg => ({
        _tag: "Timeout",
        ref,
        step: Program.DeliveryId.make(`timer:${ref}-${n}`),
        now: at(now),
      });
      const before = Math.max(1, Math.floor(due / 2));
      switch (kind) {
        case "late":
          break;
        case "twice":
          yield* listener.send(fire(due + late, deadline.timer, 0));
          break;
        case "stale":
          yield* listener.send(catchUp("c1", before), answer(readOf("c1", w), value));
          break;
        case "ended":
          yield* listener.send({ _tag: "Cancel", id: w });
          break;
        case "reading":
          yield* listener.send(catchUp("c1", before));
          break;
      }
      listener.take();
      yield* listener.send(fire(due + late));
      const reads = only(listener.take(), "read");
      expect(reads.length, "reads asked by the deadline").toBe(kind === "late" ? 1 : 0);
    }),
  check(60, 400),
);

// LW7. Plant: forget ended ids, and a replayed request revives the watch; or clear every watch on a cancel, and the others are gone.
it.effect.prop(
  "LW7 property: the first cancel of a live watch ends it, cancels its timer and emits `canceled` once; a second cancel, a late deadline, a late reply and a replayed request with the same id do nothing; every other watch keeps its reads, deadline and events",
  {
    bounds: limits,
    others: Arbitrary.array(pick(["absent", "equal", "above"] as const), {
      minLength: 1,
      maxLength: 3,
    }),
    follow: Arbitrary.array(pick(["cancel", "deadline", "reply", "replay"] as const), {
      maxLength: 6,
    }),
    value: answers,
  },
  ({ bounds, others, follow, value }) =>
    Effect.gen(function* () {
      const every = bounds.minimum;
      const { listener, w, deadline } = yield* earlyWatch(bounds, every, value);
      const subject: Subject = { _tag: "reviews", repository: REPO, number: 1 };
      const ids = others.map((_, n) => id(`o${n}`));
      for (const [n, one] of ids.entries())
        yield* listener.send(
          watchMsg(one, subject, 0, everyOf(others[n]!, bounds, 0)),
          answer(readOf(one, one), value),
        );
      listener.take();
      const kept = (model: Listening) => ids.map((one) => model.watches[one]);
      const before = kept(listener.model());
      yield* listener.send({ _tag: "Cancel", id: w });
      expect(listener.take(), "the timer canceled and one event").toEqual([
        { _tag: "disarm", ref: deadline.timer },
        { _tag: "emit", event: { _tag: "canceled", watch: w } },
      ]);
      for (const [n, one] of follow.entries())
        yield* listener.send(
          one === "cancel"
            ? { _tag: "Cancel", id: w }
            : one === "deadline"
              ? {
                  _tag: "Timeout",
                  ref: deadline.timer,
                  step: Program.DeliveryId.make(`timer:late-${n}`),
                  now: deadline.due,
                }
              : one === "reply"
                ? answer(readOf("e", w), value)
                : watchMsg(w, subject, n, every),
        );
      expect(listener.take(), "nothing more for the ended watch").toEqual([]);
      const model = listener.model();
      expect(Object.hasOwn(model.watches, w), "it stays ended").toBe(false);
      expect(model.ended).toEqual([w]);
      expect(kept(model), "the other watches as they were").toEqual(before);
    }),
  check(60, 400),
);

// ---- LW8, the domain half: the ticket's scenario on `step`, with the events the shell's memory journal keeps out of sight

// LW8. Plant: on a deadline, read every idle watch, and the shared watch is renewed by the early watch's timer.
it.effect.prop(
  "LW8 scenario: after a stop, the late deadline reads only the early watch and the late catch-up only the idle shared watch; the early watch's unchanged answer renews it with no event; the shared watch stays not fresh until its own reply, an old reply of the early watch changes nothing, and the missed change is emitted exactly once",
  {
    order: pick(["deadlineFirst", "catchUpFirst"] as const),
    replies: pick(["earlyFirst", "sharedFirst"] as const),
    down: between(0, 10 * MINUTE),
  },
  ({ order, replies, down }) =>
    Effect.gen(function* () {
      const bounds: Limits = {
        repo: REPO,
        minimum: Duration.seconds(10),
        catchUp: Duration.minutes(5),
      };
      const listener = yield* started(bounds);
      const [w41, w42] = [id("w41"), id("w42")];
      const r0 = { reviews: [] };
      const r1 = { reviews: [{ by: "ada", state: "approved" }] };
      yield* listener.send(
        watchMsg(w41, { _tag: "reviews", repository: REPO, number: 41 }, 0),
        watchMsg(w42, { _tag: "reviews", repository: REPO, number: 42 }, 0, Duration.seconds(30)),
        answer(readOf("w41", w41), r0),
        answer(readOf("w42", w42), r0),
      );
      listener.take();
      const model = listener.model();
      const pace = model.watches[w42]?.pace;
      if (pace?._tag !== "early" || pace.deadline._tag !== "set" || model.catchUp._tag !== "armed")
        throw new Error("the timers are not set");
      const restart = 6 * MINUTE + down;
      const timers = [
        { ref: pace.deadline.timer, name: "t1" },
        { ref: model.catchUp.timer, name: "c1" },
      ];
      for (const timer of order === "deadlineFirst" ? timers : timers.toReversed())
        yield* listener.send({
          _tag: "Timeout",
          ref: timer.ref,
          step: Program.DeliveryId.make(`timer:${timer.name}`),
          now: at(restart),
        });
      const asked = only(listener.take(), "read").map((call) => call.read);
      expect(
        asked.toSorted((a, b) => (a.watch < b.watch ? -1 : 1)),
        "one read each",
      ).toEqual(
        order === "deadlineFirst"
          ? [readOf("timer:c1", w41), readOf("timer:t1", w42)]
          : [readOf("timer:c1", w41), readOf("timer:c1", w42)],
      );
      const of = (watch: WatchId) => asked.find((read) => read.watch === watch)!;
      const early = [answer(of(w42), reordered(r0)), answer(readOf("w42", w42), r1)];
      const shared = [answer(of(w41), r1)];
      const fresh41 = () =>
        fresh(listener.model(), w41, Duration.seconds(30), at(restart + SECOND));
      for (const reply of replies === "earlyFirst"
        ? [...early, ...shared]
        : [...shared, ...early]) {
        if (reply === shared[0])
          expect(fresh41(), "41 is not fresh before its own reply").toBe(false);
        yield* listener.send(reply);
      }
      expect(emitted(listener.take()), "the missed change, once").toEqual([
        { _tag: "answered", watch: w41, answer: r1, checked: at(restart) },
      ]);
      expect(listener.model().watches[w42]?.seen, "42 renewed by its unchanged answer").toEqual({
        _tag: "seen",
        answer: reordered(r0),
        checked: at(restart),
        hash: hashOf(r0),
      });
      expect(fresh41(), "41 is fresh after its reply").toBe(true);
    }),
  check(20, 100),
);

// ---- LW12: what the `watches` view shows

// LW12. Plants: drop `due` from the view, and an idle watch shows none; or keep showing the catch-up's `due` while a read is in
// flight, and a watch being read shows one; or leave the deadline out of the minimum, and an early watch shows the catch-up's.
it.effect.prop(
  "LW12 property: the view shows each watch's last successful check, and `due` only while no read of it is in flight: the earlier of the catch-up and the watch's own deadline; a watch whose first read, catch-up read or deadline read is in flight shows no `due`",
  {
    bounds: limits,
    plans: Arbitrary.array(
      Arbitrary.all({
        interval: pick(["absent", "equal", "above", "beyondCatchUp"] as const),
        reply: pick(["none", "success", "failure"] as const),
        fire: pick(["no", "fire", "fireAndReply"] as const),
        extra: between(0, MINUTE),
      }),
      { minLength: 1, maxLength: 4 },
    ),
    times: Arbitrary.all({ reply: between(0, MINUTE), late: between(0, 10 * MINUTE) }),
    value: answers,
  },
  ({ bounds, plans, times, value }) =>
    Effect.gen(function* () {
      const listener = yield* started(bounds);
      const catchUpDue = Duration.toMillis(bounds.catchUp);
      const ids = plans.map((_, n) => id(`w${n}`));
      const everies = plans.map((plan) => everyOf(plan.interval, bounds, plan.extra));
      const subject: Subject = { _tag: "checks", repository: REPO, commit: "a1" };
      for (const [n, one] of ids.entries())
        yield* listener.send(watchMsg(one, subject, 0, everies[n]));
      // What the law expects of each watch, kept from the messages it sends.
      const expected = new Map<WatchId, { checked?: number; deadline?: number; reading: boolean }>(
        ids.map((one) => [one, { reading: true }]),
      );
      for (const [n, one] of ids.entries()) {
        const plan = plans[n]!;
        const every = everies[n];
        if (plan.reply === "none") continue;
        yield* listener.send(
          plan.reply === "success"
            ? answer(readOf(one, one), value)
            : failure(readOf(one, one), times.reply),
        );
        const from = plan.reply === "success" ? 0 : times.reply;
        expected.set(one, {
          ...(plan.reply === "success" ? { checked: 0 } : {}),
          ...(every === undefined ? {} : { deadline: from + Duration.toMillis(every) }),
          reading: false,
        });
        const pace = listener.model().watches[one]?.pace;
        if (plan.fire === "no" || pace?._tag !== "early" || pace.deadline._tag !== "set") continue;
        const now = DateTime.toEpochMillis(pace.deadline.due) + times.late;
        const step = `timer:${pace.deadline.timer}`;
        yield* listener.send({
          _tag: "Timeout",
          ref: pace.deadline.timer,
          step: Program.DeliveryId.make(step),
          now: at(now),
        });
        expected.set(one, { ...expected.get(one)!, reading: true });
        if (plan.fire !== "fireAndReply") continue;
        yield* listener.send(answer(readOf(step, one), value));
        expected.set(one, {
          checked: now,
          deadline: now + Duration.toMillis(every!),
          reading: false,
        });
      }
      const shown = show(listener.model());
      expect(Object.keys(shown).toSorted(), "one entry per watch").toEqual([...ids].toSorted());
      for (const one of ids) {
        const { checked, deadline, reading } = expected.get(one)!;
        const due = reading ? undefined : Math.min(catchUpDue, deadline ?? Infinity);
        expect(shown[one], `${one} as shown`).toEqual({
          ...(checked === undefined ? {} : { checked: at(checked) }),
          ...(due === undefined ? {} : { due: at(due) }),
        });
      }
    }),
  check(60, 400),
);

// ---- LW11: the model property

/** One drawn move, read against the listener as it is when its turn comes. */
const Move = Arbitrary.all({
  kind: pick(["watch", "cancel", "catchUp", "newLife", "timeout", "reply", "fail"] as const),
  n: between(0, 1000),
  interval: pick(Interval),
  extra: between(0, MINUTE),
  answer: pick([
    { a: 1, b: 2 },
    { b: 2, a: 1 },
    { a: 1 },
    [1, 2],
    null,
    "x",
  ] as ReadonlyArray<Schema.Json>),
  advance: between(0, 10 * MINUTE),
});

// LW11. Plants: each plant above; this law draws the sequences the fixed laws do not.
it.effect.prop(
  "LW11 property: for any drawn sequence of watches, cancels, catch-ups, new lives, timeouts and replies over four watch ids, 25 to 60 moves long, after every step no watch is both live and ended, the saved timers are exactly the ones the ports armed, did not disarm and did not fire, each catch-up asks once for the failed deliveries, and each watch's `answered` events are the first counted answer and then each counted answer that differs from the one before",
  { bounds: limits, moves: Arbitrary.array(Move, { minLength: 25, maxLength: 60 }) },
  ({ bounds, moves }) =>
    Effect.gen(function* () {
      const listener = yield* started(bounds);
      const pool = [id("w0"), id("w1"), id("w2"), id("w3")];
      const subject = (n: number): Subject => ({
        _tag: "reviews",
        repository: REPO,
        number: 1 + (n % 2),
      });
      // What the law itself keeps, from the ports' calls alone.
      const live = new Set<string>();
      const armedEver = new Set<string>();
      const fired = new Set<string>();
      const reads: Array<ReadId> = [];
      const latest = new Map<WatchId, string>();
      const ended = new Set<WatchId>();
      const seenIds = new Set<WatchId>();
      const counted = new Map<WatchId, Array<Schema.Json>>();
      const answeredEvents = new Map<WatchId, Array<Schema.Json>>();
      const note = (calls: ReadonlyArray<Call>) => {
        for (const call of calls) {
          if (call._tag === "arm") {
            live.add(call.ref);
            armedEver.add(call.ref);
          }
          if (call._tag === "disarm") live.delete(call.ref);
          if (call._tag === "read") {
            reads.push(call.read);
            latest.set(call.read.watch, call.read.step);
          }
          if (call._tag === "emit" && call.event._tag === "answered")
            answeredEvents.set(call.event.watch, [
              ...(answeredEvents.get(call.event.watch) ?? []),
              call.event.answer,
            ]);
          if (call._tag === "emit" && call.event._tag === "canceled") ended.add(call.event.watch);
        }
      };
      note(listener.take());
      let now = 0;
      for (const move of moves) {
        now += move.advance;
        const watch = pool[move.n % pool.length]!;
        const before = listener.model().catchUp;
        const msg: Heard | undefined = (() => {
          switch (move.kind) {
            case "watch":
              return watchMsg(
                watch,
                subject(move.n),
                now,
                everyOf(move.interval, bounds, move.extra),
              );
            case "cancel":
              return cancel(watch, `cancel${now}-${move.n}`, now);
            case "catchUp":
              return catchUp(`in${now}-${move.n}`, now);
            case "newLife":
              return newLife(`life${now}-${move.n}`, now);
            case "timeout": {
              // (a disarmed timer may still fire once: its timeout can already sit in the mailbox)
              const armed = [...armedEver].filter((ref) => !fired.has(ref));
              const ref = armed[move.n % Math.max(1, armed.length)];
              if (ref === undefined) return undefined;
              fired.add(ref);
              live.delete(ref);
              return {
                _tag: "Timeout",
                ref: Process.Ref.make(ref),
                step: Program.DeliveryId.make(`timer:${ref}`),
                now: at(now),
              };
            }
            case "reply":
            case "fail": {
              // (mostly a read still outstanding, so answers get counted; else any read ever asked, stale ones too)
              const outstanding = [...latest].map(([watch, step]) => readOf(step, watch));
              const read =
                move.n % 4 !== 0 && outstanding.length > 0
                  ? outstanding[move.n % outstanding.length]
                  : reads[move.n % Math.max(1, reads.length)];
              if (read === undefined) return undefined;
              const counts = !ended.has(read.watch) && latest.get(read.watch) === read.step;
              if (move.kind === "fail") return failure(read, now);
              if (counts)
                counted.set(read.watch, [...(counted.get(read.watch) ?? []), move.answer]);
              return answer(read, move.answer);
            }
          }
        })();
        if (msg === undefined) continue;
        // (a request for an id never accepted, with an interval the minimum allows, is a new watch; a refusal saves nothing)
        const accepted =
          msg._tag === "Watch" &&
          !seenIds.has(msg.id) &&
          !(
            msg.request.every !== undefined &&
            Duration.isLessThan(msg.request.every, bounds.minimum)
          );
        if (accepted) seenIds.add(msg.id);
        if (msg._tag === "Failed" || msg._tag === "Answered") {
          // A counted reply ends its read: a second copy of it counts no more.
          if (latest.get(msg.read.watch) === msg.read.step) latest.delete(msg.read.watch);
        }
        const after = yield* listener.send(msg);
        const calls = listener.take();
        note(calls);
        expect(
          only(calls, "read").map((call) => call.read),
          "a new watch asks one read; a refused or repeated request none",
        ).toEqual(
          msg._tag === "Watch"
            ? accepted
              ? [{ step: msg.id, watch: msg.id }]
              : []
            : expect.anything(),
        );
        expect(
          only(calls, "redeliver").length,
          "each catch-up asks for the failed deliveries once, and nothing else does",
        ).toBe(
          msg._tag === "CatchUp" ||
            (msg._tag === "Timeout" && before._tag === "armed" && before.timer === msg.ref)
            ? 1
            : 0,
        );
        expect(after.catchUp._tag, "the catch-up timer is always armed").toBe("armed");
        const both = Object.keys(after.watches).filter((one) =>
          after.ended.includes(one as WatchId),
        );
        expect(both, "no watch is both live and ended").toEqual([]);
        const saved = [
          ...(after.catchUp._tag === "armed" ? [after.catchUp.timer] : []),
          ...Object.values(after.watches).flatMap((one) =>
            one.pace._tag === "early" && one.pace.deadline._tag === "set"
              ? [one.pace.deadline.timer]
              : [],
          ),
        ].filter((ref) => !fired.has(ref));
        expect(saved.toSorted(), "the saved timers are the live ones").toEqual(
          [...live].toSorted(),
        );
      }
      for (const watch of pool) {
        const expected = (counted.get(watch) ?? []).filter(
          (one, n, all) => n === 0 || canonical(one) !== canonical(all[n - 1]!),
        );
        expect(answeredEvents.get(watch) ?? [], `${watch}'s answers`).toEqual(expected);
      }
    }),
  check(100, 1000),
);
