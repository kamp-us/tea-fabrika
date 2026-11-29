// Today's CI, serving both versions. What the workflow-lint tests share: `wiring`, a generated valid check.yaml in its
// one-turbo-job shape (monorepo M8), lookups of a step by its name, and `rejects`, which gives each listed plant to
// every generated valid workflow, one at a time, so an unrelated error cannot mask it.
import { readFileSync } from "node:fs";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { parse } from "yaml";
import { lintWorkflow as lint } from "../workflow-lint.ts";

export const options = { seed: 119120, numRuns: 100 };

/** The base commit turbo diffs from: a pull request's base, a merge queue group's base, or what main held before a push. */
export const scmBase = `\${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha || github.event.before }}`;

/** The ratchet's base, as scmBase with a first push's zeros mapped to no base. */
export const testBase = `\${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha || (github.event.before != '0000000000000000000000000000000000000000' && github.event.before) || '' }}`;

// The no-pass-list rule, ticket 933 (L7): the one ratchet step, which holds every list file to shrinking.
export const ratchet = 'node next/apps/fabrika/src/exam/ratchet.ts --base "$BASE"';

/** The frozen folders' filters: today's version runs no task on CI. */
export const frozen = "--filter='!./packages/*' --filter='!./programs/*' --filter='!./apps/*'";

/** What each package's test run writes: its JSON report, beside it. */
export const report = "--reporter=default --reporter=json --outputFile.json=.turbo/test-report.json";

/** A defaulted read of one CI_CONFIG key, with `gap` around its operator. */
export const reads = (key: string, fallback: number, gap = " ") =>
  `\${{ fromJSON(vars.CI_CONFIG${gap}||${gap}'{}').${key}${gap}||${gap}${fallback} }}`;

/** The keys the turbo job reads, with the defaults its check step lists. */
export const defaults = {
  turbo_timeout_minutes: 90,
  turbo_run_timeout_minutes: 30,
  turbo_times_timeout_minutes: 60,
  turbo_tables_timeout_minutes: 2,
  turbo_test_concurrency: 2,
  turbo_test_max_workers: 2,
};

/** check.yaml's check step script: the real one, read from the checked-in workflow, so a law plants into its text. */
export const checkScript = (): string => {
  const real: { jobs: { turbo: { steps: { name?: string; run?: string }[] } } } = parse(
    readFileSync(new URL("../../workflows/check.yaml", import.meta.url), "utf8"),
  );

  return real.jobs.turbo.steps.find((step) => step.name === "check CI_CONFIG")?.run ?? "";
};

/** The turbo step's two commands, every event. */
export const turboRun = [
  `pnpm exec turbo run test --affected --summarize --concurrency="$CONCURRENCY" ${frozen} -- --maxWorkers="$MAX_WORKERS" ${report}`,
  `pnpm exec turbo run lint typecheck --affected --summarize ${frozen}`,
].join("\n");

export const fastTimesLabel = "contains(github.event.pull_request.labels.*.name, 'fast-times')";

type StepOf<T> = T extends { steps: readonly (infer S)[] } ? S : never;

/**
 * The one step of `job` named `name`, so a plant never depends on where a step sits. Lookups by
 * position broke three times on 2026-11-14, each time a job gained a step. Throws when no step or
 * more than one has the name.
 */
export const step = <W extends { jobs: object }, J extends keyof W["jobs"] & string>(
  w: W,
  job: J,
  name: string,
): StepOf<W["jobs"][J]> => {
  // SAFETY: every workflow `valid` builds has a `jobs` map whose jobs each hold a `steps` list of the job's own step type.
  const steps = (w.jobs as Record<string, { steps: StepOf<W["jobs"][J]>[] } | undefined>)[job]?.steps ?? [];
  // SAFETY: a step is any object here; `name` is only probed, and compared with a string, so a missing name reads as no match.
  const [found, ...more] = steps.filter((s) => (s as { name?: unknown }).name === name);

  if (found === undefined || more.length > 0) {
    throw new Error(
      `${job} has ${more.length + (found === undefined ? 0 : 1)} steps named "${name}"; a lookup needs exactly one`,
    );
  }

  return found;
};

/** Where `job`'s step named `name` sits, for a plant that moves or removes it. */
export const place = <W extends { jobs: object }, J extends keyof W["jobs"] & string>(w: W, job: J, name: string) => {
  const found = step(w, job, name);

  // SAFETY: `jobs` in a `valid` workflow maps each job to an object with a `steps` list.
  return (w.jobs as Record<string, { steps: unknown[] }>)[job]?.steps.indexOf(found) ?? -1;
};

type Step = Record<string, unknown> & { name?: string; env?: Record<string, string>; with?: Record<string, unknown> };

type Job = Record<string, unknown> & {
  steps: Step[];
  needs?: string | string[];
  if?: string;
  env?: Record<string, string>;
};

/** A valid check.yaml, the way the checked-in one is shaped, with each expression spaced by `gap`. */
const valid = (gap: string) => {
  const spaced = (expression: string) => expression.replaceAll(" || ", `${gap}||${gap}`);

  return {
    name: "check",
    on: {
      push: { branches: ["main"] },
      pull_request: {
        types: ["opened", "synchronize", "reopened", "ready_for_review"],
        "paths-ignore": [".kalfa/quests/*.md"],
      },
      merge_group: { types: ["checks_requested"] },
    } as Record<string, unknown>,
    concurrency: {
      group: `check-\${{ github.event.pull_request.number || github.sha }}`,
      "cancel-in-progress": `\${{ github.event_name == 'pull_request' && github.event.action == 'synchronize' }}`,
    },
    permissions: { contents: "read" } as Record<string, string>,
    jobs: {
      turbo: {
        "runs-on": "ubuntu-latest",
        "timeout-minutes": reads("turbo_timeout_minutes", defaults.turbo_timeout_minutes, gap),
        env: { TURBO_TELEMETRY_DISABLED: "1", TURBO_SCM_BASE: spaced(scmBase) },
        steps: [
          { name: "check CI_CONFIG", env: { CI_CONFIG: `\${{ vars.CI_CONFIG }}` }, run: checkScript() },
          {
            name: "checkout",
            uses: "actions/checkout@v7",
            with: { "fetch-depth": 0, filter: "blob:none", "persist-credentials": false },
          },
          { name: "setup", uses: "./.github/actions/pnpm" },
          { name: "install", run: "pnpm install --frozen-lockfile" },
          {
            name: "restore the turbo cache",
            id: "turbo-cache",
            uses: "actions/cache/restore@v6",
            with: {
              path: ".turbo/cache",
              key: `turbo-\${{ runner.os }}-\${{ github.sha }}`,
              "restore-keys": `turbo-\${{ runner.os }}-`,
            },
          },
          {
            name: "turbo",
            "timeout-minutes": reads("turbo_run_timeout_minutes", defaults.turbo_run_timeout_minutes, gap),
            env: {
              CONCURRENCY: reads("turbo_test_concurrency", defaults.turbo_test_concurrency, gap),
              MAX_WORKERS: reads("turbo_test_max_workers", defaults.turbo_test_max_workers, gap),
            },
            run: turboRun,
          },
          {
            name: "save the turbo cache",
            if: `\${{ !cancelled() && steps.turbo-cache.outputs.cache-hit != 'true' }}`,
            uses: "actions/cache/save@v6",
            with: { path: ".turbo/cache", key: `\${{ steps.turbo-cache.outputs.cache-primary-key }}` },
          },
          { name: "lint", run: "pnpm lint" },
          { name: "dead exports ledger committed", run: "git diff --exit-code -- unreachable-ledger.json" },
          { name: "lists only shrink", env: { BASE: spaced(testBase) }, run: ratchet },
          {
            name: "whole-repo times",
            if: fastTimesLabel,
            "continue-on-error": true,
            "timeout-minutes": reads("turbo_times_timeout_minutes", defaults.turbo_times_timeout_minutes, gap),
            env: {
              CONCURRENCY: reads("turbo_test_concurrency", defaults.turbo_test_concurrency, gap),
              MAX_WORKERS: reads("turbo_test_max_workers", defaults.turbo_test_max_workers, gap),
            },
            run: [
              `pnpm exec turbo run typecheck --force --summarize ${frozen}`,
              `pnpm exec turbo run test --force --summarize --concurrency="$CONCURRENCY" ${frozen} -- --maxWorkers="$MAX_WORKERS" ${report}`,
              'pnpm exec vitest run --project next --reporter=default --reporter=json --outputFile.json="$RUNNER_TEMP/next.json"',
            ].join("\n"),
          },
          {
            name: "fast times",
            if: `\${{ !cancelled() }}`,
            "continue-on-error": true,
            "timeout-minutes": reads("turbo_tables_timeout_minutes", defaults.turbo_tables_timeout_minutes, gap),
            run: 'node .github/ci/fast-times.ts --out "$RUNNER_TEMP/fast-times" --files "$RUNNER_TEMP/next.json" --files \'**/.turbo/test-report.json\'',
          },
          {
            name: "upload the fast times",
            if: `\${{ !cancelled() }}`,
            uses: "actions/upload-artifact@v7",
            with: {
              name: `fast-times-\${{ github.run_attempt }}`,
              path: `\${{ runner.temp }}/fast-times`,
              "if-no-files-found": "warn",
              "retention-days": 90,
            },
          },
        ] as Step[],
      } as Job,
      "ci-required": {
        needs: ["turbo"],
        if: "always()",
        "runs-on": "ubuntu-latest",
        "timeout-minutes": 5,
        steps: [
          {
            name: "checkout",
            uses: "actions/checkout@v7",
            with: { "sparse-checkout": ".github/ci", "persist-credentials": false },
          },
          { name: "judge", env: { NEEDS: `\${{ toJSON(needs) }}` }, run: "node .github/ci/required.mjs" },
        ] as Step[],
      } as Job,
    } as Record<string, Job> & { turbo: Job; "ci-required": Job },
  };
};

export type Workflow = ReturnType<typeof valid>;

/** A generated valid check.yaml: the same shape, its expressions spaced any way GitHub reads the same. */
export const wiring = fc.constantFrom(" ", "", "  ", "\t").map((gap) => valid(gap));

// The caches and the scenarios on the checked-in workflows read them as parsed YAML.
export type Parsed = Record<string, unknown> & {
  jobs: Record<string, Job & { outputs?: Record<string, string>; strategy?: { matrix: Record<string, unknown> } }>;
  runs: { steps: Step[] };
};

/** One way to break a valid workflow, with its name. */
export type Plant = [string, (workflow: Workflow) => void];

/** Each plant alone, on every generated valid workflow: the clean one passes, the planted one fails. */
export const rejects = (plants: readonly Plant[]) =>
  it.each(plants)("rejects isolated wiring plant: %s", (plant, mutate) => {
    fc.assert(
      fc.property(wiring, (clean) => {
        expect(lint(JSON.stringify(clean))).toEqual([]);
        const broken = structuredClone(clean);
        mutate(broken);
        expect(lint(JSON.stringify(broken)), plant).not.toEqual([]);
      }),
      options,
    );
  });
