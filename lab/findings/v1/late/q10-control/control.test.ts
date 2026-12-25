/** Control for question 10: count the real switches with plain loops. No app is opened, no playAcross is used. */
import { expect, it } from "vitest";

import { script } from "../../study/reservations/client/script.ts";

it("counts 40 real switches over the 41 points, and the last point does not switch", () => {
  const moves = script.length;
  const switched: Array<number> = [];
  // The change tests try every point n from 0 to moves, both ends included.
  for (let n = 0; n <= moves; n++) {
    // The client switches only when it is about to play move n. Moves run from 0 to moves - 1.
    let hit = false;
    for (let i = 0; i < moves; i++) if (i === n) hit = true;
    if (hit) switched.push(n);
  }
  expect(moves).toBe(40);
  expect(switched.length).toBe(40);
  expect(switched.includes(moves)).toBe(false);
  expect(switched[0]).toBe(0);
  expect(switched.at(-1)).toBe(39);
});
