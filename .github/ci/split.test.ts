import { runsFor } from "@kampus/vitest";
import * as fc from "fast-check";
import { expect, it } from "vitest";

import { matrix, split } from "./split.ts";

// Today's CI, serving both versions. Covers split.ts, the plan job's split of turbo's test tasks over parallel test
// jobs (ticket 3552, laws S1 to S9 of .kalfa/quests/3552-PLAN.md; W1 and W2 read the real repo, so they are
// split.repo.test.ts). The input is turbo's `--dry=json` as the job reads it, a times file and the three settings. The
// oracle is a model written here: a task's reach by a plain walk, units as the connected pieces of the "reaches a script
// task" relation, and each task's weight from the times, the median or 60. Every time is a whole number of seconds, so
// every sum is exact. Plants are in the commit body.

const RUNS = runsFor({ fast: 150, full: 400 });
const OPTIONS = { seed: 3552, numRuns: RUNS };

/** One law: a property over `arbitrary`, every case run on the real module. */
const law = <A>(name: string, arbitrary: fc.Arbitrary<A>, check: (input: A) => void) =>
  it(name, () => {
    fc.assert(fc.property(arbitrary, check), OPTIONS);
  });

const NONE = "<NONEXISTENT>";
const GUESS = 60;

/** One task as drawn: its id, whether its package has the script, its direct dependencies, the cache's word, its time. */
type Spec = {
  readonly id: string;
  readonly script: boolean;
  readonly deps: readonly string[];
  readonly hit: boolean;
  readonly seconds: number | undefined;
};

type Settings = { readonly most: number; readonly aim: number; readonly ignoreCache: boolean };

type Drawn = {
  readonly tasks: readonly Spec[];
  readonly extra: Readonly<Record<string, number>>;
  readonly settings: Settings;
};

const PACKAGES = [
  "@kalfa/git",
  "@kalfa/cli",
  "@kampus/libfabrika",
  "@tea-fabrika/ci",
  "plain",
  "@kalfa/effect-peers-4.2.0",
  "a.b",
  "x-1",
];
const NAMES = ["test", "transit", "low-end:cli", "low-end:git", "typecheck", "check"];

// (a) task graphs: 0 to 40 tasks of 1 to 8 packages, with or without a script, each depending only on earlier tasks
// (turbo refuses a cycle), so chains through script-less tasks, diamonds and script tasks that depend on script tasks
// all turn up. (b) times: a whole number of seconds for each task or none, and some ids the graph no longer holds.
const specs: fc.Arbitrary<Spec[]> = fc
  .uniqueArray(fc.tuple(fc.constantFrom(...PACKAGES), fc.constantFrom(...NAMES)), {
    maxLength: 40,
    selector: ([pkg, name]) => `${pkg}#${name}`,
  })
  .chain((ids) =>
    fc
      .tuple(
        ...ids.map((_, at) =>
          fc.record({
            script: fc.boolean(),
            hit: fc.boolean(),
            seconds: fc.option(
              fc.oneof(fc.integer({ min: 0, max: 400 }), fc.integer({ min: 0, max: 100_000 })),
              {
                nil: undefined,
              },
            ),
            deps: fc.uniqueArray(fc.integer({ min: 0, max: Math.max(0, at - 1) }), {
              maxLength: at === 0 ? 0 : 4,
            }),
          }),
        ),
      )
      .map((rows) =>
        rows.map((row, at) => ({
          id: `${ids[at]?.[0]}#${ids[at]?.[1]}`,
          script: row.script,
          hit: row.hit,
          seconds: row.seconds,
          deps: row.deps.map((dep) => `${ids[dep]?.[0]}#${ids[dep]?.[1]}`),
        })),
      ),
  );

// (c) settings: `most` 1 to 12, `aim` 1 to 1000, `ignoreCache` both ways.
const settings: fc.Arbitrary<Settings> = fc.record({
  most: fc.integer({ min: 1, max: 12 }),
  aim: fc.integer({ min: 1, max: 1000 }),
  ignoreCache: fc.boolean(),
});

// (g) flat graphs: independent script tasks, some cache hits that weigh nothing next to heavy ones, so a split can open
// more jobs than it has tasks that weigh anything.
const flat: fc.Arbitrary<Spec[]> = fc
  .array(
    fc.record({
      hit: fc.boolean(),
      seconds: fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: undefined }),
    }),
    { maxLength: 12 },
  )
  .map((rows) =>
    rows.map((row, at) => ({ ...row, id: `flat-${at}#test`, script: true, deps: [] })),
  );

const drawn: fc.Arbitrary<Drawn> = fc.record({
  tasks: fc.oneof(specs, flat),
  extra: fc.dictionary(
    fc.constantFrom("gone#test", "old-pkg#test", "@kalfa/removed#low-end:x"),
    fc.integer({ min: 0, max: 100_000 }),
  ),
  settings,
});

/** Turbo's dry run, as the job reads it: more fields than the split uses. */
const dryOf = (tasks: readonly Spec[]) => ({
  id: "dry",
  tasks: tasks.map((task) => ({
    taskId: task.id,
    task: task.id.slice(task.id.indexOf("#") + 1),
    hash: "0123456789abcdef",
    command: task.script ? "vitest run" : NONE,
    dependencies: task.deps,
    cache: { local: false, remote: false, status: task.hit ? "HIT" : "MISS", timeSaved: 0 },
  })),
});

/** The times file the previous main run would have saved. */
const timesOf = (tasks: readonly Spec[], extra: Readonly<Record<string, number>>) => ({
  version: 1,
  seconds: {
    ...extra,
    ...Object.fromEntries(
      tasks.flatMap((task) => (task.seconds === undefined ? [] : [[task.id, task.seconds]])),
    ),
  },
});

/** What the oracle says a split must hold. */
type Model = {
  readonly scripts: readonly string[];
  readonly units: readonly (readonly string[])[];
  readonly weights: ReadonlyMap<string, number>;
  readonly total: number;
  readonly longest: number;
  readonly count: number;
  readonly guessed: readonly string[];
};

const model = (tasks: readonly Spec[], settings: Settings): Model => {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const scripts = tasks.filter((task) => task.script).map((task) => task.id);

  /** The script tasks a task reaches through any dependencies, itself left out. */
  const reach = (id: string): Set<string> => {
    const seen = new Set<string>();
    const walk = (at: string) => {
      for (const dep of byId.get(at)?.deps ?? []) {
        if (!seen.has(dep)) {
          seen.add(dep);
          walk(dep);
        }
      }
    };
    walk(id);

    return new Set([...seen].filter((dep) => byId.get(dep)?.script === true));
  };

  // Units: the connected pieces of "reaches a script task".
  const parent = new Map(scripts.map((id) => [id, id]));
  const find = (id: string): string => {
    const up = parent.get(id) ?? id;

    return up === id ? id : find(up);
  };
  for (const id of scripts) {
    for (const dep of reach(id)) {
      parent.set(find(id), find(dep));
    }
  }
  const pieces = new Map<string, string[]>();
  for (const id of scripts) {
    pieces.set(find(id), [...(pieces.get(find(id)) ?? []), id]);
  }
  const units = [...pieces.values()];

  const known = scripts.flatMap((id) =>
    byId.get(id)?.seconds === undefined ? [] : [byId.get(id)?.seconds ?? 0],
  );
  const sorted = known.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  const median =
    sorted.length === 0
      ? GUESS
      : sorted.length % 2 === 1
        ? (sorted[middle] ?? GUESS)
        : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;

  const weights = new Map<string, number>();
  const guessed: string[] = [];
  for (const id of scripts) {
    const task = byId.get(id);
    const free = task?.hit === true && !settings.ignoreCache;
    weights.set(id, free ? 0 : (task?.seconds ?? median));
    if (!free && task?.seconds === undefined) {
      guessed.push(id);
    }
  }

  const unitSeconds = units.map((unit) =>
    unit.reduce((sum, id) => sum + (weights.get(id) ?? 0), 0),
  );
  const total = unitSeconds.reduce((sum, seconds) => sum + seconds, 0);
  const count =
    units.length === 0
      ? 1
      : Math.min(
          Math.max(Math.ceil(total / settings.aim), 1),
          Math.min(settings.most, units.length),
        );

  return {
    scripts,
    units,
    weights,
    total,
    longest: Math.max(0, ...unitSeconds),
    count,
    guessed: guessed.toSorted(),
  };
};

/** The jobs of a successful split; a refusal fails the law. */
const jobsOf = (result: ReturnType<typeof split>) => {
  expect(result._tag, result._tag === "refused" ? result.error : "").toBe("split");

  return result._tag === "split"
    ? result
    : { _tag: "split" as const, jobs: [], guessed: [], notes: [] };
};

const run = ({ tasks, extra, settings: setting }: Drawn) =>
  split(dryOf(tasks), timesOf(tasks, extra), setting);

law("S1: every task with a script is in exactly one job, and no other id is", drawn, (input) => {
  // Plant: drop the units whose time is unknown; or put a unit in every job its tie matches.
  const { jobs } = jobsOf(run(input));
  const ran = jobs.flatMap((job) => [...job.tasks]);

  expect(ran.toSorted()).toEqual(model(input.tasks, input.settings).scripts.toSorted());
});

law("S2: a task and every script task it reaches are in the same job", drawn, (input) => {
  // Plant: build units from direct dependencies only, or skip merging units that share a task.
  const { jobs } = jobsOf(run(input));
  const jobOf = new Map(jobs.flatMap((job) => job.tasks.map((id) => [id, job.job] as const)));
  const { units } = model(input.tasks, input.settings);

  for (const unit of units) {
    expect(new Set(unit.map((id) => jobOf.get(id))).size, unit.join(" ")).toBe(1);
  }
});

law(
  "S3: one job or more, at most min(most, units), and only a split with no units has an empty job",
  drawn,
  (input) => {
    // Plant: return no jobs for no tasks; or always open `most` jobs; or break a tie by job number alone, so zero-second
    // units pile into one job and leave others empty.
    const { jobs } = jobsOf(run(input));
    const { units, count } = model(input.tasks, input.settings);

    expect(jobs.length).toBeGreaterThanOrEqual(1);
    expect(jobs.length).toBeLessThanOrEqual(
      Math.max(1, Math.min(input.settings.most, units.length)),
    );
    expect(jobs.map((job) => job.job)).toEqual(jobs.map((_, at) => at + 1));
    expect(jobs.length).toBe(count);

    if (units.length > 0) {
      for (const job of jobs) {
        expect(job.tasks.length, `job ${job.job} is empty`).toBeGreaterThan(0);
      }
    } else {
      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.tasks).toEqual([]);
    }
  },
);

law(
  "S4: the slowest job's seconds are at most total / jobs plus the longest unit",
  drawn,
  (input) => {
    // Plant: put each unit in job `i % n` in id order; or fill job 1 first.
    const { jobs } = jobsOf(run(input));
    const { total, longest } = model(input.tasks, input.settings);
    const slowest = Math.max(...jobs.map((job) => job.seconds));

    expect(slowest).toBeLessThanOrEqual(total / jobs.length + longest);
    expect(jobs.reduce((sum, job) => sum + job.seconds, 0)).toBe(total);
  },
);

law(
  "S5: the job count is clamp(ceil(total / aim), 1, min(most, units)); every task cached with the cache honored gives 1",
  fc.tuple(drawn, fc.boolean()),
  ([input, allHit]) => {
    // Plant: always use `most`; or count a HIT task at its full time.
    const tasks = allHit ? input.tasks.map((task) => ({ ...task, hit: true })) : input.tasks;
    const settingsOf = allHit ? { ...input.settings, ignoreCache: false } : input.settings;
    const { jobs } = jobsOf(run({ ...input, tasks, settings: settingsOf }));
    const { count } = model(tasks, settingsOf);

    expect(jobs).toHaveLength(count);

    if (allHit) {
      expect(jobs).toHaveLength(1);
    }
  },
);

// (d) hostile ids: a graph whose one id is bent into something the shell or the log could misread.
const HOSTILE = [" ", "'", '"', "$(", "`", "\n", "\r", ";", "|", "&", "A", "\u{1F600}", "#"];
const ID = /^[@a-z0-9][a-z0-9._/@-]*#[a-z0-9][a-z0-9:._-]*$/;

const hostile: fc.Arbitrary<{ input: Drawn; id: string }> = fc
  .tuple(
    drawn.filter((input) => input.tasks.length > 0),
    fc.nat(),
    fc.constantFrom(...HOSTILE),
    fc.nat(),
    fc.boolean(),
  )
  .map(([input, pick, bad, at, drop]) => {
    const target = input.tasks[pick % input.tasks.length]?.id ?? "";
    const cut = at % (target.length + 1);
    const id = drop ? target.replace("#", "") : `${target.slice(0, cut)}${bad}${target.slice(cut)}`;
    const tasks = input.tasks.map((task) => ({
      ...task,
      id: task.id === target ? id : task.id,
      deps: task.deps.map((dep) => (dep === target ? id : dep)),
    }));

    return { input: { ...input, tasks }, id };
  })
  .filter(({ id }) => !ID.test(id));

law(
  "S6: an id outside the id pattern refuses the split, and the error shows it JSON-quoted",
  hostile,
  ({ input, id }) => {
    // Plant: drop the id check, so `a#b; rm -rf .` reaches the matrix.
    const result = run(input);

    expect(result._tag).toBe("refused");

    if (result._tag === "refused") {
      expect(result.error).toContain(JSON.stringify(id));
      expect(result.error).not.toMatch(/[\n\r]/);
    }
  },
);

// (e) broken inputs: a dry run that does not decode, and a times file that does not.
const brokenDry: fc.Arbitrary<unknown> = fc.constantFrom(
  undefined,
  null,
  "text",
  7,
  [],
  {},
  { tasks: "x" },
  { tasks: {} },
  { tasks: [{}] },
  { tasks: [{ taskId: 3, command: "x", dependencies: [], cache: { status: "MISS" } }] },
  { tasks: [{ taskId: "a#test", command: "x", dependencies: "a#b", cache: { status: "MISS" } }] },
  { tasks: [{ taskId: "a#test", command: "x", dependencies: [], cache: { status: "WARM" } }] },
  { tasks: [{ taskId: "a#test", dependencies: [], cache: { status: "HIT" } }] },
);

// A broken times file names the graph's own first task beside its fault, so reading it half would change the jobs.
const brokenTimes: fc.Arbitrary<(id: string) => unknown> = fc.constantFrom(
  () => "not a times file",
  () => 7,
  () => [],
  (id: string) => ({ seconds: { [id]: 9000 } }),
  (id: string) => ({ version: 2, seconds: { [id]: 9000 } }),
  () => ({ version: 1 }),
  (id: string) => ({ version: 1, seconds: [id] }),
  (id: string) => ({ version: 1, seconds: { [id]: 9000, "other#test": -1 } }),
  (id: string) => ({ version: 1, seconds: { [id]: 9000, "other#test": "12" } }),
  (id: string) => ({ version: 1, seconds: { [id]: 9000, "other#test": null } }),
  (id: string) => ({ version: 1, seconds: { [id]: 9000, "other#test": Number.NaN } }),
);

law(
  "S7: a dry run that does not decode refuses",
  fc.tuple(brokenDry, settings),
  ([dry, setting]) => {
    // Plant: read a broken dry run as zero tasks, so every test is silently skipped.
    expect(split(dry, undefined, setting)._tag).toBe("refused");
  },
);

law(
  "S7: a times file that does not decode gives the jobs of no times file, and a note",
  fc.tuple(drawn, brokenTimes),
  ([input, times]) => {
    // Plant: throw on a broken times file; or read it as the weights it half holds.
    const dry = dryOf(input.tasks);
    const none = jobsOf(split(dry, undefined, input.settings));
    const bent = jobsOf(split(dry, times(input.tasks[0]?.id ?? "a#test"), input.settings));

    expect(bent.jobs).toEqual(none.jobs);
    expect(bent.guessed).toEqual(none.guessed);
    expect(none.notes).toEqual([]);
    expect(bent.notes.length).toBeGreaterThan(0);
  },
);

law(
  "S8: a task with no time weighs the median of the known times in this dry run, else 60, and is listed as guessed",
  drawn,
  (input) => {
    // Plant: weigh unknown tasks 0, so they all pile into one job.
    const result = jobsOf(run(input));
    const { weights, guessed } = model(input.tasks, input.settings);

    expect(result.guessed).toEqual(guessed);

    for (const job of result.jobs) {
      expect(job.seconds).toBe(
        job.tasks.reduce((sum, id) => sum + (weights.get(id) ?? Number.NaN), 0),
      );
    }
  },
);

law(
  "S9: the same inputs give the same matrix text whatever order turbo listed them, and each job's ids are sorted",
  fc.tuple(drawn, fc.nat()),
  ([input, turn]) => {
    // Plant: iterate a Set built in random order; or break ties with Math.random.
    const first = jobsOf(run(input));
    const reversed = { ...input, tasks: input.tasks.toReversed() };
    const rotated = {
      ...input,
      tasks: [
        ...input.tasks.slice(turn % (input.tasks.length || 1)),
        ...input.tasks.slice(0, turn % (input.tasks.length || 1)),
      ],
    };

    for (const other of [run(input), run(reversed), run(rotated)]) {
      expect(matrix(jobsOf(other).jobs)).toBe(matrix(first.jobs));
    }

    for (const job of first.jobs) {
      expect(job.tasks).toEqual(job.tasks.toSorted());
    }

    const text: unknown = JSON.parse(matrix(first.jobs));
    expect(text).toEqual({
      include: first.jobs.map((job) => ({
        job: job.job,
        tasks: job.tasks.join(" "),
        seconds: Math.round(job.seconds),
      })),
    });
  },
);
