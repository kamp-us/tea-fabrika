// The laws of the answer for merged work: D1, D2 and D4 to D8 of the plan on ticket 4573. D3, what an open pull request
// waits for, is in `Delivery.open.test.ts`. Each expected number is a sum over the drawn story.
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { DateTime, Option, Schema } from "effect";
import { afterEach, vi } from "vitest";

import { answer, GAPS, PARTS } from "./Delivery.ts";
import { known, type Merged, Snapshot, unknown } from "./Snapshot.ts";
import {
  answered,
  at,
  build,
  Chain,
  everything,
  Life,
  merged,
  reached,
  Seconds,
  seconds,
  snapshot,
  tell,
  ticket,
} from "./Story.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 60, full: 1000 }) } };

const gap = (of: ReturnType<typeof answer>, what: string) =>
  of.unknown.find((each) => each.what === what);

const only = (row: Merged) => {
  const all = answer(snapshot({ merged: [row] }), everything);
  const [first] = all.merged.pullRequests ?? [];
  if (first === undefined) {
    throw new Error("the pull request is not in the answer");
  }
  return { all, first };
};

const lived = (life: typeof Life.Type, opened: number) => {
  const told = tell(life, opened);
  const row = merged(1, opened, opened + told.length, {
    answers: known(told.answers),
    queue: known(told.queue),
    checked: known({ seenFrom: Option.none(), ran: told.ran }),
  });
  return { told, row };
};

describe("D1, the parts add up to opened to merged", () => {
  it.prop(
    "each part is the time the story spent in it, none is negative, and together they are the whole",
    { life: Life, opened: Seconds },
    ({ life, opened }) => {
      const { told, row } = lived(life, opened);
      const { all, first } = only(row);
      const parts: Readonly<Record<string, number>> = first.parts ?? {};
      const measured = Object.fromEntries(
        Object.entries(parts).map(([part, minutes]) => [part, seconds(minutes)]),
      );

      expect(measured).toEqual(told.parts);
      expect(Object.values(measured).every((each) => each >= 0)).toBe(true);
      expect(Object.values(measured).reduce((sum, each) => sum + each, 0)).toBe(told.length);
      expect(seconds(first.minutes)).toBe(told.length);

      // The totals over all pull requests are the same numbers, and the shares are of the whole.
      for (const { part, minutes, share, n } of all.parts) {
        expect(seconds(minutes ?? Number.NaN)).toBe(told.parts[part]);
        expect(n).toBe(told.parts[part] > 0 ? 1 : 0);
        expect(share).toEqual(
          told.length === 0 ? null : expect.closeTo(told.parts[part] / told.length, 4),
        );
      }
      expect(all.parts.map(({ part }) => part)).toEqual([...PARTS]);
    },
    check,
  );

  it.prop(
    "when GitHub gave only the newest commits, the parts are unknown if it was reviewed before the first of them, and right if not",
    {
      life: Life,
      opened: Seconds,
      shift: Schema.Int.check(Schema.isBetween({ minimum: -9000, maximum: 9000 })),
    },
    ({ life, opened, shift }) => {
      const { told, row } = lived(life, opened);
      const reviewed = Option.getOrElse(told.firstReviewed, () => opened + told.length);
      const { all, first } = only({
        ...row,
        checked: known({ seenFrom: Option.some(at(reviewed + shift)), ran: told.ran }),
      });
      const time = told.parts["reviewed-checks-running"] + told.parts["reviewed-nothing-running"];

      if (shift <= 0 || time === 0) {
        expect(first.parts).not.toBeNull();
      } else {
        expect(first.parts).toBeNull();
        expect(gap(all, GAPS.parts)).toMatchObject({ count: 1, pullRequests: [1] });
      }
      // The tries rest on the queue's own events, so they stay known.
      expect(first.tries).toHaveLength(told.tries.length);
    },
    check,
  );
});

describe("D2, queue time is the sum of all tries", () => {
  it.prop(
    "each try has its times and its ending, and an answer during a try ends nothing",
    { life: Life, opened: Seconds },
    ({ life, opened }) => {
      const { told, row } = lived(life, opened);
      const { all, first } = only(row);

      expect(
        first.tries?.map(({ from, to, ended, minutes }) => ({
          from: DateTime.formatIso(from),
          to: DateTime.formatIso(to),
          ended,
          seconds: seconds(minutes),
        })),
      ).toEqual(
        told.tries.map(({ from, to, ended }) => ({
          from: DateTime.formatIso(at(from)),
          to: DateTime.formatIso(at(to)),
          ended,
          seconds: to - from,
        })),
      );

      const total = told.tries.reduce((sum, { from, to }) => sum + to - from, 0);
      expect(seconds(all.queue.queueTime.middle ?? Number.NaN)).toBe(total);
      expect(all.queue.tries).toBe(told.tries.length);

      const left = told.tries.filter(({ ended }) => ended !== "merged");
      expect(all.queue.left?.reduce((sum, { count }) => sum + count, 0)).toBe(left.length);
      for (const { reason, count, pullRequests } of all.queue.left ?? []) {
        expect(count).toBe(left.filter(({ ended }) => ended === reason).length);
        expect(pullRequests).toEqual([1]);
      }
    },
    check,
  );
});

describe("D4, unknown is counted as unknown", () => {
  const Row = Schema.Struct({
    seconds: Seconds,
    queue: Seconds,
    wait: Seconds,
    answers: Schema.Boolean,
    /** Whether GitHub gave the queue's events whole. */
    events: Schema.Boolean,
    link: Schema.Boolean,
    checked: Schema.Boolean,
    build: Schema.Boolean,
    closes: Schema.Boolean,
  });

  it.prop(
    "a missing part is in no middle, no total and no zero, and its pull request is named in the gap",
    { rows: Schema.Array(Row).check(Schema.isMaxLength(30)) },
    ({ rows }) => {
      const list = rows.map((row, index) =>
        merged(index + 1, 0, row.queue + row.seconds, {
          answers: row.answers ? known([]) : unknown("over 100 comments"),
          queue: row.events
            ? known([
                { _tag: "Queued", at: at(row.seconds) },
                { _tag: "Left", at: at(row.queue + row.seconds), reason: "merged" },
              ])
            : unknown("over 100 queue events"),
          checked: row.checked
            ? known({ seenFrom: Option.none(), ran: [] })
            : unknown("over 60 checks"),
          build: row.build
            ? known(build([{ wait: row.wait, run: 5, beside: false, early: 1 }], 0))
            : unknown("no queue build"),
          closes: row.closes
            ? known(row.link ? [ticket(1000 + index)] : [])
            : unknown("over 25 links"),
        }),
      );
      const all = answer(snapshot({ merged: list }), everything);
      const numbers = (keep: (row: typeof Row.Type) => boolean) =>
        rows.flatMap((row, index) => (keep(row) ? [index + 1] : []));

      const spreads = [
        [all.merged.openedToMerged, rows.map((row) => row.queue + row.seconds)],
        [all.queue.queueTime, rows.filter((row) => row.events).map((row) => row.queue)],
        [all.queue.machineWait, rows.filter((row) => row.build).map((row) => row.wait)],
      ] as const;
      for (const [spread, values] of spreads) {
        const few = values.length < 10;
        expect(spread.n).toBe(values.length);
        expect(spread.middle === null ? undefined : seconds(spread.middle)).toBe(
          reached(values, 0.5),
        );
        expect(spread.slowestTenth === null ? undefined : seconds(spread.slowestTenth)).toBe(
          few ? undefined : reached(values, 0.9),
        );
        expect(spread.longest === null ? undefined : seconds(spread.longest)).toBe(
          reached(values, 1),
        );
        expect(spread.values?.map(seconds) ?? null).toEqual(
          few ? values.toSorted((a, b) => a - b) : null,
        );
      }

      // No review answer ever came here, so what the checks did decides no part: only the events do.
      expect(gap(all, GAPS.parts)?.pullRequests).toEqual(
        numbers((row) => !row.events || !row.answers),
      );
      expect(gap(all, GAPS.tries)?.pullRequests).toEqual(numbers((row) => !row.events));
      expect(gap(all, GAPS.machineWait)?.pullRequests).toEqual(numbers((row) => !row.build));
      expect(gap(all, GAPS.tickets)?.pullRequests).toEqual(numbers((row) => !row.closes));
      expect(gap(all, GAPS.noTicket)?.pullRequests).toEqual(
        numbers((row) => row.closes && !row.link),
      );

      // A total rests on what is known. When there are pull requests and nothing is known, it is null and never 0.
      const resting = <A>(keep: (row: typeof Row.Type) => boolean, value: A) =>
        rows.length > 0 && !rows.some(keep) ? null : value;
      const linked = rows.filter((row) => row.closes && row.link).length;
      expect(all.queue.tries).toBe(
        resting((row) => row.events, rows.filter((row) => row.events).length),
      );
      expect(all.queue.left).toEqual(resting((row) => row.events, []));
      expect(all.tickets.links).toBe(resting((row) => row.closes, linked));
      expect(all.tickets.closed).toEqual(resting((row) => row.closes, []));
      const whole = rows.filter((row) => row.events && row.answers);
      for (const { part, minutes, n } of all.parts) {
        const times = whole.map((row) =>
          part === "in-the-queue"
            ? row.queue
            : part === "before-the-first-answer"
              ? row.seconds
              : 0,
        );
        expect(minutes === null ? null : seconds(minutes)).toBe(
          resting(
            (row) => row.events && row.answers,
            times.reduce((sum, each) => sum + each, 0),
          ),
        );
        expect(n).toBe(
          resting((row) => row.events && row.answers, times.filter((each) => each > 0).length),
        );
      }
      for (const each of all.unknown) {
        expect(each.count).toBe(each.pullRequests?.length);
      }
      expect(all.unknown.map(({ what }) => what)).toEqual(Object.values(GAPS));
    },
    check,
  );

  it("pinned: every list cut short gives null and a named gap, and a queue list alone is enough for the tries", () => {
    const tried = known([
      { _tag: "Queued", at: at(10) },
      { _tag: "Left", at: at(20), reason: "conflict" },
      { _tag: "Queued", at: at(30) },
    ] as const);
    const cut = unknown("cut");
    const nothing = answer(
      snapshot({ merged: [merged(1, 0, 40, { answers: cut, queue: cut, closes: cut })] }),
      everything,
    );
    expect(nothing.queue).toMatchObject({ tries: null, left: null });
    expect(nothing.tickets).toMatchObject({ links: null, closed: null });
    expect(nothing.parts.map(({ minutes, share, n }) => [minutes, share, n])).toEqual(
      PARTS.map(() => [null, null, null]),
    );

    // Only the comments were cut: the parts are unknown, and both tries are known.
    const { all, first } = only(merged(1, 0, 40, { answers: cut, queue: tried }));
    expect(first).toMatchObject({ parts: null, answers: null });
    expect(first.tries).toHaveLength(2);
    expect(all.queue.tries).toBe(2);
    expect(all.queue.left).toEqual([{ reason: "conflict", count: 1, pullRequests: [1] }]);
    expect(gap(all, GAPS.tries)?.count).toBe(0);
    expect(gap(all, GAPS.parts)?.pullRequests).toEqual([1]);
  });

  it("pinned: with nothing merged the totals are 0, since nothing is unknown", () => {
    const none = answer(snapshot(), everything);
    expect(none.queue).toMatchObject({ tries: 0, left: [] });
    expect(none.tickets).toMatchObject({ links: 0, closed: [] });
    expect(none.parts.every(({ minutes, n }) => minutes === 0 && n === 0)).toBe(true);
  });

  it.prop(
    "a window the file does not hold gives null for all that is said of merged work: no number and no empty list",
    {
      length: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5000 })),
      away: Seconds,
      before: Schema.Boolean,
      merges: Schema.Array(Seconds).check(Schema.isMaxLength(12)),
    },
    ({ length, away, before, merges }) => {
      const [start, end] = [0, 20_001];
      const from = before ? start - away - length : end + away;
      const all = answer(
        snapshot({
          from: at(start),
          at: at(end),
          merged: merges.map((time, index) => merged(index + 1, -10, time)),
        }),
        { _tag: "Between", from: at(from), to: at(from + length) },
      );

      // Named here is only what is not about merged work, so a total that is added later is held too.
      const {
        version: _version,
        repository: _repository,
        window,
        read: _read,
        open: _open,
        ...rest
      } = all;
      const about = {
        ...rest,
        unknown: rest.unknown.filter(({ what }) => !what.startsWith("open ")),
      };
      const claims = (value: unknown, path: string): ReadonlyArray<string> =>
        typeof value === "number" || (Array.isArray(value) && value.length === 0)
          ? [path]
          : typeof value === "object" && value !== null
            ? Object.entries(value).flatMap(([key, each]) => claims(each, `${path}.${key}`))
            : [];

      expect(window).toMatchObject({ covered: false, holds: null });
      expect(claims(about, "")).toEqual([]);
      expect(about.unknown.length).toBeGreaterThan(0);
    },
    check,
  );

  it("pinned: a review answer that does not say which commit it read is counted", () => {
    const named = Option.some("7e09be5");
    const all = answer(
      snapshot({
        merged: [
          merged(1, 0, 40, {
            answers: known([answered(1, "changes"), answered(2, "merge-ready")]),
          }),
          merged(2, 0, 40, { answers: known([answered(1, "changes", named)]) }),
        ],
      }),
      everything,
    );
    expect(gap(all, GAPS.commit)).toMatchObject({ count: 1, pullRequests: [1] });
    expect(
      all.merged.pullRequests?.map(({ answers }) => answers?.map(({ commit }) => commit)),
    ).toEqual([[null, null], ["7e09be5"]]);
  });
});

describe("D5, a window holds its start and not its end", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.prop(
    "merges at `from` count, at `to` do not, and the answer does not depend on when it is asked",
    {
      from: Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 5000 })),
      length: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5000 })),
      asked: Schema.Array(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 900_000 })),
      ).check(Schema.isMinLength(2), Schema.isMaxLength(3)),
      last: Schema.Boolean,
    },
    ({ from, length, asked, last }) => {
      const to = from + length;
      const day = 86_400;
      const start = last ? to - day : from;
      const times = [start - 1, start, to - 1, to, to + 1];
      const saved = snapshot({
        at: at(last ? to : to + 100),
        merged: times.map((time, index) => merged(index + 1, start - 50, time)),
      });
      const window = last
        ? ({ _tag: "Last", span: "24h" } as const)
        : ({ _tag: "Between", from: at(from), to: at(to) } as const);
      const answers = asked.map((later) => {
        vi.useFakeTimers({ now: DateTime.toEpochMillis(at(to + later)), toFake: ["Date"] });
        return answer(saved, window);
      });
      vi.useRealTimers();

      const [first] = answers;
      expect(first?.merged.pullRequests?.map(({ number }) => number).toSorted()).toEqual([2, 3]);
      expect(first?.window.covered).toBe(true);
      for (const other of answers) {
        expect(JSON.stringify(other)).toBe(JSON.stringify(first));
      }
    },
    check,
  );

  it.prop(
    "a window that reaches past the file says so, and says which part the file holds",
    { from: Seconds, length: Seconds, start: Seconds, more: Seconds },
    ({ from, length, start, more }) => {
      const to = from + length + 1;
      const read = start + more + 1;
      const saved = snapshot({ from: at(start), at: at(read) });
      const { window } = answer(saved, { _tag: "Between", from: at(from), to: at(to) });
      const [low, high] = [Math.max(from, start), Math.min(to, read)];

      expect(window.covered).toBe(from >= start && to <= read);
      expect(window.holds && [window.holds.from, window.holds.to].map(DateTime.formatIso)).toEqual(
        low < high ? [at(low), at(high)].map(DateTime.formatIso) : null,
      );
    },
    check,
  );
});

describe("D6, tickets a merge closed", () => {
  it.prop(
    "a ticket counts from 0 to 120 seconds after the merge, closed as completed, and once",
    {
      after: Schema.Union([
        Schema.Literals([-1, 0, 120, 121]),
        Schema.Int.check(Schema.isBetween({ minimum: -400, maximum: 400 })),
      ]),
      completed: Schema.Boolean,
      filed: Seconds,
      open: Schema.Boolean,
    },
    ({ after, completed, filed, open }) => {
      const time = 50_000;
      const link = ticket(9, {
        openedAt: at(filed),
        closedAt: open ? Option.none() : Option.some(at(time + after)),
        completed,
      });
      const all = answer(
        snapshot({
          merged: [
            merged(1, 100, time, { closes: known([link]) }),
            // Another pull request links the same ticket, and merged long before.
            merged(2, 100, time - 5000, { closes: known([link]) }),
          ],
        }),
        everything,
      );
      const fits = !open && completed && after >= 0 && after <= 120;

      expect(
        all.tickets.closed?.map((each) => [each.number, each.by, seconds(each.minutes)]),
      ).toEqual(fits ? [[9, 1, time - filed]] : []);
      expect(all.tickets.filedToMerged.n).toBe(fits ? 1 : 0);
      expect(all.tickets.links).toBe(1);
      expect(gap(all, GAPS.noTicket)?.count).toBe(0);
    },
    check,
  );
});

describe("D7, machine wait", () => {
  it.prop(
    "it is the sum of the waits put into the longest path, whatever ran beside it",
    { chain: Chain, created: Seconds },
    ({ chain, created }) => {
      const { first } = only(merged(1, 0, 900_000, { build: known(build(chain, created)) }));

      expect(seconds(first.machineWait ?? Number.NaN)).toBe(
        chain.reduce((sum, { wait }) => sum + wait, 0),
      );
    },
    check,
  );
});

// Three real pull requests, trimmed to times, reasons and links. The parts were worked out by hand from GitHub's pages.
describe("D8, three real pull requests", () => {
  const url = (number: number) => `https://github.com/kamp-us/tea-fabrika/pull/${number}`;
  const said = (time: string, says: string) => ({
    _tag: "Answered",
    at: time,
    says,
    commit: null,
    url: url(0),
  });
  const queued = (time: string) => ({ _tag: "Queued", at: time });
  const left = (time: string, reason: string) => ({ _tag: "Left", at: time, reason });
  const row = (
    number: number,
    openedAt: string,
    mergedAt: string,
    answers: ReadonlyArray<unknown>,
    queue: ReadonlyArray<unknown>,
    ran: ReadonlyArray<readonly [string, string]>,
  ) => ({
    number,
    title: `Pull request ${number}`,
    url: url(number),
    openedAt,
    mergedAt,
    answers: { _tag: "Known", value: answers },
    queue: { _tag: "Known", value: queue },
    checked: {
      _tag: "Known",
      value: { seenFrom: null, ran: ran.map(([from, to]) => ({ from, to })) },
    },
    closes: { _tag: "Known", value: [] },
    build: { _tag: "Unknown", reason: "not copied" },
  });

  const real = {
    _tag: "Snapshot",
    version: 1,
    repository: "kamp-us/tea-fabrika",
    at: "2026-12-23T08:00:00Z",
    from: "2026-12-22T08:00:00Z",
    required: ["ci-required", "gitleaks"],
    tries: [{ at: "2026-12-23T08:00:00Z", points: 1, failed: null }],
    open: [],
    ahead: null,
    merged: [
      row(
        4510,
        "2026-12-23T04:14:08Z",
        "2026-12-23T05:54:24Z",
        [said("2026-12-23T04:14:29Z", "changes"), said("2026-12-23T04:14:30Z", "merge-ready")],
        [
          queued("2026-12-23T04:28:45Z"),
          left("2026-12-23T04:52:51Z", "failed-checks"),
          queued("2026-12-23T05:05:52Z"),
          left("2026-12-23T05:15:12Z", "by-hand"),
          queued("2026-12-23T05:19:11Z"),
          left("2026-12-23T05:54:24Z", "merged"),
        ],
        [
          ["2026-12-23T04:14:10Z", "2026-12-23T04:17:34Z"],
          ["2026-12-23T04:14:10Z", "2026-12-23T04:28:43Z"],
        ],
      ),
      row(
        4494,
        "2026-12-23T03:05:51Z",
        "2026-12-23T06:12:05Z",
        [
          said("2026-12-23T03:13:11Z", "changes"),
          said("2026-12-23T04:26:37Z", "merge-ready"),
          said("2026-12-23T04:38:00Z", "merge-ready"),
        ],
        [
          queued("2026-12-23T05:08:36Z"),
          left("2026-12-23T05:15:11Z", "by-hand"),
          queued("2026-12-23T05:26:14Z"),
          left("2026-12-23T06:12:05Z", "merged"),
        ],
        [
          ["2026-12-23T03:05:54Z", "2026-12-23T03:13:50Z"],
          ["2026-12-23T03:46:42Z", "2026-12-23T03:50:09Z"],
          ["2026-12-23T04:34:01Z", "2026-12-23T04:36:26Z"],
          ["2026-12-23T04:34:01Z", "2026-12-23T04:50:47Z"],
          ["2026-12-23T05:08:37Z", "2026-12-23T05:26:12Z"],
        ],
      ),
      row(
        4361,
        "2026-12-22T18:10:00Z",
        "2026-12-22T21:55:04Z",
        [said("2026-12-22T18:20:17Z", "merge-ready"), said("2026-12-22T20:11:58Z", "merge-ready")],
        [
          queued("2026-12-22T20:51:52Z"),
          left("2026-12-22T21:07:23Z", "failed-checks"),
          queued("2026-12-22T21:40:31Z"),
          left("2026-12-22T21:55:04Z", "merged"),
        ],
        [
          ["2026-12-22T18:10:04Z", "2026-12-22T18:23:21Z"],
          ["2026-12-22T19:45:53Z", "2026-12-22T20:03:59Z"],
          ["2026-12-22T20:05:06Z", "2026-12-22T20:24:56Z"],
          ["2026-12-22T20:26:08Z", "2026-12-22T20:51:06Z"],
          ["2026-12-22T20:51:54Z", "2026-12-22T21:02:14Z"],
          ["2026-12-22T21:19:58Z", "2026-12-22T21:39:56Z"],
        ],
      ),
    ],
  };

  // Seconds: before the first answer, after changes, reviewed with checks running and with nothing running, in the
  // queue, out of it again, and the whole.
  it.each([
    [4510, [21, 1, 853, 2, 4119, 1020], 6016],
    [4494, [440, 4406, 1006, 1513, 3146, 663], 11_174],
    [4361, [617, 0, 3958, 5137, 1804, 1988], 13_504],
  ] as const)("pinned: %i has the parts worked out by hand", (number, parts, whole) => {
    const saved = Schema.decodeUnknownSync(Snapshot)(real);
    const found = answer(saved, { _tag: "Last", span: "24h" }).merged.pullRequests?.find(
      (each) => each.number === number,
    );

    expect(PARTS.map((part) => seconds(found?.parts?.[part] ?? Number.NaN))).toEqual(parts);
    expect(parts.reduce<number>((sum, each) => sum + each, 0)).toBe(whole);
    expect(seconds(found?.minutes ?? Number.NaN)).toBe(whole);
  });

  it("pinned: together their parts add up to their whole, with nothing rounded on the way", () => {
    const saved = Schema.decodeUnknownSync(Snapshot)(real);
    const { parts } = answer(saved, { _tag: "Last", span: "24h" });

    expect(parts.map(({ minutes }) => seconds(minutes ?? Number.NaN))).toEqual([
      1078, 4407, 5817, 6652, 9069, 3671,
    ]);
  });
});
