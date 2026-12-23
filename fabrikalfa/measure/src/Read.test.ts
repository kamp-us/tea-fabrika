// The laws of the read: R1 to R3 of the plan on ticket 4573, on a made-up repository that answers in GitHub's own JSON.
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { DateTime, Effect, Fiber, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { type Limits, read } from "./Read.ts";
import type { Saved, Snapshot } from "./Snapshot.ts";
import {
  Fault,
  graph,
  Merge,
  plain,
  type Shape,
  type Watch,
  watched,
  world,
} from "./World.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 25, full: 300 }) } };

const START = Date.parse("2026-12-10T00:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const plenty: Limits = {
  mostPoints: 1_000_000,
  mostPointsAnHour: 1_000_000,
  keepFree: 1000,
  shortestGap: 5 * 60_000,
  keep: 14 * DAY,
};

const whole = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

const Merges = Schema.Array(Merge).check(Schema.isMaxLength(70));

type World = ReturnType<typeof world>;

interface Asked {
  readonly saved: Option.Option<Saved>;
  readonly from: number;
  readonly limits?: Limits;
  readonly spoil?: { readonly at: number; readonly fault: typeof Fault.Type };
}

/** Reads once at `clock`, and gives the file, every file saved on the way, and each request that left. */
const reads = Effect.fnUntraced(function* (of: World, clock: number, asked: Asked) {
  yield* TestClock.setTime(clock);
  of.state.clock = clock;
  const files: Array<Saved> = [];
  const watch: Watch = { sent: [], most: 0 };
  const fiber = yield* Effect.forkChild(
    read(asked.saved, {
      repository: "o/r",
      window: {
        _tag: "Between",
        from: DateTime.makeUnsafe(asked.from),
        to: DateTime.makeUnsafe(clock),
      },
      limits: asked.limits ?? plenty,
      graph,
      save: (saved) =>
        Effect.sync(() => {
          files.push(saved);
        }),
    }).pipe(Effect.provide(watched(of.layer, watch, asked.spoil))),
  );
  // The only wait of a read is the one before it asks again about conflicts.
  while (fiber.pollUnsafe() === undefined) {
    yield* TestClock.adjust("1 second");
  }
  const file = yield* Fiber.join(fiber);
  return { file, files, watch };
});

const snapshotOf = (saved: Saved): Snapshot => {
  if (saved._tag !== "Snapshot") {
    throw new Error("nothing was read whole");
  }
  return saved;
};

/** Everything in a file but the tries. */
const content = (saved: Saved) =>
  saved._tag === "Snapshot"
    ? {
        at: DateTime.formatIso(saved.at),
        from: DateTime.formatIso(saved.from),
        required: saved.required,
        merged: plain({ merged: saved.merged }),
        open: plain({ open: saved.open }),
      }
    : null;

const millis = (time: DateTime.Utc) => DateTime.toEpochMillis(time);

/** The file holds each merge of its own stretch that GitHub knew of, once, every open one, and nothing else. */
const isWhole = (saved: Snapshot, of: World) => {
  expect(plain({ open: saved.open })).toEqual(of.savedOpen());
  // What it knew is what GitHub knew when it was read, also when a later read only added to it.
  const at = millis(saved.at);
  expect(plain({ merged: saved.merged })).toEqual(of.saved(millis(saved.from), at, at));
};

const shape = (more: Partial<Shape>): Shape => ({
  start: START,
  merges: [],
  open: 3,
  cost: 9,
  left: 5000,
  ...more,
});

describe("R1, reading in steps gives the file that one read gives", () => {
  it.effect.prop(
    "whatever the times between the reads, how GitHub's search lags, and what it names twice",
    {
      merges: Merges,
      open: whole(0, 60),
      twice: Schema.Boolean,
      // Seconds between two reads: from just past the shortest gap to over a week.
      gaps: Schema.Array(Schema.Union([whole(301, 7000), whole(301, 700_000)])).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(4),
      ),
      first: whole(3600, 200_000),
    },
    ({ merges, open, twice, gaps, first }) =>
      Effect.gen(function* () {
        const drawn = shape({ merges, open, twice, left: 1_000_000 });
        const steps = world(drawn);
        let clock = START + first * 1000;
        let file = (yield* reads(steps, clock, { saved: Option.none(), from: START })).file;
        isWhole(snapshotOf(file), steps);

        for (const gap of gaps) {
          clock += gap * 1000;
          file = (yield* reads(steps, clock, { saved: Option.some(file), from: START })).file;
          expect(file.tries.at(-1)?.failed).toBeNull();
        }

        const once = world(drawn);
        const { file: single } = yield* reads(once, clock, { saved: Option.none(), from: START });

        expect(content(file)).toEqual(content(single));
        isWhole(snapshotOf(single), once);
        expect(snapshotOf(single).required).toEqual(["ci-required", "gitleaks"]);
        expect(millis(snapshotOf(single).from)).toBe(Math.max(START, clock - 14 * DAY));
      }),
    check,
  );

  it.effect("pinned: a merge is read once more within the hour, and not after", () =>
    Effect.gen(function* () {
      const merge = {
        gap: 600,
        open: 1000,
        lag: 0,
        answer: "none",
        reason: "manual",
        ticket: false,
        commits: 2,
      } as const;
      const of = world(shape({ merges: Array.from({ length: 200 }, () => merge) }));
      const { file } = yield* reads(of, START + DAY, { saved: Option.none(), from: START });
      const spent = of.state.spent;
      const later = yield* reads(of, START + DAY + HOUR, { saved: Option.some(file), from: START });

      expect(snapshotOf(later.file).merged).toHaveLength(150 - 1);
      // The open list, and one page for the 12 merges of two hours. The first day took six pages more.
      expect(later.watch.sent.filter((name) => name === "MergedPullRequests")).toHaveLength(1);
      expect(of.state.spent - spent).toBe(18);
    }),
  );

  it.effect("pinned: a merge the search did not know yet is there after the next read", () =>
    Effect.gen(function* () {
      const late = {
        gap: 80_000,
        open: 1000,
        lag: 3500,
        answer: "none",
        reason: "manual",
        ticket: false,
        commits: 2,
      } as const;
      const of = world(shape({ merges: [late] }));
      const clock = START + 80_001_000;
      const early = yield* reads(of, clock, { saved: Option.none(), from: START });
      expect(snapshotOf(early.file).merged).toHaveLength(0);

      const next = yield* reads(of, clock + HOUR, { saved: Option.some(early.file), from: START });
      expect(snapshotOf(next.file).merged).toHaveLength(1);
    }),
  );

  it.effect("pinned: what is read twice within the hour is kept as it stands the second time", () =>
    Effect.gen(function* () {
      const merge = {
        gap: 600,
        open: 1000,
        lag: 0,
        answer: "none",
        reason: "manual",
        ticket: true,
        commits: 2,
      } as const;
      // GitHub closes the ticket a moment after the merge, and the first read comes in between.
      let closed = false;
      const of = world(
        shape({
          merges: [merge],
          change: {
            merged: (raw) =>
              closed
                ? raw
                : Schema.decodeUnknownSync(Schema.JsonObject)(
                    JSON.parse(JSON.stringify(raw), (key: string, value: unknown) =>
                      key === "closedAt" || key === "stateReason" ? null : value,
                    ),
                  ),
          },
        }),
      );
      const clock = START + 601_000;
      const early = yield* reads(of, clock, { saved: Option.none(), from: START });
      expect(snapshotOf(early.file).merged[0]?.closes).toMatchObject({
        value: [{ closedAt: Option.none(), completed: false }],
      });

      closed = true;
      const next = yield* reads(of, clock + HOUR / 2, {
        saved: Option.some(early.file),
        from: START,
      });
      isWhole(snapshotOf(next.file), of);
      expect(snapshotOf(next.file).merged[0]?.closes).toMatchObject({
        value: [{ closedAt: Option.some(DateTime.makeUnsafe(START + 602_000)), completed: true }],
      });
    }),
  );

  it.effect("pinned: a second read within the shortest gap asks GitHub nothing", () =>
    Effect.gen(function* () {
      const of = world(shape({}));
      const { file } = yield* reads(of, START + DAY, { saved: Option.none(), from: START });
      const again = yield* reads(of, START + DAY + 299_000, {
        saved: Option.some(file),
        from: START,
      });

      expect(again.watch.sent).toEqual([]);
      expect(again.file).toEqual(file);

      const wider = yield* reads(of, START + DAY + 299_000, {
        saved: Option.some(file),
        from: START - DAY,
      });
      // It still fetches the older day that the wider window needs.
      expect(millis(snapshotOf(wider.file).from)).toBe(START - DAY);
      expect(wider.watch.sent).toEqual(["GET /rate_limit", "MergedPullRequests"]);
    }),
  );

  it.effect(
    "pinned: it asks once more, 5 seconds later, when GitHub is unsure about a conflict",
    () =>
      Effect.gen(function* () {
        for (const [unsure, tag] of [
          [1, "Known"],
          [2, "Unknown"],
        ] as const) {
          const of = world(shape({ unsure }));
          const { file, watch } = yield* reads(of, START + DAY, {
            saved: Option.none(),
            from: START,
          });
          expect(snapshotOf(file).open[0]?.conflict._tag).toBe(tag);
          expect(watch.sent.filter((name) => name === "OpenPullRequests")).toHaveLength(2);
        }
      }),
  );

  it.effect(
    "pinned: older commits are read for a pull request reviewed before the newest 20, and only then",
    () =>
      Effect.gen(function* () {
        const merge = { gap: 60, open: 1000, lag: 0, reason: "manual", ticket: false } as const;
        const of = world(
          shape({
            merges: [
              { ...merge, answer: "merge-ready", commits: 130 },
              { ...merge, answer: "merge-ready", commits: 2 },
              { ...merge, answer: "merge-ready", commits: 30 },
              { ...merge, answer: "none", commits: 130 },
            ],
          }),
        );
        const { file, watch } = yield* reads(of, START + DAY, {
          saved: Option.none(),
          from: START,
        });

        isWhole(snapshotOf(file), of);
        // 130 commits are two pages of 100, and 30 are one.
        expect(watch.sent.filter((name) => name === "CommitsOfOne")).toHaveLength(3);
        // R3 too: these requests also leave one after the other.
        expect(watch.most).toBe(1);
      }),
  );

  it.effect("pinned: a page GitHub finds too large is asked once more with 12", () =>
    Effect.gen(function* () {
      const merge = {
        gap: 60,
        open: 1000,
        lag: 0,
        answer: "none",
        reason: "manual",
        ticket: false,
        commits: 2,
      } as const;
      const merges = Array.from({ length: 30 }, () => merge);
      const small = world(shape({ merges, open: 0, largest: 12 }));
      const good = yield* reads(small, START + DAY, { saved: Option.none(), from: START });
      isWhole(snapshotOf(good.file), small);
      expect(snapshotOf(good.file).merged).toHaveLength(30);

      const tiny = world(shape({ merges, open: 0, largest: 5 }));
      const bad = yield* reads(tiny, START + DAY, { saved: Option.none(), from: START });
      expect(bad.file._tag).toBe("NothingRead");
      expect(bad.file.tries.at(-1)?.failed).not.toBeNull();
      expect(bad.watch.sent.length).toBeLessThan(6);
    }),
  );
});

describe("R2, a failure leaves the whole pieces as they were", () => {
  it.effect.prop(
    "at any request, for any reason, with a file or without one",
    {
      merges: Merges,
      open: whole(0, 40),
      at: whole(0, 14),
      fault: Fault,
      had: Schema.Boolean,
      gap: whole(301, 90_000),
      days: whole(0, 3),
    },
    ({ merges, open, at, fault, had, gap, days }) =>
      Effect.gen(function* () {
        const of = world(shape({ merges, open, left: 1_000_000 }));
        const first = START + 4 * DAY;
        const before = had
          ? Option.some((yield* reads(of, first, { saved: Option.none(), from: first - DAY })).file)
          : Option.none<Saved>();
        const clock = first + gap * 1000;
        const { file, files, watch } = yield* reads(of, clock, {
          saved: before,
          from: first - DAY - days * DAY,
          spoil: { at, fault },
        });
        // The open list moves while it is read, so only its last page's count holds.
        const passedOver =
          fault === "short" &&
          watch.sent[at] === "OpenPullRequests" &&
          watch.sent[at + 1] === "OpenPullRequests";
        const failed = at < watch.sent.length && !passedOver;
        const last = file.tries.at(-1);

        expect(last?.failed === null).toBe(!failed);
        expect(last && millis(last.at)).toBe(clock);
        // Nothing leaves after the failure.
        expect(watch.sent.length).toBeLessThanOrEqual(failed ? at + 1 : watch.sent.length);

        // Every file on the way was whole, so a stop at any moment leaves a whole one.
        for (const each of files) {
          if (each._tag === "Snapshot") {
            isWhole(each, of);
          }
        }
        expect(files.at(-1)).toEqual(file);

        if (failed) {
          // The content is that of the last whole piece: this read's, or the file's from before.
          const pieces = files.filter((each) => each.tries.at(-1)?.failed === null);
          const kept = pieces.at(-1) ?? Option.getOrUndefined(before);
          expect(content(file)).toEqual(kept === undefined ? null : content(kept));
        } else {
          expect(millis(snapshotOf(file).from)).toBe(first - DAY - days * DAY);
        }
        // A person reads the reason: it is ours, and no word of GitHub's.
        expect(last?.failed ?? "").not.toContain("MARKED");
      }),
    check,
  );
});

describe("R2 again, a stop between two pages", () => {
  it.effect(
    "pinned: 60 merges on three pages, stopped at each request, never leave a part of the list",
    () =>
      Effect.gen(function* () {
        const merge = {
          gap: 60,
          open: 1000,
          lag: 0,
          answer: "none",
          reason: "manual",
          ticket: false,
          commits: 2,
        } as const;
        const merges = Array.from({ length: 60 }, () => merge);
        // The account, the rules, two pages of open pull requests, three of merges.
        for (const at of [0, 1, 2, 3, 4, 5, 6]) {
          const of = world(shape({ merges, open: 30 }));
          const { file, watch } = yield* reads(of, START + DAY, {
            saved: Option.none(),
            from: START,
            spoil: { at, fault: "no network" },
          });
          expect(watch.sent).toHaveLength(at + 1);
          expect(file._tag).toBe("NothingRead");
        }
      }),
  );
});

describe("R2 again, a list shorter than its count", () => {
  it.effect(
    "pinned: the open list, the merges and one pull request's commits each fail the piece",
    () =>
      Effect.gen(function* () {
        const merge = {
          gap: 60,
          open: 1000,
          lag: 0,
          answer: "merge-ready",
          reason: "manual",
          ticket: false,
          commits: 130,
        } as const;
        const names = ["OpenPullRequests", "MergedPullRequests", "CommitsOfOne", "CommitsOfOne"];
        for (const [index, name] of names.entries()) {
          const of = world(shape({ merges: [merge] }));
          const { file, watch } = yield* reads(of, START + DAY, {
            saved: Option.none(),
            from: START,
            spoil: { at: 2 + index, fault: "short" },
          });
          expect(watch.sent[2 + index]).toBe(name);
          expect(file._tag).toBe("NothingRead");
          expect(file.tries.at(-1)?.failed).toContain("shorter");
        }
      }),
  );
});

describe("R2 again, a gap that costs more than one read may spend", () => {
  it.effect.prop(
    "each read keeps what it paid for, no answer changes until the gap is closed, and then it is whole",
    {
      merges: Schema.Array(Merge).check(Schema.isMinLength(60), Schema.isMaxLength(120)),
      hours: whole(30, 160),
      mostPoints: whole(4, 7),
    },
    ({ merges, hours, mostPoints }) =>
      Effect.gen(function* () {
        // Merges come about every 80 minutes, so the gap is never empty.
        const drawn = shape({
          merges: merges.map((each) => ({ ...each, commits: 2, gap: 3000 + (each.gap % 3600) })),
          cost: 1,
          left: 1_000_000,
        });
        const of = world(drawn);
        const first = START + DAY;
        const { file: before } = yield* reads(of, first, { saved: Option.none(), from: START });

        let clock = first + hours * HOUR;
        let file = before;
        let days = 0;
        for (
          let read = 0;
          read < 12 && (read === 0 || file.tries.at(-1)?.failed !== null);
          read++
        ) {
          const next = yield* reads(of, clock, {
            saved: Option.some(file),
            from: START,
            limits: { ...plenty, mostPoints },
          });
          for (const each of next.files) {
            isWhole(snapshotOf(each), of);
          }
          file = next.file;
          if (file.tries.at(-1)?.failed !== null) {
            // The gap is not closed, so the answer is the one from before, open list and all.
            expect(content(file)).toEqual(content(before));
            const ahead = Option.getOrThrow(snapshotOf(file).ahead);
            const reached = (millis(ahead.to) - first) / DAY;
            expect(reached).toBeGreaterThan(days);
            days = reached;
          }
          clock += 2 * HOUR;
        }
        clock -= 2 * HOUR;

        const once = yield* reads(world(drawn), clock, { saved: Option.none(), from: START });
        expect(file.tries.at(-1)?.failed).toBeNull();
        expect(content(file)).toEqual(content(once.file));
        expect(Option.isNone(snapshotOf(file).ahead)).toBe(true);
      }),
    check,
  );

  it.effect("pinned: progress counts toward the 7 days, and a longer gap starts again", () =>
    Effect.gen(function* () {
      const merges = Array.from({ length: 200 }, () => ({
        gap: 5000,
        open: 1000,
        lag: 0,
        answer: "none" as const,
        reason: "manual" as const,
        ticket: false,
        commits: 2 as const,
      }));
      const of = world(shape({ merges, cost: 1 }));
      const { file } = yield* reads(of, START + DAY, { saved: Option.none(), from: START });
      const some = yield* reads(of, START + 7 * DAY, {
        saved: Option.some(file),
        from: START,
        limits: { ...plenty, mostPoints: 3 },
      });
      const { to } = Option.getOrThrow(snapshotOf(some.file).ahead);
      // Three days, each less the hour that is read twice.
      expect(millis(to)).toBe(START + 4 * DAY - 3 * HOUR);

      // Nine days after the last whole read, and six after what was read ahead: it goes on from there.
      const on = yield* reads(of, START + 10 * DAY, { saved: Option.some(some.file), from: START });
      expect(on.files.map((each) => millis(snapshotOf(each).from))).toEqual(
        on.files.map(() => START),
      );
      isWhole(snapshotOf(on.file), of);

      // Without it the newest day comes first, and the older days one by one.
      const again = yield* reads(of, START + 10 * DAY, { saved: Option.some(file), from: START });
      expect(again.files.slice(0, 2).map((each) => millis(snapshotOf(each).from))).toEqual([
        START + 9 * DAY,
        START + 8 * DAY,
      ]);
      expect(content(again.file)).toEqual(content(on.file));
    }),
  );
});

describe("R3, no request leaves past a limit, and never two at a time", () => {
  it.effect.prop(
    "for any budget, hour, floor and page cost",
    {
      merges: Merges,
      open: whole(0, 60),
      cost: whole(1, 40),
      mostPoints: whole(1, 200),
      mostPointsAnHour: whole(1, 300),
      earlier: Schema.Array(Schema.Struct({ ago: whole(301, 7200), points: whole(0, 200) })).check(
        Schema.isMaxLength(3),
      ),
      above: whole(-50, 300),
    },
    ({ merges, open, cost, mostPoints, mostPointsAnHour, earlier, above }) =>
      Effect.gen(function* () {
        const left = plenty.keepFree + above;
        const of = world(shape({ merges, open, cost, left }));
        const clock = START + 3 * DAY;
        const hour = earlier
          .filter(({ ago }) => ago < 3600)
          .reduce((sum, { points }) => sum + points, 0);
        const saved: Saved = {
          _tag: "NothingRead",
          version: 1,
          repository: "o/r",
          tries: earlier.map(({ ago, points }) => ({
            at: DateTime.makeUnsafe(clock - ago * 1000),
            points,
            failed: "an earlier stop",
          })),
        };
        const { file, watch } = yield* reads(of, clock, {
          saved: Option.some(saved),
          from: START,
          limits: { ...plenty, mostPoints, mostPointsAnHour },
        });

        expect(watch.most).toBeLessThanOrEqual(1);

        const paid = watch.sent.filter((name) => !name.startsWith("GET "));
        for (const [index] of paid.entries()) {
          const spent = index * cost;
          expect(spent).toBeLessThan(mostPoints);
          expect(hour + spent).toBeLessThan(mostPointsAnHour);
          expect(left - spent).toBeGreaterThan(plenty.keepFree);
        }

        // It stops for no other reason: with room left, it read everything.
        const spent = paid.length * cost;
        const room =
          spent < mostPoints && hour + spent < mostPointsAnHour && left - spent > plenty.keepFree;
        const last = file.tries.at(-1);
        expect(last?.points).toBe(spent);
        if (room) {
          expect(last?.failed).toBeNull();
        }
        if (last?.failed === null) {
          expect(millis(snapshotOf(file).from)).toBe(START);
        }
      }),
    check,
  );
});
