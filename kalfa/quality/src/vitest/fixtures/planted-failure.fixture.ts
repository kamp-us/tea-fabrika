// R1's and R2's fixture (Reporters.integration.test.ts): one test that fails on purpose. Its names hold `%`, `:` and
// `,`, the characters GitHub escapes in a workflow command's property.
import { describe, expect, it } from "vitest";

describe("planted 100%: a failure, on purpose", () => {
  it("fails: names itself, always", () => {
    expect("planted").toBe("named");
  });
});
