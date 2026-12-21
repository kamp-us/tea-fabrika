import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";

const root = join(import.meta.dirname, "..");
const oxlint = join(root, "node_modules/.bin/oxlint");

interface Diagnostic {
  readonly code: string;
  readonly severity: string;
  readonly filename: string;
  readonly labels: ReadonlyArray<{ readonly span: { readonly line: number } }>;
}

it("B1 vector: only Program.ts restricts imports to Effect, Program and CI's core", () => {
  const allowed = ["effect", "@kalfa/program", "./index.ts"];
  const denied = [
    "@kalfa/ledger",
    "@kalfa/program/ledger",
    "@kalfa/git",
    "@kalfa/ci/local",
    "./local/index.ts",
    "./github/index.ts",
    "./MemoryBuildHost.ts",
    "./Build.ts",
    "effect/crypto",
    "@other/effect",
    "@kalfa/Program",
    "node:fs",
  ];

  // Apply the package's real overrides to two neighboring files in an isolated directory.
  using folder = mkdtempDisposableSync(join(tmpdir(), "ci-imports-"));
  mkdirSync(join(folder.path, "src"));
  const config = join(folder.path, ".oxlintrc.json");
  writeFileSync(config, JSON.stringify({ extends: [join(root, ".oxlintrc.json")] }));
  const files = ["Program.ts", "CI.ts"].map((name) => join(folder.path, "src", name));
  const source = [...allowed, ...denied].map((name) => `import "${name}";`).join("\n");
  for (const file of files) writeFileSync(file, source);

  const run = spawnSync(oxlint, ["-c", config, "-f", "json", ...files], { encoding: "utf8" });
  expect(run.error).toBeUndefined();
  expect(run.status, run.stderr).toBe(1);
  const output: { readonly diagnostics: ReadonlyArray<Diagnostic> } = JSON.parse(run.stdout);
  const lines = output.diagnostics.map((d) => {
    expect(d.filename).toBe(files[0]);
    expect(d.code).toBe("eslint(no-restricted-imports)");
    expect(d.severity).toBe("error");
    return d.labels[0]?.span.line;
  });
  expect(lines.toSorted((a, b) => Number(a) - Number(b))).toEqual(
    denied.map((_, i) => allowed.length + i + 1),
  );
});
