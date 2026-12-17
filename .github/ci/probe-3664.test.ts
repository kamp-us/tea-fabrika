// Probe for ticket 3664: a planted failure, reverted in the next commit. It must name itself on the run's page.
import { describe, expect, it } from "vitest";

describe("probe 3664", () => {
  it("a planted failure names itself", () => {
    expect("planted").toBe("named");
  });
});
