// M4 (a test that reads files as text declares its reads, and shape checks are lint rules): `pnpm lint:manifests` (`next-manifests.ts`) fires on each manifest break of the exam's
// planted tree and on nothing else, and passes the real next/. These laws were the manifest half of
// the exam's next/apps/fabrika/src/exam/deps.integration.test.ts until the exam-to-lint rule made it this command; its
// real-tree law is the command's run in `pnpm lint`, kept here too. Each planted tree is a temp folder
// of its own; nothing is written inside the repo.
// Plant: let the design package go to any next/ package, and design-taker's fault goes unseen.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { manifestFaults } from "./next-manifests.ts";

/** Plants `files` in a fresh folder, answers the command's faults there as `file reason dependency`. */
const faultsIn = (files: Readonly<Record<string, string>>): ReadonlyArray<string> => {
  const root = mkdtempSync(join(tmpdir(), "next-manifests-"));

  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }

    return manifestFaults(root).map((f) =>
      [f.file, f.reason, ...(f.dependency === undefined ? [] : [f.dependency])].join(" "),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

/** A `package.json` the way p65 wants one; `extra` overrides or adds fields. */
const manifest = (name: string, extra: object = {}): string =>
  JSON.stringify({
    name,
    version: "0.0.0",
    private: true,
    sideEffects: false,
    scripts: { typecheck: "tsc --noEmit" },
    exports: { ".": "./src/index.ts" },
    ...extra,
  });

const LIBRARY = "next/packages/libfabrika/package.json";

/** The exam's planted packages beside the library: each manifest, and the faults it must give. */
const PLANTED: ReadonlyArray<{ readonly file: string; readonly text: string; readonly faults: ReadonlyArray<string> }> =
  [
    {
      file: "next/packages/tuval/package.json",
      text: manifest("@kampus/tuval", {
        dependencies: {
          "@kampus/libfabrika": "workspace:*",
          "@kampus/fabrika-old": "workspace:*",
          "@kampus/fabrika-design": "workspace:*",
        },
      }),
      faults: [
        "next/packages/tuval/package.json today @kampus/fabrika-old",
        "next/packages/tuval/package.json outside @kampus/fabrika-old",
      ],
    },
    {
      file: "next/programs/counter/package.json",
      text: JSON.stringify({ name: "@kampus/counter", version: "1.0.0", exports: { ".": "./src/index.ts" } }),
      faults: [
        "next/programs/counter/package.json public",
        "next/programs/counter/package.json version",
        "next/programs/counter/package.json sideEffects",
        "next/programs/counter/package.json typecheck",
      ],
    },
    {
      // p65: the design package is the window's and the app's only, so the library may not name it.
      file: "next/packages/design-taker/package.json",
      text: manifest("@kampus/design-taker", { dependencies: { "@kampus/fabrika-design": "workspace:*" } }),
      faults: ["next/packages/design-taker/package.json outside @kampus/fabrika-design"],
    },
    {
      // The shared test settings are any next/ package's, as a dev dependency only (the owner's yes of 2026-11-28).
      file: "next/packages/quality-taker/package.json",
      text: manifest("@kampus/quality-taker", { devDependencies: { "@kalfa/quality": "workspace:*" } }),
      faults: [],
    },
    {
      file: "next/packages/quality-runtime/package.json",
      text: manifest("@kampus/quality-runtime", { dependencies: { "@kalfa/quality": "workspace:*" } }),
      faults: ["next/packages/quality-runtime/package.json outside @kalfa/quality"],
    },
    {
      file: "next/packages/kalfa-dev/package.json",
      text: manifest("@kampus/kalfa-dev", { devDependencies: { "@kalfa/markdown": "workspace:*" } }),
      faults: ["next/packages/kalfa-dev/package.json outside @kalfa/markdown"],
    },
    {
      file: "next/apps/fabrika/package.json",
      text: manifest("@kampus/fabrika", {
        dependencies: { electron: "catalog:", "@kampus/fabrika-design": "workspace:*" },
      }),
      faults: [],
    },
  ];

describe("next/ package manifests (p65)", () => {
  it("scenario: the real next/ has packages that are private at 0.0.0, with no side effects, a typecheck, and nothing of today's; and no frozen package but the design package has a typecheck", () => {
    expect(manifestFaults(join(import.meta.dirname, ".."))).toEqual([]);
  });

  it("fires on each manifest break, and on nothing else", () => {
    let whole = false;
    fc.assert(
      fc.property(fc.subarray([...PLANTED]), (planted) => {
        whole ||= planted.length === PLANTED.length;

        const found = faultsIn({
          [LIBRARY]: manifest("@kampus/libfabrika", { dependencies: { effect: "catalog:" } }),
          ...Object.fromEntries(planted.map((p) => [p.file, p.text])),
          // A folder with no package.json is no package, and a file at a group's top is none either.
          "next/packages/loose/src/index.ts": "export {};\n",
          "next/programs/package.json": JSON.stringify({ name: "x", version: "1.0.0" }),
        });

        expect([...found].sort()).toEqual(planted.flatMap((p) => p.faults).sort());
      }),
      // The whole tree first, as the exam planted it.
      { seed: 119120, numRuns: 20, examples: [[[...PLANTED]]] },
    );
    expect(whole).toBe(true);
  });
});

// Today's version is frozen: no CI job type-checks it, so no package under the root `packages/`,
// `programs/` or `apps/` has a `typecheck` script for `pnpm -r typecheck` to run. The one exception
// is the design package, which `next/` builds on, so it keeps its script and stays type-checked.
// Plant: skip the frozen packages in `manifestFaults`: a frozen typecheck goes unseen, red.
// Plant: let the design package go without a typecheck script: its missing script goes unseen, red.
// Plant: judge only the root `packages/` folder: a typecheck in `programs/` or `apps/` goes unseen, red.
describe("today's frozen packages", () => {
  const frozen = fc.record({
    group: fc.constantFrom("packages", "programs", "apps"),
    folder: fc.stringMatching(/^[a-z]{1,8}$/),
    typecheck: fc.boolean(),
  });

  it("fires on a frozen package with a typecheck script, and on a design package without one, and on nothing else", () => {
    let drawn = 0;
    const seen = new Set<string>();
    const RUNS = 40;

    fc.assert(
      fc.property(
        fc.uniqueArray(frozen, { selector: (p) => p.folder, maxLength: 6 }),
        fc.boolean(),
        (packages, designChecked) => {
          drawn += 1;

          const files = {
            [LIBRARY]: manifest("@kampus/libfabrika"),
            // The design package's folder is its own: the rule goes by its name, as pnpm does.
            "packages/fabrika-design/package.json": JSON.stringify({
              name: "@kampus/fabrika-design",
              ...(designChecked ? { scripts: { typecheck: "tsc --noEmit -p ." } } : {}),
            }),
            ...Object.fromEntries(
              packages.map((p) => [
                `${p.group}/${p.folder}/package.json`,
                JSON.stringify({
                  name: `@old/${p.folder}`,
                  scripts: { test: "vitest", ...(p.typecheck ? { typecheck: "tsc" } : {}) },
                }),
              ]),
            ),
            // A folder with no package.json is no package.
            "programs/loose/src/index.ts": "export {};\n",
          };

          for (const p of packages) {
            seen.add(`${p.group} ${p.typecheck}`);
          }

          seen.add(`design ${designChecked}`);

          const expected = [
            ...packages.filter((p) => p.typecheck).map((p) => `${p.group}/${p.folder}/package.json frozen`),
            ...(designChecked ? [] : ["packages/fabrika-design/package.json design"]),
          ];

          expect([...faultsIn(files)].sort()).toEqual(expected.sort());
        },
      ),
      { seed: 119120, numRuns: RUNS },
    );

    expect(drawn).toBe(RUNS);

    if (drawn === RUNS) {
      expect([...seen].sort()).toEqual(
        ["apps", "packages", "programs"]
          .flatMap((g) => [`${g} false`, `${g} true`])
          .concat(["design false", "design true"])
          .sort(),
      );
    }
  });
});
