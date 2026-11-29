// Today's tooling, serving both versions (monorepo M4, ticket 2500). A kalfa test that reads a file outside its package
// declares it, or turbo replays its cached pass after that file changed: another package's file is a dependency in the
// reader's package.json, and a root file is a `$TURBO_ROOT$/` input of the reader's own turbo.json test task. Each run
// plants several reading packages at once, each with its own drawn case, so the rule meets them side by side in one
// lint, as `pnpm lint` meets the real ones. Plants on declared-reads.ts are in the commit body.
import { runsFor } from "@kampus/vitest";
import { Array as Arr } from "effect";
import * as fc from "fast-check";
import { afterAll, expect, it } from "vitest";
import { plant } from "./plant.ts";

const CODE = "fabrika(declared-reads)";

const RUNS = runsFor({ fast: 12, full: 24 });

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

/** Where the read goes: a root file, another package's file, or a file of the reader's own package. */
const TARGETS = ["root", "package", "own"] as const;

/** How the test spells the path: each way the rule reads a literal path. */
const SPELLINGS = ["join", "resolve", "const", "url", "template", "effect"] as const;

type Target = (typeof TARGETS)[number];

type Spelling = (typeof SPELLINGS)[number];

interface Case {
  readonly target: Target;
  readonly declared: boolean;
  readonly spelling: Spelling;
}

/** One case for each spelling, each with its own drawn target and declaration, in a drawn order. */
const someCases: fc.Arbitrary<ReadonlyArray<Case>> = fc
  .tuple(
    ...SPELLINGS.map((spelling) =>
      fc.record({ target: fc.constantFrom(...TARGETS), declared: fc.boolean() }).map((c): Case => ({ ...c, spelling })),
    ),
  )
  .chain((cases) => fc.shuffledSubarray(cases, { minLength: cases.length }));

/** The test file, which reads `rel` (a path from the top of the repo) from `kalfa/<reader>/src/a.test.ts`. */
const reader = (spelling: Spelling, rel: string): string => {
  const up = "../../..";

  switch (spelling) {
    case "join":
      return `import { readFileSync } from "node:fs";\nimport { join } from "node:path";\nexport const text = () => readFileSync(join(import.meta.dirname, "${up}", "${rel}"), "utf8");\n`;
    case "resolve":
      return `import { readFileSync } from "node:fs";\nimport { resolve } from "node:path";\nexport const text = () => readFileSync(resolve(import.meta.dirname, "${up}/${rel}"), "utf8");\n`;
    case "const":
      return `import { readFileSync } from "node:fs";\nimport { join } from "node:path";\nconst root = join(import.meta.dirname, "..", "..", "..");\nconst file = join(root, "${rel}");\nconst read = (at: string) => readFileSync(at, "utf8");\nexport const text = () => read(file);\n`;
    case "url":
      return `import { readFileSync } from "node:fs";\nimport { fileURLToPath } from "node:url";\nexport const text = () => readFileSync(fileURLToPath(new URL("${up}/${rel}", import.meta.url)), "utf8");\n`;
    case "template":
      return `import { readFileSync } from "node:fs";\nexport const text = () => readFileSync(\`\${import.meta.dirname}/${up}/${rel}\`, "utf8");\n`;
    case "effect":
      return `import { Effect, FileSystem, Path } from "effect";\nexport const text = Effect.gen(function* () {\n  const fs = yield* FileSystem.FileSystem;\n  const path = yield* Path.Path;\n  return yield* fs.readFileString(path.join(import.meta.dirname, "${up}", "${rel}"));\n});\n`;
  }
};

/** The planted files for case `i`: its reading package, what it reads, and its declarations when the case has them. */
const filesOf = (c: Case, i: number): Record<string, string> => {
  const me = `kalfa/r${i}`;
  const other = `kalfa/o${i}`;
  const rel = c.target === "root" ? `f${i}.json` : c.target === "package" ? `${other}/data.json` : `${me}/data.json`;
  const listed = c.declared && c.target === "package" ? { [`@t/o${i}`]: "workspace:*" } : {};

  const inputs =
    c.declared && c.target === "root" ? ["$TURBO_DEFAULT$", `$TURBO_ROOT$/f${i}.json`] : ["$TURBO_DEFAULT$"];

  return {
    [`${me}/package.json`]: JSON.stringify({ name: `@t/r${i}`, devDependencies: listed }),
    [`${me}/turbo.json`]: JSON.stringify({ extends: ["//"], tasks: { test: { inputs } } }),
    [`${me}/data.json`]: "{}",
    [`${other}/package.json`]: JSON.stringify({ name: `@t/o${i}` }),
    [`${other}/data.json`]: "{}",
    [`f${i}.json`]: "{}",
    [`${me}/src/a.test.ts`]: reader(c.spelling, rel),
  };
};

/** The drawn kinds, and each spelling seen where the rule must fire, so no spelling's read goes unjudged. */
const tally = { runs: 0, kinds: new Set<string>(), fired: new Set<Spelling>() };

it("DR1: a kalfa test's literal read outside its package fires once unless declared, a package as a dependency and a root file as its turbo.json test input, and a read inside never fires", () =>
  fc.assert(
    fc.asyncProperty(someCases, async (cases) => {
      tally.runs++;
      const files = Object.assign({}, ...Arr.map(cases, filesOf));
      const fires = await plant(files);

      for (const [i, c] of cases.entries()) {
        tally.kinds.add(`${c.target}:${c.declared}`);
        const expected = c.target !== "own" && !c.declared ? 1 : 0;

        if (expected === 1) {
          tally.fired.add(c.spelling);
        }

        expect([i, c, fires(CODE, `kalfa/r${i}/src/a.test.ts`).length]).toEqual([i, c, expected]);
      }
    }),
    { seed: 119120, numRuns: RUNS },
  ));

afterAll(() => {
  expect(tally.runs).toBe(capped(RUNS));

  if (tally.runs === RUNS) {
    expect([...tally.kinds].toSorted()).toEqual([
      "own:false",
      "own:true",
      "package:false",
      "package:true",
      "root:false",
      "root:true",
    ]);
    expect([...tally.fired].toSorted()).toEqual([...SPELLINGS].toSorted());
  }
});
