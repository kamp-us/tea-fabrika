import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Schema } from "effect";
import { afterAll, expect } from "vitest";

// Today's CI, serving both versions. Monorepo M8 deleted the custom test selection: turbo's `--affected` and its cache
// do its job. This law holds that nothing still reads a deleted file: no import, no `node` run of it, and no config
// value naming it (a turbo `inputs` entry, a project list, a workflow step). It reads the whole repo, so it is one of
// this package's REPO_WIDE tests. Plants are in the commit body.

const RUNS = runsFor({ fast: 100, full: 200 });

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

const root = join(import.meta.dirname, "..", "..");

/** The deleted files, from the root. */
const DELETED = [
  "vitest.changed.ts",
  "vitest.shards.ts",
  "vitest.shards.json",
  "vitest.shards.full.json",
  ".github/ci/changes.mjs",
  ".github/ci/legs.ts",
  ".github/ci/related.ts",
  ".github/ci/shard-rows.ts",
] as const;

// The files a program or a config reads: code, workflows, manifests and turbo's tasks. Prose (Markdown, the records)
// may still tell the history.
// This file names each deleted file, so it reads none of them by its own text.
const SELF = ".github/ci/selection-gone.test.ts";

const READERS = globSync(
  [
    "**/*.{ts,tsx,mjs,js,json,yaml,yml,sh}",
    ".*.json",
    ".github/**/*.{ts,mjs,json,yaml,yml,sh}",
    ".agents/**/*.{ts,mjs,json,sh}",
  ],
  { cwd: root, exclude: (path) => /(?:^|\/)(?:node_modules|dist|\.git|runs|fixtures)$/.test(path) },
)
  .filter((path) => path !== SELF)
  .toSorted();

const text = new Map(READERS.map((path) => [path, readFileSync(join(root, path), "utf8")]));

/** The ways a file reads `deleted`: a quoted path that ends in its name (an import, a JSON value), or a `node` run of it. */
const reads = (source: string, deleted: string) => {
  const name = deleted.slice(deleted.lastIndexOf("/") + 1).replaceAll(".", String.raw`\.`);

  return new RegExp(String.raw`["'][^"'\s]*(?:^|/)${name}["']|\bnode\s+\S*${name}\b`).test(source);
};

const sg1 = { cases: 0, drawn: new Set<string>() };

it.prop(
  "SG1: no code, workflow or config file reads a file the custom test selection's deletion removed, and the file is gone",
  { deleted: Schema.Literals(DELETED) },
  ({ deleted }) => {
    sg1.cases++;
    sg1.drawn.add(deleted);
    // Plant: put `import { rowsAt } from "../../vitest.shards.ts"` back into proof.ts.
    expect(
      READERS.filter((path) => reads(text.get(path) ?? "", deleted)),
      deleted,
    ).toEqual([]);
    // Plant: leave the deleted file in place.
    expect(READERS.includes(deleted), `${deleted} is gone`).toBe(false);
  },
  { arbitrary: { seed: 119120, runs: RUNS } },
);

afterAll(() => {
  expect(sg1.cases).toBe(capped(RUNS));

  // Every deleted file was drawn, on a full count.
  if (sg1.cases === RUNS) {
    expect([...sg1.drawn].toSorted()).toEqual([...DELETED].toSorted());
  }
});
