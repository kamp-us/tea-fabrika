import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Schema } from "effect";
import { afterAll, expect } from "vitest";
import { LEDGERS } from "./ledger.ts";

// Today's tooling, serving both versions (monorepo M1). A package's `lint` task runs lint.ts on its own folder, and
// lint.ts reads root files on that run too: the ledgers (LEDGERS, which it reads and judges on every run) and every
// `.gitignore` above the folder (gitignore.mjs's checkTracked, which fails the run when one hides a tracked file). Each is
// a turbo input of the lint task, or a change to it would replay a stale pass. Plants are in the commit body.

const RUNS = runsFor({ fast: 100, full: 200 });

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

const repo = join(import.meta.dirname, "..");

// Use Vitest's installed matcher, as the root config does.
const match = createRequire(import.meta.resolve("vitest/package.json"))("picomatch");

/** The lint task's inputs from the root, `$TURBO_ROOT$/` taken off; `$TURBO_DEFAULT$` is the package's own folder. */
const inputs = (): string[] =>
  (JSON.parse(readFileSync(join(repo, "turbo.json"), "utf8"))?.tasks?.lint?.inputs ?? []).flatMap((input: string) =>
    input.startsWith("$TURBO_ROOT$/") ? [input.slice("$TURBO_ROOT$/".length)] : [],
  );

const ledgers = LEDGERS.map((ledger) => ledger.file);

const read = { cases: 0, kinds: new Set<string>() };

it.prop(
  "TI1: every root file lint.ts reads on a folder run, each ledger and any folder's .gitignore, is an input of turbo's lint task",
  {
    kind: Schema.Literals(["ledger", "gitignore"]),
    ledger: Schema.Literals(ledgers),
    folder: Schema.Literals(["", "kalfa/", "kalfa/ledger/", "next/packages/vitest/", ".github/ci/"]),
  },
  ({ kind, ledger, folder }) => {
    read.cases++;
    read.kinds.add(kind);
    const path = kind === "ledger" ? ledger : `${folder}.gitignore`;
    expect(
      inputs().some((input) => match.isMatch(path, input, { dot: true })),
      `${path} is an input of turbo's lint task`,
    ).toBe(true);
  },
  { arbitrary: { seed: 119120, runs: RUNS, size: 30 } },
);

afterAll(() => {
  expect(read.cases).toBe(capped(RUNS));
  expect(read.cases === RUNS ? [...read.kinds].toSorted() : ["gitignore", "ledger"]).toEqual(["gitignore", "ledger"]);
});
