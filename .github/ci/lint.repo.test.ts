import { readFileSync } from "node:fs";
import { join } from "node:path";

import { runsFor } from "@kampus/vitest";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { parse } from "yaml";

// Today's CI, serving both versions. Covers which lint passes run on which event (ticket 2467): a pull request's lint
// skips the three whole-repo passes (`lint:dead`, `lint:layers`, `lint:boundaries`, each reads every file's imports),
// the merge queue and main run `pnpm run lint-queue`, every pass but `lint:dead`, and `lint:dead` with its ledger runs
// after merge in scheduled.yaml's `dead-exports` job. `pnpm lint` on a laptop runs every pass. Reads the real
// `.github/workflows/check.yaml`, `.github/workflows/scheduled.yaml` and the root `package.json`. Each plant was run
// once on those files and undone, and is named in the commit body.

const repo = join(import.meta.dirname, "..", "..");

const RUNS = runsFor({ fast: 200, full: 1000 });

/** The three passes that build the whole repo's import graph. */
const WHOLE_REPO = ["lint:dead", "lint:layers", "lint:boundaries"] as const;

type Step = { readonly name?: string; readonly if?: string; readonly run?: string };

/** The checks job's steps, in order. */
const turboSteps = (): Step[] => {
  const workflow = parse(readFileSync(join(repo, ".github/workflows/check.yaml"), "utf8"));

  return workflow?.jobs?.checks?.steps ?? [];
};

/** A step's `if` with a surrounding `${{ ... }}` and spaces taken off, so either spelling reads the same. */
const condition = (step: Step | undefined): string | undefined =>
  step?.if
    ?.trim()
    .replace(/^\$\{\{([\s\S]*)\}\}$/, "$1")
    .trim();

const scripts = (): Record<string, string> =>
  JSON.parse(readFileSync(join(repo, "package.json"), "utf8"))?.scripts ?? {};

/**
 * What a root script runs, as pnpm reads it: each `"/<regex>/"` selects every script whose name matches
 * `new RegExp(<regex>)`, and each `pnpm run <name>` or `turbo run <name>` runs that one script.
 */
const selection = (script: string) => {
  const patterns = [...script.matchAll(/"\/(.*?)\/"/g)].map((found) => new RegExp(found[1] ?? ""));
  const named = [...script.matchAll(/\b(?:pnpm|turbo) run ([a-z][\w:-]*)/g)].map(
    (found) => found[1] ?? "",
  );

  return (name: string) => patterns.some((pattern) => pattern.test(name)) || named.includes(name);
};

const PR_IF = "github.event_name == 'pull_request'";

const OTHER_IF = "github.event_name != 'pull_request'";

/** A step's command names a lint script: `pnpm lint`, `pnpm run lint-pr`, `pnpm run lint:dead` and the like. */
const namesLint = (step: Step) => /\bpnpm\s+(?:run\s+)?lint\b/.test(step.run ?? "");

/** A job's steps in scheduled.yaml, in order. */
const scheduledJob = (
  name: string,
): { readonly needs?: string[]; readonly steps?: Step[] } | undefined =>
  parse(readFileSync(join(repo, ".github/workflows/scheduled.yaml"), "utf8"))?.jobs?.[name];

const LEDGER = "git diff --exit-code -- unreachable-ledger.json";

it("LS1: in the checks job, one step runs `pnpm run lint-pr` on a pull request only, one runs `pnpm run lint-queue` on every other event, and no other step runs a lint script or the ledger check", () => {
  // Plant: delete the `whole-repo lint` step, drop its `if`, make it run `pnpm lint`, or put the ledger step back.
  const steps = turboSteps();
  const pr = steps.filter((step) => step.run?.trim() === "pnpm run lint-pr");
  const queue = steps.filter((step) => step.run?.trim() === "pnpm run lint-queue");

  expect(pr, "one step runs pnpm run lint-pr").toHaveLength(1);
  expect(condition(pr[0]), "the pull request's lint runs on a pull request only").toBe(PR_IF);
  expect(queue, "one step runs pnpm run lint-queue").toHaveLength(1);
  expect(condition(queue[0]), "the queue's lint runs on every event but a pull request").toBe(
    OTHER_IF,
  );
  expect(
    steps
      .filter((step) => namesLint(step) || /\blint:dead\b/.test(step.run ?? ""))
      .map((step) => step.run?.trim()),
    "no other step runs a lint script or lint:dead",
  ).toEqual(
    steps.filter((step) => step === pr[0] || step === queue[0]).map((step) => step.run?.trim()),
  );
  expect(
    steps.filter((step) => step.run?.trim() === LEDGER),
    "the ledger check runs after merge, not here",
  ).toEqual([]);
});

it("LS2: scheduled.yaml's `dead-exports` job runs `lint:dead` through turbo, then the ledger check, and the report waits on it", () => {
  // Plant: drop the `dead-exports` job; move its ledger step above `lint:dead`; take it out of the report's `needs`.
  const steps = scheduledJob("dead-exports")?.steps ?? [];
  const dead = steps.findIndex(
    (step) => step.run?.trim() === "pnpm exec turbo run lint:dead --filter=//",
  );
  const ledger = steps.findIndex((step) => step.run?.trim() === LEDGER);

  expect(dead, "a step runs lint:dead through turbo").toBeGreaterThanOrEqual(0);
  expect(ledger, "the ledger step comes after lint:dead, which prunes the ledger").toBeGreaterThan(
    dead,
  );
  expect(
    steps.slice(dead).map((step) => step.if),
    "neither step is skipped on its own",
  ).toEqual(steps.slice(dead).map(() => undefined));
  expect(scheduledJob("report")?.needs ?? [], "a red dead-exports job makes the run red").toContain(
    "dead-exports",
  );
});

/** The file types code-graph reads to find dead exports; turbo must hash every one. */
const CODE = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "json"] as const;

it("LS5: `lint` runs `lint:dead` through turbo's cache, which hashes every code file git tracks and keeps the pruned ledger", () => {
  // Plant: `lint` back to `pnpm run lint:dead`; drop `//#lint:dead` or set `cache: false`; drop `$TURBO_DEFAULT$`;
  // add `!**/*.ts` to its inputs; drop `unreachable-ledger.json` from its outputs.
  const turbo = JSON.parse(readFileSync(join(repo, "turbo.json"), "utf8"));
  const task = turbo?.tasks?.["//#lint:dead"];
  const inputs: string[] = task?.inputs ?? [];

  expect(scripts().lint ?? "", "lint runs lint:dead through turbo, on the root only").toMatch(
    /\bturbo run lint:dead --filter=\/\/(?=\s|$)/,
  );
  expect(task, "turbo.json has the root task //#lint:dead").toBeDefined();
  expect(task?.cache, "the task is cached").not.toBe(false);
  expect(inputs, "the inputs start from what git tracks").toContain("$TURBO_DEFAULT$");
  expect(
    inputs.filter((glob) => glob.startsWith("!") && CODE.some((ext) => glob.endsWith(`.${ext}`))),
    "no input drops a code file",
  ).toEqual([]);
  expect(task?.outputs, "a cache hit restores the pruned ledger").toContain(
    "unreachable-ledger.json",
  );
});

it("LS3: the lists-only-shrink step runs on every event", () => {
  // Plant: add `if: github.event_name != 'pull_request'` to `lists only shrink`.
  const ratchet = turboSteps().filter((step) => (step.run ?? "").includes("ratchet.ts"));

  expect(ratchet, "one step runs ratchet.ts").toHaveLength(1);
  expect(condition(ratchet[0]) ?? "", "the ratchet reads no event").not.toContain(
    "github.event_name",
  );
});

type Kind = "pass" | "graph" | "dead" | "suffixed" | "not a pass";

/** Whether `lint-pr`, `lint-queue` and `lint` run a name of each kind. */
const EXPECTED: Record<
  Kind,
  { readonly pr: boolean; readonly queue: boolean; readonly all: boolean }
> = {
  pass: { pr: true, queue: true, all: true },
  graph: { pr: false, queue: true, all: true },
  dead: { pr: false, queue: false, all: true },
  suffixed: { pr: true, queue: true, all: true },
  "not a pass": { pr: false, queue: false, all: false },
};

/** One case: `pinned` marks an example, which the kinds tally leaves out. */
type Draw = { readonly kind: Kind; readonly name: string; readonly pinned?: true };

const pinned = (kind: Kind, name: string): [Draw] => [{ kind, name, pinned: true }];

const drawn: fc.Arbitrary<Draw> = fc.oneof(
  // (a) any other pass
  fc
    .stringMatching(/^[a-z][a-z-]{0,15}$/)
    .map((rest) => `lint:${rest}`)
    .filter((name) => !(WHOLE_REPO as readonly string[]).includes(name))
    .map((name) => ({ kind: "pass" as const, name })),
  // (b) the two whole-repo passes the queue keeps
  fc
    .constantFrom("lint:layers", "lint:boundaries")
    .map((name) => ({ kind: "graph" as const, name })),
  // (c) the dead exports pass, which runs after merge
  fc.constant("lint:dead").map((name) => ({ kind: "dead" as const, name })),
  // (d) one of the three with a suffix: reaches the `$` anchor
  fc
    .tuple(fc.constantFrom(...WHOLE_REPO), fc.stringMatching(/^[a-z0-9-]{1,8}$/))
    .map(([pass, suffix]) => ({ kind: "suffixed" as const, name: `${pass}${suffix}` })),
  // (e) names that are not passes, the lint scripts themselves among them: reaches the `^` anchor
  fc
    .oneof(
      fc.stringMatching(/^[a-z:-]{1,20}$/).filter((name) => !name.startsWith("lint:")),
      fc.constantFrom("xlint:foo", "lint", "lint-pr", "lint-queue"),
    )
    .map((name) => ({ kind: "not a pass" as const, name })),
);

it("LS4: property: `lint-pr` runs every `lint:` pass but the three whole-repo ones, `lint-queue` every pass but `lint:dead`, `lint` every pass, and every kind is drawn by the generator, the pinned examples not counted", () => {
  // Plant: `lint-pr`'s pattern back to `^lint:(?!dead$)`; drop its group's `$`; `lint-queue`'s pattern to
  // `^lint:(?!(dead|layers)$)`; drop the `^` from `lint-pr`'s; drop `drawn`'s arm (b), (c), (d) or (e).
  const all = scripts();
  const pr = selection(all["lint-pr"] ?? "");
  const queue = selection(all["lint-queue"] ?? "");
  const every = selection(all.lint ?? "");
  const kinds = new Set<Kind>();

  fc.assert(
    fc.property(drawn, ({ kind, name, pinned: example }) => {
      if (example === undefined) {
        kinds.add(kind);
      }

      expect({ kind, name, pr: pr(name), queue: queue(name), all: every(name) }).toEqual({
        kind,
        name,
        ...EXPECTED[kind],
      });
    }),
    {
      seed: 2467,
      numRuns: RUNS,
      examples: [
        pinned("graph", "lint:layers"),
        pinned("suffixed", "lint:deadline"),
        pinned("not a pass", "xlint:foo"),
        pinned("not a pass", "lint-queue"),
      ],
    },
  );

  // The tally reads generated draws only: a pinned example would fill a kind whose arm is gone.
  expect([...kinds].toSorted()).toEqual(["dead", "graph", "not a pass", "pass", "suffixed"]);

  // Over the real scripts.
  const passes = Object.keys(all).filter((name) => name.startsWith("lint:"));
  expect(Object.keys(all).filter(pr).toSorted()).toEqual(
    passes.filter((name) => !(WHOLE_REPO as readonly string[]).includes(name)).toSorted(),
  );
  expect(Object.keys(all).filter(queue).toSorted()).toEqual(
    passes.filter((name) => name !== "lint:dead").toSorted(),
  );
  expect(Object.keys(all).filter(every).toSorted()).toEqual(passes.toSorted());
});
