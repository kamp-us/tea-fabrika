// LK7, the link walk: at least 30 moves on the link fixture, each drawn from what is possible at the state the walk has folded: a linked of a drawn signer,
// site and id, a revoke, a grant of kind human and a start-over, with sites and ids drawn from small sets so links meet. After each move the project's
// answer, its links, and for every human `accounts` and for every account the walk can meet `behind`, equal the model's. It runs in memory on every pull
// request.
import { expect, it } from "@effect/vitest";
import { Effect, Result } from "effect";

import { answer, humanId, kept, sceneTexture } from "./History.test-support.ts";
import { SEED } from "./Keys.test-support.ts";
import {
  accountsExpected,
  accountsHeld,
  behindExpected,
  HUMANS,
  linksExpected,
  linksWhole,
  linkTexture,
  signedL,
  verdictOf,
  walkAccountsOf,
  walkFor,
} from "./Links.test-support.ts";

const LENGTH = 30;

// LK7. Plant: let `accounts` list links whose key is out (red); answer `behind` with the first link ever of the account, not the one here (a relink step is
// red).
it.effect.prop(
  "LK7 the walk: after each of at least 30 drawn moves, linked, revoke, a grant of kind human and a start-over, the project's answer, its links, accounts for every human and behind for every account the walk meets equal the model's, and the walk lands a link, a relink of an account whose link went, AccountKnown, SiteLinked, a revoke that takes a link out and a start-over",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.sync(() => {
      const { l, drawn, steps } = walkFor(scene, draw, LENGTH);
      const { ctx } = l;
      const accounts = walkAccountsOf(drawn);
      let project = l.project;

      expect(steps.length, "the walk is long enough").toBeGreaterThanOrEqual(LENGTH);

      for (const [index, step] of steps.entries()) {
        const label = `step ${index}: ${JSON.stringify(step.move)}`;
        const result = project.apply(kept(signedL(ctx, step.move), l.at));

        expect(answer(result), `${label}: the answer`).toBe(verdictOf(step.verdict));

        if (Result.isFailure(result) || step.verdict._ !== "ok") {
          continue;
        }

        project = result.success;

        const state = step.verdict.state;

        expect(linksWhole(project), `${label}: the links`).toEqual(linksExpected(ctx, state));

        for (const h of HUMANS) {
          expect(accountsHeld(project, humanId(ctx, h)), `${label}: accounts ${h}`).toEqual(
            accountsExpected(state, h),
          );
        }

        for (const account of accounts) {
          expect(project.behind(account), `${label}: behind ${account.site} ${account.id}`).toEqual(
            behindExpected(ctx, state, account.site, account.id),
          );
        }
      }

      const answers = new Set(steps.map((step) => `${step.move._} ${verdictOf(step.verdict)}`));

      expect(answers.has("link ok"), "a link lands").toBe(true);
      expect(answers.has("link AccountKnown"), "a link meets an account here").toBe(true);
      expect(answers.has("link SiteLinked"), "a link meets a site its human linked").toBe(true);
      expect(answers.has("inviteGrant ok"), "a start-over lands").toBe(true);
      expect(
        steps.some((step) => step.move._ === "revoke" && step.takesOut),
        "a revoke takes a link out",
      ).toBe(true);
      expect(
        steps.some((step) => step.move._ === "inviteGrant" && step.takesOut),
        "a start-over takes a link out",
      ).toBe(true);
      expect(
        steps.some((step) => step.relinks),
        "an account whose link went links again",
      ).toBe(true);
    }),
  { arbitrary: { runs: 10, seed: SEED } },
);
