// Covers which runs GitHub's concurrency groups keep, wait or stop (tickets 4252 and 4359). The workflows are read as
// text, as in required.test.ts. GitHub keeps one waiting run per group and a newer one replaces it, unless the group says
// `queue: max`, which keeps up to 100
// (https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax).
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

const read = (file: string) =>
  readFileSync(join(import.meta.dirname, "..", "workflows", file), "utf8");

it("G1: main's newest full run always starts and finishes: pushes share one group per ref, and nothing stops a run in progress", () => {
  // Plant: set `cancel-in-progress: true`; or add the commit to the group, so runs pile up side by side.
  const [, group, cancel] =
    /^concurrency:\n {2}group: (.+)\n {2}cancel-in-progress: (.+)$/mu.exec(
      read("scheduled.yaml"),
    ) ?? [];

  expect(group).toBe("scheduled-${{ github.event_name == 'schedule' && 'daily' || github.ref }}");
  expect(cancel).toBe("false");
});

it("G2: a mutation run stops when its pull request closes or gets a newer push, and neither a close nor a draft starts the job", () => {
  // Plant: drop `closed` from the events; or drop either half of the job's `if:`; or put the action in the run's group.
  const mutation = read("mutation.yaml");
  const [, types = ""] = /^ {4}types: \[(.+)\]$/mu.exec(mutation) ?? [];

  expect(types.split(", ").toSorted()).toEqual(
    ["closed", "opened", "ready_for_review", "reopened", "synchronize"].toSorted(),
  );
  expect(mutation).toMatch(
    /^concurrency:\n {2}group: mutation-\$\{\{ github\.event\.pull_request\.number \}\}\n {2}cancel-in-progress: true$/mu,
  );
  expect(mutation).toContain(
    "    if: ${{ github.event.action != 'closed' && !github.event.pull_request.draft }}\n",
  );
});

it("G3: every pull request's mutation job waits in one of 5 slots, and a slot drops none that wait", () => {
  // Plant: drop a digit's `endsWith`; or give two slots one number; or put the pull request's number before the
  // expression, so each has its own group; or join two slots with `&&`; or drop `queue: max`; or cancel in the slot.
  const [, lines = "", rest] =
    /^ {4}concurrency:\n {6}group: >-\n((?: {8}.+\n)+)((?: {6}.+\n)*)/mu.exec(
      read("mutation.yaml"),
    ) ?? [];
  // YAML folds the lines into one, with a space between them.
  const group = lines
    .trim()
    .split(/\n {8}/u)
    .join(" ");
  const pair =
    /\(endsWith\(github\.event\.number, '(\d)'\) \|\| endsWith\(github\.event\.number, '(\d)'\)\) && '(\d)' \|\| /gu;
  const pairs = [...group.matchAll(pair)];
  const slots = new Map(pairs.flatMap(([, a, b, to]) => [[a, to] as const, [b, to] as const]));

  // The pairs taken out, only the last slot is left: nothing else is in the group's name.
  const [, last] = /^mutation-slot-\$\{\{ '(\d)' \}\}$/u.exec(group.replaceAll(pair, "")) ?? [];
  const used = Array.from({ length: 10 }, (_, digit) => slots.get(String(digit)) ?? last);

  expect(last, group).toBeDefined();
  expect(slots.size).toBe(pairs.length * 2);
  expect(new Set(used).size).toBe(5);

  // Two digits to a slot, so no slot takes more pull requests than another.
  for (const each of new Set(used)) {
    expect(used.filter((to) => to === each)).toHaveLength(2);
  }

  expect(rest).toBe("      queue: max\n");
});
