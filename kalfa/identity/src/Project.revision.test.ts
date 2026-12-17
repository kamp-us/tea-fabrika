// A7: the revision counts accepted changes and cannot be changed by a caller.
import { expect, it } from "@effect/vitest";
import { Effect, Result } from "effect";

import {
  finalFixture,
  historyFor,
  kept,
  sceneTexture,
  startProject,
} from "./History.test-support.ts";
import { SEED } from "./Keys.test-support.ts";

// A7. Plant: start at 0; skip the count in the revoke path.
it.effect.prop(
  "A7 revision: created gives a project at revision 1, each accepted apply one more, a refusal none, and the field is frozen",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, steps } = historyFor(scene);
      let project = startProject(ctx);
      const reached = { grant: 0, revoke: 0 };

      expect(project.revision, "created gives 1").toBe(1);

      for (const step of steps) {
        const before = project.revision;
        const applied = project.apply(kept(step.signed));

        expect(project.revision, "apply never changes the project it is called on").toBe(before);

        if (Result.isSuccess(applied)) {
          expect(applied.success.revision, `an accepted ${step.move._} is one more`).toBe(
            before + 1,
          );
          project = applied.success;

          if (step.move._ === "grant" || step.move._ === "revoke") {
            reached[step.move._] += 1;
          }
        }
      }

      expect(project.revision, "the count of accepted changes, and the created").toBe(
        1 + steps.filter((step) => step.verdict._ === "ok").length,
      );
      expect(Reflect.set(project, "revision", 0), "the field is frozen").toBe(false);
      expect(project.revision).toBe(1 + reached.grant + reached.revoke);

      // Both paths are reached across the history and the fixture: a grant and a revoke each count once.
      const fixture = finalFixture(scene);

      expect(fixture.project.revision, "the fixture's created, grants and revokes").toBe(
        fixture.signed.length,
      );
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);
