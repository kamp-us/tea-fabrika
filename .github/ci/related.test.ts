import { globSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { it, beforeAll } from "@effect/vitest";
import { Effect, Record as Rec, Schema } from "effect";
import * as fc from "fast-check";
import { describe, expect } from "vitest";
import { createVitest, type Vitest, type TestSpecification } from "vitest/node";
import { parse } from "yaml";
import { measured } from "../../vitest.shards.ts";
import { vitestLegs } from "./workflow-lint.ts";

/** A promise the test waits on rejected: the test's own failure, with the rejection as its cause. */
class TestFailure extends Schema.TaggedError<TestFailure, { readonly brand: unique symbol }>()("TestFailure", {
  cause: Schema.Unknown,
}) {}

/** Waits on a promise inside the test's Effect, as `Effect.tryPromise` in its object form. */
const promised = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => TestFailure.make({ cause }) });

// Today's CI for both versions. Vitest's public node API, read in
// dist/chunks/plugin.d.C8mmycim.d.ts and cli-api.De07GUeT.js: `related` takes absolute
// paths; getRelevantTestSpecifications runs its own affected resolver without executing tests.
// Keep the real config and every test in the walk, including tests outside the skills folders.
// T375 plants caught: restoring skill force triggers selects every test; deleting box.test.ts's
// box.sh declaration omits that test. The latter first survived mixed subsets; singletons catch it.
// Since the reads are derived (oxlint-plugins/script-reads.mjs), the same plant is dropping the
// vitest.config.ts plugin that hands them to Vitest: every script alone then selects no test.
const root = join(import.meta.dirname, "../..");

// A skill's scripts/ is a workspace package (monorepo M7): its node_modules (installed packages, about 98,000 files) and
// `.turbo` (turbo's task output) hold no script of this repo, and its own manifest, turbo config, tsconfig, Vitest config
// and whole-repo list are no scripts, as oxlint-plugins/script-reads.mjs walks it.
const NOT_SCRIPT =
  /(?:^|\/)(?:node_modules|\.turbo)\/|\/scripts\/(?:package\.json|turbo\.json|tsconfig\.json|vitest\.config\.ts|repo-wide\.ts)$/;

const files = readdirSync(join(root, ".agents/skills"), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(root, join(entry.parentPath, entry.name)))
  .filter((path) => !NOT_SCRIPT.test(path));

// A `fixtures/` folder under a skill's scripts holds data, not scripts. vitest.config.ts leaves it
// out of the tests (`EXCLUDE`) and makes any change to it select every test (`**/fixtures/**` in
// `forceRerunTriggers`), so its files are never held to "exactly their declaring tests". The
// fixture law below holds them to that rule instead.
const FIXTURE = /\/scripts\/(?:.+\/)?fixtures\//;

const fixtures = files.filter((path) => FIXTURE.test(path));

// Any depth under `scripts/`, as vitest.config.ts includes tests there (the flow runner's `flow/`).
const tree = new Map(
  files
    .filter((path) => /\/scripts\/.+$/.test(path) && !FIXTURE.test(path))
    .map((path) => [path, readFileSync(join(root, path), "utf8")]),
);

const scripts = [...tree.keys()].filter((path) => !path.endsWith(".test.ts"));

const tests = [...tree.keys()].filter((path) => path.endsWith(".test.ts"));

// Independent expected readers: follow source names, not the derivation under test.
// This intentionally shares its over-match of names in comments and fixture strings. A name may
// hold a dot, as `catchup.test-support.ts` does.
const readers = new Map(
  tests.map((test) => {
    const reached = new Set<string>();
    const queue = [test];

    for (const path of queue) {
      const names = new Set((tree.get(path) ?? "").match(/[\w.-]+\.(?:sh|py|mjs|ts|json)\b/g));

      for (const script of scripts) {
        if (names.has(basename(script)) && !reached.has(script)) {
          reached.add(script);
          queue.push(script);
        }
      }
    }

    return [test, reached] as const;
  }),
);

// Unreferenced scripts have no reader, as the plan's final limits section says.
const readScripts = scripts.filter((script) => [...readers.values()].some((paths) => paths.has(script)));

const markdown = files.filter((path) => path.endsWith(".md") && !path.includes("/scripts/"));

const options = { seed: 119120, numRuns: 20 };

let vitest: Vitest;

/** A vitest made for the laws, closed when the file's scope closes, after its last test. */
const made = (options: Parameters<typeof createVitest>[1]) =>
  Effect.acquireRelease(
    promised(() => createVitest("test", options)),
    (context) => promised(() => context.close()).pipe(Effect.orDie),
  );

const affected = async (paths: string[]) => {
  vitest.config.related = paths.map((path) => join(root, path));

  return (await vitest.getRelevantTestSpecifications()).map((spec) => relative(root, spec.moduleId)).sort();
};

beforeAll(() =>
  Effect.gen(function* () {
    vitest = yield* made({ root, watch: false, maxWorkers: 1 });
    // The first call builds the module graph cold, 9 s here and 30 s in CI, and the first law to call it paid that: the subset law, over half of the 60 s
    // limit. The setup pays it, under the hook's own limit, so no law carries it.
    yield* promised(() => affected(readScripts.slice(0, 1)));
  }),
);

const declaring = (changed: ReadonlyArray<string>) =>
  tests.filter((test) => changed.some((path) => readers.get(test)!.has(path))).sort();

it("real script subsets select exactly their declaring tests, never an empty set", () =>
  fc.assert(
    fc.asyncProperty(fc.subarray(readScripts, { minLength: 1, maxLength: 12 }), async (paths) => {
      const expected = declaring(paths);
      expect(expected.length).toBeGreaterThan(0);
      expect(await affected(paths)).toEqual(expected);
    }),
    options,
  ));

// scenario: every real script alone, each in its own test, so another declared script in a subset
// cannot hide a missing import. The subset property once re-checked only its sampled members
// alone, inside its own run: about 150 graph walks in one test, 12.7 s in the mutation
// container's plain run and over the mutation run's 10 s limit (CI runs 42988915529 and
// 42989306764). This walks every script, not a sample, at one walk per test.
it.live.each(readScripts)("the real script %s alone selects exactly its declaring tests, never none", (path) =>
  Effect.gen(function* () {
    const expected = declaring([path]);
    expect(expected.length).toBeGreaterThan(0);
    expect(yield* promised(() => affected([path]))).toEqual(expected);
  }),
);

// scenario: the rule that takes fixtures out of the script laws. A fixture alone selects what a
// lockfile change selects, every test, so a change to a fixture never runs too few.
it.live.each(fixtures)("scenario: the fixture %s alone selects every test, as a lockfile change does", (path) =>
  Effect.gen(function* () {
    const every = yield* promised(() => affected(["pnpm-lock.yaml"]));
    expect(every.length).toBeGreaterThan(tests.length);
    expect(yield* promised(() => affected([path]))).toEqual(every);
  }),
);

// Each tooling package's whole-repo list (monorepo M7), found by this test's own glob, never by reading the config.
// vitest.projects.ts imports each one by a path it builds, which Vitest's import graph cannot follow.
const REPO_WIDE_LISTS = globSync(
  ["*/repo-wide.ts", ".github/*/repo-wide.ts", ".agents/skills/*/scripts/repo-wide.ts"],
  { cwd: root },
).toSorted();

// The law on the project lists, which reads every list through the root config.
const PROJECTS_LAW = "scripts/vitest-projects.test.ts";

// scenario: every real whole-repo list alone, each in its own test, so one list's read cannot hide another's miss.
// Plant: leave one package's list out of the root config's reads.
it.live.each(REPO_WIDE_LISTS)("scenario: a change to %s alone selects the project-list law", (path) =>
  Effect.gen(function* () {
    expect(REPO_WIDE_LISTS.length, "the tooling packages have whole-repo lists").toBeGreaterThan(1);
    expect(yield* promised(() => affected([path]))).toContain(PROJECTS_LAW);
  }),
);

it("real skill Markdown subsets select no test", () =>
  fc.assert(
    fc.asyncProperty(fc.subarray(markdown, { minLength: 1, maxLength: 12 }), async (paths) => {
      expect(await affected(paths)).toEqual([]);
    }),
    options,
  ));

// Today's CI serves both versions. The baseline deliberately has no next/ CLI filter.
// The matrix also holds the legs `e2e-1` to `e2e-N`, which run no vitest step, so the law reads the
// numbered legs only, as the workflow lint does. Plant, run once on check.yaml and restored: drop
// leg "5" from the next matrix, so file indices 5 of 5 land on no leg (red, the sorted legs are not
// 1 to 5). The end-to-end step has a SHARD too, so the vitest step is found by its run command, which
// runs the `next` project (a test that needs a real resource runs only in main's full run) and takes its path from `$FILTER` (the plan for CI paths, slice 2):
// all of next/ unless only the reader tests need to run.
describe("next workflow coverage", () => {
  const workflow = readFileSync(join(root, ".github/workflows/check.yaml"), "utf8");
  const nextWorkflow = parse(workflow).jobs.next;
  const indices = vitestLegs(workflow);

  const expression: string = nextWorkflow.steps.find((step: { run?: string }) =>
    step.run?.startsWith("pnpm exec vitest run --project next $FILTER "),
  )?.env.SHARD;

  // The full matrix's count, the fallback in `/${{ needs.changes.outputs.vitest-legs || N }}`; a sized pull
  // request's own count is legs.ts's, whose split legs.test.ts covers.
  const denominator = Number(/\|\|\s*([1-9]\d*)\s*\}\}$/.exec(expression)?.[1]);
  const contexts: Vitest[] = [];
  let nextSpecs: TestSpecification[];
  // The next/ files a package's own project runs (its own vitest.config.ts, turbo's `test` task; monorepo M6): a
  // project whose root is its package's folder, not the repo's.
  let ownFiles: string[];
  const repoPath = (spec: TestSpecification) => relative(root, spec.moduleId).replaceAll("\\", "/");

  const partition = async (specs: TestSpecification[]) => {
    const kept: string[][] = [];

    for (const context of contexts.slice(1)) {
      const Sequencer = context.config.sequence.sequencer;
      kept.push((await new Sequencer(context).shard(specs)).map(repoPath));
    }

    return kept;
  };

  const complete = (kept: string[][], universe: string[]) => {
    expect(kept.flat().toSorted()).toEqual(universe.toSorted());
    expect(new Set(kept.flat()).size).toBe(kept.flat().length);
  };

  beforeAll(() =>
    Effect.gen(function* () {
      const baseline = yield* made({ root, watch: false, maxWorkers: 1 });
      contexts.push(baseline);

      const discovered = (yield* promised(() => baseline.globTestSpecifications())).filter((spec) =>
        repoPath(spec).startsWith("next/"),
      );

      nextSpecs = discovered.filter((spec) => spec.project.config.root === root);
      ownFiles = discovered.filter((spec) => spec.project.config.root !== root).map(repoPath);

      for (const index of indices) {
        contexts.push(yield* made({ root, watch: false, maxWorkers: 1, shard: `${index}/${denominator}` }));
      }
    }),
  );

  // Monorepo M6: each next/ package's own project covers its plain files, so the universe is every config-discovered
  // next file, and each is covered exactly once, by the root next shards (next, next-integration, next-visual) or by
  // its package's own project. Plant: put one package's folder back into the root next include (red: its files are
  // counted twice).
  it.live(
    "scenario: workflow shards and the packages' own projects partition every config-discovered next file exactly once",
    () =>
      Effect.gen(function* () {
        // Real config discovery and each configured sequencer run without executing a test.
        expect(Number.isInteger(denominator)).toBe(true);
        expect(indices.toSorted((a, b) => Number(a) - Number(b))).toEqual(
          Array.from({ length: denominator }, (_, i) => String(i + 1)),
        );
        const universe = [...nextSpecs.map(repoPath), ...ownFiles];
        expect(universe.length).toBeGreaterThan(0);
        expect(ownFiles.length).toBeGreaterThan(0);
        expect(new Set(universe).size).toBe(universe.length);
        const kept: string[][] = [];

        for (const context of contexts.slice(1)) {
          const specs = yield* promised(() => Promise.resolve(context.globTestSpecifications(["next/"])));
          const Sequencer = context.config.sequence.sequencer;
          kept.push((yield* promised(() => Promise.resolve(new Sequencer(context).shard(specs)))).map(repoPath));
        }

        complete([...kept, ownFiles], universe);
      }),
  );

  it("real configured shards preserve generated subsets, order and unmeasured files", () =>
    // External test specifications have no domain Schema. Reuse real discovery, at most 12 files.
    fc.assert(
      fc.asyncProperty(
        fc.subarray(nextSpecs, { maxLength: 10 }),
        fc.array(fc.nat(), { minLength: 12, maxLength: 12 }),
        fc.stringMatching(/^[a-z]{1,16}$/),
        async (subset, order, suffix) => {
          const project = nextSpecs[0]!.project;

          const unknown = ["a", "b"].map((letter) =>
            project.createSpecification(join(root, `next/apps/fabrika/src/unmeasured-${suffix}-${letter}.test.ts`)),
          );

          for (const spec of unknown) {
            expect(Rec.has(measured, repoPath(spec))).toBe(false);
          }

          const files = [...subset, ...unknown];

          const shuffled = files
            .map((spec, i) => ({ spec, rank: order[i]! }))
            .toSorted((a, b) => a.rank - b.rank)
            .map(({ spec }) => spec);

          const first = await partition(files);
          complete(first, files.map(repoPath));

          for (const permutation of [shuffled, files.toReversed()]) {
            const kept = await partition(permutation);
            complete(kept, files.map(repoPath));
            expect(kept.map((paths) => paths.toSorted())).toEqual(first.map((paths) => paths.toSorted()));
          }
        },
      ),
      options,
    ));

  // T1076 O1 and O2, on the real configured discovery: Vitest's own filter, over the real config, with
  // no test run. Both fallbacks of the workflow (the size step's and the next job's) are the filters
  // `$FILTER` hands Vitest when nothing narrows it, so they must reach exactly the `next` project,
  // Kalfa's ordinary laws beside next/'s, and the shards must still partition them once each.
  // Plants, each run once on check.yaml and restored: put `next/` back in either fallback (red, the
  // Kalfa laws are missing from the reached set); copy an ordinary Kalfa file into the integration
  // project's include (red, it joins `related`).
  const fallbackOf = (expression: unknown): string[] =>
    (/\|\|\s*'([^']*)'\s*\}\}\s*$/.exec(String(expression))?.[1] ?? "").split(" ").filter(Boolean);

  const fallbacks = (): Record<string, string[]> => {
    const parsed = parse(workflow);

    return {
      "the size step's": fallbackOf(
        parsed.jobs.changes.steps.find((step: { id?: string }) => step.id === "size")?.env.FILTER,
      ),
      "the next job's": fallbackOf(
        parsed.jobs.next.steps.find((step: { run?: string }) =>
          step.run?.startsWith("pnpm exec vitest run --project next $FILTER "),
        )?.env.FILTER,
      ),
    };
  };

  /** Kalfa's ordinary laws, as the package's folder holds them: its test files that are not integration laws. */
  const ordinaryKalfa = () =>
    readdirSync(join(root, "kalfa/config/src"), { recursive: true })
      .map(String)
      .filter((name) => name.endsWith(".test.ts") && !name.endsWith(".integration.test.ts"))
      .map((name) => `kalfa/config/src/${name}`)
      .toSorted();

  const named = (specs: TestSpecification[], project: string) =>
    specs
      .filter((spec) => spec.project.name === project)
      .map(repoPath)
      .toSorted();

  // Monorepo M3: a kalfa package runs its own plain laws (its `test` task, from its own vitest.config.ts, which the root
  // lists as a project of its own), so the next project holds none of them. Plant: make @kalfa/config's own config
  // include no file, so its plain laws run nowhere (red: they are in no project).
  it("scenario: each fallback filter reaches exactly the configured next project, Kalfa's ordinary laws run once in their package's own project and in no next, related or other project", async () => {
    const all = await contexts[0]!.globTestSpecifications();

    const configured = named(all, "next");

    const kalfa = ordinaryKalfa();

    expect(kalfa.length).toBeGreaterThan(0);
    // Each ordinary Kalfa law runs exactly once, and in its package's own project.
    expect(
      all
        .filter((spec) => kalfa.includes(repoPath(spec)))
        .map((spec) => `${spec.project.name} ${repoPath(spec)}`)
        .toSorted(),
    ).toEqual(kalfa.map((path) => `@kalfa/config ${path}`));
    expect(configured.filter((path) => kalfa.includes(path))).toEqual([]);

    for (const [which, filters] of Object.entries(fallbacks())) {
      expect(filters.length, `${which} fallback names its roots`).toBeGreaterThan(0);
      expect(named(await contexts[0]!.globTestSpecifications(filters), "next"), `${which} fallback`).toEqual(
        configured,
      );
    }

    // The two fallbacks are one filter, so a sized run and the unsized one never disagree.
    const [sizing, running] = Object.values(fallbacks());

    expect(sizing).toEqual(running);

    // `related` runs the integration and tooling projects: no ordinary Kalfa law is among them.
    const related = [...named(all, "next-integration"), ...named(all, "tooling")];

    expect(related.filter((path) => kalfa.includes(path))).toEqual([]);
  });

  it("scenario: the fallback's shards partition the configured next project once each, and Kalfa's ordinary laws are in no shard", async () => {
    const [filters] = Object.values(fallbacks());

    const universe = named(await contexts[0]!.globTestSpecifications(), "next");

    expect(universe.length).toBeGreaterThan(0);

    const kept: string[][] = [];

    for (const context of contexts.slice(1)) {
      const specs = (await context.globTestSpecifications(filters)).filter((spec) => spec.project.name === "next");
      const Sequencer = context.config.sequence.sequencer;
      kept.push((await new Sequencer(context).shard(specs)).map(repoPath));
    }

    complete(kept, universe);
    // They run in their package's own project instead (the law above), so a next shard never runs them twice.
    expect(kept.flat().filter((path) => ordinaryKalfa().includes(path))).toEqual([]);
  });
});
