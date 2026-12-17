import { runsFor } from "@kampus/vitest";
import * as fc from "fast-check";
import { expect, it } from "vitest";

import { split } from "./split.ts";
import { merge } from "./times.mjs";

// Today's CI, serving both versions. Covers times.mjs, the times job's merge of what the test jobs measured into the
// times file the next plan reads (ticket 3552, laws T1 to T3 of .kalfa/quests/3552-PLAN.md). Summaries are shaped as
// turbo's `--summarize` writes them; every other input is broken. Plants are in the commit body.

const RUNS = runsFor({ fast: 150, full: 400 });
const OPTIONS = { seed: 3553, numRuns: RUNS };

/** One law: a property over `arbitrary`, every case run on the real module. */
const law = <A>(name: string, arbitrary: fc.Arbitrary<A>, check: (input: A) => void) =>
  it(name, () => {
    fc.assert(fc.property(arbitrary, check), OPTIONS);
  });

const NONE = "<NONEXISTENT>";
const POOL = [
  "@kalfa/git#test",
  "@kalfa/cli#test",
  "@kampus/libfabrika#test",
  "@kalfa/effect-peers-4.2.0#low-end:git",
  "plain#test",
  "@kalfa/git#transit",
];

type Row = { id: string; script: boolean; hit: boolean; start: number; ms: number };

// (f) run summaries: MISS and HIT tasks, tasks with no script, and the same task in several summaries (a rerun).
const row: fc.Arbitrary<Row> = fc.record({
  id: fc.constantFrom(...POOL),
  script: fc.boolean(),
  hit: fc.boolean(),
  start: fc.integer({ min: 0, max: 5_000_000 }),
  ms: fc.integer({ min: 0, max: 900_000 }),
});

const summaryOf = (rows: readonly Row[]) => ({
  execution: { command: "turbo run @kalfa/git#test" },
  tasks: rows.map((one) => ({
    taskId: one.id,
    command: one.script ? "vitest run" : NONE,
    cache: { status: one.hit ? "HIT" : "MISS" },
    execution: { startTime: one.start, endTime: one.start + one.ms },
  })),
});

const summaries: fc.Arbitrary<Row[][]> = fc.array(fc.array(row, { maxLength: 6 }), {
  maxLength: 4,
});

// An old times file that reads, or none.
const old = fc.option(
  fc
    .dictionary(
      fc.constantFrom(...POOL, "gone#test", "@kalfa/removed#test"),
      fc.integer({ min: 0, max: 100_000 }),
    )
    .map((seconds) => ({ version: 1, seconds })),
  { nil: undefined },
);

// Summaries that do not decode: not objects, no tasks, a task without its times, a status turbo never writes.
const BROKEN: readonly unknown[] = [
  undefined,
  null,
  "text",
  7,
  [],
  {},
  { tasks: [] },
  { execution: { command: "x" }, tasks: [{ taskId: "a#test" }] },
  // A task that ended before it started.
  {
    execution: { command: "x" },
    tasks: [
      {
        taskId: "@kalfa/git#test",
        command: "v",
        cache: { status: "MISS" },
        execution: { startTime: 9000, endTime: 5000 },
      },
    ],
  },
  // One task that reads beside one that does not: the summary is unreadable whole.
  {
    execution: { command: "x" },
    tasks: [
      {
        taskId: "@kalfa/git#test",
        command: "v",
        cache: { status: "MISS" },
        execution: { startTime: 0, endTime: 5000 },
      },
      { taskId: "@kalfa/cli#test" },
    ],
  },
  {
    execution: { command: "x" },
    tasks: [
      {
        taskId: "a#test",
        command: "v",
        cache: { status: "WARM" },
        execution: { startTime: 1, endTime: 2 },
      },
    ],
  },
  {
    execution: { command: "x" },
    tasks: [
      {
        taskId: "a#test",
        command: "v",
        cache: { status: "MISS" },
        execution: { startTime: "1", endTime: 2 },
      },
    ],
  },
];

/** The oracle: what `merge` must write. A MISS with a script is measured; the latest end wins, a tie goes to the later one. */
const expected = (
  before: { seconds: Record<string, number> } | undefined,
  all: readonly Row[][],
) => {
  const best = new Map<string, { end: number; seconds: number }>();

  for (const rows of all) {
    for (const one of rows) {
      const end = one.start + one.ms;
      const seen = best.get(one.id);

      if (one.script && !one.hit && (seen === undefined || end >= seen.end)) {
        best.set(one.id, { end, seconds: one.ms / 1000 });
      }
    }
  }

  return {
    ...before?.seconds,
    ...Object.fromEntries([...best].map(([id, value]) => [id, value.seconds])),
  };
};

law(
  "T1: merge writes over a task only from a MISS with a script, keeps every old id, and the result is a times file",
  fc.tuple(old, summaries),
  ([before, all]) => {
    // Plant: take HIT times too (replays take about a second and drag every estimate down).
    const merged = merge(before, all.map(summaryOf));

    expect(merged.version).toBe(1);
    expect(merged.seconds).toEqual(expected(before, all));

    for (const seconds of Object.values(merged.seconds)) {
      expect(Number.isFinite(seconds) && seconds >= 0).toBe(true);
    }
  },
);

law(
  "T2: a summary that does not decode changes nothing, and the same task twice keeps the later end's measure",
  fc.tuple(old, summaries, fc.nat(), fc.constantFrom(...BROKEN)),
  ([before, all, at, broken]) => {
    // Plant: throw on a broken summary, ending the times job red; or keep the first measure of a task seen twice.
    const good = all.map(summaryOf);
    const spot = at % (good.length + 1);
    const mixed = [...good.slice(0, spot), broken, ...good.slice(spot)];

    expect(merge(before, mixed)).toEqual(merge(before, good));
    expect(merge(before, mixed).seconds).toEqual(expected(before, all));
  },
);

law(
  "T3: the times split.ts reads are the times times.mjs writes",
  fc.tuple(old, summaries),
  ([before, all]) => {
    // Plant: rename `seconds` on one side only.
    const merged = merge(before, all.map(summaryOf));
    const ids = Object.keys(merged.seconds);
    const dry = {
      tasks: ids.map((id) => ({
        taskId: id,
        command: "vitest run",
        dependencies: [],
        cache: { status: "MISS" },
      })),
    };
    const result = split(dry, merged, { most: 12, aim: 1, ignoreCache: true });

    expect(result._tag).toBe("split");

    if (result._tag === "split") {
      expect(result.notes).toEqual([]);
      expect(result.guessed).toEqual([]);
      expect(result.jobs.reduce((sum, job) => sum + job.seconds, 0)).toBeCloseTo(
        Object.values(merged.seconds).reduce((sum, seconds) => sum + seconds, 0),
        3,
      );
    }
  },
);
