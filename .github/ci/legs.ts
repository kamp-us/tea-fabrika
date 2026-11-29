// Today's CI, next/. How many of the next job's machines a run starts: the size step of check.yaml's
// changes job prints them, and next's matrix reads them. A small pull request started all seven
// machines, each spending about a minute on setup to run 0 or 1 files, and held runners a big one
// could use. The merge queue and main ran the whole suite; since the changed-tests rule they run what their change
// reaches too, and only the schedule (scheduled.yaml) runs all of next/.
//
//   event and path                               legs
//   pull request, merge queue group or push to   sized from the `next` files Vitest's `--changed`
//   main, all of next/, with a base commit       picks from the base, and every reader test
//   the same events, the reader tests alone      sized from the reader tests, with or without a base
//   anything else                                the full matrix: all of next/ with no base
//
// End-to-end legs run the `next-visual` project. A pull request starts them only when it carries the
// `visual` label, and a merge queue group never does (a test that needs a real resource runs only in main's full run, the owner's ruling of 2026-11-18). A push
// to main runs the visual files its change reaches. Main's full run (scheduled.yaml) runs them all.
// A rerun trigger (a lockfile, a package.json, a tsconfig) is no reason to list every file here: the run passes
// `--changed` and Vitest selects every file only when a trigger survives vitest.changed.ts's narrowing.
//
// The reader tests (changes.mjs's `readers`) read source as text, so `--changed`, which follows
// imports, misses them. A sized run adds them to the vitest files, each once, and prints that list
// as `files`; every vitest leg runs exactly it, so a reader `--changed` already picked runs once.
//
// A vitest leg's files may take the size step's BUDGET seconds, a setting check.yaml declares once,
// and never more than half the next job's limit less the leg's setup, so a leg cannot run into the
// timeout. An end-to-end leg's files may take that half less its own, longer setup:
// vitest.shards.test.ts's E4 budget, the one the count of e2e legs is pinned with. Seconds come from
// the full-depth rows every leg splits by, since every leg runs at full depth: the table CI keeps in
// the Actions cache (shard-cache.mjs), else the seed in git (vitest.shards.full.json over
// vitest.shards.json). A file with no row counts the table's mean, and `assign` splits them, so this
// split is the one `Shards` makes on each leg. The size step prints which of the two it read.
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Record as Rec, Config } from "effect";
import { testConfig } from "../../vitest.config.ts";
import { assign, full as fullRows, measured, median, rowsAt, unmeasured } from "../../vitest.shards.ts";
import { readers, readPaths, validSha } from "./changes.mjs";
import { readCached, tableFor } from "./shard-cache.mjs";
import { readEnv, stepFiles } from "./step-env.ts";
import { e2eLegs, nextMinutes, vitestLegs } from "./workflow-lint.ts";

/** How many legs of each kind run. Zero of a kind starts none of its machines. */
export type Legs = { readonly vitest: number; readonly e2e: number };

/**
 * What the run tests: every next/ file a change reaches, or only the reader tests (changes' filter),
 * `base`, the commit its change starts from, which Vitest's `--changed` diffs with: a pull request's
 * base, a merge queue group's base, or what main held before a push, empty when there is none, as on
 * a first push; and whether a pull request asked for its visual tests with the `visual` label (a test that needs a real resource runs only in main's full run).
 */
export type Run = {
  readonly event: string;
  readonly scope: "all" | "readers";
  readonly base: string;
  readonly visual: boolean;
};

/** Each kind's selected test files, from the repo root. */
export type Selected = { readonly vitest: readonly string[]; readonly e2e: readonly string[] };

/**
 * A vitest leg's setup, in seconds: its job's time less its vitest step's (checkout, pnpm, install,
 * and the steps after the tests), the median of the 10 legs of runs 43653934535 (jobs 132628327688,
 * 132628327717), 43654840420 (132631117471, 132631117496), 43656757141 (132637025465, 132637025443),
 * 43657195723 (132638385663, 132638385672) and 43657535864 (132639432580, 132639432685), in that order.
 */
export const SETUP = median([28, 30, 35, 33, 35, 30, 34, 32, 30, 27]);

/** An end-to-end leg's setup, chromium's fetch included, in seconds: the median of E4's three samples. */
export const E2E_SETUP = 70.2;

/** The seconds one leg's files may take before the job's limit: half of it, the 2x room it is sized with, less setup. */
export const room = (minutes: number, setup: number): number => (minutes * 60) / 2 - setup;

/** The seconds a leg of each kind may take on a sized run. */
export type Limits = { readonly vitest: number; readonly e2e: number };

/**
 * Each kind's limit: a vitest leg's is `budget`, the size step's BUDGET setting, but never past its
 * room in the job's `minutes`; an end-to-end leg's is its room alone, which no budget changes.
 */
export const limits = (minutes: number, budget: number): Limits => ({
  vitest: Math.min(budget, room(minutes, SETUP)),
  e2e: room(minutes, E2E_SETUP),
});

/** The size step's BUDGET, a vitest leg's seconds: a positive number, or a throw, so the step prints nothing. */
export const budgetOf = (value: string | undefined): number => {
  const seconds = Number(value);

  if (value === undefined || value.trim() === "" || !Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`legs: BUDGET must be a positive number of seconds, not ${JSON.stringify(value)}`);
  }

  return seconds;
};

/** The rows the next job's legs split by: every leg runs at FABRIKA_TEST_DEPTH full. */
export const rows = rowsAt("full");

/** A file's row, or undefined when the table has none, as `Shards` reads it. */
const rowOf = (table: Readonly<Record<string, number>>, path: string) =>
  Rec.has(table, path) ? table[path] : undefined;

/** Each leg's files when `assign` splits `files` over `count` legs, as `Shards` keeps them. */
export const split = (files: readonly string[], count: number, table = rows): string[][] => {
  const placed = assign(
    files.map((path) => ({ path, seconds: rowOf(table, path) })),
    count,
    [],
    unmeasured(table),
  );

  return Array.from({ length: count }, (_, leg) => files.filter((_, i) => placed[i] === leg));
};

/** The seconds of a leg's files, a file with no row at the table's mean. */
export const seconds = (files: readonly string[], table: Readonly<Record<string, number>>) => {
  const guess = unmeasured(table);

  return files.reduce((sum, path) => sum + (rowOf(table, path) ?? guess), 0);
};

/**
 * The count search: the fewest of 1 to `most` legs whose longest share fits `limit`, and whether one
 * does. When none does, the count with the shortest longest share, the fewest of those.
 */
const search = (
  files: readonly string[],
  most: number,
  limit: number,
  table: Readonly<Record<string, number>>,
): { readonly count: number; readonly fits: boolean } => {
  let shortest: { readonly count: number; readonly longest: number } | undefined;

  for (let count = 1; count <= Math.min(most, files.length); count++) {
    const longest = Math.max(...split(files, count, table).map((leg) => seconds(leg, table)));

    if (longest <= limit) {
      return { count, fits: true };
    }

    if (shortest === undefined || longest < shortest.longest) {
      shortest = { count, longest };
    }
  }

  return { count: shortest?.count ?? 0, fits: false };
};

/**
 * The fewest legs past `most` whose longest share fits `limit`, or undefined when no count does: the
 * count the planner wants above the cap. A file alone over the limit fits no count, so the scan is
 * skipped then. A share is a leg's `seconds`.
 */
const fitPast = (
  files: readonly string[],
  most: number,
  limit: number,
  table: Readonly<Record<string, number>>,
): number | undefined => {
  if (files.some((path) => seconds([path], table) > limit)) {
    return undefined;
  }

  for (let count = most + 1; count <= files.length; count++) {
    if (split(files, count, table).every((leg) => seconds(leg, table) <= limit)) {
      return count;
    }
  }

  return undefined;
};

/**
 * The fewest legs, up to `most`, whose longest share fits `limit` seconds. When no count fits (one
 * file alone is over), the fewest that make the longest share as short as it gets. No file, no leg.
 * When the cap holds the count below the fewest that fit, and that is why a leg runs past `limit`, it
 * prints one warning line that names both counts. A cap of 0 switches its kind off (the visual rule
 * does that), so it is no cap and prints nothing. When one file alone is over the limit, no count
 * fits and no cap is to blame, so it prints nothing either.
 */
export const fewest = (files: readonly string[], most: number, limit: number, table = rows): number => {
  const capped = search(files, most, limit, table);

  if (capped.fits) {
    return capped.count;
  }

  const wanted = most > 0 ? fitPast(files, most, limit, table) : undefined;

  if (wanted !== undefined) {
    console.log(
      `::warning::legs: the cap held the count at ${most}, but the planner wanted ${wanted}, so a leg runs past its limit`,
    );
  }

  return capped.count;
};

/** The events on the merge line, each of which runs only what its change reaches. */
const LINE = new Set(["pull_request", "merge_group", "push"]);

const match = createRequire(import.meta.resolve("vitest/package.json"))("picomatch");

/**
 * Vitest's installed matcher and the configured global rerun triggers. A branch's proof run (proof.ts) still
 * tests git's raw paths against it; this file's size step does not, since Vitest decides the triggers.
 */
export const isTrigger = (path: string): boolean =>
  match.isMatch(path, testConfig.test.forceRerunTriggers, { dot: true });

/**
 * A run legs.ts sizes: one on the merge line that tests all of next/ from a base commit, or only the
 * reader tests, which are listed whole and need no base. Every other run is the full matrix: one
 * off the merge line, and one that tests all of next/ with no base to diff with.
 */
const sizes = (run: Run) => LINE.has(run.event) && (run.scope === "readers" || validSha(run.base));

/**
 * Whether a run's end-to-end legs, which run the visual tests, may start (a test that needs a real resource runs only in main's full run): on a pull request
 * only when it asked with the `visual` label, never in the merge queue, and on a push to main. A
 * visual law needs a browser or Electron, a real resource, so it stays off the pull request and the
 * merge queue unless asked. check.yaml's fallback says the same (workflow-lint.ts, E10).
 */
const visual = (run: Run) => run.event === "push" || (run.event === "pull_request" && run.visual);

/**
 * The legs a run starts: sized on a merge line run, each kind to its own limit, else `full`, each
 * with no end-to-end leg where the visual tests may not start.
 */
export const size = (run: Run, selected: Selected, full: Legs, limit: Limits, table = rows): Legs => {
  const e2e = visual(run) ? full.e2e : 0;

  return sizes(run)
    ? {
        vitest: fewest(selected.vitest, full.vitest, limit.vitest, table),
        e2e: fewest(selected.e2e, e2e, limit.e2e, table),
      }
    : { vitest: full.vitest, e2e };
};

/** The matrix's legs, as check.yaml writes them: `e2e-1` to `e2e-N`, then "1" to "M". */
export const shards = (legs: Legs): string[] => [
  ...Array.from({ length: legs.e2e }, (_, i) => `e2e-${i + 1}`),
  ...Array.from({ length: legs.vitest }, (_, i) => `${i + 1}`),
];

/**
 * A sized run's vitest files: what `--changed` picked, and every reader test, which it cannot
 * reach. Each once, in path order, so a reader `--changed` picked too runs once.
 */
export const withReaders = (changed: readonly string[], readerFiles: readonly string[]): string[] =>
  [...new Set([...changed, ...readerFiles])].toSorted();

/**
 * What the size step prints. On a sized run with a vitest leg, `files` is the vitest legs' one
 * list: each leg runs exactly it, and `Shards` keeps the leg's share of the split sized here. The
 * step passes it unquoted, one path per word, so a path with a space would split; then this
 * throws, the step prints nothing, and next runs its full matrix on every file. No other run
 * prints `files`, so its legs keep changes' filter. With no leg, no `shards` line: if GitHub ever
 * expanded the matrix before next's `if`, it would expand the fallback, never an empty matrix.
 * A sized run of all of next/ with an end-to-end leg prints `base`, so those legs run the
 * end-to-end files the size step sized them with, `--changed` from the same commit; every other run
 * prints none, and its end-to-end legs run every file, as a sized run of the reader tests sized them.
 */
export const outputs = (run: Run, legs: Legs, selected: Selected, full = false): string[] => {
  const some = legs.vitest + legs.e2e > 0;
  const listed = sizes(run) && legs.vitest > 0;
  const narrowed = sizes(run) && validSha(run.base) && legs.e2e > 0 && !full;

  if (listed && selected.vitest.some((path) => /\s/.test(path))) {
    throw new Error("legs: a vitest file's path holds a space, so it cannot be one word of `files`");
  }

  return [
    ...(some ? [`shards=${JSON.stringify(shards(legs))}`] : []),
    ...(listed ? [`files=${selected.vitest.join(" ")}`] : []),
    ...(narrowed ? [`base=${run.base}`] : []),
    `vitest=${legs.vitest}`,
    `e2e=${legs.e2e}`,
    `next=${some}`,
  ];
};

/** The test files `vitest list` picks with `args`, as a run with them would, from the repo root. */
export const list = (root: string, args: readonly string[]): string[] => {
  const out = join(mkdtempSync(join(tmpdir(), "legs-")), "list.json");

  // CI=true, as on a runner: the config's local guard refuses a broad list without it.
  const done = spawnSync(
    "pnpm",
    ["exec", "vitest", "list", ...args, "--passWithNoTests", "--filesOnly", `--json=${out}`],
    { cwd: root, env: { ...process.env, CI: "true" }, stdio: ["ignore", "inherit", "inherit"] },
  );

  if (done.status !== 0) {
    throw new Error(`legs: vitest list ${args.join(" ")} exited ${done.status}`);
  }

  const files: unknown = JSON.parse(readFileSync(out, "utf8"));

  return (Array.isArray(files) ? files : [])
    .flatMap((entry: unknown) =>
      typeof entry === "object" && entry !== null && "file" in entry && typeof entry.file === "string"
        ? [relative(root, entry.file)]
        : [],
    )
    .toSorted();
};

// Under Vitest `import.meta.main` is false, so a test that imports this file never lists or writes.
if (import.meta.main) {
  // The step's variables, read through Effect's Config. An empty variable stays empty, as a read of
  // process.env gave it, so an empty FILTER still means the reader tests alone.
  const env = readEnv(
    Config.all({
      event: Config.String("EVENT").pipe(Config.withDefault(undefined)),
      filter: Config.String("FILTER").pipe(Config.withDefault(undefined)),
      base: Config.String("BASE").pipe(Config.withDefault(undefined)),
      visual: Config.String("VISUAL").pipe(Config.withDefault(undefined)),
      budget: Config.String("BUDGET").pipe(Config.withDefault(undefined)),
      ...stepFiles,
    }),
  );

  const root = fileURLToPath(new URL("../../", import.meta.url));
  const workflow = readFileSync(join(root, ".github/workflows/check.yaml"), "utf8");
  const full = { vitest: vitestLegs(workflow).length, e2e: e2eLegs(workflow).length };

  const run: Run = {
    event: env.event ?? "",
    // Only the exact reader filter narrows; a missing or unknown filter keeps full coverage.
    scope: env.filter === readers.join(" ") ? "readers" : "all",
    base: env.base ?? "",
    visual: env.visual === "true",
  };

  const limit = limits(nextMinutes(workflow), budgetOf(env.budget));
  const head = spawnSync("git", ["rev-parse", "--verify", "HEAD^{commit}"], { cwd: root, encoding: "utf8" });
  const paths = head.status === 0 ? readPaths(run.base, head.stdout.trim(), run.event) : null;
  // Unreadable history lists everything. A readable change always passes `--changed`, a lockfile, a
  // `package.json` or a `tsconfig*.json` among it: Vitest runs vitest.changed.ts, which narrows those
  // files to the tests they reach, and then decides the rerun triggers itself, selecting every file only
  // when one survives. Testing git's raw paths against the triggers here would select every file first.
  const force = paths === null;
  // `--changed` from the base on a run of all of next/; none on a run of the reader tests alone.
  const changed = validSha(run.base) && !force ? [`--changed=${run.base}`] : [];
  const sized = sizes(run);
  // The reader tests are listed whole, with no `--changed`: Vitest's own match of changes' paths.
  // The existing matrix keeps next and visual files separate; related.ts adds other projects.
  // `--project next` holds next/'s ordinary tests and Kalfa's, so no path argument narrows the list.
  const picked = sized && (run.scope === "all" || force) ? list(root, ["--project", "next", ...changed]) : [];
  const readerFiles = sized ? list(root, ["--project", "next", ...readers]) : [];

  const selected: Selected = sized
    ? {
        vitest: withReaders(picked, readerFiles),
        e2e: visual(run) ? list(root, ["--project", "next-visual", ...changed]) : [],
      }
    : { vitest: [], e2e: [] };

  const legs = size(run, selected, full, limit);
  const lines = outputs(run, legs, selected, force);
  const missed = selected.vitest.length - picked.length;

  const vitestNote =
    run.scope === "all"
      ? `${selected.vitest.length} vitest files (${seconds(selected.vitest, rows).toFixed(1)} s, ${missed} of them reader tests \`--changed\` missed)`
      : `${selected.vitest.length} reader test files (${seconds(selected.vitest, rows).toFixed(1)} s)`;

  const note = sized
    ? `legs: ${vitestNote} on ${legs.vitest} legs of at most ${limit.vitest} s, ${selected.e2e.length} end-to-end files (${seconds(selected.e2e, rows).toFixed(1)} s) on ${legs.e2e} legs`
    : `legs: the full matrix, on ${run.event || "an unknown event"} with all of next/${validSha(run.base) ? "" : " and no base commit"}`;

  // The same text and seed `rowsAt("full")` read, so the line names the table that sized this run.
  const { source } = tableFor("full", readCached(process.env), { measured, full: fullRows });

  // Where the rows came from, one line: the log and the summary say whether CI's own timings or the seed in git sized this run.
  const origin =
    source._tag === "cache"
      ? `legs: rows from the cached table, ${source.rows} rows`
      : source.reason === "no cache"
        ? "legs: rows from the seed (no cache)"
        : "legs: rows from the seed (the cached table is not a table)";

  console.log(note);
  console.log(origin);
  console.log(lines.join("\n"));
  const output = env.output;

  if (output !== undefined && output !== "") {
    appendFileSync(output, `${lines.join("\n")}\n`);
  }

  const summary = env.summary;

  if (summary !== undefined && summary !== "") {
    appendFileSync(summary, `${note}\n${origin}\n`);
  }
}
