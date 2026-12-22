// JR1 to JR5: the joint read, one request for the reads of several watches of one asker, with one reply that says how each ended. JR1 to JR4
// run `step` on recording ports, which leave out the journal, the askers' own access and timers that really fire; JR5 runs the real program
// on one memory journal. How the host answers a joint read is JR6 and JR7 in `fabrikalfa/app`, and the records, the access and the restarts on
// a real project file are LJ9 and LJ14 to LJ19 there.
import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, DateTime, Duration, Effect, Schema } from "effect";

import * as listener from "./listener.fab.ts";
import type { Ends, Heard, Limits, Listening, Reason, Subject, WatchId } from "./listener.fab.ts";
import {
  about,
  accounts,
  alone as aloneMsg,
  answer,
  argsOf,
  at,
  between,
  type Call,
  cancel,
  catchUp,
  catchUpOf,
  deliver,
  emitted,
  ended,
  everyWatchOf,
  failure,
  hashOf,
  id,
  lab,
  MINUTE,
  newLife,
  only,
  pick,
  type ReadAll,
  readOf,
  replyOf,
  REPO,
  type Request,
  requestOf,
  SECOND,
  SEED,
  started,
  watchMsg,
  watchOf,
  wide,
} from "./listener.test-support.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: SEED },
});

const flip = Arbitrary.schema(Schema.Boolean);
const reviews = (number: number): Subject => ({ _tag: "reviews", repository: REPO, number });
const stepId = (text: string) => Program.DeliveryId.make(text);
const saved = Schema.toCodecJson(listener.Listening);
const REASONS = ["unavailable", "tooMany", "subject"] as const satisfies ReadonlyArray<Reason>;

const bounds: Limits = {
  repo: REPO,
  minimum: Duration.seconds(1),
  catchUp: Duration.hours(24),
};

type Ref = Extract<Call, { _tag: "arm" }>["ref"];
/** The timer of an early watch's saved deadline and when it is due, or none. */
const deadlineOf = (model: Listening, watch: WatchId) => {
  const pace = model.watches[watch]?.pace;
  return pace?._tag === "early" && pace.deadline._tag === "set"
    ? { ref: pace.deadline.timer, due: DateTime.toEpochMillis(pace.deadline.due) }
    : undefined;
};
const fired = (ref: Ref, step: string, now: number): Heard => ({
  _tag: "Timeout",
  ref,
  step: stepId(step),
  now: at(now),
});
const isReading = (model: Listening, watch: WatchId) =>
  model.watches[watch]?.read._tag === "reading";
/** The watches of a request, by name. */
const namesOf = ({ watches }: Request) => watches.map(({ watch }) => watch);
const readBy = (calls: ReadonlyArray<Call>) =>
  only(calls, "read")
    .map((call) => call.read.watch)
    .toSorted();

const byFirst = (a: { watches: ReadonlyArray<string> }, b: { watches: ReadonlyArray<string> }) =>
  a.watches[0]! < b.watches[0]! ? -1 : 1;

/** How one watch's read ended, as a joint reply says it. */
type End =
  | { readonly kind: "same" | "rest" }
  | { readonly kind: "changed"; readonly answer: Schema.Json }
  | { readonly kind: "failed"; readonly reason: Reason };

/** The lists of one joint reply, each watch in the one its end names. */
const listed = (ends: ReadonlyMap<WatchId, End>): Omit<Ends, "step"> => {
  const of = <T>(choose: (end: End, watch: WatchId) => ReadonlyArray<T>) =>
    [...ends].flatMap(([watch, end]) => choose(end, watch));
  return {
    same: of((end, watch) => (end.kind === "same" ? [watch] : [])),
    changed: of((end, watch) =>
      end.kind === "changed" ? [{ watch, answer: end.answer, hash: hashOf(end.answer) }] : [],
    ),
    failed: of((end, watch) => (end.kind === "failed" ? [{ watch, reason: end.reason }] : [])),
    rest: of((end, watch) => (end.kind === "rest" ? [watch] : [])),
  };
};

// JR1. Plants: group by nothing, and watches of two askers are asked together; group the watches with no number, and people nobody told apart share a read; or arm a timer for each watch, and one reply arms several. (Law:
// each watch is a request of its own before the joint read.)
it.effect.prop(
  "JR1 property: a catch-up, a delivery about the repository, a new life's pass and a deadline that several watches share ask one request for each asker with a watch to read, single for one watch and joint for more, with each watch's saved hash; a watch with no asker number is always asked by itself; a watch being read is in none; and a reply to a request arms at most one timer",
  {
    watches: Arbitrary.array(
      // (asker 0 stands for a watch saved before there was a number)
      Arbitrary.all({ asker: between(0, 3), early: flip, busy: pick([false, false, false, true]) }),
      { minLength: 1, maxLength: 30 },
    ),
    pace: pick(["shared", "early", "mixed", "mixed"] as const),
    by: pick(["catch-up", "delivery", "new life", "deadline"] as const),
    ends: Arbitrary.array(pick(["same", "changed", "failed", "rest"] as const), {
      minLength: 30,
      maxLength: 30,
    }),
  },
  ({ watches, pace, by, ends }) =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      const every = 10 * MINUTE;
      const all = watches.map((each, n) => ({
        ...each,
        w: id(`w${n}`),
        early: pace === "mixed" ? each.early : pace === "early",
      }));
      for (const [n, { w, asker, early }] of all.entries())
        yield* f.send(
          watchMsg(
            w,
            reviews(n + 1),
            0,
            early ? Duration.millis(every) : undefined,
            asker || undefined,
          ),
        );
      const idle = all.filter(({ busy }) => !busy);
      for (const { w } of idle) yield* f.send(answer(readOf(w, w), { of: w }));
      f.asked();
      f.take();

      /** One request for each asker among these, as the contract counts them, and the hash each watch saved. */
      const wanted = (of: typeof all) => {
        const by = (asker: number) => of.filter((each) => each.asker === asker).map(({ w }) => w);
        return [...by(0).map((w) => [w]), ...[1, 2, 3].map(by)]
          .filter((own) => own.length > 0)
          .map((own) => ({ joint: own.length > 1, watches: own.toSorted() }))
          .toSorted(byFirst);
      };
      const plain = (requests: ReadonlyArray<Request>) =>
        requests
          .map((each) => ({ joint: each.joint, watches: namesOf(each).toSorted() }))
          .toSorted(byFirst);

      /** Answers every request with the drawn ends, and gives how many timers each reply armed. */
      const reply = Effect.fnUntraced(function* (requests: ReadonlyArray<Request>, now: number) {
        for (const [k, request] of requests.entries()) {
          f.take();
          if (request.joint) {
            const each = new Map(
              namesOf(request).map((w, n): [WatchId, End] => {
                const kind = ends[(n + k) % ends.length]!;
                return [
                  w,
                  kind === "changed"
                    ? { kind, answer: { new: w } }
                    : kind === "failed"
                      ? { kind, reason: "unavailable" }
                      : { kind },
                ];
              }),
            );
            yield* f.send(ended(request.step, listed(each), now, `r${k}-${now}`));
          } else
            yield* f.send(answer(readOf(request.step, namesOf(request)[0]!), { of: "x" }, now));
          expect(only(f.take(), "arm").length, "timers one reply arms").toBeLessThanOrEqual(1);
        }
      });

      if (by === "deadline") {
        // (a catch-up first: its replies give each asker's early watches one timer)
        yield* f.send(catchUp("c", 1));
        yield* reply(f.asked(), 2);
        const single = f.asked();
        for (const one of single)
          yield* f.send(answer(readOf(one.step, namesOf(one)[0]!), { of: "x" }, 2));
        const model = f.model();
        const refs = [
          ...new Set(
            idle.flatMap(({ w }) => (isReading(model, w) ? [] : (deadlineOf(model, w)?.ref ?? []))),
          ),
        ];
        for (const [n, ref] of refs.entries()) {
          const before = f.model();
          const own = idle.filter(({ w }) => deadlineOf(before, w)?.ref === ref);
          const { due } = deadlineOf(before, own[0]!.w)!;
          const now = Math.max(...own.map(({ w }) => deadlineOf(before, w)!.due), due);
          f.asked();
          yield* f.send(fired(ref, `t${n}`, now));
          expect(plain(f.asked()), "the watches this timer is for").toEqual(
            wanted(own.filter(({ w }) => !isReading(before, w))),
          );
        }
        return;
      }

      const now = MINUTE;
      if (by === "catch-up") yield* f.send(catchUp("c", now));
      if (by === "delivery") yield* f.send(deliver("d", wide(REPO), now));
      if (by === "new life") {
        yield* f.send(newLife("life", now));
        const busy = all.filter((each) => each.busy);
        if (busy.length > 0) expect(f.asked(), "not before the old reads end").toEqual([]);
        for (const { w } of busy) yield* f.send(answer(readOf(w, w), { of: w }, now));
      }
      const requests = f.asked();
      const read = by === "new life" ? all : idle;
      expect(plain(requests), "one request for each asker").toEqual(wanted(read));
      for (const { joint, watches: asked } of requests)
        if (joint)
          for (const { watch, hash } of asked)
            expect(hash, "with the hash of what it last answered").toBe(hashOf({ of: watch }));
      yield* reply(requests, now + 1);
    }),
  check(60, 400),
);

/** What a watch last heard, before the joint read the law looks at. */
const EARLIER = ["waiting", "tooMany", "seen", "known", "no hash"] as const;
/** A small answer, saved whole, and a large one, saved as its hash and outline. */
const small = (n: number) => ({ n, state: "open" });
const large = (n: number) => ({ n, text: "d".repeat(3000) });

// JR2. Plants: let `same` keep the old `checked`; or treat `rest` as failed, and the watch is due with no read asked.
it.effect.prop(
  "JR2 property: a joint reply leaves each watch and tells each event as the same ends do as single replies, whatever the watch heard before, a delivery during the read and a credit included, but for the timer's name; `same` tells nothing and moves the last check; `same` for a watch with no answer saved, and `rest`, ask one single read each and nothing else, and a short reply does so for every watch",
  {
    watches: Arbitrary.array(
      Arbitrary.all({
        earlier: pick(EARLIER),
        end: pick(["same", "same", "changed", "equal", "failed", "rest"] as const),
        reason: pick(REASONS),
        early: flip,
        every: pick([MINUTE, 2 * MINUTE, 10 * MINUTE]),
        delivered: pick(["no", "no", "before", "during"] as const),
        by: accounts,
        shown: flip,
      }),
      { minLength: 2, maxLength: 6 },
    ),
    /** The host may say only that every watch is to be read alone. */
    short: pick([false, false, false, true]),
    asked: between(1, 5 * MINUTE),
    took: between(0, MINUTE),
  },
  ({ watches, short, asked, took }) =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      const now = asked + took;
      const all = watches.map((each, n) => ({ ...each, n, w: id(`w${n}`) }));
      const last = (each: (typeof all)[number]) =>
        each.earlier === "known" ? large(each.n) : small(each.n);
      for (const each of all) {
        const { w, n, early, every } = each;
        yield* f.send(
          watchMsg(w, reviews(n + 1), 0, early ? Duration.millis(every) : undefined, 1),
        );
        yield* f.send(
          each.earlier === "waiting"
            ? failure(readOf(w, w), 0)
            : each.earlier === "tooMany"
              ? failure(readOf(w, w), 0, "tooMany")
              : answer(readOf(w, w), last(each)),
        );
      }
      // (a state saved before the hash was kept has none)
      const model = f.model();
      f.reopen({
        ...model,
        watches: Object.fromEntries(
          Object.entries(model.watches).map(([w, watch]) => {
            const { seen } = watch;
            if (seen._tag !== "seen" || all.find((each) => each.w === w)!.earlier !== "no hash")
              return [w, watch];
            const { answer: kept, checked } = seen;
            return [w, { ...watch, seen: { _tag: "seen" as const, answer: kept, checked } }];
          }),
        ),
      });
      const told = (each: (typeof all)[number], step: string) => {
        const shows = each.shown ? { state: "new" } : { state: "never" };
        return deliver(step, about(reviews(each.n + 1), shows, each.by), asked - 1);
      };
      // A delivery before the read leaves a credit, and its own read fails.
      for (const each of all)
        if (each.delivered === "before") {
          const step = `before${each.n}`;
          yield* f.send(told(each, step), failure(readOf(step, each.w), asked - 1));
        }
      f.asked();
      yield* f.send(catchUp("c", asked));
      const [request, ...others] = f.asked();
      expect(others, "one request").toEqual([]);
      expect(request?.joint, "for all of them").toBe(true);
      expect(
        request?.watches.map(({ hash }) => hash),
        "with each saved hash",
      ).toEqual(
        all.map((each) =>
          each.earlier === "seen" || each.earlier === "known" ? hashOf(last(each)) : undefined,
        ),
      );
      for (const each of all)
        if (each.delivered === "during") yield* f.send(told(each, `during${each.n}`));
      f.asked();
      f.take();

      const before = f.model();
      const has = (each: (typeof all)[number]) =>
        each.earlier !== "waiting" && each.earlier !== "tooMany";
      const changed = (each: (typeof all)[number]) => ({ ...last(each), state: "new" });
      const alone = (each: (typeof all)[number]) =>
        short || each.end === "rest" || (each.end === "same" && !has(each));
      const endOf = (each: (typeof all)[number]): End => {
        if (each.end === "rest") return { kind: "rest" };
        if (each.end === "failed") return { kind: "failed", reason: each.reason };
        if (each.end === "changed") return { kind: "changed", answer: changed(each) };
        // (the host says `same` only to a hash it was given)
        return each.end === "same" && each.earlier !== "no hash"
          ? { kind: "same" }
          : { kind: "changed", answer: last(each) };
      };
      /** The listener after these ends, each told by itself with today's single replies. */
      const singles = Effect.gen(function* () {
        for (const each of all) {
          if (alone(each)) continue;
          const read = readOf("c", each.w);
          yield* f.send(
            each.end === "failed"
              ? failure(read, now, each.reason, stepId("r"))
              : answer(read, each.end === "changed" ? changed(each) : last(each), now, stepId("r")),
          );
        }
        return { watches: f.model().watches, calls: f.take() };
      });
      const model1 = yield* singles;
      f.reopen(before);
      f.asked();
      yield* f.send(
        short
          ? aloneMsg(
              "c",
              all.map(({ w }) => w),
              now,
              "r",
            )
          : ended("c", listed(new Map(all.map((each) => [each.w, endOf(each)]))), now, "r"),
      );
      const calls = f.take();
      const { watches: after } = f.model();
      const unnamed = (watch: Listening["watches"][WatchId]) => {
        const { pace } = watch;
        return pace._tag === "early" && pace.deadline._tag === "set"
          ? { ...watch, pace: { ...pace, deadline: { due: pace.deadline.due } } }
          : watch;
      };
      for (const each of all) {
        const label = `${each.earlier}, ${each.end}, a delivery: ${each.delivered}`;
        const events = (of: ReadonlyArray<Call>) =>
          emitted(of).filter((event) => event.watch === each.w);
        if (alone(each)) {
          expect(events(calls), label + ": told nothing").toEqual([]);
          expect(after[each.w], label + ": read again alone").toEqual({
            ...before.watches[each.w]!,
            read: { _tag: "reading", step: "r", asked: at(now) },
          });
          continue;
        }
        expect(events(calls), label).toEqual(events(model1.calls));
        expect(unnamed(after[each.w]!), label).toEqual(unnamed(model1.watches[each.w]!));
        if (each.end === "same") {
          expect(events(calls), label + ": tells nothing").toEqual([]);
          expect(listener.show(f.model())[each.w]?.checked, label + ": checked").toEqual(at(asked));
        }
      }
      const singly = f
        .asked()
        .filter((each) => !each.joint)
        .flatMap(namesOf);
      for (const each of all)
        if (alone(each)) expect(singly, `${each.w} is asked by itself`).toContain(each.w);
      expect(readBy(calls), "and no other read but the ones a delivery wants").toEqual(
        [...all.filter(alone).map(({ w }) => w), ...readBy(model1.calls)].toSorted(),
      );
      expect(only(calls, "arm").length, "one timer at most").toBeLessThanOrEqual(1);
    }),
  check(150, 1000),
);

/** One thing that happens between a joint read and its reply. */
const Turn = Arbitrary.all({
  kind: pick([
    "catch-up",
    "delivery",
    "new life",
    "cancel",
    "cancel",
    "cancel",
    "restart",
    "stale",
    "reply",
    "reply",
    "reply",
    "short reply",
    "short reply",
  ] as const),
  n: between(0, 100),
  ends: Arbitrary.array(pick(["same", "changed", "failed", "large", "rest"] as const), {
    minLength: 5,
    maxLength: 5,
  }),
});

// JR3. Plants: match a reply by its watch and not its step, and a reply of an older read ends a newer one; skip `rest` for a closing watch, and
// its place is never freed; leave a watch whose answer was too large out of what follows, and the delivery or the new life that came meanwhile is
// lost; or let a short reply end every read of its step, and a watch of another request is read twice, or its place is freed while its read runs.
it.effect.prop(
  "JR3 property: over any drawn run of catch-ups, deliveries, cancels, new lives, restarts and joint replies for two askers, a reply counts for each watch by itself: a repeated reply, or one of an older read, changes nothing; a canceled watch's place is freed by the reply that names it, in whichever list or by its number in a short reply, and once; a short reply reads each watch of its own request alone, and leaves every other read of that step as it is; a watch a delivery touched during its read is read once more, though its answer was too large; and a new life's pass comes once, after the last read of the life before, with a `rest` counted as ended",
  {
    askers: Arbitrary.array(between(1, 2), { minLength: 2, maxLength: 5 }),
    turns: Arbitrary.array(Turn, { minLength: 4, maxLength: 24 }),
  },
  ({ askers, turns }) =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      // What the contract says of each open watch: its read in flight, whether a new life waits for it, whether a delivery wants one more.
      interface Open {
        reading?: string;
        waited: boolean;
        more: boolean;
        /** Told that its last answer was too large: it has no answer saved, so `same` says nothing of it. */
        large?: boolean;
      }
      const open = new Map<WatchId, Open>();
      const closing = new Map<WatchId, string>();
      const unread = new Set<WatchId>();
      let owed: Array<Request> = [];
      const past: Array<Heard> = [];
      const askerOf = (w: WatchId) => askers[Number(w.slice(1))]!;
      for (const [n, asker] of askers.entries()) {
        const w = id(`w${n}`);
        yield* f.send(watchMsg(w, reviews(n + 1), 0, undefined, asker));
        yield* f.send(answer(readOf(w, w), "first"));
        open.set(w, { waited: false, more: false });
      }
      f.asked();
      f.take();
      const idle = () => [...open].flatMap(([w, one]) => (one.reading === undefined ? [w] : []));
      const sorted = <A>(all: ReadonlyArray<A>) =>
        all.toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
      /** Holds the reads a step asked to the ones wanted: some alone, the others together, an asker at a time. */
      const settle = (
        step: string,
        alone: ReadonlyArray<WatchId>,
        together: ReadonlyArray<WatchId>,
        why: string,
      ) => {
        const requests = f.asked();
        const groups = [1, 2]
          .map((asker) => together.filter((w) => askerOf(w) === asker).toSorted())
          .filter((group) => group.length > 0);
        expect(
          sorted(requests.map((each) => ({ step: each.step, watches: namesOf(each).toSorted() }))),
          why,
        ).toEqual(
          sorted([...alone.map((w) => [w]), ...groups].map((watches) => ({ step, watches }))),
        );
        for (const w of [...alone, ...together]) {
          open.set(w, { ...open.get(w), reading: step, waited: false, more: false });
          unread.delete(w);
        }
        owed.push(...requests);
        const model = f.model();
        expect(model.closing ?? {}, why + ": the places kept").toEqual(Object.fromEntries(closing));
        for (const [w, { reading }] of open) {
          const { read } = model.watches[w]!;
          expect(read._tag === "reading" ? read.step : undefined, why + `: ${w}'s read`).toBe(
            reading,
          );
        }
      };
      /** Whether the last read a new life waits for has just ended. */
      const over = (waited: boolean) => waited && [...open.values()].every((each) => !each.waited);
      /** Holds a reply to what it names, in the contract's words, and the reads it asks to the ones that follow. */
      const replies = Effect.fnUntraced(function* (
        request: Request,
        ends: ReadonlyMap<WatchId, End>,
        reply: Heard,
        step: string,
      ) {
        past.push(reply);
        const before = f.model();
        yield* f.send(reply);
        const alone: Array<WatchId> = [];
        const again: Array<WatchId> = [];
        const told: Array<WatchId> = [];
        let waited = false;
        for (const [each, end] of ends) {
          if (closing.get(each) === request.step) {
            closing.delete(each);
            continue;
          }
          const one = open.get(each);
          if (one?.reading !== request.step) continue;
          waited ||= one.waited;
          const large = end.kind === "failed" && end.reason === "tooMany";
          if (end.kind === "rest" || (end.kind === "same" && one.large)) alone.push(each);
          else if (one.more && !one.waited) again.push(each);
          if (end.kind === "changed" || (large && !one.large)) told.push(each);
          open.set(each, {
            waited: false,
            more: false,
            large: large || (one.large === true && end.kind !== "changed"),
          });
        }
        const others = (over(waited) ? idle() : again).filter((each) => !alone.includes(each));
        expect(
          emitted(f.take())
            .map((event) => event.watch)
            .toSorted(),
          `${step}: each change once, and none of a canceled watch`,
        ).toEqual(told.toSorted());
        settle(step, alone, others, `${step}: a reply to ${request.step}`);
        for (const each of open.keys())
          if (!ends.has(each) && !others.includes(each))
            expect(f.model().watches[each], `${each} is not in it`).toEqual(before.watches[each]);
      });

      const play = Effect.fnUntraced(function* (
        turn: typeof Turn extends Arbitrary.Arbitrary<infer A> ? A : never,
        n: number,
      ) {
        const step = `s${n}`;
        const now = n + 1;
        const live = [...open.keys()];
        const w = live[turn.n % Math.max(1, live.length)];
        f.take();
        switch (turn.kind) {
          case "catch-up": {
            yield* f.send(catchUp(step, now));
            return settle(step, [], idle(), `${step}: a catch-up`);
          }
          case "delivery": {
            if (w === undefined) return;
            const one = open.get(w)!;
            yield* f.send(deliver(step, about(reviews(Number(w.slice(1)) + 1)), now));
            if (one.reading === undefined) return settle(step, [], [w], `${step}: a delivery`);
            one.more = true;
            return settle(step, [], [], `${step}: a delivery during the read`);
          }
          case "new life": {
            unread.clear();
            for (const each of live) unread.add(each);
            yield* f.send(newLife(step, now));
            const waiting = live.filter((each) => open.get(each)!.reading !== undefined);
            settle(step, [], waiting.length === 0 ? live : [], `${step}: a new life`);
            for (const each of waiting) open.get(each)!.waited = true;
            return;
          }
          case "cancel": {
            if (w === undefined) return;
            const { reading, waited } = open.get(w)!;
            open.delete(w);
            unread.delete(w);
            if (reading !== undefined) closing.set(w, reading);
            yield* f.send(cancel(w, step, now));
            return settle(step, [], over(waited) ? idle() : [], `${step}: a cancel of ${w}`);
          }
          case "restart": {
            const model = f.model();
            const text = JSON.stringify(yield* Schema.encodeEffect(saved)(model));
            const back = yield* Schema.decodeUnknownEffect(saved)(JSON.parse(text));
            expect(back, "written and read back").toEqual(model);
            f.reopen(back);
            return;
          }
          case "stale": {
            const old = past[turn.n % Math.max(1, past.length)];
            if (old === undefined) return;
            const before = f.model();
            yield* f.send(old);
            expect(f.take(), `${step}: a reply again does nothing`).toEqual([]);
            expect(f.model(), `${step}: a reply again changes nothing`).toEqual(before);
            return;
          }
          case "reply": {
            const request = owed[turn.n % Math.max(1, owed.length)];
            if (request === undefined) return;
            owed = owed.filter((each) => each !== request);
            const ends = new Map(
              namesOf(request).map((each, k): [WatchId, End] => {
                const kind = turn.ends[k % turn.ends.length]!;
                return [
                  each,
                  kind === "changed"
                    ? { kind, answer: n }
                    : kind === "failed"
                      ? { kind, reason: "refused" }
                      : kind === "large"
                        ? { kind: "failed", reason: "tooMany" }
                        : { kind },
                ];
              }),
            );
            // (a single request's reply is told in the same words: how the host answers it is not what this law asks)
            return yield* replies(
              request,
              ends,
              ended(request.step, listed(ends), now, step),
              step,
            );
          }
          case "short reply": {
            const joint = owed.filter((each) => each.joint);
            const request = joint[turn.n % Math.max(1, joint.length)];
            if (request === undefined) return;
            const asked = namesOf(request);
            owed = owed.filter((each) => each !== request);
            return yield* replies(
              request,
              new Map(asked.map((each): [WatchId, End] => [each, { kind: "rest" }])),
              aloneMsg(request.step, asked, now, step),
              step,
            );
          }
        }
      });
      let n = 0;
      // (a run starts with every watch in one read, so a drawn turn finds a read to cancel or to answer)
      yield* play({ kind: "catch-up", n: 0, ends: [] }, n++);
      for (const turn of turns) yield* play(turn, n++);
      // Every read still in flight ends, and none is owed after. (a read asked alone ends `changed`: `same` for a watch with no answer is asked again)
      for (let left = 0; left < 60 && owed.length > 0; left += 1)
        yield* play(
          { kind: "reply", n: 0, ends: ["changed", "same", "failed", "same", "same"] },
          n++,
        );
      expect([...unread], "no watch is left unread after the newest life").toEqual([]);
      expect(owed, "no read is owed").toEqual([]);
      expect(f.model().closing, "and no place is kept").toBeUndefined();
      expect(idle()).toEqual([...open.keys()]);
    }),
  check(150, 1200),
);

// JR3. Plant: let a short reply free every closing watch of its step.
it.effect(
  "JR3 vector: with 30 watches, 2 of one asker and 28 of another, a catch-up and a cancel of the 28, the first asker's short reply frees no place, so 28 more requests are refused; the other's own short reply frees them all",
  () =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      const all = Array.from({ length: 30 }, (_, n) => id(`w${n}`));
      const [ours, theirs] = [all.slice(0, 2), all.slice(2)];
      for (const [n, w] of all.entries()) {
        yield* f.send(watchMsg(w, reviews(n + 1), 0, undefined, n < 2 ? 1 : 2));
        yield* f.send(answer(readOf(w, w), n));
      }
      f.asked();
      yield* f.send(catchUp("c", 1));
      expect(f.asked().map(namesOf), "one request for each asker").toEqual([ours, theirs]);
      for (const w of theirs) yield* f.send(cancel(w, `cancel-${w}`, 2));
      f.take();
      yield* f.send(aloneMsg("c", ours, 3, "short"));
      const places = Object.fromEntries(theirs.map((w) => [w, "c"]));
      expect(f.model().closing, "the 28 places are held").toEqual(places);
      expect(f.asked().map(namesOf), "the two are read alone").toEqual(ours.map((w) => [w]));
      f.take();
      for (const w of theirs) yield* f.send(watchMsg(id(`new-${w}`), reviews(1), 4));
      expect(emitted(f.take()).map(({ _tag }) => _tag)).toEqual(theirs.map(() => "refused"));
      yield* f.send(aloneMsg("c", theirs, 5, "late"));
      expect(f.model().closing, "their own reply frees them").toBeUndefined();
      expect(f.take(), "and asks and tells nothing").toEqual([]);
    }),
);

// JR3. Plant: match a short reply by its step and asker alone.
it.effect.each(["kept", "canceled"] as const)(
  "JR3 vector: when one step asks one watch alone and two others of the same asker together, the short reply to the two reads those two alone; the first one, %s, stays as it is until its own reply",
  (first) =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      const [w0, w1, w2] = [id("w0"), id("w1"), id("w2")];
      for (const [n, w] of [w0, w1, w2].entries()) {
        yield* f.send(watchMsg(w, reviews(n + 1), 0, undefined, 1));
        yield* f.send(answer(readOf(w, w), n));
      }
      // The delivery wants one more read of each, and the reply leaves the first one out.
      yield* f.send(catchUp("c", 1), deliver("d", wide(REPO), 2));
      f.asked();
      yield* f.send(ended("c", { same: [w1, w2], rest: [w0] }, 3, "r"));
      expect(f.asked().map(namesOf), "asked in one step").toEqual([[w0], [w1, w2]]);
      if (first === "canceled") yield* f.send(cancel(w0, "cancel", 4));
      const before = f.model();
      yield* f.send(aloneMsg("r", [w1, w2], 5, "s"));
      expect(f.asked().map(namesOf), "only the two").toEqual([[w1], [w2]]);
      expect(f.model().closing, "its place").toEqual(before.closing);
      expect(before.closing).toEqual(first === "canceled" ? { w0: "r" } : undefined);
      expect(f.model().watches[w0], "its read").toEqual(before.watches[w0]);
      yield* f.send(answer(readOf("r", w0), 0, 6));
      expect(f.model().closing, "its own reply frees it").toBeUndefined();
      if (first === "kept") expect(isReading(f.model(), w0), "or ends its read").toBe(false);
    }),
);

// JR4. Plants: disarm a shared timer at a cancel, and the others have none; drop the later watches when it fires; or keep a deadline whose timer
// fired by an early clock, and a failed read leaves the watch with a timer that is spent.
it.effect.prop(
  "JR4 property: early watches answered together wait on one timer, for the first of them; when it fires, on time, late or by an early clock, each of its watches that is due is read with it and the later ones wait on one new timer; a cancel leaves the others' timer; so no watch is read before its due time but the first when the clock is early, and none is left without a timer that will still fire by then",
  {
    everies: Arbitrary.array(pick([MINUTE, MINUTE, MINUTE + 1, 2 * MINUTE, 5 * MINUTE]), {
      minLength: 2,
      maxLength: 6,
    }),
    rounds: Arbitrary.array(
      Arbitrary.all({
        off: pick([0, 0, -1, -700, 1, 90 * SECOND]),
        ends: Arbitrary.array(pick(["same", "changed", "failed", "failed", "rest"] as const), {
          minLength: 6,
          maxLength: 6,
        }),
        took: pick([0, 3, 2 * SECOND]),
        cancel: pick([undefined, undefined, 0, 1, 2]),
        when: pick(["before", "after"] as const),
      }),
      { minLength: 2, maxLength: 10 },
    ),
  },
  ({ everies, rounds }) =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      const all = everies.map((_, n) => id(`w${n}`));
      const live = new Map<Ref, number>();
      const note = () => {
        const calls = f.take();
        for (const call of calls) {
          if (call._tag === "arm") live.set(call.ref, call.at);
          // (a timer that fired may be stopped too, which does nothing)
          if (call._tag === "disarm") live.delete(call.ref);
        }
        const model = f.model();
        const saves = new Set<Ref>();
        for (const w of everyWatchOf(model)) {
          const deadline = deadlineOf(model, w);
          if (deadline && live.has(deadline.ref)) saves.add(deadline.ref);
          if (isReading(model, w)) continue;
          expect(
            live.get(deadline!.ref) ?? Infinity,
            `${w} has a timer that will fire by its due time`,
          ).toBeLessThanOrEqual(deadline!.due);
        }
        if (model.catchUp._tag === "armed") saves.add(model.catchUp.timer);
        expect([...live.keys()].toSorted(), "no timer waits for nobody").toEqual(
          [...saves].toSorted(),
        );
        return calls;
      };
      for (const [n, w] of all.entries())
        yield* f.send(watchMsg(w, reviews(n + 1), 0, Duration.millis(everies[n]!), 1));
      for (const w of all) yield* f.send(answer(readOf(w, w), "first"));
      yield* f.send(catchUp("c", 0));
      f.asked();
      yield* f.send(
        ended("c", listed(new Map(all.map((w): [WatchId, End] => [w, { kind: "same" }]))), 0, "r"),
      );
      note();
      expect(new Set(all.map((w) => deadlineOf(f.model(), w)!.ref)).size, "one timer").toBe(1);
      expect(live.size, "beside the catch-up's").toBe(2);

      let now = 0;
      for (const [k, round] of rounds.entries()) {
        const drop = Effect.gen(function* () {
          const left = everyWatchOf(f.model());
          if (round.cancel === undefined || left.length < 2) return;
          yield* f.send(cancel(left[round.cancel % left.length]!, `x${k}`, now));
          note();
        });
        if (round.when === "before") yield* drop;
        const catching = f.model().catchUp;
        const next = [...live]
          .filter(([ref]) => catching._tag !== "armed" || ref !== catching.timer)
          .toSorted(([, a], [, b]) => a - b)[0];
        if (next === undefined) break;
        const [ref, set] = next;
        now = Math.max(now, set + round.off);
        const before = f.model();
        const own = everyWatchOf(before).flatMap((w) => {
          const deadline = deadlineOf(before, w);
          return deadline?.ref === ref && !isReading(before, w) ? [{ w, due: deadline.due }] : [];
        });
        const first = Math.min(...own.map(({ due }) => due));
        live.delete(ref);
        f.asked();
        yield* f.send(fired(ref, `t${k}`, now));
        const calls = note();
        expect(readBy(calls), `round ${k}: the ones that are due`).toEqual(
          own
            .filter(({ due }) => due <= Math.max(first, now))
            .map(({ w }) => w)
            .toSorted(),
        );
        expect(only(calls, "arm").length, "one new timer at most").toBeLessThanOrEqual(1);
        if (round.when === "after") yield* drop;
        now += round.took;
        // Each request is answered, the single ones a `rest` asks too.
        for (let turn = 0, owed = f.asked(); owed.length > 0; owed = f.asked(), turn += 1)
          for (const [i, request] of owed.entries()) {
            const ends = new Map(
              namesOf(request).map((w, n): [WatchId, End] => {
                const kind = turn > 0 ? "failed" : round.ends[n % round.ends.length]!;
                return [
                  w,
                  kind === "changed"
                    ? { kind, answer: k }
                    : kind === "failed"
                      ? { kind, reason: "unavailable" }
                      : { kind },
                ];
              }),
            );
            yield* f.send(ended(request.step, listed(ends), now, `r${k}-${turn}-${i}`));
            expect(only(note(), "arm").length, "one timer for a reply").toBeLessThanOrEqual(1);
          }
      }
    }),
  check(100, 800),
);

// JR5. Plants: group the watches with no number, and they are asked together; or always ask the joint read, and a host with no such member, or one of another contract, gets no read at all.
it.effect.prop(
  "JR5 scenario: the real program asks one joint read of two watches of a host that can answer one; of a host that has no such member, or one of another contract, it asks two single reads, and so it does of any host for watches that do not say who asked",
  {
    host: pick(["can", "can", "has no member", "has another contract"] as const),
    named: flip,
  },
  ({ host, named }) =>
    Effect.gen(function* () {
      const joint: Array<typeof listener.readAll.input.Type> = [];
      const member: ReadAll = {
        contract: host === "can" ? listener.readAll : { ...listener.readAll },
        call: (input) =>
          Effect.sync(() => {
            joint.push(input);
          }),
      };
      const { calls, life } = yield* lab(
        argsOf(Duration.seconds(10), Duration.minutes(5)),
        undefined,
        undefined,
        host === "has no member" ? undefined : member,
      );
      const watches = ["w0", "w1"];
      const request = requestOf(reviews(1));
      const identity = { _tag: "somebody" };
      const together = host === "can" && named;
      yield* life(watches.map((w) => watchOf(w, request, named ? identity : undefined)));
      yield* life(calls.splice(0).map((call) => replyOf(call, { of: call.read.watch })));
      calls.splice(0);
      yield* life([catchUpOf("c")]);
      expect(
        calls.map(({ read }) => read),
        "the single reads",
      ).toEqual(together ? [] : watches.map((w) => readOf("c", id(w))));
      expect(
        joint.map(({ token: _token, ...asked }) => asked),
        "the joint one",
      ).toEqual(
        together
          ? [
              {
                step: "c",
                asker: listener.numberOf(JSON.stringify(identity)),
                watches: watches.map((w) => ({ watch: w, request, hash: hashOf({ of: w }) })),
              },
            ]
          : [],
      );
    }).pipe(Effect.scoped),
  check(12, 60),
);
