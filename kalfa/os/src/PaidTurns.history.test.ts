import { expect, it } from "@effect/vitest";
import type { Sender } from "@kalfa/identity";
import { EntryId, Ledger, Unreachable } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Redacted, Result, Schema } from "effect";

import {
  draws,
  type Ids,
  ids,
  lab,
  type Lab,
  type Shown,
  TEN,
  uuid,
} from "./PaidTurns.test-support.ts";
import { book, spend } from "./TurnRows.ts";

/** What one request came to, in whole cents. Written from the plan's table, and shares no code with the product. */
interface Turn {
  readonly ids: Ids;
  readonly job: number;
  readonly work: string;
  readonly version: number;
  readonly foreign: boolean;
  readonly attempts: Map<string, "yes" | "no">;
  /** The computer that asked for its first yes. The turn is that one's alone. */
  by?: Computer;
  yes: boolean;
  no: boolean;
  end?: string;
  unknown: boolean;
  reports: Set<number>;
  cents?: number;
  euro: boolean;
  /** When its first cost report came, with or without an amount. */
  told?: number;
}
type Computer = Exclude<Sender, { _tag: "agent" }>;
const step = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9999 })));
const seen = new Map<string, number>();
const reach = (name: string) => void seen.set(name, (seen.get(name) ?? 0) + 1);
const classes = [
  "yes",
  "yes again under a new attempt",
  "the same answer again",
  "no: over",
  "no: lost",
  "no: ended",
  "wait: paused",
  "wait: person",
  "wait: running",
  "wait: unknown",
  "wait: spent",
  "wait: currency",
  "wait: missing",
  "a late amount lets the next turn go on",
  "a late amount after a look",
  "a look at missing costs",
  "a raise that missed a missing cost",
  "two at once",
  "a lost reply",
  "a crash before the save",
  "a late cost",
  "a cost before its ending",
  "a cost after a missing one",
  "a lower or missing cost after a known one",
  "a cost above the budget",
  "a cost on an ended job",
  "a total in another currency",
  "raised",
  "raised to what is spent",
  "a raise from an old row",
  "a raise that missed a newer cost",
  "the work moved",
  "a foreign ask after a yes",
  "a foreign ask under an answered attempt",
  "a foreign refused",
  "another foreign report",
];

/** `silent` adds a harness that never tells a cost, and runs quick turns one after the other. */
const play = Effect.fnUntraced(function* (
  f: Lab,
  moves: readonly (readonly number[])[],
  silent = false,
) {
  const jobs = [
    { at: [f.step, f.inner], budget: 2000, saved: false, looked: 0, closed: false },
    { at: [f.last, f.last], budget: 2000, saved: false, looked: 0, closed: false },
  ];
  const all: Turn[] = [];
  /** Who may ask for these turns: two computers of their payer, and the project's own, since no agent here has a key. */
  const computers: readonly Computer[] = [f.guest, yield* f.neighbor, f.host];
  /** Mostly the computer a turn is tied to. Now and then another one. */
  const pickOf = (who: number, t?: Turn) =>
    t?.by && who % 5 !== 0
      ? t.by
      : computers.filter((one) => one !== t?.by)[who % (t?.by ? 2 : 3)]!;
  const saves = f.ledger.transaction((tx) => tx.head("os/turns").revision);
  let holder = 0;
  let version = 1;
  let paused = false;
  let clock = 0;
  const mixed = new Map<Turn, number>();
  const noted = new Map<Turn, { euros: number; at: number; count: number }>();
  const at = (o: Turn) => Math.max(mixed.get(o) ?? 0, noted.get(o)?.at ?? 0);
  const incomparable = (job: number) =>
    Math.max(0, ...all.filter((o) => o.job === job).map((o) => at(o)));
  /** What each person was shown some moves ago. */
  const shown = new Map<number, { facts: Shown; mixed: number; missing: string }>();
  const missing = (job: number) =>
    all.filter(
      (o) => o.job === job && o.cents === undefined && o.told !== undefined && o.end !== "refused",
    );
  /** Nobody looked at these yet. */
  const unpriced = (job: number) => missing(job).filter((o) => o.told! > jobs[job]!.looked);
  const names = (job: number) =>
    missing(job)
      .map((o) => o.ids.reference)
      .join();
  const unsettled = (t: Turn) =>
    t.yes && t.end !== "refused" && !(t.end !== undefined && t.reports.size > 0);
  const spent = (job: number) =>
    all.reduce((sum, t) => sum + (t.job === job ? (t.cents ?? 0) : 0), 0);
  const judge = (t: Turn): string => {
    const job = jobs[t.job]!;
    if (t.no) return "no";
    if (t.end !== undefined || t.unknown || t.reports.size > 0) return "no: over";
    if (job.closed) return "no: ended";
    if (t.work === "work" && (holder !== t.job || version !== t.version)) return "no: lost";
    if (paused && t.job === 0) return "wait: paused";
    if (t.foreign) return "wait: person";
    const open = all.filter(
      (o) => o !== t && unsettled(o) && (o.job === t.job || o.work === t.work),
    );
    if (open.length)
      return open.some((o) => o.unknown && o.end === undefined) ? "wait: unknown" : "wait: running";
    if (incomparable(t.job) > job.looked) return "wait: currency";
    if (spent(t.job) >= job.budget) return "wait: spent";
    return unpriced(t.job).length >= TEN ? "wait: missing" : "yes";
  };
  /** The reply is lost, or the project dies before it saves. The caller asks again. */
  const broken = (after: boolean) =>
    Ledger.of({
      ...f.runner,
      transaction: (run) =>
        after
          ? Effect.andThen(
              f.runner.transaction(run),
              Effect.fail(new Unreachable({ cause: Redacted.make(undefined) })),
            )
          : Effect.fail(new Unreachable({ cause: Redacted.make(undefined) })),
    });
  const admit = Effect.fnUntraced(function* (
    t: Turn,
    attempt: string,
    fault: number,
    by: Computer,
  ) {
    const input = { ...t.ids, attempt };
    const prior = t.attempts.get(attempt);
    if (t.by && t.by !== by) {
      const before = yield* saves;
      expect(yield* f.admit(input, by)).toEqual({ _tag: "no", why: "payer" });
      expect(yield* saves).toBe(before);
      reach(prior ? "a foreign ask under an answered attempt" : "a foreign ask after a yes");
      return;
    }
    const expected = prior ?? judge(t);
    if (fault < 2) {
      const failed = yield* Effect.flip(
        Effect.provideService(f.turns.admit(by, input), Ledger, broken(fault === 0)),
      );
      expect(failed.reason).toBe("unavailable");
      reach(fault === 0 ? "a lost reply" : "a crash before the save");
    }
    const answer = yield* f.admit(input, by);
    const said =
      answer._tag === "yes" ? "yes" : answer._tag === "no" ? "no" : "wait: " + answer.why;
    expect(said, expected).toBe(expected.startsWith("no") ? "no" : expected);
    reach(prior ? "the same answer again" : expected);
    if (answer._tag === "wait") return;
    if (answer._tag === "yes" && !prior) {
      const job = jobs[t.job]!;
      // The rule itself, apart from the table: money left, and nothing else of this budget running.
      expect(spent(t.job)).toBeLessThan(job.budget);
      expect(unpriced(t.job).length).toBeLessThan(TEN);
      expect(all.filter((o) => o !== t && o.job === t.job && unsettled(o))).toEqual([]);
      expect(t.end).toBeUndefined();
      if (t.yes) reach("yes again under a new attempt");
      job.saved = true;
      t.yes = true;
      t.by = by;
    }
    if (answer._tag === "no") t.no = true;
    t.attempts.set(attempt, answer._tag);
  });

  /** Another computer's report changes nothing. Its `refused` is taken, so its worker stops sending it. */
  const foreign = Effect.fnUntraced(function* (t: Turn, how: string, by: Computer) {
    const before = yield* saves;
    const report =
      how === "cost" ? f.cost(t.ids, 1, 9, "USD", undefined, by) : f.end(t.ids, how, by);
    if (how === "refused") yield* report;
    else expect((yield* Effect.flip(report)).reason).toBe("denied");
    expect(yield* saves).toBe(before);
    reach(how === "refused" ? "a foreign refused" : "another foreign report");
  });

  for (const [kind = 0, pick = 0, value = 0, fault = 0, who = 0] of moves) {
    clock++;
    const t = all.length ? all[pick % all.length] : undefined;
    const move = kind % 24;
    const burst = silent && kind >= 9000;
    if (!t || (move < 5 && !burst)) {
      const job = pick % 4 === 0 ? 1 : 0;
      // A closed job asks for nothing new. What it asked before may still come.
      if (jobs[job]!.closed) continue;
      const work = value % 4 === 0 ? "side" : "work";
      const foreign = value % 9 === 0;
      const mine = ids();
      // The side work is each job's own, and stays at its first version.
      yield* f.ask(
        {
          reference: mine.reference,
          work: work === "side" ? "side" + job : work,
          reservation: work === "side" ? 1 : version,
        },
        f.binding(jobs[job]!.at[value % 2]!, foreign ? [f.host] : [f.guest]),
      );
      all.push({
        ids: mine,
        job,
        work: work === "side" ? "side" + job : work,
        version,
        foreign,
        attempts: new Map(),
        yes: false,
        no: false,
        unknown: false,
        reports: new Set(),
        euro: false,
      });
      // Most requests are asked for at once.
      if (value % 2) yield* admit(all.at(-1)!, mine.attempt, fault % 12, pickOf(who));
    } else if (move < 8 && !burst) {
      const again = [...t.attempts.keys()][0];
      yield* admit(t, again && value % 3 === 0 ? again : uuid(), fault % 12, pickOf(who, t));
    } else if (burst) {
      // A harness that never tells a cost: quick turns, one after the other, until one has to wait.
      const job = pick % 4 === 0 ? 1 : 0;
      for (let left = value % 3 ? TEN + 2 : value % TEN; left > 0 && !jobs[job]!.closed; left--) {
        const mine = ids();
        const work = "side" + job;
        yield* f.ask(
          { reference: mine.reference, work, reservation: 1 },
          f.binding(jobs[job]!.at[left % 2]!),
        );
        const quiet: Turn = {
          ids: mine,
          job,
          work,
          version,
          foreign: false,
          attempts: new Map(),
          yes: false,
          no: false,
          unknown: false,
          reports: new Set<number>(),
          euro: false,
        };
        all.push(quiet);
        const by = pickOf(who);
        yield* admit(quiet, mine.attempt, fault % 12, by);
        if (!quiet.yes) break;
        yield* f.end(mine, "ended", by);
        quiet.end = "ended";
        yield* f.cost(mine, null, 0, "USD", undefined, by);
        quiet.reports.add(0);
        quiet.told = clock;
      }
    } else if (move < 9 || move > 20) {
      // Two askers at once: whichever is first, at most one of them starts.
      const ready = all.filter((o) => judge(o) === "yes" && !o.yes && o.job === t.job).slice(0, 2);
      if (ready.length < 2) continue;
      const tries = ready.map((o, i) => ({ o, attempt: uuid(), by: computers[(who + i) % 3]! }));
      const answers = yield* Effect.all(
        tries.map(({ o, attempt, by }) => f.admit({ ...o.ids, attempt }, by)),
        { concurrency: "unbounded" },
      );
      expect(answers.filter((a) => a._tag === "yes")).toHaveLength(1);
      reach("two at once");
      for (const [index, { o, attempt, by }] of tries.entries())
        if (answers[index]!._tag === "yes") {
          o.yes = true;
          o.by = by;
          o.attempts.set(attempt, "yes");
          jobs[o.job]!.saved = true;
        }
    } else if (move < 12) {
      const running = all.find(unsettled) ?? t;
      if (!running.yes) continue;
      const how = ["ended", "ended", "ended", "malformed", "stuck", "refused", "unknown"][
        value % 7
      ]!;
      const by = pickOf(who, running);
      if (by !== running.by) {
        yield* foreign(running, how, by);
        continue;
      }
      // The computer never takes back a claim, and it says how a turn went only once.
      if (how === "refused" && (running.unknown || running.reports.size > 0)) continue;
      yield* f.end(running.ids, how, by);
      if (value % 3 === 0) yield* f.end(running.ids, how, by);
      if (how === "unknown") running.unknown = true;
      else running.end ??= how;
    } else if (move < 16) {
      // When a job is held for its missing costs, the late amount is often one of those.
      const quiet = [0, 1].map(unpriced).find((turns) => turns.length >= TEN);
      const paid =
        quiet && fault % 2
          ? quiet[pick % quiet.length]!
          : value % 3
            ? (all.find(unsettled) ?? t)
            : t;
      if (!paid.yes || paid.end === "refused") continue;
      const by = pickOf(who, paid);
      if (by !== paid.by) {
        yield* foreign(paid, "cost", by);
        continue;
      }
      const count = value % 5;
      const amount = value % 6 === 0 ? null : 1 + ((value * 7) % 2600);
      const euro = fault % 3 === 0;
      if (paid.reports.has(count)) continue;
      const euros = fault % 7 === 1 ? 1 + (value % 2) : undefined;
      yield* f.cost(
        paid.ids,
        amount === null ? null : amount / 100,
        count,
        euro ? "EUR" : "USD",
        euros === undefined ? undefined : { otherCurrency: { amount: euros, currency: "EUR" } },
        by,
      );
      const note = noted.get(paid);
      if (euros && (!note || count > note.count)) {
        noted.set(paid, { euros, count, at: note?.euros === euros ? note.at : clock });
        reach("a total in another currency");
      }
      if (paid.end === undefined) reach("a cost before its ending");
      else if (paid.reports.size) reach("a late cost");
      if (jobs[paid.job]!.closed) reach("a cost on an ended job");
      if (paid.cents === undefined && paid.reports.size && amount !== null && !euro)
        reach("a cost after a missing one");
      if (paid.cents !== undefined && (amount === null || amount < paid.cents) && !euro)
        reach("a lower or missing cost after a known one");
      const held = unpriced(paid.job).length >= TEN;
      const looked = missing(paid.job).includes(paid) && !unpriced(paid.job).includes(paid);
      paid.reports.add(count);
      paid.told ??= clock;
      const first = !mixed.has(paid);
      if (amount !== null && euro) paid.euro = true;
      if (amount !== null && !euro) paid.cents = Math.max(paid.cents ?? 0, amount);
      if (paid.euro && paid.cents !== undefined && first) mixed.set(paid, clock);
      if (held && unpriced(paid.job).length < TEN) reach("a late amount lets the next turn go on");
      if (looked && paid.cents !== undefined) {
        // The next question shows the true sum, also when the amount comes after a look.
        const sum = (yield* f.facts((paid.job === 0 ? f.job : f.next).id)).known;
        expect(Math.round(sum * 100)).toBe(spent(paid.job));
        reach("a late amount after a look");
      }
      if (spent(paid.job) > jobs[paid.job]!.budget) reach("a cost above the budget");
    } else if (move < 17) {
      if (jobs[0]!.closed) continue;
      yield* paused ? f.resume : f.pause;
      paused = !paused;
    } else if (move < 19) {
      const job = jobs[t.job]!;
      if (!job.saved || job.closed) continue;
      const key = (t.job === 0 ? f.job : f.next).id;
      const mine = (yield* f.amounts).filter(({ body }) =>
        Schema.is(Schema.Struct({ key: Schema.Literal(key) }))(body),
      );
      const by = f.binding(job.at[0]!);
      if (mine.length > 1 && value % 4 === 0) {
        const failed = yield* Effect.flip(f.raise(900, mine[0]!.id, by, key));
        expect(failed.reason).toBe("changed");
        reach("a raise from an old row");
        continue;
      }
      const before = shown.get(t.job);
      const now = { mixed: incomparable(t.job), missing: names(t.job) };
      const facts = yield* f.facts(key);
      shown.set(t.job, { facts, ...now });
      if (before && (before.mixed !== now.mixed || before.missing !== now.missing)) {
        const failed = yield* Effect.flip(f.raise(900, mine.at(-1)!.id, by, key, before.facts));
        expect(failed.reason).toBe("changed");
        if (before.mixed !== now.mixed) reach("a raise that missed a newer cost");
        else reach("a raise that missed a missing cost");
        continue;
      }
      // Now and then to the very cent that is spent, which still covers nothing more.
      if (spent(t.job) > job.budget && value % 2) {
        job.budget = spent(t.job);
        reach("raised to what is spent");
      } else job.budget += value % 3 ? 0 : value % 900;
      yield* f.raise(job.budget / 100, mine.at(-1)!.id, by, key, facts);
      if (unpriced(t.job).length) reach("a look at missing costs");
      job.looked = clock;
      reach("raised");
    } else if (move === 20) {
      if (value % 2 || all.length < 4 || jobs[0]!.closed) continue;
      yield* f.job.close;
      jobs[0]!.closed = true;
      paused = false;
    } else {
      holder = 1 - holder;
      version++;
      f.work.holder = (holder === 0 ? f.job : f.next).id;
      f.work.version = version;
      reach("the work moved");
    }
  }
  // Nothing was lost on the way: each budget still counts every cost it heard of.
  const saved = yield* f.rows;
  for (const t of all) {
    const starts = saved.filter(
      ({ type, body }) =>
        type === "yes" &&
        Schema.is(Schema.Struct({ reference: Schema.Literal(t.ids.reference) }))(body),
    );
    expect(starts).toHaveLength([...t.attempts.values()].filter((a) => a === "yes").length);
    // One request is one computer's, however often and by whom it was asked for.
    expect(starts.map(({ body }) => body)).toEqual(
      starts.map(() => expect.objectContaining({ computer: t.by!.key })),
    );
  }
  for (const [index, job] of [f.job, f.next].entries()) {
    const { counted } = yield* f.ledger.transaction((tx) => ({
      counted: Result.map(book(tx), ({ all }) => spend(all.values(), EntryId.make(job.id))),
    }));
    expect(Math.round(Result.getOrThrow(counted).known * 100)).toBe(spent(index));
    // Nobody hears of a job that asked for no turn.
    if (!all.some((t) => t.job === index)) {
      expect(yield* f.told(job.id)).toBeUndefined();
      expect(yield* f.shown(job.id)).toEqual([]);
      continue;
    }
    const { mixed: held, ...said } = yield* f.facts(job.id);
    const count = unpriced(index).length;
    expect(said).toMatchObject({
      missing: missing(index).length,
      unpriced: { count, waits: count >= TEN },
    });
    expect(held.waits).toBe(incomparable(index) > jobs[index]!.looked);
    expect(held.totals.map(({ amount }) => amount)).toEqual(
      all.flatMap((t) => (t.job === index && noted.has(t) ? [noted.get(t)!.euros] : [])),
    );
    expect(
      (yield* f.shown(job.id)).map((turn) => [turn.id, "amount" in turn ? turn.amount : undefined]),
    ).toEqual(
      all
        .filter((t) => t.job === index && unsettled(t))
        .map((t) => [t.ids.reference, t.cents === undefined ? null : t.cents / 100]),
    );
  }
});

it.effect.prop(
  "B14 no history starts an uncovered turn, starts one twice or loses a cost",
  {
    ...draws,
    moves: Arbitrary.array(Arbitrary.array(step, { minLength: 5, maxLength: 5 }), {
      minLength: 40,
      maxLength: 110,
    }),
  },
  ({ moves, ...draw }) => Effect.flatMap(lab(draw, true), (f) => play(f, moves)),
  { arbitrary: { runs: runsFor({ fast: 50, full: 300 }) } },
);
it.effect.prop(
  "B14 no history gets past ten turns with no cost that nobody looked at, also with a harness that never tells one",
  {
    ...draws,
    moves: Arbitrary.array(Arbitrary.array(step, { minLength: 5, maxLength: 5 }), {
      minLength: 40,
      maxLength: 80,
    }),
  },
  ({ moves, ...draw }) => Effect.flatMap(lab(draw, true), (f) => play(f, moves, true)),
  { arbitrary: { runs: runsFor({ fast: 25, full: 100 }) } },
);
it("B14 the drawn histories reach every class", () => {
  expect(classes.filter((name) => !seen.has(name))).toEqual([]);
});
