/** Counts how often the second program is really opened when the client is played across every point. */
import { expect, it } from "vitest";

import type { Open } from "../../study/port.ts";
import { open as before } from "../../study/reservations/c2/open.ts";
import { playAcross } from "../../study/reservations/client/run.ts";
import { script } from "../../study/reservations/client/script.ts";
import { open as after } from "../../study/reservations/maintainer/c2/open.ts";

it("40 moves, 41 points, 40 real switches: the last point does not switch", async () => {
  expect(script.length).toBe(40);
  const opened: Array<number> = [];
  let points = 0;
  for (let n = 0; n <= script.length; n++) {
    points++;
    let count = 0;
    const counted: Open = (dir) => {
      count++;
      return after(dir);
    };
    const out = await playAcross(before, counted, n);
    expect(out.first, `at ${n}`).toBeNull();
    opened.push(count);
  }
  expect(points).toBe(41);
  expect(opened.slice(0, 40).every((c) => c === 1)).toBe(true);
  expect(opened[40]).toBe(0);
  expect(opened.reduce((a, b) => a + b, 0)).toBe(40);
});
