/** How many of the 41 rounds switch at all, and how many switch a record that already holds a step. */
import { expect, it } from "vitest";

import type { Open } from "../../study/port.ts";
import { open as before } from "../../study/reservations/c2/open.ts";
import { playAcross } from "../../study/reservations/client/run.ts";
import { script } from "../../study/reservations/client/script.ts";
import { open as after } from "../../study/reservations/maintainer/c2/open.ts";

it("40 rounds switch, 39 of them on a record that holds something", async () => {
  let opened = 0;
  const counted: Open = async (dir) => {
    opened += 1;
    return after(dir);
  };
  const switched: Array<number> = [];
  for (let n = 0; n <= script.length; n++) {
    opened = 0;
    const out = await playAcross(before, counted, n);
    expect(out.first).toBe(null);
    if (opened > 0) switched.push(n);
  }
  expect(script.length).toBe(40);
  expect(switched).toEqual(Array.from({ length: 40 }, (_, n) => n));
  // At point 0 the switch comes before the first move: nothing was saved yet.
  expect(switched.filter((n) => n > 0).length).toBe(39);
});
