// How a finished job's shown name finds its place in the workflow file.
import { describe, expect, it } from "@effect/vitest";

import { parse, waitedOn } from "./Jobs.ts";
import type { Known } from "./Snapshot.ts";

// The shapes of this repository's own `check.yaml`: a plain id, a matrix name, and a name with two outcomes.
const TEXT = `
name: check
on: { merge_group: {} }
jobs:
  freeze:
    runs-on: ubuntu-latest
  plan:
    needs: [freeze]
  tests:
    needs: [plan]
    name: tests \${{ matrix.job }}
  gitleaks:
    name: \${{ (github.event.deleted || startsWith(github.ref, 'refs/heads/kalfa-ci/')) && 'ci-build-gitleaks' || 'gitleaks' }}
  lonely:
    needs: freeze
    strategy: { matrix: { of: [1, 2] } }
  ci-required:
    name: \${{ (github.event.deleted || startsWith(github.ref, 'refs/heads/kalfa-ci/')) && 'ci-build' || 'ci-required' }}
    needs: [freeze, tests, lonely]
`;

const value = <A>(of: Known<A>): A => {
  if (of._tag === "Unknown") {
    throw new Error(of.reason);
  }
  return of.value;
};

const NAMES = ["freeze", "plan", "tests 1", "tests 2", "gitleaks", "lonely (1)", "ci-required"];

describe("J1, which jobs a job waited on", () => {
  it("pinned: every shown name finds its job, and the shown names that job waited on", () => {
    const graph = value(parse(TEXT));

    expect(graph.workflow).toBe("check");
    expect(Object.fromEntries(value(waitedOn(graph, NAMES)))).toEqual({
      freeze: [],
      plan: ["freeze"],
      "tests 1": ["plan"],
      "tests 2": ["plan"],
      gitleaks: [],
      "lonely (1)": ["freeze"],
      "ci-required": ["freeze", "tests 1", "tests 2", "lonely (1)"],
    });
  });

  it.each<[string, ReadonlyArray<string>]>([
    ["a name the file does not know", [...NAMES, "a new job"]],
    ["a needed job that is not in the build", NAMES.filter((name) => name !== "plan")],
  ])("pinned: %s makes the whole build unknown", (_name, names) => {
    expect(waitedOn(value(parse(TEXT)), names)._tag).toBe("Unknown");
  });

  it.each<[string, string]>([
    ["no YAML", "jobs: ["],
    ["no jobs", "name: check"],
    ["a need that is no job", "name: check\njobs: { a: { needs: [b] } }"],
  ])("pinned: a file with %s is unknown", (_name, text) => {
    expect(parse(text)._tag).toBe("Unknown");
  });
});
