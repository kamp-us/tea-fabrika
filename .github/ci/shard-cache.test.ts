import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as fc from "fast-check";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { createVitest, type TestSpecification, type Vitest } from "vitest/node";
import { assign, unmeasured } from "../../vitest.shards.ts";
import { split } from "./legs.ts";
import { decode, merge, PATH, program, readCached, tableFor } from "./shard-cache.mjs";
import { nextFiles } from "./shard-rows.ts";
import { readFiles } from "./time-table.ts";

// Today's CI. Covers shard-cache.mjs (the table CI keeps in the Actions cache, and the program the
// report job runs to save it) and the places that read it first: shard-cache.mjs's `tableFor` and
// `readCached`, vitest.shards.ts's `rowsAt`, `unmeasured` and `Shards`, and legs.ts's `split`. Each plant was run once on
// the file named beside its law, in a scratch copy of the tree, and undone.
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

const options = { seed: 119120 };

/** A workspace that exists on no disk: a report's names are read against it, never opened. */
const WORKSPACE = "/ci/workspace";

/** A folder under the temp folder, removed by `clean` when the law ends. */
const folders: string[] = [];

const scratch = (): string => {
  const folder = mkdtempSync(join(tmpdir(), "shard-cache-"));
  folders.push(folder);

  return folder;
};

const clean = () => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  clean();
});

// fast-check supplies the data: no Schema describes a test file's path or a table of loose seconds.
/** A word of a path. A few are names an object treats as its own, or begin with dots, so a path that reads like a parent folder is still inside. */
const word = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom("a", "b", "c", "d") },
  { weight: 2, arbitrary: fc.constantFrom("__proto__", "constructor", "toString", "..x", ".hidden", "a b") },
);

/** A test file's path from the workspace, or a bare name such as `__proto__`. */
const path = fc
  .tuple(fc.array(word, { minLength: 1, maxLength: 2 }), fc.constantFrom(".test.ts", ""))
  .map(([words, end]) => `${words.join("/")}${end}`);

/** Seconds of zero or more: zero itself is a row, and a row may have any decimals. */
const seconds = fc.oneof(
  fc.constant(0),
  fc.integer({ min: 0, max: 600 }),
  fc.double({ min: 0, max: 10_000, noNaN: true, noDefaultInfinity: true }),
);

/** Rows with each path once, in the order generated. */
const rows = (least: number, most: number) =>
  fc.uniqueArray(fc.tuple(path, seconds), { selector: ([each]) => each, minLength: least, maxLength: most });

/** Entries as sorted pairs, so a table is compared by its own rows and nothing else. */
const pairs = (table: Readonly<Record<string, number>>): [string, number][] =>
  Object.entries(table).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

const sorted = (list: readonly (readonly [string, number])[]): [string, number][] =>
  list.map(([a, b]): [string, number] => [a, b]).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** A table as the cache holds it: JSON text of own rows, a `__proto__` key one of them. */
const textOf = (list: readonly (readonly [string, number])[]) => JSON.stringify(Object.fromEntries(list));

/** What a file of the table may hold instead of a table, as JSON text: the classes (b) to (d) of the plan's generators. */
type Text =
  | { readonly kind: "table"; readonly text: string; readonly rows: readonly (readonly [string, number])[] }
  | { readonly kind: "empty" | "scalar" | "bad-row" | "cut"; readonly text: string };

const BAD = ["-1", "-0.5", "1e999", "-1e999", '"5"', "null", "true", "[1]", "{}", '{"a":1}'] as const;

const SCALARS = ["[]", "[1]", "[0,2]", "null", "3", '"rows"', "true", "false", '"{}"'] as const;

/** Text of a table, of an empty object, of what is no object, of a table with one bad row, and of a table cut off mid-row. */
const texts: fc.Arbitrary<Text> = fc.oneof(
  { weight: 4, arbitrary: rows(1, 8).map((list): Text => ({ kind: "table", text: textOf(list), rows: list })) },
  { weight: 1, arbitrary: fc.constantFrom("{}", " { } ", "{\n}").map((text): Text => ({ kind: "empty", text })) },
  {
    weight: 2,
    arbitrary: fc
      .oneof(
        fc.constantFrom(...SCALARS),
        fc
          .array(fc.double({ min: 0, max: 99, noNaN: true }), { minLength: 1, maxLength: 4 })
          .map((l) => JSON.stringify(l)),
      )
      .map((text): Text => ({ kind: "scalar", text })),
  },
  {
    weight: 3,
    arbitrary: fc.tuple(rows(0, 6), fc.constantFrom(...BAD), fc.nat()).map(([list, bad, at]): Text => {
      const parts = list.map(([key, value]) => `${JSON.stringify(key)}:${value}`);
      parts.splice(at % (parts.length + 1), 0, `"x:bad":${bad}`);

      return { kind: "bad-row", text: `{${parts.join(",")}}` };
    }),
  },
  {
    weight: 2,
    arbitrary: fc.tuple(rows(1, 6), fc.nat()).map(([list, at]): Text => {
      const text = textOf(list);

      // Every proper prefix of an object's text is cut off: it never ends in the closing brace.
      return { kind: "cut", text: text.slice(0, at % text.length) };
    }),
  },
);

/** `decode` as every caller reads a file: parse, and a parse that throws is no table. */
const read = (text: string): Readonly<Record<string, number>> | undefined => {
  try {
    return decode(JSON.parse(text));
  } catch {
    return undefined;
  }
};

/** A report file's text as the program reads it: parsed, or left out when it is no JSON. */
const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** A coverage tally: every named case must have been drawn, and the count must be the property's own. */
const covered = (tally: Map<string, number>, cases: number, runs: number, required: readonly string[]) => {
  expect(cases).toBe(runs);
  expect(required.filter((name) => (tally.get(name) ?? 0) === 0)).toEqual([]);
};

const count = (tally: Map<string, number>, name: string) => tally.set(name, (tally.get(name) ?? 0) + 1);

// F-decode. Plants, each run once on shard-cache.mjs in a scratch copy and undone: `seconds > 0` in place
// of `>= 0` (red: a row of 0 is refused); the `rows.length > 0` test dropped (red: `{}` is a table);
// the `Number.isFinite` test dropped (red: 1e999 is a row); `table[key] = value` in place of
// Object.fromEntries (red: `__proto__` is no own row); an array let through `isMap` (red: `[1]` is
// a table).
const DECODE_RUNS = 200;

it("property: F-decode a table is an object of at least one row of finite seconds of zero or more, each an own key, and anything else is no table", () => {
  const tally = new Map<string, number>();
  let cases = 0;

  fc.assert(
    fc.property(texts, (given) => {
      cases += 1;

      if (given.kind === "cut") {
        // A proper prefix of an object's text is cut off: no parse, and so no table.
        count(tally, "cut");
        expect(() => JSON.parse(given.text)).toThrow();
        expect(read(given.text)).toBeUndefined();

        return;
      }

      const got = decode(JSON.parse(given.text));

      if (given.kind !== "table") {
        count(tally, given.kind);
        expect(got).toBeUndefined();

        return;
      }

      count(tally, "table");
      count(tally, given.rows.some(([key]) => key === "__proto__") ? "proto" : "no proto");
      count(tally, given.rows.some(([, value]) => value === 0) ? "zero" : "no zero");
      expect(got).toBeDefined();
      expect(sorted(given.rows)).toEqual(pairs(got ?? {}));
      expect(given.rows.every(([key]) => Object.hasOwn(got ?? {}, key))).toBe(true);
      expect(Object.getPrototypeOf(got)).toBe(Object.prototype);
    }),
    { ...options, numRuns: DECODE_RUNS },
  );

  covered(tally, cases, DECODE_RUNS, ["table", "proto", "zero", "empty", "scalar", "bad-row", "cut"]);
});

/** A run's workspace on disk: RUNNER_TEMP with an optional table file, and RESULTS with one report file per entry. */
const scene = (table: string | undefined, reports: readonly string[]) => {
  const base = scratch();
  const temp = join(base, "temp");
  const results = join(base, "results");

  mkdirSync(temp, { recursive: true });
  mkdirSync(results, { recursive: true });

  if (table !== undefined) {
    mkdirSync(dirname(join(temp, PATH)), { recursive: true });
    writeFileSync(join(temp, PATH), table);
  }

  for (const [i, text] of reports.entries()) {
    mkdirSync(join(results, `results-next-${i + 1}`));
    writeFileSync(join(results, `results-next-${i + 1}`, "results.json"), text);
  }

  return {
    temp,
    results,
    file: join(temp, PATH),
    env: { RUNNER_TEMP: temp, RESULTS: results, GITHUB_WORKSPACE: WORKSPACE },
  };
};

/** A Vitest report of `names`, each with its seconds. */
const reportOf = (named: readonly (readonly [string, number])[]) =>
  JSON.stringify({
    testResults: named.map(([name, took]) => ({
      name: `${WORKSPACE}/${name}`,
      status: "passed",
      startTime: 1000,
      endTime: 1000 + took * 1000,
      assertionResults: [],
    })),
  });

// F-decode, the file side. A table cut off mid-row, an empty object, or text that is no table is no
// previous table: the step starts again from the reports alone, and a good one is laid under them.
// Plant, run once on shard-cache.mjs in a scratch copy and undone: `JSON.parse` of the table file with
// no `try` (red: the step throws on a table cut off mid-row).
it("property: F-decode a table file that is cut off or is no table counts as no previous table, and the program saves the reports over a good one", () => {
  const RUNS = 60;
  const tally = new Map<string, number>();
  let cases = 0;

  fc.assert(
    fc.property(fc.option(texts, { nil: undefined, freq: 3 }), rows(1, 5), (given, fresh) => {
      cases += 1;
      const { env, file } = scene(given?.text, [reportOf(fresh.map(([name, took]) => [name, Math.round(took)]))]);
      const done = program(env);
      const kept = given?.kind === "table" ? given.rows : [];

      count(tally, given?.kind ?? "no file");
      expect(done.code).toBe(0);
      // The previous rows lie under the report's, which win and are one decimal (a whole second here).
      const own = new Set(fresh.map(([name]) => name));

      const expected = new Map<string, number>([
        ...kept.filter(([name]) => !own.has(name)),
        ...fresh.map(([name, took]): [string, number] => [name, Math.round(took)]),
      ]);

      expect(pairs(read(readFileSync(file, "utf8")) ?? {})).toEqual(sorted([...expected]));
    }),
    { ...options, numRuns: RUNS },
  );

  covered(tally, cases, RUNS, ["table", "cut", "empty", "scalar", "bad-row", "no file"]);
});

// F-merge. A report entry is a name and two times in milliseconds; inside the workspace it is a row.
/** One entry: a path, its times (the end may be before the start), and whether its name is inside the workspace, and if not, how it is outside. */
const entry = fc.record({
  path,
  start: fc.integer({ min: 0, max: 2_000_000 }),
  took: fc.oneof(
    { weight: 6, arbitrary: fc.integer({ min: 0, max: 900_000 }) },
    { weight: 1, arbitrary: fc.integer({ min: -100_000, max: -1 }) },
  ),
  where: fc.oneof({ weight: 4, arbitrary: fc.constant(-1) }, { weight: 1, arbitrary: fc.nat({ max: 4 }) }),
});

type Entry = typeof entry extends fc.Arbitrary<infer A> ? A : never;

/** The name an entry carries: under the workspace, or one of five ways to be outside it. */
const nameOf = ({ path: file, where }: Entry): string =>
  where < 0
    ? `${WORKSPACE}/${file}`
    : [`/elsewhere/${file}`, `${WORKSPACE}-other/${file}`, `/ci/${file}`, WORKSPACE, "/"][where]!;

const jsonOf = (each: Entry) => ({
  name: nameOf(each),
  status: "passed",
  startTime: each.start,
  endTime: each.start + each.took,
  assertionResults: [],
});

/** What an entry is worth as a row: the larger of zero and the time it took, in seconds, to one decimal. */
const rowOfEntry = (each: Entry): number => Number((Math.max(0, each.took) / 1000).toFixed(1));

/** A report as the plan's generators (g) to (k) give it. `rows` are the entries it must be read for, empty when it is read for none. */
type Report = { readonly value: unknown; readonly entries: readonly Entry[]; readonly read: boolean };

const BROKEN = [
  (each: Entry) => ({ ...jsonOf(each), startTime: Infinity }),
  (each: Entry) => ({ ...jsonOf(each), endTime: Number.NaN }),
  (each: Entry) => ({ ...jsonOf(each), startTime: null }),
  (each: Entry) => ({ ...jsonOf(each), startTime: String(each.start) }),
  (each: Entry) => ({ ...jsonOf(each), name: 5 }),
  (each: Entry) => ({ name: nameOf(each) }),
  () => null,
  () => 3,
] as const;

const NOT_VITEST: readonly unknown[] = [
  null,
  3,
  "x",
  [],
  {},
  { testResults: "abc" },
  { testResults: null },
  { testResult: [] },
];

const report: fc.Arbitrary<Report> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc
      .array(entry, { maxLength: 5 })
      .map((entries): Report => ({ value: { testResults: entries.map(jsonOf) }, entries, read: true })),
  },
  {
    weight: 1,
    arbitrary: fc.constantFrom(...NOT_VITEST).map((value): Report => ({ value, entries: [], read: false })),
  },
  {
    weight: 1,
    arbitrary: fc.array(entry, { minLength: 1, maxLength: 3 }).map((entries): Report => ({
      value: { testResults: Object.fromEntries(entries.map((each, i) => [String(i), jsonOf(each)])) },
      entries,
      read: false,
    })),
  },
  {
    weight: 2,
    arbitrary: fc
      .tuple(fc.array(entry, { maxLength: 4 }), entry, fc.nat({ max: BROKEN.length - 1 }), fc.nat())
      .map(([entries, one, which, at]): Report => {
        const list: unknown[] = entries.map(jsonOf);
        list.splice(at % (list.length + 1), 0, BROKEN[which]!(one));

        return { value: { testResults: list }, entries, read: false };
      }),
  },
);

/** The previous table, or none: rows over the same small set of paths the reports use, so they meet. */
const previous = fc.option(rows(1, 6), { nil: undefined, freq: 3 });

// F-merge. Plants, each run once on shard-cache.mjs in a scratch copy and undone: `name` kept as the
// path with no `relative()` (red: (g), every row is an absolute name); the previous row kept over the
// report's (red: (l)); the two rows of one path added (red: (j)); `name.startsWith(root)` in
// place of the folder check (red: (h), `<root>-other/...` becomes a row such as `../ci/workspace-other/x`);
// a broken entry skipped and the rest of its report read (red: (i)); `testResults` read from any object
// with `Object.values` (red: (k)).
const MERGE_RUNS = 200;

it("property: F-merge the rows are the previous table's with every row of the reports laid over it, the larger of a path in two reports, nothing outside the workspace, and a report that fails the shape check is unread", () => {
  const tally = new Map<string, number>();
  let cases = 0;

  fc.assert(
    fc.property(previous, fc.array(report, { maxLength: 4 }), (before, reports) => {
      cases += 1;
      const fresh = new Map<string, number>();
      const seen = new Set<string>();

      for (const each of reports.filter((one) => one.read)) {
        for (const one of each.entries.filter((e) => e.where < 0)) {
          const was = fresh.get(one.path);
          const value = rowOfEntry(one);
          fresh.set(one.path, was === undefined ? value : Math.max(was, value));
          count(tally, seen.has(one.path) ? "path twice" : "path once");
          seen.add(one.path);
          count(tally, one.took < 0 ? "ended before it started" : "ordinary");
          count(tally, one.path === "__proto__" ? "proto row" : "other row");
        }

        count(tally, each.entries.some((e) => e.where >= 0) ? "has outside names" : "inside only");
      }

      count(tally, reports.some((one) => !one.read) ? "an unread report" : "all read");

      const got = merge(
        before === undefined ? undefined : Object.fromEntries(before),
        reports.map((one) => one.value),
        WORKSPACE,
      );

      const read = reports.filter((one) => one.read).length;

      if (read === 0) {
        count(tally, "nothing: no report");
        expect(got).toEqual({ _tag: "nothing", reason: "no report" });

        return;
      }

      if (fresh.size === 0) {
        count(tally, "nothing: no row");
        expect(got).toEqual({ _tag: "nothing", reason: "no row" });

        return;
      }

      count(tally, "merged");
      expect(got._tag).toBe("merged");

      if (got._tag !== "merged") {
        return;
      }

      const over = new Set(before?.map(([name]) => name));
      count(tally, [...fresh.keys()].some((name) => over.has(name)) ? "replaced a previous row" : "no replaced row");
      count(tally, before?.some(([name]) => !fresh.has(name)) === true ? "kept a previous row" : "kept no row");
      const expected = new Map<string, number>([...(before ?? []).filter(([name]) => !fresh.has(name)), ...fresh]);

      expect(pairs(got.table)).toEqual(sorted([...expected]));
      expect(Object.keys(got.table).every((name) => Object.hasOwn(got.table, name))).toBe(true);
      expect(decode(got.table)).toEqual(got.table);
      expect(got.read).toBe(read);
      expect(got.unread).toBe(reports.length - read);
      expect(got.fresh).toBe([...fresh.keys()].filter((name) => !over.has(name)).length);
    }),
    { ...options, numRuns: MERGE_RUNS },
  );

  covered(tally, cases, MERGE_RUNS, [
    "path twice",
    "path once",
    "ended before it started",
    "ordinary",
    "proto row",
    "has outside names",
    "an unread report",
    "nothing: no report",
    "nothing: no row",
    "merged",
    "replaced a previous row",
    "kept a previous row",
  ]);
});

// F-agree. The report job runs with no install, so `merge` cannot import time-table.ts's `readFiles`;
// this holds the two readers of one Vitest report to the same seconds, path by path, to one decimal.
// It replaces the old T1 of shard-times.ts. Plants, each run once on shard-cache.mjs in a scratch copy
// and undone: seconds rounded to whole seconds (red); a negative time left out in place of 0 (red:
// the file has no row).
it("property: F-agree on any Vitest report, merge's rows equal readFiles' rows to one decimal, path by path", () => {
  const RUNS = 100;

  const inside = fc.record({
    path: fc.stringMatching(/^[a-z]{1,3}(?:\/[a-z]{1,3}){0,2}\.test\.ts$/),
    start: fc.integer({ min: 0, max: 2_000_000 }),
    took: fc.oneof(
      { weight: 5, arbitrary: fc.integer({ min: 0, max: 900_000 }) },
      { weight: 1, arbitrary: fc.integer({ min: -100_000, max: -1 }) },
    ),
    status: fc.constantFrom("passed", "failed", "skipped"),
    tests: fc.integer({ min: 0, max: 3 }),
  });

  const tally = new Map<string, number>();
  let cases = 0;

  fc.assert(
    fc.property(fc.uniqueArray(inside, { selector: (e) => e.path, minLength: 1, maxLength: 8 }), (files) => {
      cases += 1;

      const input = {
        testResults: files.map((file) => ({
          name: `${WORKSPACE}/${file.path}`,
          status: file.status,
          startTime: file.start,
          endTime: file.start + file.took,
          assertionResults: Array.from({ length: file.tests }, () => ({})),
        })),
      };

      const theirs = readFiles(input, WORKSPACE);
      const ours = merge(undefined, [input], WORKSPACE);

      count(tally, files.some((file) => file.took < 0) ? "negative" : "no negative");
      expect(theirs._tag).toBe("read");
      expect(ours._tag).toBe("merged");

      if (theirs._tag === "read" && ours._tag === "merged") {
        expect(pairs(ours.table)).toEqual(
          sorted(theirs.rows.map((row): [string, number] => [row.path, Number(row.seconds.toFixed(1))])),
        );
      }
    }),
    { ...options, numRuns: RUNS },
  );

  covered(tally, cases, RUNS, ["negative", "no negative"]);
});

// F-nothing. The report job's step with nothing to save: no report it could read, or none with a row
// inside the workspace. It exits 1, so the save step, which reads this step's outcome, saves nothing,
// and it leaves RUNNER_TEMP as it found it. Plant, run once on shard-cache.mjs in a scratch copy and
// undone: the program writes `{}` to the table file whatever `merge` answered (red: a file is there
// where none was, and a file's rows are gone where one was).
const OUTSIDE = JSON.stringify({
  testResults: [
    { name: "/elsewhere/a.test.ts", status: "passed", startTime: 0, endTime: 5000, assertionResults: [] },
    { name: `${WORKSPACE}-other/b.test.ts`, status: "passed", startTime: 0, endTime: 5000, assertionResults: [] },
  ],
});

for (const [name, reports] of [
  ["an empty results folder", []],
  ["reports that are not Vitest's JSON", ["{}", '{"testResults":"x"}', "[]", "not json"]],
  ["reports with no name inside the workspace", [OUTSIDE, '{"testResults":[]}']],
] as const) {
  for (const before of [undefined, textOf([["kept.test.ts", 7]])]) {
    it(`vector: F-nothing ${name} save nothing, and ${before === undefined ? "write no table file" : "leave the table file as it was"}`, () => {
      const given = scene(before, reports);
      const done = program(given.env);

      expect(done.code).toBe(1);
      expect(existsSync(given.file)).toBe(before !== undefined);

      if (before !== undefined) {
        expect(readFileSync(given.file, "utf8")).toBe(before);
      }

      expect(merge(undefined, reports.map(parsed), WORKSPACE)._tag).toBe("nothing");
    });
  }
}

// F-nothing, no RUNNER_TEMP: there is no cache folder to write under, so the program saves nothing
// and does not fall back to the folder it was started in. The law runs in a folder of its own.
// Plant, run once on shard-cache.mjs in a scratch copy and undone: `process.cwd()` as the folder when
// RUNNER_TEMP is unset (red: the table is written under the current folder).
it("scenario: F-nothing with no RUNNER_TEMP the program exits 1 and writes nothing, not even under the current folder", () => {
  const home = process.cwd();
  const here = scratch();
  const given = scene(undefined, [reportOf([["a.test.ts", 3]])]);

  try {
    process.chdir(here);

    for (const temp of [undefined, ""]) {
      const done = program({ ...given.env, RUNNER_TEMP: temp });

      expect(done.code).toBe(1);
      expect(readdirSync(here)).toEqual([]);
    }
  } finally {
    process.chdir(home);
  }
});

// F-mean. What a file with no row counts as in a table is its mean, not its median: a table of a few
// slow files and many fast ones has a median near zero, which made a new file nearly free, and on
// 2026-11-28 the new files of kalfa piled onto one leg. Plant, run once on vitest.shards.ts in a
// scratch copy and undone: the median in place of the mean (red on the pinned table of 0, 0, 0 and 300).
it("property: F-mean an unrowed file counts the mean of the table's rows, between its smallest and largest row, and 1 for an empty table", () => {
  const RUNS = 200;
  const tally = new Map<string, number>();
  let cases = 0;

  fc.assert(
    fc.property(
      fc.dictionary(fc.stringMatching(/^[a-z]{1,4}$/), fc.double({ min: 0, max: 600, noNaN: true })),
      (table) => {
        cases += 1;
        const values = Object.values(table);
        const guess = unmeasured(table);

        if (values.length === 0) {
          count(tally, "empty");
          expect(guess).toBe(1);

          return;
        }

        count(tally, "rows");
        expect(guess).toBeCloseTo(values.reduce((sum, value) => sum + value, 0) / values.length, 6);
        expect(guess).toBeGreaterThanOrEqual(Math.min(...values) - 1e-9);
        expect(guess).toBeLessThanOrEqual(Math.max(...values) + 1e-9);
      },
    ),
    {
      ...options,
      numRuns: RUNS,
      // The skew that mattered: three files that take no time and one that takes five minutes.
      examples: [[{ a: 0, b: 0, c: 0, d: 300 }]],
    },
  );

  // The example is one of the property's runs.
  covered(tally, cases, RUNS, ["empty", "rows"]);
});

// F-order. `tableFor` (shard-cache.mjs) is the pure core of `rowsAt`: at full depth the cached table when its text
// decodes, as its own rows and not laid over the seed, else the seed with the full-depth rows over the
// merge-line ones; at fast depth the merge-line rows alone, since the cache holds full-depth seconds.
// Plants, each run once on shard-cache.mjs in a scratch copy and undone: the merge-line rows alone
// when no file is there (red: no cache); the cache read at fast depth too (red: fast depth); an empty
// table taken as a cache (red: `{}`); the cache laid over the seed (red: a seed row the cache lacks);
// the text parsed with no `try` (red: a table cut off mid-row throws).
it("property: F-order the cached table comes first at full depth, else the seed, and at fast depth the merge-line rows alone", () => {
  const RUNS = 200;
  const tally = new Map<string, number>();
  let cases = 0;

  fc.assert(
    fc.property(
      fc.option(texts, { nil: undefined, freq: 4 }),
      rows(0, 6),
      rows(0, 6),
      (given, merge_line, full_depth) => {
        cases += 1;
        const seed = { measured: Object.fromEntries(merge_line), full: Object.fromEntries(full_depth) };
        const both = { ...seed.measured, ...seed.full };

        const fast = tableFor("fast", given?.text, seed);
        expect(pairs(fast.table)).toEqual(pairs(seed.measured));

        const at = tableFor("full", given?.text, seed);
        count(tally, given?.kind ?? "no file");

        if (given === undefined) {
          expect(at.source).toEqual({ _tag: "seed", reason: "no cache" });
          expect(pairs(at.table)).toEqual(pairs(both));
        } else if (given.kind === "table") {
          expect(at.source).toEqual({ _tag: "cache", rows: given.rows.length });
          expect(pairs(at.table)).toEqual(sorted(given.rows));
        } else {
          expect(at.source).toEqual({ _tag: "seed", reason: "not a table" });
          expect(pairs(at.table)).toEqual(pairs(both));
        }
      },
    ),
    { ...options, numRuns: RUNS },
  );

  covered(tally, cases, RUNS, ["no file", "table", "empty", "scalar", "bad-row", "cut"]);
});

/** vitest.shards.ts as a fresh module under the environment this law set, so it reads RUNNER_TEMP as a job's first import does. */
const fresh = async () => {
  vi.resetModules();

  return import("../../vitest.shards.ts");
};

// F-path. `rowsAt` reads `$RUNNER_TEMP/shard-times/table.json` and nothing else: another name or
// folder, a file under the current folder with no RUNNER_TEMP, or no file, is the seed. Each case
// imports vitest.shards.ts anew, since the module reads the file once, at import. Plants, each run once on
// shard-cache.mjs's `readCached` in a scratch copy and undone: the current folder when RUNNER_TEMP is unset or empty
// (red: the table under the current folder is read); `shard-times/other.json` read in place of
// `table.json` (red: a table under another name is read).
it("property: F-path the table is read from RUNNER_TEMP/shard-times/table.json alone, and with no RUNNER_TEMP, no other file, or no file, the seed answers", async () => {
  const RUNS = 40;
  const tally = new Map<string, number>();
  let cases = 0;
  const home = process.cwd();

  const places = [
    "shard-times/other.json",
    "table.json",
    "shard-times.json",
    "times/table.json",
    "shard-times/table.json.bak",
    "shard-times/Table.json",
  ] as const;

  await fc.assert(
    fc.asyncProperty(
      rows(1, 6),
      fc.constantFrom("here" as const, "elsewhere" as const, "no file" as const, "unset" as const, "empty" as const),
      fc.constantFrom(...places),
      async (list, where, other) => {
        cases += 1;
        count(tally, where);
        const temp = scratch();
        const cwd = scratch();
        const text = textOf(list);

        const put = (folder: string, name: string) => {
          mkdirSync(dirname(join(folder, name)), { recursive: true });
          writeFileSync(join(folder, name), text);
        };

        if (where === "here") {
          put(temp, PATH);
        } else if (where === "elsewhere") {
          put(temp, other);
        } else if (where === "unset" || where === "empty") {
          put(cwd, PATH);
        }

        const temps = { here: temp, elsewhere: temp, "no file": temp, unset: undefined, empty: "" };
        vi.stubEnv("RUNNER_TEMP", temps[where]);

        try {
          process.chdir(cwd);
          const mod = await fresh();

          const cached = where === "here";

          expect(pairs(mod.rowsAt("full"))).toEqual(cached ? sorted(list) : pairs({ ...mod.measured, ...mod.full }));
          // The size step's note reads its source as legs.ts does, from the same text and seed.
          expect(tableFor("full", readCached(process.env), { measured: mod.measured, full: mod.full }).source).toEqual(
            cached ? { _tag: "cache", rows: list.length } : { _tag: "seed", reason: "no cache" },
          );
        } finally {
          process.chdir(home);
          vi.unstubAllEnvs();
        }
      },
    ),
    { ...options, numRuns: RUNS },
  );

  covered(tally, cases, RUNS, ["here", "elsewhere", "no file", "unset", "empty"]);
});

// F-split. With a table in RUNNER_TEMP at full depth, every leg of the config's `Shards` is the leg
// `assign` makes over that table with `unmeasured(table)` for a file with no row, each file lands on
// one leg, and legs.ts's `split` cuts the same legs: the size step sized the matrix with the cut the
// legs keep. Real Vitest, on the real next/ files, 3 legs; no test file runs. Plants, each run once in a
// scratch copy and undone: `Shards.rows` taken from the seed while the cache is there (red); legs.ts's
// `split` counting the median in place of the mean for a file with no row (red: a file with no row
// lands on another leg).
let vitests: Vitest[] = [];

let specs: TestSpecification[] = [];

let files: string[] = [];

const LEGS = 3;

beforeAll(async () => {
  files = await nextFiles(ROOT);
  vitests = await Promise.all(
    Array.from({ length: LEGS }, (_, i) =>
      createVitest("test", {
        root: ROOT,
        watch: false,
        cache: false,
        project: ["next", "next-integration"],
        shard: `${i + 1}/${LEGS}`,
      }),
    ),
  );
  specs = (await vitests[0]!.globTestSpecifications()).filter((spec) => {
    const at = relative(ROOT, spec.moduleId);

    return at.startsWith("next/") || at.startsWith("kalfa/");
  });
});

it("scenario: F-split with a cached table, every leg of Shards is assign over it with the mean for an unrowed file, each file once, and legs.ts cuts the same legs", async () => {
  const RUNS = 12;
  const tally = new Map<string, number>();
  let cases = 0;

  // A table over some of the files. Most files take no time or a second or two and a few take minutes, as
  // the real table does, so a file with no row counts far more as the mean than as the median, and
  // the files with no row, most of them when the table is short, move the legs when they are counted wrongly.
  const skewed = fc.oneof(
    { weight: 3, arbitrary: fc.constant(0) },
    { weight: 3, arbitrary: fc.double({ min: 0, max: 2, noNaN: true }) },
    { weight: 1, arbitrary: fc.double({ min: 50, max: 600, noNaN: true }) },
  );

  const table = fc
    .tuple(
      fc.constantFrom(1, 5, 40, files.length),
      fc.array(fc.tuple(fc.nat(), skewed), { minLength: 1, maxLength: 40 }),
      fc.array(skewed, { minLength: files.length, maxLength: files.length }),
    )
    .map(([many, some, every]) =>
      many === files.length
        ? Object.fromEntries(files.map((path, i) => [path, every[i]!]))
        : Object.fromEntries(some.slice(0, many).map(([at, value]) => [files[at % files.length]!, value])),
    );

  await fc.assert(
    fc.asyncProperty(table, async (given) => {
      cases += 1;
      const temp = scratch();

      mkdirSync(dirname(join(temp, PATH)), { recursive: true });
      writeFileSync(join(temp, PATH), JSON.stringify(given));
      vi.stubEnv("RUNNER_TEMP", temp);
      vi.stubEnv("FABRIKA_TEST_DEPTH", "full");

      try {
        const mod = await fresh();
        const guess = unmeasured(given);

        const placed = assign(
          files.map((path) => ({ path, seconds: Object.hasOwn(given, path) ? given[path] : undefined })),
          LEGS,
          [],
          guess,
        );

        // Vitest keeps the files in its own order and nextFiles lists them sorted, so each leg is its set of files.
        const legs = await Promise.all(
          vitests.map(async (vitest) =>
            (await new mod.Shards(vitest).shard(specs)).map((spec) => relative(ROOT, spec.moduleId)).toSorted(),
          ),
        );

        const rowed = Object.values(given);
        const middle = rowed.toSorted((x, y) => x - y)[Math.floor((rowed.length - 1) / 2)]!;

        count(tally, files.some((path) => !Object.hasOwn(given, path)) ? "unrowed files" : "all rowed");
        count(tally, guess > middle + 1 ? "mean far above the median" : "mean near the median");
        expect(legs).toEqual(
          Array.from({ length: LEGS }, (_, leg) => files.filter((_, i) => placed[i] === leg).toSorted()),
        );
        expect(legs.flat().toSorted()).toEqual(files.toSorted());
        expect(split(files, LEGS, given).map((leg) => leg.toSorted())).toEqual(legs);
      } finally {
        vi.unstubAllEnvs();
      }
    }),
    { ...options, numRuns: RUNS },
  );

  covered(tally, cases, RUNS, ["unrowed files", "all rowed", "mean far above the median", "mean near the median"]);
});
