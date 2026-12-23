// V8 and V9 on the saved rows: which earlier verdict still answers a request, and what the check of each end says.
import { expect, it } from "@effect/vitest";
import { Build } from "@kalfa/ci";
import type { Ledger, Transaction } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Duration, Effect, Option, Result, Schema } from "effect";

import { agentOf, basis, commitOf, texts, turn } from "./ReviewRows.test-support.ts";
import {
  type Asked,
  type Basis,
  endOf,
  Joined,
  lookedAt,
  Reviews,
  type Said,
  type Shown,
} from "./ReviewRows.ts";
import { versionOf } from "./RoleBriefs.test-support.ts";
import { memory, project } from "./Tracker.test-support.ts";

type Rows = Effect.Success<typeof memory>["host"]["reviews"];
type Row = Parameters<Rows["save"]>[2];
const world = Effect.gen(function* () {
  const { ledger, host } = yield* memory;
  const on = <A, E>(step: (tx: Transaction) => Result.Result<A, E>) =>
    ledger
      .transaction((tx) => ({ found: step(tx) }))
      .pipe(Effect.flatMap(({ found }) => Effect.fromResult(found)));
  return {
    ledger: ledger as Ledger["Service"],
    save: (row: Row) => on((tx) => host.reviews.save(tx, project, row)),
    read: on((tx) => Reviews.read(tx, project)),
  };
});

const { ticket } = basis;
const { plan } = ticket;
const [line] = ticket.criteria;
/** One change of each part that is compared. */
const compared: Readonly<Record<string, Partial<Basis>>> = {
  commit: { commit: commitOf("2") },
  base: { base: [commitOf("0"), commitOf("3")] },
  ticket: { ticket: { ...ticket, ticket: 8 } },
  title: { ticket: { ...ticket, title: "Coffee" } },
  body: { ticket: { ...ticket, body: "Make coffee" } },
  "a criterion's words": { ticket: { ...ticket, criteria: [{ ...line!, words: "It is hot" }] } },
  "a new criterion": { ticket: { ...ticket, criteria: [line!, { ...line!, id: 2 }] } },
  "a dropped criterion": {
    ticket: { ...ticket, criteria: [{ ...line!, state: "dropped" }] as typeof ticket.criteria },
  },
  "a part of the plan": { ticket: { ...ticket, plan: { ...plan, parts: [{ text: "Wait." }] } } },
  "a new correction": {
    ticket: {
      ...ticket,
      plan: { ...plan, corrections: [...plan.corrections, { text: "Use the red pot." }] },
    },
  },
  "one job less": { jobs: [basis.jobs[0]!] },
  "one job more": { jobs: [...basis.jobs, Build.JobName.make("docs")] },
  "outside commits": { outside: 1 },
  "the reviewer's brief": { brief: versionOf("You review, with care.") },
};
/** What is only shown, or says the same in another order. */
const shownOnly: Readonly<Record<string, Partial<Basis>>> = {
  nothing: {},
  "the ticket's revision": { ticket: { ...ticket, revision: 4, assignmentVersion: 2 } },
  "a new build": { build: Build.buildFor(Build.RequestId.make("again")) },
  "the order of the jobs": { jobs: basis.jobs.toReversed() },
};
const ends = {
  approved: { _tag: "approved" },
  changes: { _tag: "changes", notes: ["Too cold.", "No cup."] },
  unclear: { _tag: "none", why: "unclear" },
} as const satisfies Record<string, Said>;
type End = keyof typeof ends;

/** What the host shows, beside our own check. */
const others = {
  gone: Option.none(),
  "another state": (end: End) => Option.some({ ...texts[end], state: "None" as const }),
  "another text": (end: End) => Option.some({ ...texts[end], summary: "Approved by hand" }),
  "no text": (end: End) => Option.some({ state: texts[end].state }),
} as const;
const shownAs = (what: "ours" | "down" | keyof typeof others, end: End): Shown => {
  if (what === "down") return "down";
  if (what === "ours") return Option.some(texts[end]) as Shown;
  const other = others[what];
  return (typeof other === "function" ? other(end) : other) as Shown;
};
const maxAge = Duration.seconds(100);
/** Why a turn ends that nobody paid for: the reviewer's side refused it, or a check of the host's own failed before it was sent. */
const unpaid = [
  "asker",
  "payer",
  "start",
  "author",
  "unknown",
  "build",
  "large",
  "newer",
  "closed",
  "unpublished",
  "changed",
  "ticket",
] as const;
const literals = <const A extends string>(all: readonly A[]) => Schema.Literals(all as [A, ...A[]]);

// Plants: leave corrections out; leave the reviewer's brief out; compare names; skip the host's check; take a failed turn for a verdict; look
// at every look of the commit, also one from before the turn's end.
it.effect.prop(
  "V8 an earlier verdict answers only for an equal basis and the same agent, while the host still shows it",
  {
    changed: Schema.Union([
      literals(Object.keys(shownOnly)),
      literals(Object.keys(shownOnly)),
      literals(Object.keys(compared)),
    ]),
    agent: Schema.Literals(["same", "same", "same under another name", "another under this name"]),
    end: Schema.Literals(["approved", "changes", "unclear", "open"]),
    /** Whether the host showed the verdict once. */
    before: Schema.Boolean,
    /** An equal verdict of an earlier turn, which the host showed too. */
    earlier: Schema.Boolean,
    now: literals(["ours", "ours", "down", ...(Object.keys(others) as (keyof typeof others)[])]),
  },
  ({ changed, agent, end, before, earlier, now }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const shown = end === "open" ? undefined : texts[end];
      const finish = Effect.fnUntraced(function* (asked: Asked, isShown: boolean) {
        yield* w.save(asked);
        if (end === "open" || !shown) return;
        yield* w.save(endOf(asked, ends[end]));
        if (isShown) yield* w.save(lookedAt(asked, Option.some(shown), 0));
      });
      if (earlier && end !== "open") yield* finish(turn("old"), true);
      const first = turn("first");
      yield* finish(first, before);

      const reviews = yield* w.read;
      const who = {
        same: agentOf("scout"),
        "same under another name": agentOf("scout", "ranger"),
        "another under this name": agentOf("other"),
      }[agent];
      const found = reviews.like(who.id, { ...basis, ...shownOnly[changed], ...compared[changed] });
      const answers = !(changed in compared) && who.id === "scout" && end !== "unclear";
      expect(found?.request).toBe(answers ? "first" : undefined);
      if (!found || end === "open") return;
      expect(reviews.standing(found, shownAs(now, end), 100_000, maxAge)).toBe(
        // The last look is just as old as is allowed.
        !before || now === "ours" || now === "down" ? "stands" : "dismissed",
      );
      expect(reviews.verdictOf(found)?.check).toEqual(shown);
    }),
  { arbitrary: { seed: 3842, runs: runsFor({ fast: 300, full: 4000 }) } },
);

// Plants: go by the turn's own looks alone; end a verdict by its own age; take a look at the edge of the age for too old; believe the last look when the host answers.
it.effect.prop(
  "V9 only the last look has an age: while the host answers no age counts, and while it is down a look that is too old says nothing",
  {
    /** How long ago the turn ended, and how long after that the last look was. */
    verdict: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
    look: Schema.Literals([-1, 0, 1]),
    host: Schema.Literals(["ours", "gone", "down"]),
    /** What the last look saw. */
    last: Schema.Literals(["ours", "gone"]),
    /** Whether that look was for another turn on the same commit. */
    others: Schema.Boolean,
  },
  ({ verdict, look, host, last, others }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const asked = turn("first");
      const now = 10_000_000;
      yield* w.save(asked);
      yield* w.save(endOf(asked, ends.approved));
      const ours = Option.some(texts.approved);
      yield* w.save(lookedAt(asked, ours, now - verdict - 200_000));
      const at = now - 100_000 - look;
      const other = turn("other", { agent: agentOf("other") });
      yield* w.save(other);
      yield* w.save(lookedAt(others ? other : asked, last === "ours" ? ours : Option.none(), at));
      const reviews = yield* w.read;
      const inTime = look <= 0;
      expect(reviews.standing(asked, shownAs(host, "approved"), now, maxAge)).toBe(
        host === "ours"
          ? "stands"
          : host === "gone" || last === "gone"
            ? "dismissed"
            : inTime
              ? "stands"
              : "waiting",
      );
    }),
  { arbitrary: { seed: 3842, runs: runsFor({ fast: 60, full: 400 }) } },
);

it.effect(
  "V9 vector: a look is saved when it is the turn's first, when it shows something new, or once half of the age is over",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const [first, second] = [turn("first"), turn("second")];
      const elsewhere = turn("elsewhere", { basis: { ...basis, commit: commitOf("2") } });
      for (const one of [first, second, elsewhere]) {
        yield* w.save(one);
        yield* w.save(endOf(one, ends.approved));
      }
      const ours = Option.some(texts.approved);
      const news = (shown: Exclude<Shown, "down">, at: number, of = first) =>
        Effect.map(w.read, (reviews) => reviews.isNews(lookedAt(of, shown, at), maxAge));
      expect(yield* news(ours, 0)).toBe(true);
      yield* w.save(lookedAt(first, ours, 0));
      yield* w.save(lookedAt(elsewhere, Option.none(), 0));
      expect(yield* news(ours, 50_000)).toBe(false);
      expect(yield* news(ours, 50_001)).toBe(true);
      expect(yield* news(Option.none(), 1)).toBe(true);
      // The first turn's look says nothing of an equal verdict of another turn.
      expect(yield* news(ours, 1, second)).toBe(true);
      yield* w.save(lookedAt(second, Option.none(), 1));
      expect(yield* news(ours, 2)).toBe(true);
      const reviews = yield* w.read;
      expect(reviews.wasShown(first)).toBe(true);
      expect(reviews.wasShown(second)).toBe(false);
    }),
);

// Plants: go by the last look alone; go by the looks of another turn; take one look that shows another check for a verdict that is out.
it.effect.prop(
  "V17 rows: a verdict is out once a look of its own turn showed it, or showed another check than the turn's look before it",
  {
    looks: Schema.Array(
      Schema.Struct({
        of: Schema.Literals(["first", "second"]),
        shows: Schema.Literals(["ours", "gone", "another text"]),
      }),
    ).check(Schema.isMaxLength(5)),
  },
  ({ looks }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const turns = { first: turn("first"), second: turn("second") };
      for (const one of Object.values(turns)) {
        yield* w.save(one);
        yield* w.save(endOf(one, ends.approved));
      }
      for (const { of, shows } of looks)
        yield* w.save(lookedAt(turns[of], shownAs(shows, "approved") as Exclude<Shown, "down">, 0));
      const reviews = yield* w.read;
      for (const of of ["first", "second"] as const) {
        const own = looks.filter((look) => look.of === of).map(({ shows }) => shows);
        expect(reviews.wasShown(turns[of])).toBe(own.includes("ours") || new Set(own).size > 1);
      }
    }),
  { arbitrary: { seed: 3842, runs: runsFor({ fast: 100, full: 1000 }) } },
);

it.effect(
  "V10 rows: a request has its own turn or the one it joined, a turn has one end, and an end needs its turn",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const first = turn("first");
      yield* w.save(first);
      yield* w.save(turn("first", { reference: "second-turn" }));
      yield* w.save(endOf(first, ends.approved));
      yield* w.save(endOf(first, ends.unclear));
      yield* w.save(Joined.make({ request: turn("second").request, to: first.request }));
      yield* w.save(Joined.make({ request: turn("third").request, to: first.request }));
      yield* w.save(turn("third"));
      const reviews = yield* w.read;
      expect(reviews.turnOf("first")).toEqual(first);
      expect(reviews.turnOf("second")).toEqual(first);
      expect(reviews.turnOf("third")).toEqual(turn("third"));
      expect(reviews.turnOf("fourth")).toBeUndefined();
      // Nobody paid for the turn that it joined, so it joins another.
      const other = turn("other");
      yield* w.save(other);
      yield* w.save(Joined.make({ request: turn("second").request, to: other.request }));
      expect((yield* w.read).turnOf("second")).toEqual(other);
      expect(reviews.endOf(first)).toMatchObject({ _tag: "verdict", answer: { _tag: "approved" } });
      yield* w.save(endOf(turn("lost"), ends.approved));
      expect(yield* Effect.isFailure(w.read)).toBe(true);
    }),
);

it("V11 rows: each end has its text, and a verdict that no check can hold is no clear one", () => {
  const { reference: _, ...asked } = turn("first");
  const of = (said: Said, more: Partial<Basis> = {}) => {
    const end = endOf(turn("first", { basis: { ...asked.basis, ...more } }), said);
    return end._tag === "failed" ? end.why : end.answer._tag;
  };
  expect(of(ends.approved)).toBe("approved");
  expect(of({ _tag: "changes", notes: ["a".repeat(59_000)] })).toBe("changes");
  expect(of({ _tag: "changes", notes: ["a".repeat(60_000)] })).toBe("unclear");
  expect(of({ _tag: "changes", notes: ["\ud800"] })).toBe("unclear");
  for (const why of [...unpaid, "cut", "stopped", "unclear"] as const)
    expect(of({ _tag: "none", why })).toBe(why);
});

it.effect(
  "V11 rows: the check says how many commits came from outside, and nothing of a turn that nobody paid for",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const of = Effect.fnUntraced(function* (request: string, said: Said, more: Partial<Basis>) {
        const asked = turn(request, { basis: { ...basis, ...more } });
        yield* w.save(asked);
        yield* w.save(endOf(asked, said));
        return (yield* w.read).verdictOf(asked)?.check;
      });
      const last = (summary: string | undefined) => summary?.split("\n").at(-1);
      const one = yield* of("one", ends.approved, { outside: 1 });
      expect(last(one?.summary)).toBe(
        "1 commit was pushed from outside. Its author is not known here.",
      );
      const two = yield* of("two", ends.approved, { outside: 2 });
      expect(last(two?.summary)).toBe(
        "2 commits were pushed from outside. Their authors are not known here.",
      );
      const bare = { ...ticket, plan: { ...plan, corrections: [] } };
      expect((yield* of("bare", ends.approved, { ticket: bare }))?.summary).toContain(
        "\nTicket 7, revision 3. Plan 2.\n",
      );
      const lines = {
        cut: "No verdict. The reviewer's turn was cut off.",
        stopped: "No verdict. The reviewer stopped before it was done.",
        unclear:
          "No verdict. The reviewer's answer was not in the asked form, so nothing was judged.",
      } as const;
      for (const why of ["cut", "stopped", "unclear"] as const)
        expect(yield* of(why, { _tag: "none", why }, {})).toEqual({
          state: "Failed",
          summary: lines[why],
        });
      const began = "# Verdict: approved, and `well` done";
      // Plants: leave the beginning out of the row; print it with no words before it.
      expect(yield* of("began", { _tag: "none", why: "unclear", began }, {})).toEqual({
        state: "Failed",
        summary: lines.unclear + "\nIt began with: " + began,
      });
      for (const why of unpaid) expect(yield* of(why, { _tag: "none", why }, {})).toBeUndefined();
    }),
);
