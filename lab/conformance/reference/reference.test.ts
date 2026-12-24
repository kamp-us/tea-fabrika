/**
 * The suite's own test: the reference passes every property, and each broken variant fails the property that is
 * meant to catch it. A suite that cannot fail proves nothing.
 */
import { describe, expect, it } from "vitest";

import { draw } from "../model.ts";
import { run } from "../run.ts";
import { conformance, sweep, twins } from "../suite.ts";
import { driver, make } from "./driver.ts";

conformance(driver);

describe("the suite notices a broken driver", () => {
  it("one that handles the same input twice fails C3", async () => {
    const broken = make("forgets-handled", { forgetHandled: true });
    const failures = await sweep(broken, 10, 40, (_, ops) => ({
      name: "repeats",
      plan: { repeat: new Map(ops.map((_op, at) => [at, 2] as const)) },
    }));
    expect(failures.length).toBeGreaterThan(0);
  });

  it("one that keeps notes in memory fails C2", async () => {
    const broken = make("forgets-notes", { forgetNotes: true });
    const failures = await sweep(broken, 10, 40, (_, ops) => ({
      name: "kills",
      plan: { killAfter: new Set(ops.map((_op, at) => at)) },
    }));
    expect(failures.length).toBeGreaterThan(0);
  });

  it("one that saves a step in two writes fails C4 at the second write", async () => {
    const broken = make("two-writes", { twoWrites: true });
    const failures = await sweep(broken, 10, 40, (_, ops) => ({
      name: "a kill at storage call 2",
      plan: { killInside: new Map(ops.map((_op, at) => [at, 2] as const)) },
    }));
    expect(failures.length).toBeGreaterThan(0);
  });

  it("one whose undo gives ids out again is seen by C6", async () => {
    const broken = make("reuses-ids", { reuseIds: true });
    let reused = false;
    for (let seed = 1; seed <= 25; seed++) {
      const outcome = await run(
        broken,
        draw(seed, 40, { undo: true, watch: false, brief: false }),
      );
      for (const ids of Object.values(outcome.ids))
        if (new Set(ids.map((id) => JSON.stringify(id))).size !== ids.length)
          reused = true;
    }
    expect(reused).toBe(true);
  });

  it("one that keeps undo's history in memory only fails C7 after a reopen, and only then", async () => {
    const broken = make("forgets-history", { forgetHistory: true });
    for (const name of ["undo", "redo"] as const) {
      const { ops, reopen } = twins[name]!;
      expect((await run(broken, ops)).ok).toBe(true);
      expect(
        (await run(broken, ops, { killAfter: new Set([reopen]) })).ok,
      ).toBe(false);
    }
  });
});
