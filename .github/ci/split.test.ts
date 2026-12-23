import { runsFor } from "@kalfa/quality/vitest";
import * as fc from "fast-check";
import { expect, it } from "vitest";

import { matrix, split } from "./split.ts";

// Covers split.ts, the plan job's split of turbo's test tasks over parallel test
// jobs (ticket 3552, laws S1 to S9 of .kalfa/quests/3552-PLAN.md; ticket 3663 weighs a task by count, not by a time;
// W1 reads the real repo, so it is split.turbo.test.ts). The input is turbo's `--dry=json` as the job reads it and the
// three settings. The oracle is a model written here: a task's reach by a plain walk, units as the connected pieces of
// the "reaches a script task" relation, and each task's weight: 0 for a cache hit the run honors, a full job (`perJob`)
// for a task turbo keeps no result of (ticket 4359), else 1. Plants are in the commit body.

const RUNS = runsFor({ fast: 150, full: 400 });
const OPTIONS = { seed: 3552, numRuns: RUNS };

/** One law: a property over `arbitrary`, every case run on the real module. */
const law = <A>(name: string, arbitrary: fc.Arbitrary<A>, check: (input: A) => void) =>
  it(name, () => {
    fc.assert(fc.property(arbitrary, check), OPTIONS);
  });

const NONE = "<NONEXISTENT>";

/**
 * One task as drawn: its id, whether its package has the script, its direct dependencies, the cache's word, and whether
 * turbo keeps its result at all.
 */
type Spec = {
  readonly id: string;
  readonly script: boolean;
  readonly deps: readonly string[];
  readonly hit: boolean;
  readonly kept: boolean;
};

type Settings = { readonly most: number; readonly perJob: number; readonly ignoreCache: boolean };

type Drawn = {
  readonly tasks: readonly Spec[];
  readonly settings: Settings;
};

const PACKAGES = [
  "@kalfa/git",
  "@kalfa/cli",
  "@kampus/fabrikalfa",
  "@tea-fabrika/ci",
  "plain",
  "@kalfa/effect-peers-4.2.0",
  "a.b",
  "x-1",
];
const NAMES = ["test", "transit", "low-end:cli", "low-end:git", "typecheck", "check"];

// (a) task graphs: 0 to 40 tasks of 1 to 8 packages, with or without a script, each depending only on earlier tasks
// (turbo refuses a cycle), so chains through script-less tasks, diamonds and script tasks that depend on script tasks
// all turn up, each a cache hit or a miss, and some a task turbo keeps no result of, which is always a miss.
const cached = fc.oneof(
  { weight: 3, arbitrary: fc.constant({ hit: false, kept: true }) },
  { weight: 3, arbitrary: fc.constant({ hit: true, kept: true }) },
  { weight: 1, arbitrary: fc.constant({ hit: false, kept: false }) },
);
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
            cache: cached,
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
          ...row.cache,
          deps: row.deps.map((dep) => `${ids[dep]?.[0]}#${ids[dep]?.[1]}`),
        })),
      ),
  );

// (c) settings: `most` 1 to 12, `perJob` 1 to 20, `ignoreCache` both ways.
const settings: fc.Arbitrary<Settings> = fc.record({
  most: fc.integer({ min: 1, max: 12 }),
  perJob: fc.integer({ min: 1, max: 20 }),
  ignoreCache: fc.boolean(),
});

// (g) flat graphs: independent script tasks, some cache hits that weigh nothing, so a split can open more jobs than it
// has tasks that weigh anything.
const flat: fc.Arbitrary<Spec[]> = fc
  .array(cached, { maxLength: 12 })
  .map((rows) =>
    rows.map((row, at) => ({ ...row, id: `flat-${at}#test`, script: true, deps: [] })),
  );

const drawn: fc.Arbitrary<Drawn> = fc.record({
  tasks: fc.oneof(specs, flat),
  settings,
});

// (h) lopsided graphs: 1 to 3 heavy units (a missed task and 1 to 3 missed tasks that depend on it) beside 2 to 6
// weightless ones (cache hits the run honors), with jobs to spare. Weights by count rarely draw a unit of weight 2 or
// more beside two weightless ones, so (a) and (g) alone let units of no weight pile into one job unseen.
const lopsided: fc.Arbitrary<Drawn> = fc
  .record({
    heavy: fc.array(fc.integer({ min: 1, max: 3 }), { minLength: 1, maxLength: 3 }),
    free: fc.integer({ min: 2, max: 6 }),
    most: fc.integer({ min: 4, max: 12 }),
    perJob: fc.integer({ min: 1, max: 2 }),
  })
  .map(({ heavy, free, most, perJob }) => ({
    tasks: [
      ...heavy.flatMap((dependents, unit) => [
        { id: `heavy-${unit}#test`, script: true, hit: false, kept: true, deps: [] },
        ...Array.from({ length: dependents }, (_, at) => ({
          id: `heavy-${unit}-${at}#test`,
          script: true,
          hit: false,
          kept: true,
          deps: [`heavy-${unit}#test`],
        })),
      ]),
      ...Array.from({ length: free }, (_, at) => ({
        id: `free-${at}#test`,
        script: true,
        hit: true,
        kept: true,
        deps: [],
      })),
    ],
    settings: { most, perJob, ignoreCache: false },
  }));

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
    resolvedTaskDefinition: { cache: task.kept, outputs: [], persistent: false },
  })),
});

/** What the oracle says a split must hold. */
type Model = {
  readonly scripts: readonly string[];
  readonly units: readonly (readonly string[])[];
  readonly weights: ReadonlyMap<string, number>;
  readonly total: number;
  readonly longest: number;
  readonly count: number;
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

  const weights = new Map(
    scripts.map((id) => {
      const task = byId.get(id);

      if (task?.hit === true && !settings.ignoreCache) {
        return [id, 0];
      }

      return [id, task?.kept === false ? settings.perJob : 1];
    }),
  );

  const unitWeights = units.map((unit) =>
    unit.reduce((sum, id) => sum + (weights.get(id) ?? 0), 0),
  );
  const total = unitWeights.reduce((sum, weight) => sum + weight, 0);
  const count =
    units.length === 0
      ? 1
      : Math.min(
          Math.max(Math.ceil(total / settings.perJob), 1),
          Math.min(settings.most, units.length),
        );

  return {
    scripts,
    units,
    weights,
    total,
    longest: Math.max(0, ...unitWeights),
    count,
  };
};

/** The jobs of a successful split; a refusal fails the law. */
const jobsOf = (result: ReturnType<typeof split>) => {
  expect(result._tag, result._tag === "refused" ? result.error : "").toBe("split");

  return result._tag === "split" ? result : { _tag: "split" as const, jobs: [] };
};

const run = ({ tasks, settings: setting }: Drawn) => split(dryOf(tasks), setting);

law("S1: every task with a script is in exactly one job, and no other id is", drawn, (input) => {
  // Plant: drop the units that weigh nothing; or put a unit in every job its tie matches.
  const { jobs } = jobsOf(run(input));
  const ran = jobs.flatMap((job) => [...job.tasks]);

  expect(ran.toSorted()).toEqual(model(input.tasks, input.settings).scripts.toSorted());
});

law("S2: a task and every script task it reaches are in the same job", drawn, (input) => {
  // Plant: build units from direct dependencies only, or skip merging units that share a task.
  // A count weight often gives one job, where every grouping holds; the same graph with the most jobs it can open
  // shows the grouping too.
  const widest = { ...input.settings, most: 12, perJob: 1, ignoreCache: true };
  const { units } = model(input.tasks, input.settings);

  for (const setting of [input.settings, widest]) {
    const { jobs } = jobsOf(run({ ...input, settings: setting }));
    const jobOf = new Map(jobs.flatMap((job) => job.tasks.map((id) => [id, job.job] as const)));

    for (const unit of units) {
      expect(new Set(unit.map((id) => jobOf.get(id))).size, unit.join(" ")).toBe(1);
    }
  }
});

law(
  "S3: one job or more, at most min(most, units), and only a split with no units has an empty job",
  fc.oneof(drawn, lopsided),
  (input) => {
    // Plant: return no jobs for no tasks; or always open `most` jobs; or break a tie by job number alone, so units of
    // no weight pile into one job and leave others empty (drawn by (h)).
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
  "S4: the busiest job's weight is at most total weight / jobs plus the heaviest unit",
  drawn,
  (input) => {
    // Plant: put each unit in job `i % n` in id order; or fill job 1 first.
    const { jobs } = jobsOf(run(input));
    const { total, longest } = model(input.tasks, input.settings);
    const busiest = Math.max(...jobs.map((job) => job.weight));

    expect(busiest).toBeLessThanOrEqual(total / jobs.length + longest);
    expect(jobs.reduce((sum, job) => sum + job.weight, 0)).toBe(total);
  },
);

law(
  "S5: the job count is clamp(ceil(total weight / perJob), 1, min(most, units)); every task cached with the cache honored gives 1",
  fc.tuple(drawn, fc.boolean()),
  ([input, allHit]) => {
    // Plant: always use `most`; or count units instead of weight; or weigh a HIT task as 1.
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

// (e) broken inputs: a dry run that does not decode. A task that reads, with one field broken at a time, so each field is
// refused for itself.
const sound = {
  taskId: "a#test",
  command: "x",
  dependencies: [],
  cache: { status: "MISS" },
  resolvedTaskDefinition: { cache: true },
};

/** The sound task with no such key at all, as turbo's JSON would lack it: a key set to `undefined` is still a key. */
const without = (key: string) =>
  Object.fromEntries(Object.entries(sound).filter(([name]) => name !== key));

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
  { tasks: [{ ...sound, taskId: 3 }] },
  ...Object.keys(sound).map((key) => ({ tasks: [without(key)] })),
  { tasks: [{ ...sound, dependencies: "a#b" }] },
  { tasks: [{ ...sound, cache: { status: "WARM" } }] },
  { tasks: [{ ...sound, resolvedTaskDefinition: { cache: "no" } }] },
);

law(
  "S7: a dry run that does not decode refuses",
  fc.tuple(brokenDry, settings),
  ([dry, setting]) => {
    // Plant: read a broken dry run as zero tasks, so every test is silently skipped.
    expect(split(dry, setting)._tag).toBe("refused");
    expect(split({ tasks: [sound] }, setting)._tag, "the task they are bent from").toBe("split");
  },
);

law(
  "S8: each job's weight is the number of its tasks that miss the cache, or of all its tasks when the cache is ignored, and a task turbo keeps no result of counts as a full job",
  drawn,
  (input) => {
    // Plant: weigh an honored hit as 1; or a task turbo keeps no result of as 1; or weigh a task by its dependency count.
    const result = jobsOf(run(input));
    const { weights } = model(input.tasks, input.settings);

    for (const job of result.jobs) {
      expect(job.weight).toBe(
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
      include: first.jobs.map((job) => ({ job: job.job, tasks: job.tasks.join(" ") })),
    });
  },
);

law(
  "S10: with jobs to spare, a task turbo keeps no result of shares its job with no other task that has to run",
  fc.record({
    tasks: flat.filter((tasks) => tasks.some((task) => !task.kept)),
    perJob: fc.integer({ min: 1, max: 20 }),
    ignoreCache: fc.constant(false),
  }),
  ({ tasks, perJob, ignoreCache }) => {
    // Plant: weigh such a task 1, as the split did when one job held @kalfa/os's plain tests (21 minutes) and its
    // integration tests (7), and ran out of its 30 minutes with every test green (ticket 4359).
    const { jobs } = jobsOf(run({ tasks, settings: { most: 1000, perJob, ignoreCache } }));
    const byId = new Map(tasks.map((task) => [task.id, task]));

    for (const job of jobs) {
      const running = job.tasks.filter((id) => byId.get(id)?.hit === false);

      if (running.some((id) => byId.get(id)?.kept === false)) {
        expect(running, `job ${job.job}`).toHaveLength(1);
      }
    }
  },
);
