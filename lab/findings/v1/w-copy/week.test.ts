/**
 * The whole week of `../w-week/`, all six orders, under this folder's ways to copy. `week.gen.ts` is made from the
 * week's harness by `make-week.mjs`. Run: `npx vitest run findings/v1/w-copy/` from `lab/`.
 */
import { describe, expect, it } from "vitest";

import { ORDERS, week, type Way } from "./week.gen.ts";

const RIGHT: ReadonlyArray<Way> = ["inplace", "clone", "clone-refuse", "shown-refuse", "address"];
describe.each(RIGHT)("the week, %s", (way) => {
  it.each(ORDERS.map((order) => order.join("")))("order %s: no wrong answer", async (order) => {
    const { wrong } = await week(way, [...order] as never);
    expect(wrong).toEqual([]);
  });
});
describe("the week, shown: the control that fails", () => {
  it.each(ORDERS.map((order) => order.join("")))(
    "order %s: the retry archives eggs",
    async (order) => {
      const { wrong } = await week("shown", [...order] as never);
      expect(wrong[0]).toContain(`"text":"eggs b.ts","archived":true`);
    },
  );
});
