// LW13 to LW20: what a webhook delivery does to the listener. LW13 to LW15, LW17 and LW19 run `step` on recording ports; LW16's second
// law, LW18 and LW20 run the real program on one memory journal. That journal keeps a step's saved state and events out of a law's sight, so the
// account a real listener names after a stop, and beside a forged delivery, is held by RL2, RL5 and RL6 in `fabrikalfa/app`. Every delivery
// and account here is made up.
import { expect, it } from "@effect/vitest";
import { Journal } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Duration, Effect, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import * as listener from "./listener.fab.ts";
import type { Delivered, Heard, Msg, ReadId, Subject, WatchId } from "./listener.fab.ts";
import {
  about,
  type Account,
  accounts,
  answer,
  answers,
  argsOf,
  type Asked,
  at,
  Before,
  befores,
  between,
  bytesOf,
  type Call,
  canonical,
  catchUp,
  deliver,
  deliveredOf,
  emitted,
  everies,
  failure,
  hashOf,
  id,
  type Input,
  lab,
  limits,
  MINUTE,
  newLife,
  only,
  type Origin,
  OTHER,
  pick,
  program,
  readOf,
  reordered,
  replyOf,
  REPO,
  requestOf,
  SECOND,
  SEED,
  started,
  subjectIn,
  tokens,
  trusting,
  watchMsg,
  watchOf,
  wide,
} from "./listener.test-support.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: SEED },
});

const flip = Arbitrary.schema(Schema.Boolean);

/** A change request, its reviews, another number and two commits: near neighbors, so a drawn watch is often one a delivery only almost names. */
const near: ReadonlyArray<Subject> = [
  { _tag: "changeRequest", repository: REPO, number: 1 },
  { _tag: "changeRequest", repository: REPO, number: 2 },
  { _tag: "reviews", repository: REPO, number: 1 },
  { _tag: "checks", repository: REPO, commit: "a1" },
  { _tag: "checks", repository: REPO, commit: "b2" },
];

/** The same subject in another repository. */
const elsewhere = (subject: Subject): Subject => ({ ...subject, repository: OTHER });

const own = (subject: Subject) => canonical({ ...subject });

// ---- LW19: which watches a delivery reads

// LW19. Plants: read every watch; or skip a watch checked less than `min-watch-interval` ago.
it.effect.prop(
  "LW19 property: a delivery reads each idle watch on its subject, or every idle watch when it is about the whole repository, once and at once, however lately the watch was checked, with the request that opened it; it reads no other watch, arms no timer and tells nothing, and one about another repository changes nothing",
  {
    bounds: limits,
    watches: Arbitrary.array(
      Arbitrary.all({ subject: pick(near), every: everies, idle: pick([true, true, false]) }),
      { minLength: 1, maxLength: 6 },
    ),
    which: between(0, 5),
    touches: pick(["watched", "near", "repository", "elsewhere", "other repository"] as const),
    stranger: pick(near),
    account: accounts,
    since: between(0, SECOND),
  },
  ({ bounds, watches, which, touches, stranger, account, since }) =>
    Effect.gen(function* () {
      const shared = { ...bounds, minimum: Duration.seconds(1) };
      const f = yield* started(shared);
      for (const [n, { subject, every, idle }] of watches.entries()) {
        const w = id(`w${n}`);
        yield* f.send(watchMsg(w, subject, 0, every));
        if (idle) yield* f.send(answer(readOf(w, w), [], 0));
      }
      f.take();
      const before = f.model();
      const chosen = watches[which % watches.length]!.subject;
      const told: Delivered =
        touches === "watched"
          ? about(chosen, undefined, account)
          : touches === "near"
            ? about(stranger, undefined, account)
            : touches === "elsewhere"
              ? about(elsewhere(chosen), undefined, account)
              : wide(touches === "repository" ? REPO : OTHER, account);
      yield* f.send(deliver("github:d", told, since));
      const subject = touches === "watched" ? chosen : touches === "near" ? stranger : undefined;
      const touched = (one: Subject) =>
        touches === "repository" || (subject !== undefined && own(one) === own(subject));
      const calls = f.take();
      expect(only(calls, "read"), "the touched idle watches, once each").toEqual(
        watches.flatMap(({ subject: one, every, idle }, n) =>
          idle && touched(one)
            ? [
                {
                  _tag: "read",
                  read: readOf("github:d", id(`w${n}`)),
                  request: requestOf(one, every),
                },
              ]
            : [],
        ),
      );
      expect(
        calls.filter((call) => call._tag !== "read"),
        "no timer and no event",
      ).toEqual([]);
      const after = f.model();
      expect({ ...after, watches: {} }, "the timer and the ended ids stay").toEqual({
        ...before,
        watches: {},
      });
      for (const [n, { subject: one }] of watches.entries())
        if (!touched(one))
          expect(after.watches[id(`w${n}`)], "an untouched watch stays as it was").toEqual(
            before.watches[id(`w${n}`)],
          );
    }),
  check(80, 600),
);

// ---- LW13: a delivery during a read

// LW13. Plant: leave a watch that is reading as it is, as the catch-up does, and no read follows.
it.effect.prop(
  "LW13 property: after one to four deliveries that touch a watch during its read, its reply, an answer or a failure, asks exactly one more read, in the reply's own step, and that read's reply asks none; a watch no delivery touched asks none",
  {
    bounds: limits,
    subject: pick(near),
    every: everies,
    deliveries: Arbitrary.array(pick(["subject", "repository"] as const), {
      minLength: 1,
      maxLength: 4,
    }),
    first: flip,
    replies: Arbitrary.array(pick(["answer", "failure"] as const), { minLength: 2, maxLength: 2 }),
    value: answers,
    account: accounts,
  },
  ({ bounds, subject, every, deliveries, first, replies, value, account }) =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      const w = id("w");
      const quiet = id("quiet");
      const other: Subject = { _tag: "reviews", repository: REPO, number: 9 };
      yield* f.send(watchMsg(w, subject, 0, every), watchMsg(quiet, other, 0));
      let read = readOf("w", w);
      if (!first) {
        yield* f.send(answer(read, value), answer(readOf("quiet", quiet), value), catchUp("c", 1));
        read = readOf("c", w);
      }
      f.take();
      // (a delivery about the whole repository touches the quiet watch too, so only a narrow run holds it still)
      const narrow = deliveries.every((kind) => kind === "subject");
      for (const [n, kind] of deliveries.entries())
        yield* f.send(
          deliver(
            `github:d${n}`,
            kind === "subject" ? about(subject, { n }, account) : wide(REPO),
            2 + n,
          ),
        );
      expect(f.take(), "nothing while the read is in flight").toEqual([]);
      const reply = (of: ReadId, now: number, kind: (typeof replies)[number]): Heard =>
        kind === "answer"
          ? answer(of, value, now, id("reply"))
          : failure(of, now, "refused", id("reply"));
      yield* f.send(reply(read, 10, replies[0]!));
      expect(only(f.take(), "read"), "one more read, by the reply's step").toEqual([
        { _tag: "read", read: readOf("reply", w), request: requestOf(subject, every) },
      ]);
      const reading = f.model().watches[w]?.read;
      expect(reading, "asked when the reply came").toEqual({
        _tag: "reading",
        step: id("reply"),
        asked: at(10),
      });
      yield* f.send(
        replies[1] === "answer"
          ? answer(readOf("reply", w), value, 20)
          : failure(readOf("reply", w), 20),
      );
      expect(only(f.take(), "read"), "and no third").toEqual([]);
      if (narrow) {
        yield* f.send(answer(readOf(first ? "quiet" : "c", quiet), value, 30));
        expect(only(f.take(), "read"), "the untouched watch asks none").toEqual([]);
      }
    }),
  check(60, 400),
);

// ---- LW14: whom an event names

const NAMES = ["lint", "tests"] as const;
const STATES = ["Pending", "Passed", "Failed"] as const;
interface Checks {
  readonly lint: number;
  readonly tests: number;
}

/** The host's answer for one state of two checks, bare or inside another object, with a field no delivery tells of. */
const answerOf = (checks: Checks, inside: boolean): Schema.Json => {
  const rows = NAMES.map((name, n) => ({ state: STATES[checks[name]]!, link: `l${n}`, name }));
  return inside ? { checks: { rows }, total: 2 } : rows;
};

/** What a delivery about one check shows: two of its fields, in either order. */
const showsOf = (name: (typeof NAMES)[number], state: number, turned: boolean): Schema.JsonObject =>
  turned ? { state: STATES[state]!, name } : { name, state: STATES[state]! };

const Checks = Arbitrary.all({ lint: between(0, 2), tests: between(0, 2) });

/** Titles of 200, 1,024 and 1,200 bytes, two of each: one a credit can hold, the longest GitHub allows, and one an outline leaves out. */
const TITLES = [200, 1024, 1200].flatMap((bytes) =>
  ["a", "b"].map((letter) => letter + "\u{1F600}".repeat(bytes / 4 - 1) + "abc"),
);

/** What an answer holds beside its checks: nothing, a title, a title and a long description, or a title and very many short texts. */
const Beside = ["nothing", "a title", "a long description", "many texts"] as const;

/** The host's answer with a title and what the run puts beside it. */
const titled = (checks: Checks, title: number, inside: boolean, beside: (typeof Beside)[number]) =>
  beside === "nothing"
    ? answerOf(checks, inside)
    : {
        state: answerOf(checks, inside),
        title: TITLES[title]!,
        ...(beside === "a long description" ? { description: "d".repeat(3000) } : {}),
        ...(beside === "many texts"
          ? { list: Array.from({ length: 60 }, (_, n) => `${n} `.repeat(20)) }
          : {}),
      };

const Turn = Arbitrary.all({
  kind: pick(["deliver", "deliver", "answer", "answer", "same", "failure"] as const),
  about: pick([
    "check",
    "check",
    "check",
    "title",
    "title",
    "title",
    "no account",
    "no shows",
    "repository",
    "stranger",
  ] as const),
  title: between(0, TITLES.length - 1),
  name: pick(NAMES),
  state: between(0, 2),
  turned: flip,
  account: accounts,
  checks: Checks,
});

// LW14. Plants: name the account on any change after a delivery; or drop the credit on a read that shows no change; or let a delivery the
// last answer already shows replace the credit; or name one on the first answer; or ask a credit's size before asking whether the last answer
// shows it; or let a watch whose answer is known by its hash alone keep a delivery.
it.effect.prop(
  "LW14 property: over any drawn run of deliveries, answers and failures, an `answered` names an account only when it is no first answer, it differs from the one before it, and it shows the watch's kept delivery; a delivery is kept until an answer shows it or a newer one about the same subject replaces or clears it, and one the last answer already shows, or one about something else, leaves it; it is also cleared, never replaced, by a delivery that says over 1,000 bytes, by one with a text over 1,100 bytes while the last answer is saved as an outline, and by any while it is saved as its hash alone",
  {
    bounds: limits,
    inside: flip,
    early: everies,
    beside: pick(Beside),
    turns: Arbitrary.array(Turn, { minLength: 4, maxLength: 24 }),
  },
  ({ bounds, inside, early, beside, turns }) =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      const w = id("w");
      const subject: Subject = { _tag: "checks", repository: REPO, commit: "a1" };
      yield* f.send(watchMsg(w, subject, 0, early));
      f.take();
      // What the law keeps: the kept delivery as what an answer must hold to show it, and the last answer.
      interface State extends Checks {
        readonly title: number;
      }
      let kept: { shown: (now: State) => boolean; account: Account } | undefined;
      let last: State | undefined;
      let asked: ReadId | undefined = readOf("w", w);
      for (const [n, turn] of turns.entries()) {
        const { name, state, title, account } = turn;
        if (turn.kind === "deliver") {
          const check = showsOf(name, state, turn.turned);
          const told: Delivered = {
            check: about(subject, check, account),
            title: about(subject, { title: TITLES[title]! }, account),
            "no account": about(subject, check),
            "no shows": about(subject, undefined, account),
            repository: wide(REPO, account),
            stranger: about({ ...subject, commit: "b2" }, check, account),
          }[turn.about];
          yield* f.send(deliver(`github:d${n}`, told, n));
          if (turn.about !== "repository" && turn.about !== "stranger") {
            const shown = (now: State) =>
              turn.about === "title"
                ? beside !== "nothing" && now.title === title
                : now[name] === state;
            // (what is saved of the last answer: all of it, an outline with no text over 1,100 bytes, or nothing to compare with)
            const compares =
              beside === "nothing" ||
              beside === "a title" ||
              (beside === "a long description" &&
                (turn.about !== "title" || Buffer.byteLength(TITLES[title]!) <= 1100));
            const repeats =
              turn.about !== "no shows" && last !== undefined && shown(last) && compares;
            const keeps =
              (turn.about === "check" || turn.about === "title") &&
              (last === undefined || compares) &&
              bytesOf({ delivery: `github:d${n}`, account, shows: told.shows }) <= 1000;
            if (!repeats) kept = keeps ? { shown, account } : undefined;
          }
        } else {
          if (asked === undefined) {
            yield* f.send(catchUp(`c${n}`, n));
            asked = only(f.take(), "read")[0]!.read;
          }
          const step = id(`reply${n}`);
          if (turn.kind === "failure") yield* f.send(failure(asked, n, "unavailable", step));
          else {
            const now: State =
              turn.kind === "same" && last !== undefined ? last : { ...turn.checks, title };
            const value = titled(now, now.title, inside, beside);
            yield* f.send(answer(asked, turn.turned ? reordered(value) : value, n, step));
            const changed =
              last === undefined ||
              now.lint !== last.lint ||
              now.tests !== last.tests ||
              (beside !== "nothing" && now.title !== last.title);
            const shown = kept !== undefined && kept.shown(now);
            const events = emitted(f.calls);
            expect(events.length, `turn ${n}: an event only on a change`).toBe(changed ? 1 : 0);
            const [event] = events;
            if (event !== undefined)
              expect(
                event._tag === "answered" && Object.hasOwn(event, "account")
                  ? event.account
                  : "unknown",
                `turn ${n}: whom it names`,
              ).toEqual(last !== undefined && shown ? kept!.account : "unknown");
            if (shown) kept = undefined;
            last = now;
          }
        }
        asked =
          only(f.take(), "read").at(-1)?.read ?? (turn.kind === "deliver" ? asked : undefined);
        expect(f.model().watches[w]?.credit?.account, `turn ${n}: the kept account`).toEqual(
          kept?.account,
        );
      }
    }),
  check(120, 1000),
);

// ---- LW15: a model host

// LW15. Plant: save the delivery's `shows` as the answer.
it.effect.prop(
  "LW15 property: with a host that goes through one to six states and its deliveries shuffled, repeated, late or lost, once every read has ended and the host was read a last time, the watch's answer is the host's, its events are the distinct consecutive answers the host gave, and each account named is one whose delivery that answer shows",
  {
    bounds: limits,
    history: Arbitrary.array(Checks, { minLength: 1, maxLength: 6 }),
    moves: Arbitrary.array(
      Arbitrary.all({ kind: pick(["advance", "deliver", "reply"] as const), n: between(0, 100) }),
      { minLength: 5, maxLength: 30 },
    ),
  },
  ({ bounds, history, moves }) =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      const w = id("w");
      const subject: Subject = { _tag: "checks", repository: REPO, commit: "a1" };
      yield* f.send(watchMsg(w, subject, 0));
      let held = 0;
      let now = 1;
      let asked: ReadId | undefined = readOf("w", w);
      f.take();
      const given: Array<{ readonly checks: Checks; readonly account: Schema.Json }> = [];
      /** The delivery of the host's nth change: its first check, told by an account of its own. */
      const accountOf = (n: number): Account => ({
        _tag: "Account",
        account: { id: n + 1, name: `a${n}` },
      });
      const nameOf = (n: number) =>
        history[n]!.lint === history[n - 1]?.lint ? ("tests" as const) : ("lint" as const);
      const reply = Effect.gen(function* () {
        if (asked === undefined) return;
        const checks = history[held]!;
        yield* f.send(answer(asked, answerOf(checks, false), now, id(`reply${now}`)));
        const calls = f.take();
        asked = only(calls, "read").at(-1)?.read;
        const differs = canonical({ ...checks }) !== canonical({ ...given.at(-1)?.checks });
        const events = emitted(calls);
        expect(
          events.map((event) => (event._tag === "answered" ? event.answer : event._tag)),
          "an event only when the host's answer changed",
        ).toEqual(differs ? [answerOf(checks, false)] : []);
        for (const event of events) {
          if (event._tag !== "answered") continue;
          given.push({ checks, account: null });
          if (event.account === undefined) continue;
          const by = history.findIndex(
            (_, n) => canonical(accountOf(n)) === canonical(event.account!),
          );
          expect(history[by]![nameOf(by)], "the named delivery is what the answer shows").toBe(
            checks[nameOf(by)],
          );
        }
      });
      for (const { kind, n } of moves) {
        now += 1;
        if (kind === "advance") held = Math.min(held + 1, history.length - 1);
        if (kind === "reply") yield* reply;
        if (kind === "deliver" && held > 0) {
          // (any change so far: the newest, an older one, or one told before)
          const change = 1 + (n % held);
          const name = nameOf(change);
          yield* f.send(
            deliver(
              `github:d${change}`,
              about(subject, showsOf(name, history[change]![name], n % 2 === 0), accountOf(change)),
              now,
            ),
          );
          asked = only(f.take(), "read").at(-1)?.read ?? asked;
        }
      }
      held = history.length - 1;
      // (a read in flight, and the one more it may owe)
      yield* reply;
      yield* reply;
      expect(asked, "no read is owed any more").toBeUndefined();
      now += 1;
      yield* f.send(catchUp("last", now));
      asked = only(f.take(), "read").at(-1)?.read;
      yield* reply;
      const seen = f.model().watches[w]?.seen;
      expect(seen?._tag === "seen" ? seen.answer : seen, "the host's own last answer").toEqual(
        answerOf(history.at(-1)!, false),
      );
    }),
  check(100, 800),
);

// ---- LW16: a stop between any two steps

// LW16. Plant: leave `credit` out of what a watch saves, and a stop loses the name.
it.effect.prop(
  "LW16 property: with the listener written to JSON and read back after any drawn moves, a run of watches, deliveries, answers, failures, catch-ups and new lives asks, tells and keeps just what the same run with no stop does, and a change after its delivery is named",
  {
    moves: Arbitrary.array(
      Arbitrary.all({
        what: pick([
          "delivered",
          "wide",
          "catch-up",
          "new life",
          "same",
          "changed",
          "failed",
        ] as const),
        name: pick(["lint", "tests"] as const),
        by: accounts,
        stop: flip,
      }),
      { minLength: 3, maxLength: 14 },
    ),
    subject: pick(near),
    every: everies,
    last: accounts,
  },
  ({ moves, subject, every, last }) =>
    Effect.gen(function* () {
      const saved = Schema.fromJsonString(Schema.toCodecJson(listener.Listening));
      const run = (stopping: boolean) =>
        Effect.gen(function* () {
          const f = yield* started({
            repo: REPO,
            minimum: Duration.seconds(10),
            catchUp: Duration.minutes(5),
          });
          const calls: Array<Call> = [];
          const state = { lint: 0, tests: 0 };
          let read: ReadId | undefined;
          const send = (msg: Heard, stop: boolean) =>
            Effect.gen(function* () {
              yield* f.send(msg);
              const asked = f.take();
              read = only(asked, "read").at(-1)?.read ?? read;
              calls.push(...asked);
              if (stop && stopping)
                f.reopen(
                  yield* Schema.decodeEffect(saved)(yield* Schema.encodeEffect(saved)(f.model())),
                );
            });
          const reply = (msg: (read: ReadId) => Heard, stop: boolean) => {
            const open = read;
            read = undefined;
            return open === undefined ? Effect.void : send(msg(open), stop);
          };
          const told = (now: number) => (open: ReadId) => answer(open, answerOf(state, false), now);
          yield* send(watchMsg(id("w"), subject, 0, every), true);
          yield* reply(told(1), true);
          for (const [n, { what, name, by, stop }] of moves.entries()) {
            const now = (n + 2) * SECOND;
            if (what === "delivered")
              yield* send(
                deliver(
                  `github:${n}`,
                  about(subject, showsOf(name, (state[name] + 1) % STATES.length, false), by),
                  now,
                ),
                stop,
              );
            else if (what === "wide") yield* send(deliver(`github:${n}`, wide(REPO), now), stop);
            else if (what === "catch-up") yield* send(catchUp(`c${n}`, now), stop);
            else if (what === "new life") yield* send(newLife(`life${n}`, now), stop);
            else if (what === "failed")
              yield* reply((open) => failure(open, now, "unavailable"), stop);
            else {
              if (what === "changed") state[name] = (state[name] + 1) % STATES.length;
              yield* reply(told(now), stop);
            }
          }
          // The run ends with nothing in flight, then one delivery and its change.
          const end = (moves.length + 3) * SECOND;
          yield* send(catchUp("end", end), true);
          yield* reply(told(end), true);
          yield* reply(told(end), true);
          state.tests = (state.tests + 1) % STATES.length;
          yield* send(
            deliver("github:last", about(subject, showsOf("tests", state.tests, false), last), end),
            true,
          );
          yield* reply(told(end), true);
          return { calls, model: yield* Schema.encodeEffect(saved)(f.model()) };
        });
      const straight = yield* run(false);
      const stopped = yield* run(true);
      expect(stopped).toEqual(straight);
      expect(only(straight.calls, "emit").at(-1)?.event, "the last change is named").toMatchObject({
        _tag: "answered",
        account: last,
      });
    }),
  check(100, 800),
);

// LW16. Plant: leave `again` out of what a watch saves, and a wake during a read is lost at a stop.
it.effect.prop(
  "LW16 property: the real program on one journal, stopped after any drawn steps with a catch-up due at the restart or not, sends the read in flight again first, under its token and once, and asks one more read for the deliveries that came during it, as a run with no stop does",
  {
    stops: Arbitrary.array(flip, { minLength: 5, maxLength: 5 }),
    late: Arbitrary.array(flip, { minLength: 5, maxLength: 5 }),
    subject: pick(near),
    account: accounts,
    stale: accounts,
  },
  ({ stops, late, subject, account, stale }) =>
    Effect.gen(function* () {
      const f = yield* lab(argsOf(Duration.seconds(10), Duration.minutes(5)));
      const was = answerOf({ lint: 0, tests: 0 }, false);
      const now = answerOf({ lint: 0, tests: 1 }, false);
      const quiet: Subject = { _tag: "reviews", repository: REPO, number: 9 };
      yield* f.life([watchOf("w", { subject }), watchOf("quiet", { subject: quiet })]);
      yield* f.life(f.calls.splice(0).map((call) => replyOf(call, was)));
      f.calls.splice(0);

      const reads: Array<Asked> = [];
      /** The read of the watch in flight, answered. */
      const reply = (value: Schema.Json) =>
        Effect.gen(function* () {
          for (;;) {
            const [open] = reads.filter((call) => call.read.watch === "w").slice(-1);
            if (open !== undefined) return replyOf(open, value);
            yield* Effect.yieldNow;
          }
        });
      const steps: ReadonlyArray<Effect.Effect<Input>> = [
        Effect.succeed(
          deliveredOf("github:d2", about(subject, showsOf("tests", 1, false), account)),
        ),
        // (an older delivery comes late: the last answer already shows it, so it only wakes)
        Effect.succeed(deliveredOf("github:d1", about(subject, showsOf("tests", 0, true), stale))),
        Effect.succeed(deliveredOf("github:wide", wide(REPO))),
        reply(now),
        reply(now),
      ];
      let batch: Array<Input> = [];
      const flush = Effect.gen(function* () {
        yield* f.life(batch.splice(0));
        reads.push(...f.calls.splice(0));
      });
      for (const [n, step] of steps.entries()) {
        // (a reply needs the read before it to have been asked, so the life before it ends)
        if (n >= 3 && batch.length > 0) yield* flush;
        batch.push(yield* step);
        if (stops[n] || n === steps.length - 1) yield* flush;
        if (!stops[n] || batch.length > 0) continue;
        const pending = reads.filter((call) => call.read.watch === "w").at(-1);
        if (late[n]) yield* TestClock.adjust(6 * MINUTE);
        yield* f.life([]);
        const woken = f.calls.splice(0);
        if (n < 4) {
          const known = new Set(tokens(reads));
          const resent = woken.filter((call) => known.has(call.token.id));
          expect(
            woken.filter((call) => call.read.watch === "w").map((call) => call.token.id),
            `after step ${n}: the read in flight, sent again once, and no catch-up doubles it`,
          ).toEqual([pending?.token.id]);
          expect(woken.slice(0, resent.length), "before any new read").toEqual(resent);
          expect(woken.length - resent.length, "the catch-up reads the idle watch alone").toBe(
            late[n] && n < 2 && !late.slice(0, n).some((each, k) => each && stops[k]) ? 1 : 0,
          );
          reads.push(...woken);
        }
      }
      const own = reads.filter((call) => call.read.watch === "w");
      expect(tokens(own).length, "the delivery's read, and one more").toBe(2);
    }).pipe(Effect.scoped),
  check(20, 60),
);

// ---- LW17: a listener saved before deliveries existed

const past = Schema.toCodecJson(Before);
const present = Schema.toCodecJson(listener.Listening);

// LW17. Plants: make `credit` a required key; or fill in `again: false` when a state is read.
it.effect.prop(
  "LW17 property: any state saved in the shape before deliveries reads under today's shape and is written back as equal JSON; a catch-up then reads its idle watches and no other, and each reply tells the changed answer with no account and asks no more read",
  { bounds: limits, before: befores, value: answers },
  ({ bounds, before, value }) =>
    Effect.gen(function* () {
      const text = yield* Schema.encodeEffect(past)(before);
      const model = yield* Schema.decodeUnknownEffect(present)(text);
      expect(yield* Schema.encodeEffect(present)(model), "written back").toEqual(text);

      const f = yield* started(bounds);
      f.take();
      let state = yield* listener.step(f.ports, bounds, model, catchUp("c", 5 * MINUTE));
      const idle = Object.entries(before.watches).filter(([, { read }]) => read._tag === "idle");
      expect(only(f.take(), "read").map((call) => call.read)).toEqual(
        idle.map(([watch]) => readOf("c", id(watch))),
      );
      for (const [watch, { seen, read }] of Object.entries(before.watches)) {
        const w: WatchId = id(watch);
        const changed: Schema.Json = { changed: value };
        const reply = answer(
          readOf(read._tag === "reading" ? read.step : "c", w),
          changed,
          6 * MINUTE,
        );
        state = yield* listener.step(f.ports, bounds, state, reply);
        const calls = f.take();
        const differs = seen._tag === "waiting" || canonical(seen.answer) !== canonical(changed);
        expect(emitted(calls), "the change, with no account").toEqual(
          differs
            ? [
                {
                  _tag: "answered",
                  watch: w,
                  answer: changed,
                  checked: read._tag === "reading" ? read.asked : at(5 * MINUTE),
                },
              ]
            : [],
        );
        expect(only(calls, "read"), "no more read").toEqual([]);
      }
      expect(state.ended).toEqual(before.ended);
    }),
  check(80, 500),
);

// ---- LW18: a delivery the receiver did not send

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu;
/** The same value with each random id replaced by the order it first came in, so two runs compare. */
const plain = (value: Schema.Json): unknown => {
  const known = new Map<string, string>();
  return JSON.parse(
    JSON.stringify(value).replaceAll(UUID, (uuid) => {
      if (!known.has(uuid)) known.set(uuid, `#${known.size}`);
      return known.get(uuid)!;
    }),
  );
};

/** (o) Forged content, against a watch's own subject and the delivery it may be credited to. */
const forgeries = {
  "another account": (subject: Subject) =>
    about(subject, showsOf("tests", 1, false), {
      _tag: "Account",
      account: { id: 666, name: "mallory" },
    }),
  "no account": (subject: Subject) => about(subject, showsOf("tests", 1, false)),
  "no shows": (subject: Subject, account: Account) => about(subject, undefined, account),
  "a repeat": (subject: Subject, account: Account) =>
    about(subject, showsOf("tests", 1, false), account),
  "the repository": () => wide(REPO),
} satisfies Record<string, (subject: Subject, account: Account) => Delivered>;

/** The ways a host does not vouch for a delivery. */
const refusals = {
  "says no": { contract: listener.origin, call: () => Effect.succeed(false) },
  missing: undefined,
  "of another contract": { ...trusting, contract: { ...listener.origin } },
} satisfies Record<string, Origin | undefined>;

// LW18. Plants: apply the delivery before asking where it came from; on a no, still mark `again`; trust a missing origin; do not compare the
// origin's contract. A credit cleared on a no is RL5's.
it.effect.prop(
  "LW18 property: a `delivered` the Reader's origin says no to, or that comes while the Reader has no origin or one of another contract, asks no read and changes nothing the listener shows: with any forged ones mixed anywhere into a genuine run, over watches idle and reading, credited and not, what the listener shows after each step and every read it asks are those of the run without them",
  {
    subject: subjectIn(REPO),
    account: accounts,
    forged: Arbitrary.array(
      Arbitrary.all({
        after: between(0, 5),
        what: pick(Object.keys(forgeries) as Array<keyof typeof forgeries>),
        why: pick(Object.keys(refusals) as Array<keyof typeof refusals>),
      }),
      { minLength: 1, maxLength: 5 },
    ),
  },
  ({ subject, account, forged }) =>
    Effect.gen(function* () {
      const was = answerOf({ lint: 0, tests: 0 }, false);
      const next = answerOf({ lint: 0, tests: 1 }, false);
      const run = (extra: typeof forged) =>
        Effect.gen(function* () {
          let origin: Origin | undefined = trusting;
          const f = yield* lab(argsOf(Duration.seconds(10), Duration.minutes(5)), () => origin);
          const kept: Array<unknown> = [];
          const reads: Array<Asked> = [];
          const live = (message: Input) =>
            Effect.gen(function* () {
              const shown = yield* f.life([message]);
              // (a life sends a waiting read again: only its first asking counts)
              const known = new Set(tokens(reads));
              reads.push(...f.calls.splice(0).filter((call) => !known.has(call.token.id)));
              return shown;
            });
          const steps: ReadonlyArray<() => Input> = [
            () => watchOf("w", { subject }),
            () => replyOf(reads.at(-1)!, was),
            () => deliveredOf("github:d1", about(subject, showsOf("tests", 1, false), account)),
            () => deliveredOf("github:d2", wide(REPO)),
            () => replyOf(reads.at(-1)!, was),
            () => replyOf(reads.at(-1)!, next),
          ];
          for (const [n, step] of steps.entries()) {
            origin = trusting;
            const shown = yield* live(step());
            kept.push(shown);
            for (const [k, { after, what, why }] of extra.entries()) {
              if (after !== n) continue;
              origin = refusals[why];
              expect(
                yield* live(
                  deliveredOf(`github:forged${n}-${k}`, forgeries[what](subject, account)),
                ),
                `${what}, ${why}, after step ${n}: it shows the same`,
              ).toEqual(shown);
            }
          }
          return {
            kept,
            reads: plain(
              reads.map(({ read, request }) => ({
                read: { ...read },
                request: { subject: { ...request.subject } },
              })),
            ),
          };
        }).pipe(Effect.scoped);
      const honest = yield* run([]);
      const mixed = yield* run(forged);
      expect(mixed.reads, "the reads asked").toEqual(honest.reads);
      expect(mixed.kept, "what it shows").toEqual(honest.kept);
      expect(honest.kept.at(-1), "the watch is shown").toMatchObject({ watches: { w: {} } });
    }),
  check(15, 40),
);

// ---- the listener as its callers wrote to it before deliveries

// (one answer's `hash` and the event `tooMany` came later, and a caller must name both)
// Plants: require `account` in `answered`; require `again` in a read in flight; require `credit` in a watch; require `step` in an answer;
// require `step` in a failure; add a message to `Msg`.
it.effect(
  "LW17 type: an event, a saved listener and the messages that a caller wrote before deliveries still fit, and a reader of the old event reads a credited one",
  () =>
    Effect.gen(function* () {
      const w = id("w");
      const told: listener.Event = { _tag: "answered", watch: w, answer: 1, checked: at(0) };
      expect(
        listener.Event.match(told, {
          answered: (event) => event.watch,
          refused: (event) => event.watch,
          canceled: (event) => event.watch,
          tooMany: (event) => event.watch,
        }),
      ).toBe(w);
      const kept = {
        subject: { _tag: "reviews" as const, repository: REPO, number: 1 },
        pace: { _tag: "shared" as const },
        seen: { _tag: "waiting" as const },
        read: { _tag: "reading" as const, step: w, asked: at(0) },
      };
      // Typed on its own: a record keyed by a branded id does not check a plain key's value.
      const watch: listener.Listening["watches"][typeof w] = kept;
      const listening: listener.Listening = {
        watches: { [w]: watch },
        ended: [],
        catchUp: { _tag: "unarmed" },
      };
      const f = yield* started({
        repo: REPO,
        minimum: Duration.zero,
        catchUp: Duration.minutes(5),
      });
      f.reopen(listening);
      const messages: ReadonlyArray<Msg> = [
        { _tag: "CatchUp", step: id("c"), now: at(1) },
        { _tag: "Watch", id: id("v"), request: { subject: kept.subject }, now: at(1) },
        { _tag: "Cancel", id: w },
      ];
      yield* f.send(...messages);
      expect(Object.keys(f.model().watches)).toEqual(["v"]);
      const v = id("v");
      const asked: ReadId = { step: v, watch: v };
      const ends: ReadonlyArray<Msg> = [
        { _tag: "Answered", read: asked, answer: 1, hash: hashOf(1) },
        { _tag: "Failed", read: asked, reason: "unavailable", now: at(2) },
      ];
      yield* f.send(...ends);
      expect(f.model().watches[v]).toMatchObject({ seen: { answer: 1 }, read: { _tag: "idle" } });
      // A caller that names every message, with no default.
      const named = (msg: Msg): string => {
        switch (msg._tag) {
          case "Watch":
          case "Cancel":
          case "CatchUp":
          case "Timeout":
          case "Answered":
          case "Failed":
            return msg._tag;
        }
      };
      expect(ends.map(named)).toEqual(["Answered", "Failed"]);

      const old = Schema.toCodecJson(
        Schema.Struct({
          watch: listener.WatchId,
          answer: Schema.Json,
          checked: Schema.DateTimeUtc,
        }),
      );
      const credited = {
        watch: "w",
        answer: 1,
        checked: "1970-01-01T00:00:00.000Z",
        account: { _tag: "Ghost" },
      };
      expect(yield* Schema.decodeUnknownEffect(old)(credited)).toEqual({
        watch: w,
        answer: 1,
        checked: at(0),
      });
    }),
);

// LW20. Plants: need the origin as a service; trust a missing origin.
it.effect(
  "LW20 scenario: a host written before deliveries, which gives the Reader alone, still starts the listener and gets its first read, and a `delivered` asks no read",
  () =>
    Effect.gen(function* () {
      const calls: Array<Asked> = [];
      const reader = listener.Reader.of({
        contract: listener.read,
        call: (input) => Effect.sync(() => void calls.push(input)),
      });
      const subject: Subject = { _tag: "reviews", repository: REPO, number: 1 };
      const replies = Stream.suspend(() =>
        Stream.fromIterable(calls.map((call) => replyOf(call, 1))),
      );
      yield* Stream.make(watchOf("w", { subject })).pipe(
        Stream.concat(replies),
        Stream.concat(
          Stream.make(deliveredOf("github:d", about(subject, showsOf("tests", 1, false)))),
        ),
        program(argsOf(Duration.zero, Duration.minutes(5))),
        Stream.runDrain,
        Effect.provideService(listener.Reader, reader),
        Effect.provide(Journal.layerMemory),
      );
      expect(calls.map((call) => call.read)).toEqual([{ step: "w", watch: "w" }]);
    }),
);
