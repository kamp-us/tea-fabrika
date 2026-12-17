// L1 (ticket 3660): the shared oxlint baseline sets how oxlint fails and nothing else. It fails a file whose only finding
// is a warning, it fails a disable comment that quiets nothing, and it turns on no rule, category, plugin or override of
// its own. The installed oxlint runs on two fixed files: the property is the config's, not the input's.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "@effect/vitest";

const oxlint = fileURLToPath(new URL("../../node_modules/.bin/oxlint", import.meta.url));
const baseline = fileURLToPath(new URL("./baseline.json", import.meta.url));
const fixtures = fileURLToPath(new URL("../../fixtures/baseline/", import.meta.url));

interface Diagnostic {
  readonly code?: string;
  readonly severity: string;
  readonly message: string;
}

/** Runs oxlint on one fixture with the baseline alone, and answers its exit code and findings. */
const lint = (file: string) => {
  const run = spawnSync(oxlint, ["-c", baseline, "-f", "json", `${fixtures}${file}`], {
    encoding: "utf8",
  });
  const out: { readonly diagnostics: ReadonlyArray<Diagnostic> } = JSON.parse(run.stdout);

  return { status: run.status, diagnostics: out.diagnostics };
};

describe("L1: the oxlint baseline", () => {
  it("scenario: fails a file whose only finding is a warning", () => {
    const { status, diagnostics } = lint("warn.ts");

    expect(diagnostics.map((d) => [d.code, d.severity])).toEqual([
      ["eslint(no-unused-vars)", "warning"],
    ]);
    expect(status).toBe(1);
  });

  it("scenario: reports a disable comment that quiets nothing as an error", () => {
    const { status, diagnostics } = lint("stale.ts");

    expect(diagnostics.map((d) => [d.severity, d.message])).toEqual([
      ["error", expect.stringMatching(/^Unused oxlint-disable directive/)],
    ]);
    expect(status).toBe(1);
  });

  it("format: sets the two options and turns on nothing", () => {
    expect(JSON.parse(readFileSync(baseline, "utf8"))).toEqual({
      options: { denyWarnings: true, reportUnusedDisableDirectives: "error" },
    });
  });
});
