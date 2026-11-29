import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, expect, it } from "@effect/vitest";
import { Config, Effect, Record as Rec, Schema } from "effect";
import * as fc from "fast-check";
import { vi } from "vitest";
import { createVitest } from "vitest/node";
import { Shards, rowsAt } from "../../vitest.shards.ts";
import { readers } from "./changes.mjs";
import {
  budgetOf,
  fewest,
  isTrigger,
  type Legs,
  limits,
  outputs,
  room,
  type Run,
  SETUP,
  shards,
  size,
  split,
  withReaders,
} from "./legs.ts";
import { nextFiles, projectFiles, visualFiles } from "./shard-rows.ts";
import { e2eLegs, nextMinutes, vitestLegs } from "./workflow-lint.ts";

/** A promise the test waits on rejected: the test's own failure, with the rejection as its cause. */
class TestFailure extends Schema.TaggedError<TestFailure, { readonly brand: unique symbol }>()("TestFailure", {
  cause: Schema.Unknown,
}) {}

/** Waits on a promise inside the test's Effect, as `Effect.tryPromise` in its object form. */
const promised = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => TestFailure.make({ cause }) });

// Today's CI, next/. Covers legs.ts, which sizes the next job's matrix on the merge line: a pull
// request, a merge queue group and a push to main (the merge line runs only the tests a change reaches, and a schedule runs every test). Paths are the real next/ files Vitest
// selects; seconds come from a scratch table, so a law holds for any table, not only today's. Each
// plant was run once on legs.ts and restored; each turned its law red.
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

const workflow = readFileSync(join(ROOT, ".github/workflows/check.yaml"), "utf8");

const full: Legs = { vitest: vitestLegs(workflow).length, e2e: e2eLegs(workflow).length };

// The size step's BUDGET setting, as check.yaml declares it once and the step passes it.
const budget = budgetOf(String(workflow.match(/^ {10}BUDGET: (.*)$/m)?.[1]));

const limit = limits(nextMinutes(workflow), budget);

const options = { seed: 119120, numRuns: 100 };

const base = "b".repeat(40);

// A pull request that asked for its visual tests with the `visual` label, and one that did not (a test that needs a real resource runs only in main's full run).
const pr: Run = { event: "pull_request", scope: "all", base, visual: true };

const plainPr: Run = { ...pr, visual: false };

// A merge line run that tests all of next/ from a base commit, the runs legs.ts sizes (the merge line runs only the tests a change reaches, and a schedule runs every test), with
// the visual flag either way: only a pull request's counts, and a push to main runs the visual files
// it reaches without one (a test that needs a real resource runs only in main's full run).
const line = fc
  .tuple(fc.constantFrom("pull_request", "merge_group", "push"), fc.stringMatching(/^[a-f0-9]{40}$/), fc.boolean())
  .filter(([, sha]) => !/^0+$/.test(sha))
  .map(([event, sha, visual]): Run => ({ event, scope: "all", base: sha, visual }));

let vitest: string[] = [];

let e2e: string[] = [];

beforeAll(() =>
  Effect.gen(function* () {
    [vitest, e2e] = yield* promised(() => Promise.all([nextFiles(ROOT), visualFiles(ROOT)]));
  }),
);

/** Some of the real files, with a scratch table that gives each a row or none. */
const picked = () =>
  fc
    .tuple(
      fc.subarray(vitest),
      fc.subarray(e2e),
      fc.array(fc.option(fc.double({ min: 0, max: 600, noNaN: true }), { nil: undefined }), {
        minLength: vitest.length + e2e.length,
        maxLength: vitest.length + e2e.length,
      }),
    )
    .map(([some, ends, seconds]) => {
      const table: Record<string, number> = {};

      for (const [i, path] of [...vitest, ...e2e].entries()) {
        if (seconds[i] !== undefined) {
          table[path] = seconds[i];
        }
      }

      return { selected: { vitest: some, e2e: ends }, table };
    });

/** A file's seconds as legs.ts counts them: its row, else the table's median. */
const total = (files: readonly string[], table: Readonly<Record<string, number>>) => {
  const rows = Rec.values(table).toSorted((a, b) => a - b);
  const unmeasured = rows[Math.floor((rows.length - 1) / 2)] ?? 1;

  return files.reduce((sum, path) => sum + (Rec.has(table, path) ? table[path]! : unmeasured), 0);
};

it("property: no selection gives no legs, so next skips", () => {
  // Plant: `Math.min(most, files.length)` as `most` (red: no file gave a leg of each kind).
  fc.assert(
    fc.property(picked(), ({ table }) => {
      const legs = size(pr, { vitest: [], e2e: [] }, full, limit, table);
      expect(legs).toEqual({ vitest: 0, e2e: 0 });
      expect(shards(legs)).toEqual([]);
    }),
    options,
  );
});

it("property: a selection whose seconds fit the budget gives one leg", () => {
  // Up to 6 real files of either kind, each with a row of at most a sixth of that kind's limit or
  // none, so the total is at most the limit. Plant: start the count search at 2 legs (red here, and
  // in the full-selection scenario).
  const small = fc
    .tuple(
      fc.constantFrom("vitest", "e2e"),
      fc.integer({ min: 1, max: 6 }),
      fc.array(fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }), {
        minLength: 6,
        maxLength: 6,
      }),
      fc.nat(),
    )
    .map(([kind, count, shares, at]) => {
      const pool = kind === "vitest" ? vitest : e2e;
      const most = (kind === "vitest" ? limit.vitest : limit.e2e) / 6;
      const files = Array.from(new Set(Array.from({ length: count }, (_, i) => pool[(at + i * 7) % pool.length]!)));

      const table = Rec.fromEntries(
        files.flatMap((path, i) => (shares[i] === undefined ? [] : [[path, shares[i] * most]])),
      );

      return { kind, files, table };
    });

  fc.assert(
    fc.property(small, ({ kind, files, table }) => {
      expect(total(files, table)).toBeLessThanOrEqual(kind === "vitest" ? limit.vitest : limit.e2e);

      const legs = size(
        pr,
        kind === "vitest" ? { vitest: files, e2e: [] } : { vitest: [], e2e: files },
        full,
        limit,
        table,
      );

      expect(legs).toEqual(kind === "vitest" ? { vitest: 1, e2e: 0 } : { vitest: 0, e2e: 1 });
      expect(shards(legs)).toEqual(kind === "vitest" ? ["1"] : ["e2e-1"]);
    }),
    options,
  );
});

it("scenario: every next/ file selected, with the full-depth rows, gives exactly today's legs", () => {
  // The real file sets, the full-depth rows (every leg runs at full depth, so legs.ts sizes by them,
  // T1337) and check.yaml: a big pull request runs every leg, as now. S2 below holds the next
  // project's files to the same five legs and to what `Shards` keeps on each.
  // Plant: the budget doubled (red: fewer legs than today's).
  expect(shards(size(pr, { vitest, e2e }, full, limit))).toEqual(["e2e-1", "e2e-2", "1", "2", "3", "4", "5"]);
  expect(shards(full)).toEqual([...e2eLegs(workflow), ...vitestLegs(workflow)]);
});

// T1337, today's CI. Pull request 2401 touched a rerun trigger, so its size step listed every file of
// the `next` project (376 files, `vitest list --project next`). legs.ts split them by the merge-line
// rows (3 legs: 1 / 177 / 198 files, leg 1 holding QuotaRunner.test.ts alone), while the legs split
// by the full-depth rows and ran 1 / 205 / 170 files, and a file with no row started late on leg 2,
// which ran into the job's 17 minutes (run 46189661115). Here the real `next` files, the real rows
// and check.yaml's BUDGET and limit go through legs.ts as the size step runs it, and each leg is
// compared with what a real Vitest's `Shards` keeps for it at full depth.
// Plant, run once and restored (the reach is in the commit body): legs.ts's default table back to
// `measured` (red: three legs, and leg 1 holds QuotaRunner.test.ts alone).
it.effect(
  "S2 scenario: a pull request that selects the whole next project, sized by legs.ts with its own defaults, gets the full five vitest legs, each leg's files are what Shards keeps at full depth for it, and the longest leg's rows are at most the mean plus the heaviest file",
  () =>
    Effect.gen(function* () {
      const files = yield* promised(() => projectFiles(ROOT, "next"));
      const rows = rowsAt("full");
      const legs = size(pr, { vitest: files, e2e: [] }, full, limit);
      expect(shards(legs)).toEqual(["1", "2", "3", "4", "5"]);
      expect(legs.vitest).toBe(full.vitest);

      const kept: string[][] = [];

      for (let leg = 1; leg <= legs.vitest; leg++) {
        // No results cache, as in CI: a file that failed in a local run would not otherwise stay in its place.
        const instance = yield* promised(() =>
          createVitest("test", {
            root: ROOT,
            watch: false,
            cache: false,
            project: ["next"],
            shard: `${leg}/${legs.vitest}`,
          }),
        );

        const mine = yield* Effect.ensuring(
          promised(async () => {
            const specs = await instance.globTestSpecifications();
            expect(specs.map((spec) => relative(ROOT, spec.moduleId)).toSorted()).toEqual(files);

            const Sequencer = class extends Shards {
              override readonly rows = rows;
            };

            return (await new Sequencer(instance).shard(specs)).map((spec) => relative(ROOT, spec.moduleId)).toSorted();
          }),
          promised(() => instance.close()).pipe(Effect.orDie),
        );

        kept.push(mine);
      }

      expect(kept).toEqual(split(files, legs.vitest));
      expect(kept.flat().toSorted()).toEqual(files);
      const loads = kept.map((leg) => total(leg, rows));
      const mean = loads.reduce((sum, load) => sum + load, 0) / legs.vitest;
      const heaviest = Math.max(...files.map((path) => total([path], rows)));
      expect(Math.max(...loads), `loads ${loads.map((load) => load.toFixed(0)).join(", ")}`).toBeLessThanOrEqual(
        mean + heaviest,
      );
    }),
);

// The changed-tests rule narrowed this law: the merge queue and a push to main left it. They size their legs as a pull
// request does, so none of the three runs the whole suite; the schedule does. Ticket 997 narrowed it
// again: a run of the reader tests alone left it, and is sized (the law below).
it("property: a run of all of next/ with no base commit, or an event off the merge line, gives the full vitest legs, and visual legs only on a push to main or a pull request that asked", () => {
  // Plant: drop the base check (red on no base). The real-resource rule and the owner's ruling of 2026-11-18, plants,
  // each run once on legs.ts and restored: `visual` always true (red: the merge queue got e2e legs);
  // `visual` without the pull request check (red: a queue group with the flag got them); PR 1581's
  // `LINE.has(run.event) || run.visual` back (red: a pull request without the label and the merge
  // queue got them); the push dropped (red: a first push to main lost them).
  fc.assert(
    fc.property(
      picked(),
      fc.oneof(
        fc
          .tuple(
            fc.constantFrom("pull_request", "merge_group", "push"),
            fc.constantFrom("", "0".repeat(40), "main", "b".repeat(39), "B".repeat(40)),
            fc.boolean(),
          )
          .map(([event, sha, visual]): Run => ({ event, scope: "all", base: sha, visual })),
        fc
          .tuple(
            fc.constantFrom("workflow_dispatch", "schedule", ""),
            fc.constantFrom<Run["scope"]>("all", "readers"),
            fc.boolean(),
          )
          .map(([event, scope, visual]): Run => ({ event, scope, base, visual })),
      ),
      ({ selected, table }, run) => {
        const asked = run.event === "push" || (run.event === "pull_request" && run.visual);
        expect(size(run, selected, full, limit, table)).toEqual({ vitest: full.vitest, e2e: asked ? full.e2e : 0 });
      },
    ),
    {
      ...options,
      // pinned: a first push to main, whose `before` is all zeros; and the same push with the flag,
      // which only a pull request's label can set.
      examples: [
        [
          { selected: { vitest: [], e2e: [] }, table: {} },
          { event: "push", scope: "all", base: "0".repeat(40), visual: false },
        ],
        [
          { selected: { vitest: [], e2e: [] }, table: {} },
          { event: "push", scope: "all", base: "0".repeat(40), visual: true },
        ],
      ],
    },
  );
});

it("property: a merge queue group sizes its legs as a pull request without the visual label does, and a push to main as one with it", () => {
  // Plant: the old `run.event === "pull_request"` in `sizes` (red on merge_group and push). The real-resource rule,
  // plants, each run once on legs.ts and restored: `visual` without the pull request check (red: a
  // queue group with the flag got e2e legs); the push dropped (red: a push lost its e2e legs).
  fc.assert(
    fc.property(
      picked(),
      line.filter((run) => run.event !== "pull_request"),
      ({ selected, table }, run) => {
        const like = run.event === "push" ? pr : plainPr;
        expect(size(run, selected, full, limit, table)).toEqual(size(like, selected, full, limit, table));
        expect(outputs(run, size(run, selected, full, limit, table), selected)).toEqual(
          outputs({ ...like, base: run.base }, size(like, selected, full, limit, table), selected),
        );
      },
    ),
    {
      ...options,
      // pinned: an empty selection in the queue, which ran seven machines on nothing before the changed-tests rule.
      examples: [
        [
          { selected: { vitest: [], e2e: [] }, table: {} },
          { event: "merge_group", scope: "all", base, visual: false },
        ],
      ],
    },
  );
});

// A sized merge queue group, with the visual flag either way: no label reaches the queue.
const group = line.filter((run) => run.event === "merge_group");

it("property: a sized pull request without the visual label, and every merge queue group, start no end-to-end leg, whatever they selected", () => {
  // The real-resource rule and the owner's ruling of 2026-11-18: a visual law needs a browser or Electron, so it stays
  // off the pull request and the merge queue unless a pull request asks. Plants, each run once on
  // legs.ts and restored: size e2e as if every pull request asked (red); PR 1581's
  // `LINE.has(run.event) || run.visual` back (red: both got e2e legs).
  fc.assert(
    fc.property(picked(), fc.oneof(fc.constant(plainPr), group), ({ selected, table }, run) => {
      const legs = size(run, selected, full, limit, table);
      expect(legs.e2e).toBe(0);
      expect(legs.vitest).toBe(size(pr, selected, full, limit, table).vitest);
      expect(shards(legs).some((leg) => leg.startsWith("e2e-"))).toBe(false);
    }),
    options,
  );
});

it.prop(
  "property: a sized pull request with the visual label, and a push to main, start the end-to-end legs their visual files need",
  {
    event: Schema.Literals(["pull_request", "push"]),
    flag: Schema.Boolean,
    rows: Schema.Array(
      Schema.Tuple([
        Schema.String.check(Schema.isPattern(/^next\/[a-z]{1,8}\.visual\.test\.ts$/)),
        Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 600 })),
      ]),
    ).check(Schema.isMaxLength(12)),
  },
  ({ event, flag, rows }) => {
    // The label still asks, and a push to main keeps the visual files its change reaches. No label
    // reaches a push, so its flag is either way. Plants, each run once on legs.ts and restored:
    // `visual` false on every run (red: both lost their e2e legs); the push dropped (red: a push
    // lost them).
    const run: Run = { event, scope: "all", base, visual: event === "pull_request" || flag };
    const files = rows.map(([path]) => path);
    const table = Rec.fromEntries(rows);
    expect(size(run, { vitest: [], e2e: files }, full, limit, table).e2e).toBe(
      fewest(files, full.e2e, limit.e2e, table),
    );
  },
  { arbitrary: { runs: 100 } },
);

it("property: every selected file lands on exactly one leg, on any count up to the full one", () => {
  // `split` is the cut `Shards` keeps on each leg (vitest.shards.test.ts, E6). Plant: keep a file on
  // every leg at or after its own (red: a file on two legs).
  fc.assert(
    fc.property(picked(), fc.integer({ min: 1, max: full.vitest }), ({ selected, table }, count) => {
      const files = [...selected.vitest, ...selected.e2e];
      const legs = split(files, count, table);
      expect(legs).toHaveLength(count);
      expect(legs.flat().toSorted()).toEqual(files.toSorted());
      const sized = fewest(selected.vitest, full.vitest, limit.vitest, table);
      expect(split(selected.vitest, sized, table).flat().toSorted()).toEqual(selected.vitest.toSorted());
    }),
    options,
  );
});

// Ticket 997: the leg budget is the size step's BUDGET setting, declared once in check.yaml. Each
// law sets it as the step does, through `limits`, with any budget, so it holds for every setting
// and not only today's. Each plant was run once on legs.ts and restored; each turned its law red.

/** Any budget a person might set, and the vitest limit legs.ts makes of it. */
const budgets = fc.double({ min: 1, max: 1200, noNaN: true }).map((seconds) => ({
  seconds,
  limit: limits(nextMinutes(workflow), seconds).vitest,
}));

/** The longest of `count` legs' table seconds when `split` cuts `files`. */
const longestOf = (files: readonly string[], count: number, table: Readonly<Record<string, number>>) =>
  Math.max(0, ...split(files, count, table).map((leg) => total(leg, table)));

/** What `run` returns, and the lines it prints with console.log: a law reads them, and nothing shows. */
const captured = <A>(run: () => A): { readonly value: A; readonly lines: string[] } => {
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

  try {
    const value = run();

    return { value, lines: log.mock.calls.map((args) => args.join(" ")) };
  } finally {
    log.mockRestore();
  }
};

/** The line `fewest` prints when the cap holds the count below what the planner wants. */
const warning = (most: number, planned: number) =>
  `::warning::legs: the cap held the count at ${most}, but the planner wanted ${planned}, so a leg runs past its limit`;

/**
 * Up to 8 of the real next/ files, a scratch table that gives each a whole-second row or none, a cap
 * of 0 to 3 legs, and a limit that is a whole percent of the table's total. So a cap often holds the
 * count down, and a file alone can be over the limit. Doubles would lean on tiny rows, which fit any count.
 */
const capped = () =>
  fc
    .tuple(
      fc.subarray(vitest, { maxLength: 8 }),
      fc.array(fc.option(fc.integer({ min: 1, max: 600 }), { nil: undefined }), { minLength: 8, maxLength: 8 }),
      fc.integer({ min: 0, max: 3 }),
      fc.integer({ min: 0, max: 100 }),
    )
    .map(([files, rows, most, percent]) => {
      const table: Record<string, number> = {};

      for (const [i, path] of files.entries()) {
        const row = rows[i];

        if (row !== undefined) {
          table[path] = row;
        }
      }

      return { files, table, most, limit: (percent / 100) * total(files, table) };
    });

// fewest's warning: one line when the cap holds the count below the fewest legs that fit, naming both
// counts, and none when the cap allows that count. A cap of 0 is a kind switched off, and a file alone
// over the limit fits no count, so neither prints a line.
it("property: fewest prints one line naming the cap and the planner's count when the cap holds the count down, and none when it does not", () => {
  // Plants, each run once on legs.ts and restored: no line at all (red: a cap that holds the count is
  // silent); a line on every call with a cap (red: a count the cap allows speaks); the two counts swapped
  // in the line (red: the line names the wrong pair).
  fc.assert(
    fc.property(capped(), ({ files, table, most, limit }) => {
      // The fewest legs that fit the limit, the count the planner wants; none when no count fits.
      const fit = files.map((_, i) => longestOf(files, i + 1, table)).findIndex((share) => share <= limit);
      const planned = fit === -1 ? undefined : fit + 1;
      const { value, lines } = captured(() => fewest(files, most, limit, table));

      expect(value).toBeLessThanOrEqual(most);
      expect(lines).toEqual(most > 0 && planned !== undefined && planned > most ? [warning(most, planned)] : []);
    }),
    options,
  );
});

it("pinned: four 500-second files under a cap of 2 print one line naming 2 and 4, and under a cap of 4 print none", () => {
  // Two legs of two files each run 1,000 s, past the 830 s room; four legs of one file each run 500 s.
  const files = ["a", "b", "c", "d"];
  const table = { a: 500, b: 500, c: 500, d: 500 };

  expect(captured(() => fewest(files, 2, 830, table))).toEqual({ value: 2, lines: [warning(2, 4)] });
  expect(captured(() => fewest(files, 4, 830, table))).toEqual({ value: 4, lines: [] });
});

it("pinned: a cap of 0 prints none, and one file alone over the limit prints none, since no cap is to blame", () => {
  // A cap of 0 switches its kind off. One file of 900 s is over the 830 s room, so no count fits.
  expect(captured(() => fewest(["a", "b", "c", "d"], 0, 830, { a: 500, b: 500, c: 500, d: 500 }))).toEqual({
    value: 0,
    lines: [],
  });
  expect(captured(() => fewest(["a"], 1, 830, { a: 900 }))).toEqual({ value: 1, lines: [] });
});

/**
 * A budget, and either some of the real files with a scratch table, or up to 12 real vitest files
 * whose rows are each up to 1.2 times the budget's limit, so the full count often fits and one leg
 * often does not: the selections where the count matters.
 */
const budgeted = () =>
  budgets.chain((budget) =>
    fc.tuple(
      fc.constant(budget),
      fc.oneof(
        picked(),
        fc
          .tuple(
            fc.uniqueArray(fc.integer({ min: 0, max: vitest.length - 1 }), { minLength: 1, maxLength: 12 }),
            // Whole hundredths: fast-check's doubles lean on tiny values, which fit any count.
            fc.array(fc.integer({ min: 0, max: 120 }), { minLength: 12, maxLength: 12 }),
          )
          .map(([at, shares]) => {
            const files = at.map((i) => vitest[i]!);
            const table = Rec.fromEntries(files.map((path, i) => [path, (shares[i]! / 100) * budget.limit]));

            return { selected: { vitest: files, e2e: [] }, table };
          }),
      ),
    ),
  );

it("property: sized legs never exceed the full matrix, and fit the budget whenever the full count does", () => {
  // Ticket 997 widened it from today's budget to any budget, with selections sized to it
  // (`budgeted`). Plant, run once on legs.ts and restored: the vitest kind sized to the end-to-end
  // limit (red: legs past the budget).
  fc.assert(
    fc.property(budgeted(), ([{ seconds, limit: most }, { selected, table }]) => {
      const legs = size(pr, selected, full, limits(nextMinutes(workflow), seconds), table);
      expect(legs.vitest).toBeLessThanOrEqual(Math.min(full.vitest, selected.vitest.length));
      expect(legs.e2e).toBeLessThanOrEqual(Math.min(full.e2e, selected.e2e.length));

      if (longestOf(selected.vitest, full.vitest, table) <= most) {
        expect(longestOf(selected.vitest, legs.vitest, table)).toBeLessThanOrEqual(most);
      }
    }),
    options,
  );
});

it("property: a vitest leg's limit is the budget, never past its room in the job's limit, and no budget moves the end-to-end limit", () => {
  // Plants: `vitest: budget` with no cap (red: a budget of 1200 passed the room); the end-to-end
  // limit from the budget too (red).
  fc.assert(
    fc.property(budgets, fc.integer({ min: 1, max: 60 }), ({ seconds }, minutes) => {
      const both = limits(minutes, seconds);
      expect(both.vitest).toBe(Math.min(seconds, room(minutes, SETUP)));
      expect(both.vitest).toBeLessThanOrEqual(room(minutes, SETUP));
      expect(both.e2e).toBe(limits(minutes, 1).e2e);
    }),
    options,
  );
});

it("property: a sized run's vitest legs pass the budget by at most its longest file, whenever the full matrix could hold its seconds", () => {
  // `assign` places the heaviest file first on the least loaded leg, so no leg passes an even share
  // by more than one file. Plant: `fewest` falls back to one leg when no count fits, not to the
  // shortest share (red: a leg passed the budget by more than one file).
  fc.assert(
    fc.property(budgeted(), ([{ seconds, limit: most }, { selected, table }]) => {
      fc.pre(total(selected.vitest, table) <= full.vitest * most);
      const legs = size(pr, selected, full, limits(nextMinutes(workflow), seconds), table);
      const heaviest = Math.max(0, ...selected.vitest.map((path) => total([path], table)));
      expect(longestOf(selected.vitest, legs.vitest, table)).toBeLessThanOrEqual(most + heaviest + 1e-9);
    }),
    options,
  );
});

it("property: a sized run starts no vitest leg its budget does not need", () => {
  // One leg fewer always passes the budget, so a small run starts few legs and none for a few
  // seconds of tests. Plant: start the count search at 2 legs (red: one file got two legs);
  // `Math.min(most, files.length)` as `most` (red: an empty run got legs).
  fc.assert(
    fc.property(
      picked(),
      budgets,
      fc.constantFrom(pr, plainPr),
      ({ selected, table }, { seconds, limit: most }, run) => {
        const legs = size(run, selected, full, limits(nextMinutes(workflow), seconds), table);
        expect(legs.vitest === 0).toBe(selected.vitest.length === 0);

        if (legs.vitest > 1) {
          expect(longestOf(selected.vitest, legs.vitest - 1, table)).toBeGreaterThan(most);
        }
      },
    ),
    options,
  );
});

it("property: a run of the reader tests alone is sized as a run of all of next/ with a base, whatever its own base", () => {
  // Plants: the scope check back in `sizes` (red: the reader tests got the full matrix); the base
  // check without the reader tests' exception (red: a queue group of reader tests with no base got
  // the full matrix).
  fc.assert(
    fc.property(picked(), readersRun, ({ selected, table }, run) => {
      expect(size(run, selected, full, limit, table)).toEqual(
        size({ ...run, scope: "all", base }, selected, full, limit, table),
      );
    }),
    options,
  );
});

it("scenario: the reader tests alone, with today's table and budget, start one vitest leg", () => {
  // The real reader files and table: a queue group of them started all five legs, four for 12 s of
  // tests or less (run 43656691809). Plant: the scope check back in `sizes` (red: five legs).
  const files = readerFiles().filter((path) => !/\.(?:integration|visual)\.test\.tsx?$/.test(path));
  expect(files.length).toBeGreaterThan(0);
  const run: Run = { event: "merge_group", scope: "readers", base: "", visual: false };
  expect(size(run, { vitest: files, e2e: [] }, full, limit)).toEqual({ vitest: 1, e2e: 0 });
});

it("property: the size step's BUDGET is a positive number of seconds, and anything else throws, so the step prints nothing", () => {
  // Plant: `Number(value)` returned as it is (red: "", "0", "-5" and "x" gave a budget).
  fc.assert(
    fc.property(
      fc.double({ min: 0.001, max: 1e6, noNaN: true }),
      fc.constantFrom("", " ", "0", "-5", "x", "Infinity", "NaN", undefined),
      (seconds, bad) => {
        expect(budgetOf(String(seconds))).toBe(seconds);
        expect(() => budgetOf(bad)).toThrow(/BUDGET/);
      },
    ),
    options,
  );
});

// A test that needs a real resource runs only in main's full run: the merge queue never starts the visual legs; a push to main keeps them.
it.each([
  ["the merge queue", "merge_group", 'shards=["1","2","3","4","5"]\nvitest=5\ne2e=0\nnext=true\n'],
  ["a push to main", "push", 'shards=["e2e-1","e2e-2","1","2","3","4","5"]\nvitest=5\ne2e=2\nnext=true\n'],
])(
  "scenario: the main prints the full matrix to GITHUB_OUTPUT in %s with no base commit, with no list",
  (_, event, printed) => {
    // scenario: no BASE, so nothing to diff with; the list step would need git and an install.
    // Plants, each run once on legs.ts and restored: PR 1581's `LINE.has(run.event) || run.visual`
    // back (red: the queue printed e2e legs); the push dropped (red: the push printed none).
    const output = join(mkdtempSync(join(tmpdir(), "legs-test-")), "out");

    const done = spawnSync(process.execPath, [fileURLToPath(new URL("./legs.ts", import.meta.url))], {
      encoding: "utf8",
      env: {
        PATH: Effect.runSync(Config.String("PATH")),
        EVENT: event,
        FILTER: "next/",
        BUDGET: String(budget),
        // next/ on, as before the pause (N2 holds the pause).
        NEXT_ENABLED: "true",
        GITHUB_OUTPUT: output,
      },
    });

    expect(done.status).toBe(0);
    expect(readFileSync(output, "utf8")).toBe(printed);
  },
);

// PR 1235: the reader tests (changes.mjs's `readers`) read source as text, so `--changed` misses
// them. A sized run adds them to the vitest files, each once, and every vitest leg runs that list.
// Each plant was run once on legs.ts and restored; each turned its law red.

/** The real reader test files, as Vitest matches changes' paths: the file's path holds one. */
const readerFiles = () => vitest.filter((path) => readers.some((reader) => path.includes(reader)));

it("property: a sized run's vitest files are what --changed picked and every reader test, each once", () => {
  // Plants: `[...changed].toSorted()` (red: a reader --changed missed is gone); the two lists joined
  // with no Set (red: a reader --changed picked too is there twice).
  expect(readerFiles().length).toBeGreaterThan(0);
  fc.assert(
    fc.property(fc.subarray(vitest), (changed) => {
      const files = withReaders(changed, readerFiles());
      expect(new Set(files).size).toBe(files.length);
      expect(files).toEqual([...new Set([...changed, ...readerFiles()])].toSorted());
    }),
    options,
  );
});

it("property: on a sized run each reader test lands on exactly one leg, whatever --changed picked", () => {
  // The leg split is `Shards`'s on each leg, over the one list every leg runs. Plant: the two lists
  // joined with no Set (red: a reader on two legs, or twice on one).
  fc.assert(
    fc.property(picked(), ({ selected, table }) => {
      const files = withReaders(selected.vitest, readerFiles());
      const legs = size(pr, { vitest: files, e2e: selected.e2e }, full, limit, table);
      expect(legs.vitest).toBeGreaterThan(0);
      const placed = split(files, legs.vitest, table);

      for (const reader of readerFiles()) {
        expect(placed.flat().filter((path) => path === reader)).toHaveLength(1);
      }
    }),
    options,
  );
});

it("scenario: a change that picks every next/ file runs each reader once, on today's legs", () => {
  // A forceRerunTrigger (a .github/ change, as 1235's own run) picks every file: the readers add
  // nothing, so no file runs twice and the legs are today's five. Plant: no Set (red: 40 more files).
  const files = withReaders(vitest, readerFiles());
  expect(files).toEqual(vitest.toSorted());
  expect(size(pr, { vitest: files, e2e: [] }, full, limit).vitest).toBe(full.vitest);
});

// A run legs.ts never sizes: all of next/ with no base commit to diff with, or off the merge line.
const unsized = fc.constantFrom<Run>(
  { event: "merge_group", scope: "all", base: "", visual: false },
  { event: "push", scope: "all", base: "0".repeat(40), visual: false },
  { event: "workflow_dispatch", scope: "readers", base, visual: true },
);

// A run of the reader tests alone on the merge line, with any base or none (ticket 997).
const readersRun = fc
  .tuple(
    fc.constantFrom("pull_request", "merge_group", "push"),
    fc.constantFrom(base, "", "0".repeat(40), "main"),
    fc.boolean(),
  )
  .map(([event, sha, visual]): Run => ({ event, scope: "readers", base: sha, visual }));

it("property: the size step prints files only on a sized run with a vitest leg, as the one list", () => {
  // Plants: drop `sizes(run) &&` from `listed` (red: a run with no base printed a list, so its legs
  // would run it and not every file); drop the files line (red: a sized run printed none).
  fc.assert(
    fc.property(picked(), fc.oneof(line, unsized, readersRun), ({ selected, table }, run) => {
      const legs = size(run, selected, full, limit, table);
      const lines = outputs(run, legs, selected);
      const files = lines.filter((line) => line.startsWith("files="));
      const onLine = ["pull_request", "merge_group", "push"].includes(run.event);

      const listed =
        onLine &&
        (run.scope === "readers" || (/^[a-f0-9]{40}$/.test(run.base) && !/^0+$/.test(run.base))) &&
        legs.vitest > 0;

      expect(files).toEqual(listed ? [`files=${selected.vitest.join(" ")}`] : []);
    }),
    options,
  );
});

it("property: the size step prints the base only on a sized run with an end-to-end leg, so no other run narrows them", () => {
  // The merge line runs only the tests a change reaches, and a schedule runs every test: the end-to-end legs narrow with `--changed` from changes' `base`, the commit they were
  // sized from. Plants: print `base` on every run (red: a run with no base, and the reader tests,
  // narrowed); drop the line (red: a sized run's end-to-end legs ran every file). Ticket 997, plant,
  // run once on legs.ts and restored: drop `run.scope === "all"` from `narrowed` (red: a sized
  // run of the reader tests narrowed its end-to-end legs to a base it never diffed).
  fc.assert(
    fc.property(picked(), fc.oneof(line, unsized, readersRun), ({ selected, table }, run) => {
      const legs = size(run, selected, full, limit, table);
      const printed = outputs(run, legs, selected).filter((out) => out.startsWith("base="));

      const sized =
        ["pull_request", "merge_group", "push"].includes(run.event) &&
        /^[a-f0-9]{40}$/.test(run.base) &&
        !/^0+$/.test(run.base);

      expect(printed).toEqual(sized && legs.e2e > 0 ? [`base=${run.base}`] : []);
    }),
    options,
  );
});

it("scenario: a vitest file whose path holds a space throws, so the step prints nothing", () => {
  // `files` is passed unquoted, one path per word. Plant: drop the space check (red: no throw).
  const selected = { vitest: ["next/a b.test.ts"], e2e: [] };
  expect(() => outputs(pr, { vitest: 1, e2e: 0 }, selected)).toThrow(/space/);
  // A run legs.ts does not size prints no list, so the space never reaches one (ticket 997: the
  // reader tests alone are sized now, so this is a queue group with no base).
  expect(outputs({ event: "merge_group", scope: "all", base: "", visual: false }, full, selected)).not.toContain(
    "files=next/a b.test.ts",
  );
});

it("property: global rerun selection never narrows owed visual files a second time", () => {
  fc.assert(
    fc.property(picked(), line, ({ selected, table }, run) => {
      const legs = size(run, selected, full, limit, table);
      expect(outputs(run, legs, selected, true).some((line) => line.startsWith("base="))).toBe(false);
      expect(outputs(run, legs, selected, true).filter((line) => !line.startsWith("base="))).toEqual(
        outputs(run, legs, selected).filter((line) => !line.startsWith("base=")),
      );
    }),
    options,
  );
});

// T1076 O1 and O2. The size step's main, run as CI runs it, over a stand-in for `vitest list`: the
// stand-in follows Vitest's own filter (a positional argument keeps the files whose path holds it,
// `--changed` keeps the files the change reaches), so a positional `next/` left in the call drops
// Kalfa's ordinary laws, which `--project next` holds beside next/'s. The real Vitest filter is held
// in related.test.ts, on the real configured discovery. Each run starts a process, so the count is
// small. Plants, each run once on legs.ts and restored: put the positional `next/` back in `list`
// (red, the Kalfa laws are missing from the sized set); read any filter but the exact readers as the
// readers (red, a changed run lists only the readers).
const FULL = "next/ kalfa/";

const READER_FILTER = readers.join(" ");

/**
 * A git repository the child reads through GIT_DIR: `base` and its child `head`, which adds one next/ file
 * and, when `trigger` names a path, that file too (a lockfile, a `package.json` or a `tsconfig*.json`).
 */
const repository = (trigger: string | null) => {
  const dir = mkdtempSync(join(tmpdir(), "legs-repo-"));

  const git = (args: readonly string[]) => {
    const done = spawnSync(
      "git",
      ["-c", "user.name=ci", "-c", "user.email=ci@example.com", "-c", "commit.gpgsign=false", ...args],
      { cwd: dir, encoding: "utf8", env: { PATH: process.env["PATH"], HOME: dir, GIT_CONFIG_NOSYSTEM: "1" } },
    );

    expect(done.status, done.stderr).toBe(0);

    return done.stdout.trim();
  };

  git(["init", "-q", "-b", "main"]);
  writeFileSync(join(dir, "seed.txt"), "seed\n");
  git(["add", "."]);
  git(["commit", "-q", "-m", "base"]);

  const base = git(["rev-parse", "HEAD"]);

  mkdirSync(join(dir, "next/apps/a/src"), { recursive: true });
  writeFileSync(join(dir, "next/apps/a/src/changed.ts"), "export {};\n");

  if (trigger !== null) {
    mkdirSync(join(dir, trigger, ".."), { recursive: true });
    writeFileSync(join(dir, trigger), "{}\n");
  }

  git(["add", "."]);
  git(["commit", "-q", "-m", "change"]);

  return { gitDir: join(dir, ".git"), base, home: dir };
};

// One repository per trigger path, made when a run first needs it and kept: a run only reads it.
const repositories = new Map<string | null, ReturnType<typeof repository>>();

const repositoryFor = (trigger: string | null) => {
  const known = repositories.get(trigger) ?? repository(trigger);

  repositories.set(trigger, known);

  return known;
};

const STAND_IN = (node: string) => `#!${node}
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const model = JSON.parse(readFileSync(process.env.STAND_IN_MODEL, "utf8"));
const args = process.argv.slice(2);
const at = args.indexOf("--project");
const project = args[at + 1];
const out = args.find((arg) => arg.startsWith("--json=")).slice("--json=".length);
const changed = args.some((arg) => arg.startsWith("--changed="));
const filters = args
  .slice(args.indexOf("list") + 1)
  .filter((arg, i, all) => !arg.startsWith("--") && all[i - 1] !== "--project");
const files = (model.universe[project] ?? []).filter(
  (file) => (!changed || model.reach.includes(file)) && (filters.length === 0 || filters.some((filter) => file.includes(filter))),
);
writeFileSync(out, JSON.stringify(files.map((file) => ({ file: model.root + "/" + file }))));
`;

const bin = join(mkdtempSync(join(tmpdir(), "legs-tools-")), "bin");

mkdirSync(bin);

writeFileSync(join(bin, "pnpm"), STAND_IN(process.execPath));

chmodSync(join(bin, "pnpm"), 0o755);

const Stem = Schema.String.check(Schema.isPattern(/^[a-z]{1,8}$/));

/** Kalfa's ordinary laws, next/'s, and the reader tests, as one `next` project holds them. */
const OrdinaryFiles = Schema.Struct({
  kalfa: Schema.UniqueArray(Stem).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  other: Schema.UniqueArray(Stem).check(Schema.isMaxLength(4)),
  readers: Schema.UniqueArray(Stem).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
});

type Ordinary = typeof OrdinaryFiles.Type;

// What the filter may be: the two roots, the exact readers, the legacy one root, and anything else.
const RunFilter = Schema.Union([
  Schema.Literals([
    FULL,
    READER_FILTER,
    "next/",
    "",
    "next",
    "kalfa/",
    "kalfa/ next/",
    "next/ ",
    readers[0]!,
    readers.toReversed().join(" "),
  ]),
  Schema.Undefined,
  Schema.String.check(Schema.isMaxLength(12)),
]);

// The paths a run's change may touch that Vitest's `forceRerunTriggers` names: the lockfile, a
// `package.json` and a `tsconfig*.json`, at the root and nested. Vitest decides what each of them
// selects, after vitest.changed.ts has narrowed it; the size step must hand Vitest the change, not
// decide for it.
const TRIGGERS = [
  "pnpm-lock.yaml",
  "package.json",
  "kalfa/git/package.json",
  "next/apps/a/package.json",
  "tsconfig.base.json",
  "next/apps/a/tsconfig.json",
] as const;

/** A change that also writes a trigger path, or none. */
const Trigger = Schema.NullOr(Schema.Literals(TRIGGERS));

/** One start of the size step's main over a stand-in `pnpm`, in a repository whose change adds `trigger`. */
const startStep = (given: {
  readonly event: string;
  readonly filter: string | undefined;
  readonly readable: boolean;
  readonly trigger: string | null;
  readonly universe: Readonly<Record<string, readonly string[]>>;
  readonly reach: readonly string[];
  // VISUAL, the `visual` label: none unless given.
  readonly visual?: boolean;
  // NEXT_ENABLED, CI_CONFIG's `next_enabled` as check.yaml hands it over: "true" (next/ on) unless
  // given, and `null` leaves it out, as a CI_CONFIG with no such key does.
  readonly enabled?: string | null;
}) => {
  // A generated trigger really is one, so a law over it is never about a path Vitest ignores.
  if (given.trigger !== null) {
    expect(isTrigger(given.trigger), given.trigger).toBe(true);
  }

  const git = repositoryFor(given.trigger);
  const dir = mkdtempSync(join(tmpdir(), "legs-run-"));
  const model = join(dir, "model.json");
  const output = join(dir, "out");

  writeFileSync(model, JSON.stringify({ root: ROOT.replace(/\/$/, ""), universe: given.universe, reach: given.reach }));

  const done = spawnSync(process.execPath, [fileURLToPath(new URL("./legs.ts", import.meta.url))], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env["PATH"]}`,
      HOME: git.home,
      GIT_DIR: git.gitDir,
      GIT_CONFIG_NOSYSTEM: "1",
      EVENT: given.event,
      ...(given.filter === undefined ? {} : { FILTER: given.filter }),
      // An unreadable base, a valid commit name Git does not have, is the run of everything.
      BASE: given.readable ? git.base : "b".repeat(40),
      BUDGET: String(budget),
      ...(given.visual === true ? { VISUAL: "true" } : {}),
      ...(given.enabled === null ? {} : { NEXT_ENABLED: given.enabled ?? "true" }),
      GITHUB_OUTPUT: output,
      STAND_IN_MODEL: model,
    },
  });

  expect(done.status, done.stderr).toBe(0);

  return { lines: readFileSync(output, "utf8").split("\n").filter(Boolean), base: git.base };
};

/** One run of the size step's main over a stand-in project, and what it must list. */
const expectOrdinary = (
  files: Ordinary,
  mask: readonly boolean[],
  filter: string | undefined,
  readable: boolean,
  trigger: string | null = null,
) => {
  const universe = [
    ...files.kalfa.map((w) => `kalfa/config/src/${w}.test.ts`),
    ...files.other.map((w) => `next/packages/libfabrika/src/${w}.test.ts`),
    ...files.readers.map((w) => `next/apps/fabrika/src/exam/${w}.test.ts`),
  ];

  // A Kalfa law is always among the changed files' reach, so a changed run must list it.
  const reach = universe.filter((_, i) => i === 0 || mask[i % mask.length]);

  const { lines } = startStep({ event: "merge_group", filter, readable, trigger, universe: { next: universe }, reach });

  const printed = lines.find((line) => line.startsWith("files="))?.slice("files=".length);

  const readerFiles = universe.filter((path) => readers.some((reader) => path.includes(reader)));

  // The readers alone narrow, and only when the filter is exactly theirs and the change is readable;
  // anything else is every ordinary file, or the changed ones. A change that touches a trigger path is
  // a readable change like any other: `--changed` goes to Vitest, which runs vitest.changed.ts and
  // selects every file itself only when a trigger survives it. The stand-in never does.
  const picked = !readable ? universe : filter === READER_FILTER ? [] : reach;

  const expected = [...new Set([...picked, ...readerFiles])].toSorted();

  const listed = (printed ?? "").split(" ").filter(Boolean);

  expect(new Set(listed).size).toBe(listed.length);
  expect(listed.toSorted()).toEqual(expected);
};

// Each run starts a process, about a second, so the property is a dozen runs: a hundred would pass the
// 60 s test limit. The routes it may miss are each pinned below as a scenario.
// 12 runs, each a process, took 14.5 s of CI's 60 s limit, so the law is 2 laws of 6 runs with their own seeds, which together are its 12.
const PARTS = [1, 2] as const;

for (const part of PARTS) {
  it.prop(
    "property: the size step lists the whole ordinary project, Kalfa's laws included, full or changed (a lockfile, package.json or tsconfig among the changes too), and narrows to the readers only for the exact reader filter" +
      ` (part ${part} of ${PARTS.length})`,
    {
      files: OrdinaryFiles,
      mask: Schema.Array(Schema.Boolean).check(Schema.isMinLength(16), Schema.isMaxLength(16)),
      filter: RunFilter,
      readable: Schema.Boolean,
      trigger: Trigger,
    },
    ({ files, mask, filter, readable, trigger }) => expectOrdinary(files, mask, filter, readable, trigger),
    { arbitrary: { seed: 119120 + part, runs: 6, size: 100 } },
  );
}

const pinned: Ordinary = {
  kalfa: ["a"],
  other: [],
  readers: ["b"],
};

it.each([
  // pinned: the one-root spelling a run printed before Kalfa joined the `next` project, which is all.
  ["the legacy one root", "next/"],
  ["the two roots", FULL],
  ["the exact reader filter", READER_FILTER],
  ["no filter at all", undefined],
])("scenario: the size step on a readable and an unreadable change, with %s", (_name, filter) => {
  expectOrdinary(pinned, [true], filter, true);
  expectOrdinary(pinned, [true], filter, false);
});

// LG1, pinned. The property above draws a reach that may be the whole project, so these runs fix one
// that is not: only the first Kalfa law is reached, and a next/ file and a reader test are not. A
// readable change that touches a trigger path lists that reach (and the reader tests), as any readable
// change does; an unreadable one lists everything. Plants, each run once on legs.ts and restored: put
// `paths.some(isTrigger)` back in `force` (red on the readable run: the whole project is listed);
// `force` drops `paths === null` (red on the unreadable run: the reach alone is listed).
it.each(TRIGGERS)(
  "scenario: LG1 the size step on a readable change that touches %s passes --changed, and on an unreadable one lists everything",
  (trigger) => {
    const wide: Ordinary = { kalfa: ["a"], other: ["c"], readers: ["b"] };

    expectOrdinary(wide, [false], FULL, true, trigger);
    expectOrdinary(wide, [false], FULL, false, trigger);
  },
);

// LG2. A push to main whose change is a lockfile and one next/ file, run through the size step over the
// stand-in. The end-to-end legs narrow with `--changed` from the base the step prints, so a trigger
// must not take the line away: the visual files the change reaches run, not every one. Plant, run once
// on legs.ts and restored: pass `force` true for a trigger again, in `outputs` and in `changed` (red:
// no `base=` line).
it("scenario: LG2 a push to main whose readable change touches the lockfile prints base= for the end-to-end legs", () => {
  const visuals = ["next/apps/a/src/a.visual.test.ts", "next/apps/a/src/b.visual.test.ts"];
  const universe = { next: ["next/apps/a/src/a.test.ts"], "next-visual": visuals };
  const reach = ["next/apps/a/src/a.test.ts", visuals[0]!];

  const readable = startStep({
    event: "push",
    filter: FULL,
    readable: true,
    trigger: "pnpm-lock.yaml",
    universe,
    reach,
  });

  expect(readable.lines).toContain(`base=${readable.base}`);
  expect(readable.lines).toContain("e2e=1");

  // Unreadable history is the run of everything: the end-to-end legs get no base, so they run every file.
  const unreadable = startStep({
    event: "push",
    filter: FULL,
    readable: false,
    trigger: "pnpm-lock.yaml",
    universe,
    reach,
  });

  expect(unreadable.lines.filter((line) => line.startsWith("base="))).toEqual([]);
});

// N2. next/ paused: CI_CONFIG's `next_enabled` is not exactly true, missing included. The size step
// then lists the `next` project's kalfa/ files alone, of the change's reach (or of everything, on
// history it cannot read), adds no reader test (each is a next/ file) and sizes no end-to-end leg,
// even on a push to main or a pull request with the `visual` label. A change that reaches no kalfa/
// file prints `next=false` and no shards, so the next job skips and ci-required reads it as changes
// said. With next/ on, the laws above hold as before. Plants, each run once on legs.ts in a scratch
// copy and restored, in the tests commit's body.
const Paused = Schema.Union([Schema.Null, Schema.Literals(["false", "", "TRUE", "1"])]);

const PAUSED_RUNS = 6;

// The kinds a paused run must reach in a full draw: a change that reaches a kalfa/ file, and one that reaches none.
const pausedTally = new Map<string, number>();

let pausedDrawn = 0;

it.prop(
  "property: N2 while next/ is paused, the size step lists the next project's kalfa/ files alone, sizes no end-to-end leg, and starts no next leg for a change that reaches no kalfa/ file",
  {
    files: OrdinaryFiles,
    mask: Schema.Array(Schema.Boolean).check(Schema.isMinLength(16), Schema.isMaxLength(16)),
    readable: Schema.Boolean,
    event: Schema.Literals(["pull_request", "merge_group", "push"]),
    enabled: Paused,
  },
  ({ files, mask, readable, event, enabled }) => {
    pausedDrawn += 1;

    const universe = [
      ...files.kalfa.map((w) => `kalfa/config/src/${w}.test.ts`),
      ...files.other.map((w) => `next/packages/libfabrika/src/${w}.test.ts`),
      ...files.readers.map((w) => `next/apps/fabrika/src/exam/${w}.test.ts`),
    ];

    const visuals = ["next/apps/a/src/a.visual.test.ts"];
    // The first draw of the mask decides whether a kalfa/ file is reached at all.
    const reach = [...universe.filter((_, i) => mask[i % mask.length]), ...visuals];

    const { lines } = startStep({
      event,
      filter: FULL,
      readable,
      trigger: null,
      universe: { next: universe, "next-visual": visuals },
      reach,
      visual: true,
      enabled,
    });

    const picked = (readable ? reach : universe).filter((path) => path.startsWith("kalfa/")).toSorted();

    const listed = (lines.find((line) => line.startsWith("files="))?.slice("files=".length) ?? "")
      .split(" ")
      .filter(Boolean);

    pausedTally.set(
      picked.length > 0 ? "some" : "none",
      (pausedTally.get(picked.length > 0 ? "some" : "none") ?? 0) + 1,
    );

    expect(listed.toSorted()).toEqual(picked);
    expect(lines).toContain("e2e=0");
    expect(lines.filter((line) => line.startsWith("base="))).toEqual([]);
    expect(lines).toContain(`next=${picked.length > 0}`);

    if (picked.length === 0) {
      expect(lines.filter((line) => line.startsWith("shards="))).toEqual([]);
    }
  },
  { arbitrary: { seed: 119130, runs: PAUSED_RUNS, size: 100 } },
);

// N2's tally, checked only after a full draw of PAUSED_RUNS (a capped run is too short to reach every kind).
it("scenario: N2's draw reached a change with a kalfa/ file and one without", () => {
  expect(pausedDrawn).toBeGreaterThan(0);
  expect(pausedDrawn).toBeLessThanOrEqual(PAUSED_RUNS);

  if (pausedDrawn === PAUSED_RUNS) {
    expect([...pausedTally.keys()].toSorted()).toEqual(["none", "some"]);
  }
});

// N2 with next/ on: the same push to main with the `visual` label lists its reach, next/ and the reader
// tests included, and sizes its end-to-end leg, as before the pause.
it("scenario: N2 with next_enabled true, a push to main lists next/ files and the reader tests and sizes its end-to-end leg", () => {
  const universe = [
    "kalfa/config/src/a.test.ts",
    "next/packages/libfabrika/src/b.test.ts",
    "next/apps/fabrika/src/exam/c.test.ts",
  ];

  const visuals = ["next/apps/a/src/a.visual.test.ts"];
  const reach = ["next/packages/libfabrika/src/b.test.ts", ...visuals];

  const { lines } = startStep({
    event: "push",
    filter: FULL,
    readable: true,
    trigger: null,
    universe: { next: universe, "next-visual": visuals },
    reach,
    visual: true,
    enabled: "true",
  });

  const listed = (lines.find((line) => line.startsWith("files="))?.slice("files=".length) ?? "").split(" ");
  expect(listed).toEqual(["next/apps/fabrika/src/exam/c.test.ts", "next/packages/libfabrika/src/b.test.ts"]);
  expect(lines).toContain("e2e=1");
});

// N2 with no base commit, a run legs.ts does not size: paused, it prints the full vitest matrix and no
// end-to-end leg, on a push to main and on a labeled pull request alike, so the fallback never starts a
// visual leg while next/ is paused. The next legs then run changes' kalfa/ filter.
it.each(["push", "pull_request"])(
  "scenario: N2 a paused %s with no base commit prints the vitest legs alone",
  (event) => {
    const output = join(mkdtempSync(join(tmpdir(), "legs-test-")), "out");

    const done = spawnSync(process.execPath, [fileURLToPath(new URL("./legs.ts", import.meta.url))], {
      encoding: "utf8",
      env: {
        PATH: Effect.runSync(Config.String("PATH")),
        EVENT: event,
        FILTER: "kalfa/",
        BUDGET: String(budget),
        VISUAL: "true",
        GITHUB_OUTPUT: output,
      },
    });

    expect(done.status).toBe(0);
    expect(readFileSync(output, "utf8")).toBe(
      `shards=${JSON.stringify(shards({ vitest: full.vitest, e2e: 0 }))}\nvitest=${full.vitest}\ne2e=0\nnext=true\n`,
    );
  },
);
