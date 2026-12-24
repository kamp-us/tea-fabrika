// The shared suite against the prototype. `aligned` is the run that must be green. `as built` differs only in Brief.
import { expect, it } from "vitest";

import { conformance, sweep } from "../../conformance/suite.ts";
import { Found, Notes } from "../../contenders/sql/programs/notes.ts";
import { asBuilt, make } from "./adapter.ts";
import { Brief } from "./programs-aligned.ts";

const aligned = make("sql-aligned", { notes: Notes, found: Found, brief: Brief });

conformance(aligned, { seeds: 12, length: 40 });

it("as built: Brief parts from the suite's rules, and every failure is one of the two known ones", async () => {
  const failures = await sweep(asBuilt, 25, 40, () => ({ name: "no kill", plan: {} }));
  if (process.env["SHOW"] !== undefined) process.stderr.write(`${failures.join("\n")}\n`);
  expect(failures.length).toBeGreaterThan(0);
  for (const failure of failures) expect(failure).toContain("brief event");
}, 120_000);
