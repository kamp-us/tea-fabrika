// D13 (ticket 1958): Login.ts holds the device flow, which reads GitHub.ts, while GitHub.ts re-exports Login.ts. This file's
// first module of the package is Login.ts, so the cycle is entered from that side: neither module may read the other at its top
// level. Every other law file enters from GitHub.ts. Keep Login.ts the only import of the package here.
import { expect, it } from "@effect/vitest";

import * as Login from "./Login.ts";

// D13. Plant: read a Login.ts value at the top level of GitHub.ts (it is not yet set when this file loads, and the load fails).
// The other side, a top-level read of GitHub.ts in Login.ts, fails every law file that enters from GitHub.ts.
it("D13 scenario: Login.ts loads as the first module of the package, and GitHub.ts then names the same flow", async () => {
  // scenario: the load order of two modules; no generated input changes it.
  expect(typeof Login.deviceFlow).toBe("function");
  expect(typeof Login.ShowCode).toBe("function");

  const GitHub = await import("./GitHub.ts");

  expect(GitHub.Login.deviceFlow).toBe(Login.deviceFlow);
});
