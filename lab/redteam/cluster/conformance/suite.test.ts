// The shared suite against the prototype. Every world is a child process, every kill is SIGKILL.
import { expect, it, vi } from "vitest";
import { conformance, sweep } from "../../../conformance/suite.ts";
import { make } from "./driver.ts";

vi.setConfig({ testTimeout: 400_000 });

// With the two programs read as the suite reads them (../programs.ts).
// SEEDS=10 LENGTH=30 is the long run (6 minutes) that the report quotes.
conformance(make("suite"), { seeds: Number(process.env["SEEDS"] ?? 3), length: Number(process.env["LENGTH"] ?? 20) });

// With the builder's own Brief and Watch. A failure here is a difference of reading, or a defect of those programs.
it("the builder's own Watch and Brief part from the reference", async () => {
  const failures = await sweep(make("builder"), 25, 40, () => ({ name: "no kill", plan: {} }));
  console.log(`builder's own programs: ${failures.length} of 25 seeds part from the reference\n${failures.map((f) => f.slice(0, 260)).join("\n")}`);
  expect(failures.length).toBeGreaterThan(0);
});
