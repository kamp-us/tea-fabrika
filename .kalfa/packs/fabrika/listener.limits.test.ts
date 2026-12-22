// LW21 to LW27: the limits that keep a full listener's checkpoint within the Ledger's limit for one entry, and what each costs: how large the saved
// state gets, how a large answer is compared and told, an answer too large to give, a full listener, canceled ids, and the changes told with no
// name. All run `step` on recording ports, which leave out the journal that holds the state several times: LJ8, LJ9 and LJ11 in `fabrikalfa/app`
// run the real listener on a project file.
import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, DateTime, Duration, Effect, Schema } from "effect";

import * as listener from "./listener.fab.ts";
import type { Delivered, Heard, Listening, ReadId, Subject, WatchId } from "./listener.fab.ts";
import {
  about,
  accounts,
  alone,
  answer,
  at,
  between,
  bytesOf,
  type Call,
  cancel,
  canonical,
  catchUp,
  deliver,
  emitted,
  ended as jointly,
  everyWatchOf,
  failure,
  hashOf,
  id,
  limits,
  newLife,
  only,
  pick,
  readOf,
  refusal,
  REPO,
  reordered,
  type Request,
  SECOND,
  SEED,
  started,
  watchMsg,
  wide,
} from "./listener.test-support.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: SEED },
});

const flip = Arbitrary.schema(Schema.Boolean);
const reviews = (number: number): Subject => ({ _tag: "reviews", repository: REPO, number });
const saved = Schema.toCodecJson(listener.Listening);
const utf8 = (text: string) => Buffer.byteLength(text);
/** The ids of the canceled watches whose read has not ended. */
const closingOf = (model: Listening) => Object.keys(model.closing ?? {});
/** The timer of an early watch's saved deadline, and when it is due. */
const deadlineOf = (model: Listening, watch: WatchId) => {
  const pace = model.watches[watch]?.pace;
  if (pace?._tag !== "early" || pace.deadline._tag !== "set") throw new Error("no deadline set");
  return { ref: pace.deadline.timer, due: DateTime.toEpochMillis(pace.deadline.due) };
};
const fired = (ref: ReturnType<typeof deadlineOf>["ref"], step: string, now: number): Heard => ({
  _tag: "Timeout",
  ref,
  step: Program.DeliveryId.make(step),
  now: at(now),
});

// ---- LW21: how large the saved listener gets

/** Letters of every cost: one to four bytes each, and those JSON writes in two to six. */
const LETTERS = ["x", '"', "\n", "\u0001", "é", "设", "\u{1F600}", "\uD800"] as const;
type Letter = (typeof LETTERS)[number];

/** The most of a letter a place takes, up to a few thousand: with no limit the state it is saved in is far too large. */
const longest = (letter: Letter, takes: (text: string) => boolean) => {
  let count = 0;
  while (count < 3000 && takes(letter.repeat(count + 1))) count += 1;
  return letter.repeat(count);
};
const takes = Schema.is(listener.WatchRequest);
/** What a watch request can hold at its longest, by letter. */
const texts = new Map(
  LETTERS.map((letter) => [
    letter,
    {
      repository: longest(letter, (repository) =>
        takes({ subject: { _tag: "reviews", repository, number: 1 } }),
      ),
      commit: longest(letter, (commit) =>
        takes({ subject: { _tag: "checks", repository: REPO, commit } }),
      ),
    },
  ]),
);
const EVERIES = [
  undefined,
  Duration.days(30),
  Duration.nanos(2_591_999_999_999_999n),
  Duration.days(300_000_000),
].filter((every) => every === undefined || takes({ subject: reviews(1), every }));

/** A list of texts of one letter, each at most 1,000 bytes, whose JSON is at most `bytes` and as near as the letter lets it come. */
const filled = (letter: Letter, bytes: number): ReadonlyArray<string> => {
  const cost = bytesOf(letter) - 2;
  const most = Math.floor(1000 / utf8(letter));
  const all: Array<string> = [];
  for (;;) {
    const room = Math.min(most, Math.floor((bytes - bytesOf(all) - 3) / cost));
    if (room < 1) return all;
    all.push(letter.repeat(room));
  }
};

/** The number that tells an asker apart, at its longest: a 32-bit integer. */
const LONGEST = -2_147_483_648;

/**
 * The keys a saved value lacks of those its schema has, by path: of a tagged union, the ones of the value's own case. A law that fills every
 * field asks this, so a field added later and forgotten there fails it.
 */
const missing = (schema: Schema.Top, value: unknown, path = "watch"): ReadonlyArray<string> => {
  if (value === null || typeof value !== "object") return [];
  const has = value as Readonly<Record<string, unknown>>;
  if ("schema" in schema) return missing(schema.schema as Schema.Top, value, path);
  if ("cases" in schema) {
    const cases = schema.cases as Readonly<Record<string, Schema.Top>>;
    return missing(cases[String(has["_tag"])]!, value, path);
  }
  if (!("fields" in schema)) return [];
  return Object.entries(schema.fields as Readonly<Record<string, Schema.Top>>).flatMap(
    ([key, field]) =>
      Object.hasOwn(has, key) ? missing(field, has[key], path + "." + key) : [path + "." + key],
  );
};

/** An id of 255 letters that starts with these. */
const longId = (start: string) => id(start.padEnd(255, "-"));

/** The bytes the listener is saved in. */
const sizeOf = (model: Listening) => bytesOf(Schema.encodeSync(saved)(model));

const Sizes = {
  letter: pick(LETTERS),
  other: pick(LETTERS),
  /** The answer's texts, around what is saved whole, and a long text beside them or not. */
  body: pick([10, 1200, 2400, 2470, 2490, 2500, 2510, 6000]),
  long: pick([0, 1099, 1100, 1101, 3000]),
  /** What a delivery says, around what a credit may hold. */
  told: pick([10, 400, 500, 640, 700, 1100]),
};

/** An answer: a list of short texts, and one long text when there is one. `n` makes each one new. */
const sizedAnswer = (
  n: number,
  { letter, body, long }: { letter: Letter; body: number; long: number },
) => ({
  n,
  list: filled(letter, body),
  ...(long === 0 ? {} : { text: letter.repeat(Math.ceil(long / utf8(letter))) }),
});

// LW21. Plants: save an outline without asking its size; drop the credit's limit; save the whole watch in `closing`; or let a repository
// name be any length.
it.effect.prop(
  "LW21 property: over any drawn run of up to 40 watch requests, with answers, deliveries, cancels, failures, new lives and catch-ups, every text at its longest and full of letters JSON must escape, the saved listener is at most 147,000 bytes after each step",
  {
    letter: pick(LETTERS),
    requests: Arbitrary.array(
      Arbitrary.all({ kind: pick(["checks", "changeRequest"] as const), every: pick(EVERIES) }),
      { minLength: 40, maxLength: 40 },
    ),
    count: between(20, 40),
    /** Watches opened and canceled before those. */
    before: between(0, 25),
    turns: Arbitrary.array(
      Arbitrary.all({
        kind: pick([
          "answer all",
          "answer",
          "deliver all",
          "deliver",
          "repository",
          "cancel",
          "catch up",
          "new life",
          "too many",
        ] as const),
        n: between(0, 99),
        ...Sizes,
      }),
      { minLength: 4, maxLength: 14 },
    ),
  },
  ({ letter, requests, count, before, turns }) =>
    Effect.gen(function* () {
      const { repository, commit } = texts.get(letter)!;
      const repo = repository === "" ? REPO : repository;
      const f = yield* started(
        { repo, minimum: Duration.zero, catchUp: Duration.minutes(5) },
        (n) => String(n).padStart(36, "0"),
      );
      const owed = new Map<WatchId, ReadId>();
      const send = (msg: Heard) =>
        Effect.gen(function* () {
          yield* f.send(msg);
          for (const { read } of only(f.take(), "read")) owed.set(read.watch, read);
          expect(sizeOf(f.model()), msg._tag).toBeLessThanOrEqual(147_000);
        });
      for (let n = 0; n < before; n += 1) {
        const w = longId(`gone${n}`);
        yield* send(watchMsg(w, { ...reviews(1), repository: repo }, 0));
        yield* send(answer(owed.get(w)!, n, 0, w));
        yield* send(cancel(w, longId(`cancel${n}`), 1));
      }
      owed.clear();
      for (const [n, { kind, every }] of requests.slice(0, count).entries()) {
        const subject: Subject =
          kind === "checks"
            ? { _tag: kind, repository: repo, commit: commit === "" ? "x" : commit }
            : { _tag: kind, repository: repo, number: Number.MAX_SAFE_INTEGER - n };
        yield* send(watchMsg(longId(`w${n}`), subject, 1, every, LONGEST));
      }
      const reply = (read: ReadId, value: Schema.Json, step: string) => {
        owed.delete(read.watch);
        return send(answer(read, value, 2, longId(step)));
      };
      const tell = (w: WatchId, step: string, { other, told }: (typeof turns)[number]) => {
        const watch = f.model().watches[w];
        if (watch === undefined) return Effect.void;
        const text = other.repeat(Math.floor(told / 2 / (bytesOf(other) - 2)));
        const account = { id: Number.MAX_SAFE_INTEGER, name: text };
        return send(
          deliver(
            longId(step),
            about(watch.subject, { title: text }, { _tag: "Account", account }),
            2,
          ),
        );
      };
      for (const [k, turn] of turns.entries()) {
        const { kind, n } = turn;
        const live = everyWatchOf(f.model());
        const w = live[n % Math.max(1, live.length)];
        const reads = [...owed.values()];
        const read = reads[n % Math.max(1, reads.length)];
        const step = `s${k}`;
        if (kind === "answer all")
          for (const each of reads) yield* reply(each, sizedAnswer(k, turn), step);
        if (kind === "answer" && read) yield* reply(read, sizedAnswer(k, turn), step);
        if (kind === "too many" && read) {
          owed.delete(read.watch);
          yield* send(failure(read, 2, "tooMany", longId(step)));
        }
        if (kind === "deliver all") for (const each of live) yield* tell(each, step, turn);
        if (kind === "deliver" && w) yield* tell(w, step, turn);
        if (kind === "repository") yield* send(deliver(longId(step), wide(repo), 2));
        if (kind === "cancel" && w) yield* send(cancel(w, longId(step), 2));
        if (kind === "catch up") yield* send(catchUp(longId(step), 2));
        if (kind === "new life") yield* send(newLife(longId(step), 2));
      }
    }),
  check(40, 300),
);

// LW21. Plants: save a large answer as its hash alone, or keep fewer watches, and the bound is never near; drop the credit's limit; or save
// the whole watch in `closing`. Plants for a new field: add an optional number to the saved watch and leave it out here; or fill it in, and
// the state is over its bound.
it.effect(
  "LW21 scenario: 30 watches with every field at its longest, and 20 canceled ids, are saved in 140,000 to 147,000 bytes, and in no more once each is sent a far larger delivery; all of them canceled during a read take 22,000",
  () =>
    Effect.gen(function* () {
      const repo = "x".repeat(140);
      const f = yield* started(
        { repo, minimum: Duration.zero, catchUp: Duration.minutes(5) },
        (n) => String(n).padStart(36, "0"),
      );
      for (let n = 0; n < 20; n += 1) {
        const w = longId(`gone${n}`);
        yield* f.send(watchMsg(w, { ...reviews(1), repository: repo }, 0));
        yield* f.send(answer(readOf(w, w), n, 0, w), cancel(w, "c", 0));
      }
      const value = {
        list: filled("x", 2470),
        text: "x".repeat(3000),
      };
      expect(bytesOf({ ...value, text: { long: 3000 } }), "an outline of the full size").toBe(2500);
      for (let n = 0; n < 30; n += 1) {
        const w = longId(`w${n}`);
        const subject: Subject = {
          _tag: "checks",
          repository: repo,
          commit: String(n).padStart(64, "0"),
        };
        yield* f.send(
          watchMsg(w, subject, 0, Duration.nanos(2_591_999_999_999_999n), LONGEST),
          answer(readOf(w, w), value, 0, w),
        );
        const delivery = longId(`d${n}`);
        const account = (name: string) =>
          ({ _tag: "Account", account: { id: Number.MAX_SAFE_INTEGER, name } }) as const;
        const shows = { n };
        const room = 1000 - bytesOf({ delivery, account: account(""), shows });
        yield* f.send(deliver(delivery, about(subject, shows, account("x".repeat(room)))));
      }
      yield* f.send(newLife(longId("life"), 1));
      const { watches } = f.model();
      expect(Object.values(watches).every(({ credit }) => credit !== undefined)).toBe(true);
      expect(
        Object.values(watches).flatMap((each) =>
          missing(listener.Listening.fields.watches.value, each),
        ),
        "every field a watch is saved with is there: a new one is counted here first",
      ).toEqual([]);
      expect(Object.values(watches)[0], "its asker is among them").toHaveProperty("asker", LONGEST);
      expect(Object.keys(watches)).toHaveLength(30);
      expect(sizeOf(f.model())).toBeGreaterThanOrEqual(140_000);
      expect(sizeOf(f.model())).toBeLessThanOrEqual(147_000);
      const ada = { _tag: "Account", account: { id: 7, name: "ada" } } as const;
      for (const [w, { subject }] of Object.entries(watches))
        yield* f.send(
          deliver("big" + w.slice(0, 4), about(subject, { list: filled("x", 5000) }, ada)),
        );
      expect(sizeOf(f.model()), "after the larger deliveries").toBeLessThanOrEqual(147_000);
      for (const w of everyWatchOf(f.model())) yield* f.send(cancel(w, longId("cancel"), 2));
      expect(closingOf(f.model())).toHaveLength(30);
      expect(sizeOf(f.model()), "an id and a step for each").toBeLessThanOrEqual(22_000);
    }),
);

// ---- LW22: what is saved of an answer, and when a change is told

const KINDS = ["whole", "outlined", "hashed"] as const;
type Kind = (typeof KINDS)[number];

/** An answer the listener saves in the given way, on its own side of each limit, and the outline an outlined one has. */
const answerOf = (kind: Kind, version: number, near: boolean) => {
  // (the version is the end of the long text, so two outlined answers differ where their outlines do not)
  const text = String(version).padStart(near ? 1101 : 4000, "d");
  const value =
    kind === "whole"
      ? { version, text: "d".repeat(1100) }
      : kind === "outlined"
        ? { kind, text, edge: "e".repeat(1100) }
        : { kind, version, text };
  const outline = kind === "whole" ? value : { ...value, text: { long: utf8(text) } };
  const size = kind === "hashed" ? (near ? 2501 : 9000) : near ? 2500 : 1400;
  const list = (of: typeof value | typeof outline) => ({
    ...of,
    list: [] as Array<string>,
  });
  const fill = Array.from({ length: Math.ceil(size / 1000) }, () => "");
  let room = size - bytesOf({ ...list(outline), list: fill });
  for (const n of fill.keys()) {
    const take = Math.min(1000, Math.max(0, room));
    fill[n] = "l".repeat(take);
    room -= take;
  }
  return { value: { ...value, list: fill }, outline: { ...outline, list: fill } };
};

/** Every way of saving followed by every way, itself included. */
const CIRCUIT: ReadonlyArray<Kind> = [
  "whole",
  "whole",
  "outlined",
  "outlined",
  "hashed",
  "hashed",
  "whole",
  "hashed",
  "outlined",
  "whole",
];

// LW22. Plants: compare the outlines instead of the hashes, and a changed description is missed; take out texts of 1,100 bytes; or save an
// outline of 2,501.
it.effect.prop(
  "LW22 property: an answer of up to 2,500 bytes is saved whole; a larger one as its hash and an outline with each text over 1,100 bytes taken out; and one whose outline is over 2,500 bytes as its hash alone; whichever way it and the one before it are saved, an answer is told, whole, exactly when it differs from the one before it, in whatever order its keys come",
  {
    bounds: limits,
    more: Arbitrary.array(pick(KINDS), { maxLength: 12 }),
    same: Arbitrary.array(flip, { minLength: 24, maxLength: 24 }),
    near: Arbitrary.array(flip, { minLength: 24, maxLength: 24 }),
    turned: Arbitrary.array(flip, { minLength: 24, maxLength: 24 }),
  },
  ({ bounds, more, same, near, turned }) =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      const w = id("w");
      yield* f.send(watchMsg(w, reviews(1), 0));
      const steps = new Set<string>();
      let last: { kind: Kind; value: Schema.Json } | undefined;
      let read = readOf("w", w);
      for (const [n, kind] of [...CIRCUIT, ...more].entries()) {
        for (const again of same[n] ? [false, true] : [false]) {
          const version = 1000 + n;
          const { value, outline } = answerOf(kind, version, near[n]!);
          f.take();
          yield* f.send(answer(read, turned[n] ? reordered(value) : value, n));
          const label = `${last?.kind} to ${kind}${again ? ", the same again" : ""}`;
          const differs = last === undefined || canonical(last.value) !== canonical(value);
          expect(differs, label).toBe(!again);
          expect(emitted(f.take()), label).toEqual(
            differs ? [{ _tag: "answered", watch: w, answer: value, checked: at(n) }] : [],
          );
          const seen = f.model().watches[w]!.seen;
          expect(seen, label).toEqual(
            kind === "whole"
              ? { _tag: "seen", answer: value, checked: at(n), hash: hashOf(value) }
              : {
                  _tag: "known",
                  hash: expect.stringMatching(/^[0-9a-f]{64}$/),
                  checked: at(n),
                  ...(kind === "outlined" ? { outline } : {}),
                },
          );
          expect(listener.show(f.model())[w]?.checked, label).toEqual(at(n));
          expect(listener.fresh(f.model(), w, Duration.zero, at(n)), label).toBe(true);
          if (last !== undefined) steps.add(`${last.kind} ${kind}`);
          last = { kind, value };
          read = readOf(`c${n}${again}`, w);
          yield* f.send(catchUp(read.step, n + (same[n] && !again ? 0 : 1)));
        }
      }
      expect(steps.size, "every way of saving after every other").toBe(9);
    }),
  check(60, 500),
);

// ---- LW23: an answer too large to give

/** The failures that are not about size. */
const OTHERS = ["unavailable", "refused", "unreadable", "subject"] as const;

/** What an answer holds beside its value, so that it is saved in each way. */
const BESIDE = {
  whole: {},
  outlined: { text: "d".repeat(3000) },
  hashed: { list: filled("x", 3000) },
} as const;

// LW23. Plants: tell it on every failure; keep the old answer, and an equal one is never told; or work out the deadline before the answer is
// cleared, and a deadline still ahead stays.
// Plant for the large answers: have `retried` treat a known answer as none, and a deadline still ahead moves.
it.effect.prop(
  "LW23 property: over any drawn run of answers and failures, an answer too large to give is told as `tooMany` once until an answer fits, whatever other failures come between, and leaves the watch unchecked and its next read a whole interval after the failure; the next answer that fits is always told, with no account, even when it equals the one from before; all this whether the answers that fit are saved whole, as an outline or as a hash alone",
  {
    saved: pick(["whole", "outlined", "hashed"] as const),
    minimum: pick([0, 1, 10, 45]),
    longer: pick([0, 1, 20_000]),
    shared: flip,
    turns: Arbitrary.array(
      Arbitrary.all({
        how: pick(["answer", "answer", "tooMany", "tooMany", "another failure"] as const),
        reason: pick(OTHERS),
        by: pick(["a delivery", "the deadline"] as const),
        part: between(0, 99),
        late: pick([0, 1, 12_345]),
        took: pick([0, 3, 30_000]),
        value: pick([1, 1, 2]),
      }),
      { minLength: 3, maxLength: 16 },
    ),
  },
  ({ minimum, longer, shared, saved: way, turns }) =>
    Effect.gen(function* () {
      const beside = BESIDE[way];
      const least = minimum * SECOND;
      const every = Math.max(least, SECOND) + longer;
      const f = yield* started({
        repo: REPO,
        minimum: Duration.millis(least),
        catchUp: Duration.hours(24),
      });
      const w = id("w");
      yield* f.send(watchMsg(w, reviews(1), 0, shared ? undefined : Duration.millis(every)));
      let read = only(f.take(), "read")[0]!.read;
      let asked = 0;
      let now = 0;
      let due = every;
      let armed = false;
      let last: { value: number; checked: number } | undefined;
      let told = false;
      for (const [n, { how, reason, by, part, late, took, value }] of turns.entries()) {
        now += took;
        yield* f.send(
          how === "answer"
            ? answer(read, { value, ...beside }, now)
            : failure(read, now, how === "tooMany" ? how : reason),
        );
        const calls = f.take();
        const events = emitted(calls);
        if (how === "answer") {
          const first = last === undefined;
          expect(events.length, `turn ${n}: told when new`).toBe(
            first || last?.value !== value ? 1 : 0,
          );
          for (const event of events) {
            expect(event).toMatchObject({
              _tag: "answered",
              answer: { value, ...beside },
              checked: at(asked),
            });
            if (first) expect(event, `turn ${n}: a first answer`).not.toHaveProperty("account");
          }
          last = { value, checked: asked };
          told = false;
          due = asked + every;
        } else if (how === "tooMany") {
          expect(events, `turn ${n}: once`).toEqual(
            told ? [] : [{ _tag: "tooMany", watch: w, checked: at(asked) }],
          );
          last = undefined;
          told = true;
          due = now + every;
        } else {
          expect(events, `turn ${n}: another failure tells nothing`).toEqual([]);
          if (last === undefined) due = now + every;
          else if (now >= due || !armed)
            due = now + Math.min(every, Math.max(least, SECOND, now - (last.checked + every)));
        }
        armed = true;
        const model = f.model();
        expect(listener.show(model)[w]?.checked, `turn ${n}: the last check`).toEqual(
          last === undefined ? undefined : at(last.checked),
        );
        expect(listener.fresh(model, w, Duration.days(1), at(now)), `turn ${n}: fresh`).toBe(
          last !== undefined,
        );
        if (shared) expect(only(calls, "arm"), "a shared watch has no deadline").toEqual([]);
        else expect(deadlineOf(model, w).due, `turn ${n}: the next read`).toBe(due);
        if (by === "the deadline" && !shared) {
          now = Math.max(now, due) + late;
          yield* f.send(fired(deadlineOf(model, w).ref, `t${n}`, now));
        } else {
          now += Math.max(0, Math.floor(((due - now) * part) / 100));
          yield* f.send(
            deliver(`d${n}`, about(reviews(1), { value: 1 + (n % 2) }, { _tag: "Ghost" }), now),
          );
        }
        read = only(f.take(), "read")[0]!.read;
        asked = now;
      }
    }),
  check(100, 800),
);

// LW23. Plant: work the deadline out before the old answer is cleared, and 30 and 43 come back.
it.effect(
  "LW23 vector: an interval of 30 seconds, a minimum of 10 and a last good check at 0: reads that end too large at 4 (the first ever), 12, 100 and 33 are followed by one at 34, 42, 130 and 63; then too large again at 66 by one at 96 with no event, `unavailable` at 99 by one at 129, and an answer that fits, asked at 129, by one at 159",
  () =>
    Effect.gen(function* () {
      const w = id("w");
      const open = Effect.gen(function* () {
        const f = yield* started({
          repo: REPO,
          minimum: Duration.seconds(10),
          catchUp: Duration.hours(1),
        });
        yield* f.send(watchMsg(w, reviews(1), 0, Duration.seconds(30)));
        return f;
      });
      const next = (model: Listening) => deadlineOf(model, w).due / SECOND;
      const tags = (calls: ReadonlyArray<Call>) => emitted(calls).map(({ _tag }) => _tag);

      const first = yield* open;
      yield* first.send(failure(readOf("w", w), 4 * SECOND, "tooMany"));
      expect([next(first.model()), tags(first.take())]).toEqual([34, ["tooMany"]]);

      const by = {
        12: (step: string) => deliver(step, about(reviews(1)), 11 * SECOND),
        100: (step: string) => catchUp(step, 99 * SECOND),
      };
      for (const [when, ask] of Object.entries(by)) {
        const f = yield* open;
        yield* f.send(answer(readOf("w", w), 1), ask("s"));
        f.take();
        yield* f.send(failure(readOf("s", w), Number(when) * SECOND, "tooMany"));
        expect([next(f.model()), tags(f.take())]).toEqual([Number(when) + 30, ["tooMany"]]);
      }

      const f = yield* open;
      yield* f.send(answer(readOf("w", w), 1));
      const turn = (n: number, askedAt: number, end: (read: ReadId) => Heard) =>
        Effect.gen(function* () {
          yield* f.send(fired(deadlineOf(f.model(), w).ref, `t${n}`, askedAt * SECOND));
          f.take();
          yield* f.send(end(readOf(`t${n}`, w)));
          return [next(f.model()), tags(f.take())];
        });
      const large = (now: number) => (read: ReadId) => failure(read, now * SECOND, "tooMany");
      expect(yield* turn(1, 30, large(33))).toEqual([63, ["tooMany"]]);
      expect(yield* turn(2, 63, large(66))).toEqual([96, []]);
      expect(yield* turn(3, 96, (read) => failure(read, 99 * SECOND))).toEqual([129, []]);
      expect(yield* turn(4, 129, (read) => answer(read, 1, 131 * SECOND))).toEqual([
        159,
        ["answered"],
      ]);

      const quiet = yield* started({
        repo: REPO,
        minimum: Duration.seconds(10),
        catchUp: Duration.hours(1),
      });
      quiet.take();
      yield* quiet.send(watchMsg(w, reviews(1), 0), failure(readOf("w", w), 4 * SECOND, "tooMany"));
      const calls = quiet.take();
      expect([only(calls, "arm"), tags(calls)], "a shared watch").toEqual([[], ["tooMany"]]);
    }),
);

// LW23. Plant: stop once `tooMany` is told, before what waits for the read, and no read follows in either.
it.effect(
  "LW23 vector: a watch whose read ends too large, with a delivery that came during it, is read again at once",
  () =>
    Effect.gen(function* () {
      const w = id("w");
      const f = yield* started({
        repo: REPO,
        minimum: Duration.seconds(10),
        catchUp: Duration.hours(1),
      });
      yield* f.send(watchMsg(w, reviews(1), 0), deliver("d", about(reviews(1)), SECOND));
      f.take();
      yield* f.send(failure(readOf("w", w), 2 * SECOND, "tooMany", id("r")));
      const calls = f.take();
      expect(emitted(calls).map(({ _tag }) => _tag)).toEqual(["tooMany"]);
      expect(only(calls, "read").map(({ read }) => read)).toEqual([readOf("r", w)]);
    }),
);
it.effect(
  "LW23 vector: after a restart, when the last read of the life before ends too large, every watch is read",
  () =>
    Effect.gen(function* () {
      const [w, other] = [id("w"), id("other")];
      const f = yield* started({
        repo: REPO,
        minimum: Duration.seconds(10),
        catchUp: Duration.hours(1),
      });
      yield* f.send(
        watchMsg(w, reviews(1), 0),
        watchMsg(other, reviews(2), 0),
        answer(readOf(other, other), "first"),
        newLife("n", SECOND),
      );
      f.take();
      yield* f.send(failure(readOf("w", w), 2 * SECOND, "tooMany", id("r")));
      const calls = f.take();
      expect(emitted(calls).map(({ _tag }) => _tag)).toEqual(["tooMany"]);
      expect(only(calls, "read").map(({ read }) => read)).toEqual([
        readOf("r", w),
        readOf("r", other),
      ]);
    }),
);

// LW23. Plant: have `retried` treat a known answer as none, and the deadline of the two large ones moves.
it.effect.each(["whole", "outlined", "hashed"] as const)(
  "LW23 vector: an interval of 30 seconds, a minimum of 10 and an answer at 0 saved %s: a read asked at 11 that ends `unavailable` at 12 leaves the deadline at 30",
  (way) =>
    Effect.gen(function* () {
      const w = id("w");
      const f = yield* started({
        repo: REPO,
        minimum: Duration.seconds(10),
        catchUp: Duration.hours(1),
      });
      yield* f.send(
        watchMsg(w, reviews(1), 0, Duration.seconds(30)),
        answer(readOf("w", w), { value: 1, ...BESIDE[way] }),
        deliver("d", about(reviews(1)), 11 * SECOND),
      );
      expect(f.model().watches[w]!.seen._tag).toBe(way === "whole" ? "seen" : "known");
      f.take();
      yield* f.send(failure(readOf("d", w), 12 * SECOND));
      expect(deadlineOf(f.model(), w).due / SECOND).toBe(30);
      expect(f.take(), "no timer is touched").toEqual([]);
    }),
);

// ---- LW24: a full listener

// LW24. Plants: compare with `>`; or count only the live watches.
it.effect.prop(
  "LW24 property: with 30 watches, live or canceled during a read that has not ended, one more is refused as `full`, in words that say the limit and what to do, saves nothing and asks no read; after the cancel of an idle one, or once a canceled one's read has ended, one more is accepted",
  {
    bounds: limits,
    idle: Arbitrary.array(flip, { minLength: 30, maxLength: 30 }),
    /** How many are canceled during their read before the listener is full. */
    closed: between(0, 6),
    which: between(0, 29),
    how: pick(["answer", "failure"] as const),
  },
  ({ bounds, idle, closed, which, how }) =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      const ids = idle.map((_, n) => id(`w${n}`));
      for (const [n, w] of ids.entries()) {
        yield* f.send(watchMsg(w, reviews(n + 1), 0));
        if (n < closed) yield* f.send(cancel(w, `c${n}`, 0));
        else if (idle[n]) yield* f.send(answer(readOf(w, w), n));
      }
      f.take();
      const refused = (w: WatchId, label: string) =>
        Effect.gen(function* () {
          const before = f.model();
          yield* f.send(watchMsg(w, reviews(99), 1));
          expect(f.take(), label).toEqual([
            { _tag: "emit", event: refusal(w, "full", bounds.minimum) },
          ]);
          expect(f.model(), `${label}: nothing saved`).toEqual(before);
        });
      yield* refused(id("one-more"), "the 31st");
      const chosen = ids[which]!;
      const reading = which < closed || !idle[which];
      if (which >= closed) yield* f.send(cancel(chosen, "free", 2));
      f.take();
      if (reading) {
        yield* refused(id("still"), "its read has not ended");
        yield* f.send(
          how === "answer"
            ? answer(readOf(chosen, chosen), 1, 3)
            : failure(readOf(chosen, chosen), 3),
        );
        expect(f.take(), "the late reply does nothing else").toEqual([]);
      }
      yield* f.send(watchMsg(id("now"), reviews(99), 4));
      expect(only(f.take(), "read"), "there is room").toHaveLength(1);
      yield* refused(id("and-another"), "full again");
    }),
  check(40, 300),
);

// ---- LW25: canceled ids

// LW25. Plant: keep the oldest 20 instead.
it.effect.prop(
  "LW25 property: over up to 300 watches opened and canceled, the listener keeps the newest 20 canceled ids and no other; the request of any of them handed in again, its late deadline and its late reply do nothing",
  {
    bounds: limits,
    count: between(0, 300),
    readings: Arbitrary.array(flip, { minLength: 7, maxLength: 7 }),
    late: pick(["request", "deadline", "reply"] as const),
  },
  ({ bounds, count, readings, late }) =>
    Effect.gen(function* () {
      const f = yield* started(bounds);
      const canceled: Array<{ w: WatchId; ref?: ReturnType<typeof deadlineOf>["ref"] }> = [];
      for (let n = 0; n < count; n += 1) {
        const reading = readings[n % readings.length]!;
        const w = id(`w${n}`);
        yield* f.send(watchMsg(w, reviews(1), n, bounds.minimum));
        if (!reading) yield* f.send(answer(readOf(w, w), n));
        canceled.push({ w, ...(reading ? {} : { ref: deadlineOf(f.model(), w).ref }) });
        yield* f.send(cancel(w, `c${n}`, n));
        if (reading) yield* f.send(answer(readOf(w, w), n));
      }
      const kept = canceled.slice(-20);
      expect(f.model().ended, "the newest 20").toEqual(kept.map(({ w }) => w));
      f.take();
      const before = f.model();
      for (const { w, ref } of kept) {
        if (late === "request") yield* f.send(watchMsg(w, reviews(1), 999, bounds.minimum));
        if (late === "reply") yield* f.send(answer(readOf(w, w), "late"));
        if (late === "deadline" && ref !== undefined) yield* f.send(fired(ref, "late", 999));
      }
      expect(f.take(), "nothing asked, armed or told").toEqual([]);
      expect(f.model(), "nothing saved").toEqual(before);
    }),
  check(20, 120),
);

// ---- LW26: a canceled watch's place

// LW26. Plants: free the place at the cancel; or free it on any reply for that watch; or free every place of a short reply's step. A read
// that a joint read's reply asks again alone, when the step just before it asked it, is counted once.
it.effect.prop(
  "LW26 property: over any drawn run of watches, cancels, catch-ups, new lives, deliveries, replies, late replies and stale ones, the live watches and the canceled ones whose read has not ended are at most 30, and so are the reads not yet answered and the reads any two steps in a row ask, with one that a joint read's reply asks again alone counted once; a place comes free exactly when an idle watch is canceled, or when the read of a canceled one ends, which tells nothing; a closing watch's request handed in again does nothing",
  {
    first: between(18, 30),
    /** Whether the run starts with every watch answered and a catch-up, so with full joint reads in flight. */
    settled: flip,
    moves: Arbitrary.array(
      Arbitrary.all({
        kind: pick([
          "watch",
          "watch",
          "watch",
          "cancel",
          "cancel",
          "cancel",
          "reply",
          "reply",
          "stale reply",
          "catch up",
          "new life",
          "deliver",
          "repository",
          "closing again",
          "short reply",
          "short reply",
          "joint reply",
        ] as const),
        n: between(0, 1000),
        how: pick(["answer", "failure"] as const),
      }),
      { minLength: 90, maxLength: 90 },
    ),
    count: between(20, 90),
  },
  ({ first, settled, moves, count }) =>
    Effect.gen(function* () {
      const f = yield* started({
        repo: REPO,
        minimum: Duration.zero,
        catchUp: Duration.minutes(5),
      });
      f.take();
      // What the law keeps, from the messages and the ports' calls alone: the live watches, the closing ones, and each read not yet answered.
      const live = new Set<WatchId>();
      const closing = new Map<WatchId, string>();
      const owed = new Map<WatchId, ReadId>();
      const old: Array<ReadId> = [];
      const joint: Array<Request> = [];
      let before = new Set<WatchId>();
      const send = (msg: Heard, wanted?: ReadonlyArray<Call["_tag"]>) =>
        Effect.gen(function* () {
          yield* f.send(msg);
          const calls = f.take();
          if (wanted !== undefined)
            expect(
              calls.map(({ _tag }) => _tag),
              msg._tag,
            ).toEqual(wanted);
          const reads = only(calls, "read");
          for (const { read } of reads) {
            expect(owed.has(read.watch), "one read at a time").toBe(false);
            owed.set(read.watch, read);
          }
          const asked = reads.map(({ read }) => read.watch);
          const again = msg._tag === "Ended" ? msg.ends.rest : msg._tag === "Alone" ? asked : [];
          const more = asked.filter((w) => !before.has(w) || !again.includes(w));
          expect(before.size + more.length, "the reads of two steps").toBeLessThanOrEqual(30);
          joint.push(...f.asked().filter((each) => each.joint));
          before = new Set(asked);
          const model = f.model();
          expect(everyWatchOf(model).toSorted(), "live").toEqual([...live].toSorted());
          expect(closingOf(model).toSorted(), "closing").toEqual([...closing.keys()].toSorted());
          expect("closing" in model, "no key when none is closing").toBe(closing.size > 0);
          expect(live.size + closing.size, "places taken").toBeLessThanOrEqual(30);
          expect(owed.size, "reads not yet answered").toBeLessThanOrEqual(30);
          return calls;
        });
      let next = 0;
      const open = () => {
        const w = id(`w${next}`);
        next += 1;
        const room = live.size + closing.size < 30;
        if (room) live.add(w);
        const msg = watchMsg(
          w,
          reviews(1 + (next % 9)),
          next,
          undefined,
          next % 8 ? 1 + (next % 2) : undefined,
        );
        return send(msg, room ? ["read"] : ["emit"]);
      };
      for (let n = 0; n < first; n += 1) yield* open();
      const one = <A>(all: Iterable<A>, n: number): A | undefined => {
        const list = [...all];
        return list[n % Math.max(1, list.length)];
      };
      const ended = (read: ReadId, how: "answer" | "failure", step: string) =>
        how === "answer"
          ? answer(read, step, next, id(step))
          : failure(read, next, "unavailable", id(step));
      if (settled) {
        for (const read of owed.values()) {
          owed.delete(read.watch);
          yield* send(ended(read, "answer", `first-${read.watch}`));
        }
        yield* send(catchUp("first", next));
      }
      for (const [k, { kind, n, how }] of moves.slice(0, count).entries()) {
        const step = `s${k}`;
        if (kind === "watch") yield* open();
        if (kind === "cancel") {
          const w = one(live, n);
          if (w === undefined) continue;
          live.delete(w);
          const read = owed.get(w);
          if (read !== undefined) closing.set(w, read.step);
          const calls = yield* send(cancel(w, step, next));
          expect(emitted(calls)).toEqual([{ _tag: "canceled", watch: w }]);
        }
        if (kind === "reply") {
          const read = one(owed.values(), n);
          if (read === undefined) continue;
          owed.delete(read.watch);
          old.push(read);
          const late = closing.delete(read.watch);
          yield* send(ended(read, how, step), late ? [] : undefined);
        }
        if (kind === "short reply" || kind === "joint reply") {
          const whole = joint.filter(({ step: asked, watches }) =>
            watches.every(({ watch }) => owed.get(watch)?.step === asked),
          );
          const request = one(whole, n);
          if (request === undefined) continue;
          const names = request.watches.map(({ watch }) => watch);
          for (const w of names) {
            owed.delete(w);
            closing.delete(w);
          }
          // (all of them, or those a drawn number leaves out of the reply)
          const all = kind === "short reply" || how === "failure";
          const rest = names.filter((_w, at) => all || (n >> (at % 10)) % 2 === 1);
          const changed = names
            .filter((w) => !rest.includes(w))
            .map((watch) => ({ watch, answer: step, hash: hashOf(step) }));
          const reply =
            kind === "short reply"
              ? alone(request.step, names, next, step)
              : jointly(request.step, { changed, rest }, next, step);
          const calls = yield* send(reply);
          const asked = only(calls, "read").map(({ read }) => read.watch);
          for (const w of rest) if (live.has(w)) expect(asked, "read again alone").toContain(w);
          expect(
            emitted(calls).map((event) => event.watch),
            "only its changes are told",
          ).toEqual(changed.flatMap(({ watch }) => (live.has(watch) ? [watch] : [])));
        }
        if (kind === "stale reply") {
          const read = one(old, n);
          if (read !== undefined) yield* send(ended(read, how, step), []);
          // (a reply that names a closing watch and another step is not its last read's)
          const w = one(closing.keys(), n);
          if (w !== undefined) yield* send(ended(readOf("another", w), how, step), []);
        }
        if (kind === "closing again") {
          const w = one(closing.keys(), n);
          if (w !== undefined) yield* send(watchMsg(w, reviews(1), next), []);
        }
        if (kind === "catch up") yield* send(catchUp(step, next));
        if (kind === "new life") yield* send(newLife(step, next));
        if (kind === "deliver") yield* send(deliver(step, about(reviews(1 + (n % 9))), next));
        if (kind === "repository") yield* send(deliver(step, wide(REPO), next));
      }
      // Every read ends, and every place a cancel held is free.
      for (let k = 0; closing.size > 0; k += 1) {
        const w = one(closing.keys(), 0)!;
        const read = owed.get(w)!;
        owed.delete(w);
        closing.delete(w);
        yield* send(ended(read, "answer", `end${k}`), []);
      }
    }),
  check(80, 600),
);

// LW26. Plant: leave the closing watches out of the check in `watch`, and the first request opens its watch again.
it.effect(
  "LW26 scenario: after 21 watches are opened and canceled with no reply, the first one's request sent again asks no read and saves nothing, though 20 later cancels pushed its id out of the canceled ones",
  () =>
    Effect.gen(function* () {
      const f = yield* started({
        repo: REPO,
        minimum: Duration.zero,
        catchUp: Duration.minutes(5),
      });
      const first = watchMsg(id("w0"), reviews(1), 0);
      for (let n = 0; n < 21; n += 1) {
        const w = id(`w${n}`);
        yield* f.send(n === 0 ? first : watchMsg(w, reviews(1), 0), cancel(w, `c${n}`, 0));
      }
      const before = f.model();
      expect(before.ended, "pushed out").not.toContain("w0");
      f.take();
      yield* f.send(first);
      expect(f.take(), "no read, and nothing else").toEqual([]);
      expect(f.model(), "nothing saved").toEqual(before);
    }),
);

// ---- LW27: a change told with no name

const LINT = { name: "lint", state: "Passed" };
const TESTS = { name: "tests", state: "Passed" };
/** Two checks, by whether each has passed, and the words that fill an answer up. */
const board = (
  lint: boolean,
  tests: boolean,
  more: Readonly<Record<string, Schema.Json>> = {},
) => ({
  checks: [
    { ...LINT, state: lint ? "Passed" : "Pending" },
    { ...TESTS, state: tests ? "Passed" : "Pending" },
  ],
  ...more,
});
const LONG = "d".repeat(4000);

// LW27. Plants: keep a delivery about a watch whose answer is known by its hash alone; treat a text that cannot be compared as a repeat; or
// leave the older credit when the new one is too large.
it.effect.prop(
  "LW27 property: a change is told with no name, never a wrong one, and is always told, when only the hash of the last answer is saved, when an outline is saved and the newest delivery holds a text over 1,100 bytes, and when the newest delivery's credit is over 1,000 bytes; one byte less, and the right author is named",
  {
    ada: accounts,
    noor: accounts,
    bounds: limits,
    fresh: flip,
  },
  ({ ada, noor: drawn, bounds, fresh }) =>
    Effect.gen(function* () {
      // (two authors, so a wrong name shows)
      const noor =
        canonical(ada) === canonical(drawn)
          ? ({ _tag: "Account", account: { id: 8, name: "noor" } } as const)
          : drawn;
      const w = id("w");
      const seen = new Set<string>();
      /** One watch whose first answer is `was`, then these deliveries, oldest first, then `now`, which must be told: whom it names. */
      const named = (
        label: string,
        was: Schema.Json,
        deliveries: ReadonlyArray<Delivered>,
        now: Schema.Json,
      ) =>
        Effect.gen(function* () {
          const f = yield* started(bounds);
          yield* f.send(watchMsg(w, reviews(1), 0), answer(readOf(w, w), was));
          for (const [n, one] of deliveries.entries()) yield* f.send(deliver(`d${n}`, one, 1 + n));
          f.take();
          // (the first delivery's read ends with nothing new, and the last one's shows the change)
          yield* f.send(answer(readOf("d0", w), now, 9));
          const events = emitted(f.take());
          expect(events, `${label}: told`).toMatchObject([{ _tag: "answered", answer: now }]);
          const [event] = events;
          seen.add(label);
          return event?._tag === "answered" && "account" in event ? event.account : undefined;
        });

      for (const over of [0, 1]) {
        const at = over === 0 ? "at the limit" : "over it";
        // Ada's lint passed long ago. Noor's tests pass, then Ada's old delivery comes again.
        const outline = (pad: string) => board(true, false, { pad, text: { long: 4000 } });
        const pads = filled("x", 2500 + over - bytesOf(outline("")) + 2);
        const more = { pad: "", list: pads, text: LONG };
        const short =
          2500 + over - bytesOf({ ...board(true, false), ...more, text: { long: 4000 } });
        const full = { ...more, pad: "p".repeat(Math.max(0, short)) };
        const trimmed =
          short >= 0 ? full : { ...full, list: [pads[0]!.slice(-short), ...pads.slice(1)] };
        expect(
          bytesOf({ ...board(true, false), ...trimmed, text: { long: 4000 } }),
          "the outline's size",
        ).toBe(2500 + over);
        expect(
          yield* named(
            `hash alone, ${at}`,
            board(true, false, trimmed),
            [about(reviews(1), TESTS, noor), about(reviews(1), LINT, ada)],
            board(true, true, trimmed),
          ),
        ).toEqual(over === 0 ? noor : undefined);

        // Ada's title is long. Noor's tests pass, then Ada's old title is sent again, or a new one as long.
        const title = "a".repeat(1100 + over);
        const newer = "b".repeat(1100 + over);
        expect(
          yield* named(
            `a long text, ${at}`,
            board(true, false, { title, text: LONG }),
            [
              about(reviews(1), TESTS, noor),
              about(reviews(1), { title: fresh ? newer : title }, ada),
            ],
            board(true, true, { title: fresh ? newer : title, text: LONG }),
          ),
          fresh ? "a new long title" : "the old title again",
        ).toEqual(over === 0 && !fresh ? noor : undefined);

        // Ada's lint passes, then Noor's title changes, in a delivery at the credit's own limit.
        const holds = (text: string) => bytesOf({ delivery: "d1", account: noor, shows: { text } });
        const text = "t".repeat(1000 + over - holds(""));
        expect(
          yield* named(
            `a large credit, ${at}`,
            board(false, false, { text: "" }),
            [about(reviews(1), LINT, ada), about(reviews(1), { text }, noor)],
            board(true, false, { text }),
          ),
        ).toEqual(over === 0 ? noor : undefined);
      }
      expect(seen.size, "every case, on both sides of its limit").toBe(6);
    }),
  check(20, 120),
);
