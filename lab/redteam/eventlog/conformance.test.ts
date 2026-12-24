import { expect, it } from "vitest";

import { conformance, sweep } from "../../conformance/suite.ts";
import { make } from "./adapter.ts";

conformance(make("eventlog, settled", "settled"), { seeds: 25 });

// The builder's programs with no change. The model is not at fault here: two program choices are.
it("as built, Watch and Brief part from the suite's reading of the SPEC (a program choice)", async () => {
  const failures = await sweep(make("eventlog, as built", "as built"), 25, 40, () => ({ name: "no kill", plan: {} }));
  process.stderr.write(`as built: ${failures.length} of 25 seeds part. First ones:\n${failures.slice(0, 6).join("\n")}\n`);
  expect(failures.length).toBeGreaterThan(0);
}, 120_000);
