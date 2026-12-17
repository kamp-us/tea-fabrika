// L3 (ticket 3660): the shared React config flags each planted view of research 3446 with the rule and line the React
// Compiler's category maps to, and flags nothing in the clean and silent ones. The 22 files are fixed: each is one
// Compiler category, and no generator of React programs maps to expected categories.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "@effect/vitest";

const oxlint = fileURLToPath(new URL("../../node_modules/.bin/oxlint", import.meta.url));
const react = fileURLToPath(new URL("./react.json", import.meta.url));
const fixtures = fileURLToPath(new URL("../../fixtures/react-compiler/", import.meta.url));

interface Diagnostic {
  readonly code?: string;
  readonly filename: string;
  readonly labels: ReadonlyArray<{ readonly span: { readonly line: number } }>;
}

/** Each planted view, and the React rule and line oxlint must name in it. Absent means flagged by none. */
const expected: Readonly<Record<string, readonly [string, number]>> = {
  "p01-clock-in-render.tsx": ["react(purity)", 1],
  "p02-random-in-render.tsx": ["react(purity)", 1],
  "p03-ref-in-render.tsx": ["react(refs)", 4],
  "p04-set-state-in-render.tsx": ["react(set-state-in-render)", 4],
  "p05-hook-under-if.tsx": ["react(hooks)", 4],
  "p06-hook-in-callback.tsx": ["react(hooks)", 5],
  "p07-module-write-in-render.tsx": ["react(globals)", 3],
  "p08-eval-in-render.tsx": ["react(unsupported-syntax)", 2],
  "p09-memo-missing-dependency.tsx": ["react-hooks(exhaustive-deps)", 3],
  "p10-props-mutated.tsx": ["react(immutability)", 2],
  "p11-incompatible-library.tsx": ["react(incompatible-library)", 3],
  "p12-this-in-object-method.tsx": ["react(todo)", 5],
  "p13-component-in-render.tsx": ["react(static-components)", 3],
  "p14-set-state-in-effect.tsx": ["react(set-state-in-effect)", 5],
  "p20-no-memo-ref-in-render.tsx": ["react(refs)", 5],
};

describe("L3: the React config", () => {
  it("vector: flags each planted view with its rule and line, and the clean and silent views with none", () => {
    const run = spawnSync(oxlint, ["-c", react, "-f", "json", fixtures], { encoding: "utf8" });
    const out: { readonly diagnostics: ReadonlyArray<Diagnostic> } = JSON.parse(run.stdout);

    const found = out.diagnostics
      .filter((d) => d.code?.startsWith("react(") || d.code?.startsWith("react-hooks("))
      .map((d) => `${d.filename.split("/").at(-1)} ${d.code} ${d.labels[0]?.span.line}`)
      .sort();

    const files = readdirSync(fixtures).filter((f) => f.endsWith(".tsx"));
    expect(files).toHaveLength(22);
    expect(found).toEqual(
      Object.entries(expected)
        .map(([file, [code, line]]) => `${file} ${code} ${line}`)
        .sort(),
    );
  });

  // Two of the five rules fire on no planted view, so the vector above cannot see them go (review of #3713).
  it("format: adds the react plugin and turns on the five Compiler rules as errors, and nothing else", () => {
    expect(JSON.parse(readFileSync(react, "utf8"))).toEqual({
      plugins: ["react"],
      rules: {
        "react/todo": "error",
        "react/invariant": "error",
        "react/hooks": "error",
        "react/rule-suppression": "error",
        "react/unsupported-syntax": "error",
      },
    });
  });
});
