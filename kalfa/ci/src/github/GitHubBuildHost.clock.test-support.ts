// The generators of ticket 2939's classes (ao) to (as), which G15 in `GitHubBuildHost.clock.test.ts` reads: how far GitHub's clock is off the host's,
// where a change lands against the reader's join, and what the reader's first poll meets.
import { Arbitrary } from "effect";

import { between, HEX, LOWER, pick, text } from "../BuildHost.test-support.ts";
import type { Trouble } from "./GitHubBuildHost.test-support.ts";

/**
 * Ticket 2939's classes (ao) to (as). (ao): GitHub's clock minus the host's, in ms, from four bands picked evenly, both signs in each: 0, inside a second,
 * seconds (1,000 itself drawn) and hours. (ap): a millisecond for each place a change lands on GitHub's clock against the true join: just after it, in the
 * next whole second, two or more whole seconds before the join's own second. (aq): what the reader's first poll meets: nothing, or one of G13's
 * troubles, and how long each request takes to reach GitHub, which stamps and dates it then. (ar): the `date` GitHub sends. (as): the join's millisecond
 * in its host second; which run changes is each of G15's rows.
 */
export const skewTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  word: text(LOWER, 1, 12),
  // (ao)
  band: pick(["none", "inside a second", "seconds", "hours"] as const),
  ahead: pick([true, false]),
  inSecond: between(1, 999),
  seconds: between(1000, 59_999),
  hours: between(3_600_000, 21_600_000),
  // (ap)
  justAfter: between(1, 999),
  nextSecond: between(0, 999),
  before: between(1001, 30_000),
  // (aq)
  first: pick<Trouble | "answers">([
    "answers",
    { kind: "status", status: 500 },
    { kind: "drop" },
    { kind: "login", over: "Unavailable" },
  ]),
  network: between(0, 900),
  // (ar)
  dates: pick(["sent", "none", "unreadable"] as const),
  // (as)
  joinMillis: between(0, 999),
  verdicts: Arbitrary.array(pick([true, false]), { minLength: 3, maxLength: 3 }),
});

type SkewTexture = typeof skewTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** (ao)'s skew, in ms: GitHub's clock minus the host's. */
export const skewOf = (texture: SkewTexture): number => {
  const size =
    texture.band === "none"
      ? 0
      : texture.band === "inside a second"
        ? texture.inSecond
        : texture.band === "seconds"
          ? texture.seconds
          : texture.hours;

  return texture.ahead ? size : -size;
};
