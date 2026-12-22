// The remote match of `kalfa records search` (ticket 3667, .kalfa/quests/records-search-PLAN.md, law L23): two remotes
// name one repo when both, cut to `host/path`, are equal, the host's case aside.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";

import {
  NEAR,
  nearMiss,
  otherCase,
  repoNames,
  spell,
  SPELLINGS,
} from "./cli.search.test-support.ts";
import { pick } from "./Records.files.test-support.ts";
import { sameRepo } from "./Search.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { seed: 3667, runs: runsFor({ fast, full }) },
});

// Plant: lower-case the whole path instead of the host.
it.prop(
  "L23 property: `sameRepo` is symmetric, holds for every pair of spellings of one repo with the host in either case, and fails for every near miss",
  {
    name: repoNames,
    a: pick(SPELLINGS),
    b: pick(SPELLINGS),
    flip: pick([true, false]),
    near: pick(NEAR),
  },
  ({ name, a, b, flip, near }) => {
    const one = spell(name, a);
    const other = spell(flip ? otherCase(name) : name, b);
    const miss = nearMiss(name, near);

    expect(sameRepo(one, other), `${one} ~ ${other}`).toBe(true);
    expect(sameRepo(other, one), `${other} ~ ${one}`).toBe(true);
    expect(sameRepo(one, miss), `${one} !~ ${miss}`).toBe(false);
    expect(sameRepo(miss, one), `${miss} !~ ${one}`).toBe(false);
  },
  check(100, 500),
);
