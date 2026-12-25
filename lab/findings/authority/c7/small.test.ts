import { expect, it } from "vitest";

import { make as reference } from "../../../conformance/reference/driver.ts";
import { c7, suite } from "./c7.ts";

suite("tx", "eventlog", "service", "atom", "ideal", "atlas");

it("the reference with undo's history in memory only fails C7, and only after a reopen", async () => {
  const { failures } = await c7(reference("forgets-history", { forgetHistory: true }));
  expect(failures.length).toBeGreaterThan(0);
  expect(failures.filter((each) => each.includes("no kill"))).toEqual([]);
});
