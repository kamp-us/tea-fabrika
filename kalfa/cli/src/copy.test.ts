// Ticket 3504, kalfa/cli (new work): D1 of the approved plan, for `decide` (internal/copy.ts):
// which copy of `@kalfa/cli` runs. It is a pure function of the facts: whether the person said to skip, the running
// copy's folder, and the nearest installed copy.
//
// What the code does, as this law holds it to (the plan's "The shape"): a skip runs this copy; no nearest copy runs this
// one; a nearest copy whose folder is this one's runs this one (the guard against running forever); another copy with a bin
// is deferred to; another with no bin is `broken`, and this one runs with a warning.
import { expect, it } from "@effect/vitest";

import { Facts, given, model } from "./copy.test-support.ts";
import { decide } from "./internal/copy.ts";

const check = { arbitrary: { seed: 119120, runs: 100 } };

// D1. Plants: defer whenever a nearest copy is found: red on the case where it is this copy (it would run itself for ever);
// let `skip` lose to a found copy: red on every skip with another copy.
it.prop(
  "D1: decide runs this copy on a skip, with no nearest copy and when the nearest is this one, defers to another copy with a bin, and calls another without one broken",
  { facts: Facts },
  ({ facts }) => {
    const got = decide(given(facts));
    const wanted = model(facts);

    expect(got._tag).toBe(wanted._tag);

    if (got._tag === "defer") {
      expect(got.bin).toBe(wanted.bin);
    }

    if (got._tag === "broken") {
      expect(got.reason).toBe(wanted.reason);
    }
  },
  check,
);
