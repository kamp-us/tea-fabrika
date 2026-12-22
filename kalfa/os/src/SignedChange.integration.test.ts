// J1 on the project as `node.ts` opens it: a real file, with the rules the installed host has and no others.
import { it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect } from "effect";

import { installed } from "./Installed.test-support.ts";
import { moments, stillIn } from "./SignedChange.test-support.ts";
import { fixture } from "./Tree.test-support.ts";

// Plant: leave the check out of the transaction that saves the change.
it.live.prop(
  "J1 the installed project takes a signed change only from a computer that is still in the project",
  moments,
  ({ draw, ...at }) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const project = yield* installed(f);
      yield* stillIn(f, project.raw, project, at);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 25, full: 60 }) } },
);
