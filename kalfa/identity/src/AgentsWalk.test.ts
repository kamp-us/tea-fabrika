// AG7, the agent walk: 30 moves on the invite fixture, each drawn from what is possible at the state the walk has folded: a joined, a left, a grant of kind
// agent or human, and a revoke, with ids, names and signers drawn so they meet. After each move the project's answer, its agents, and for every human and
// every drawn name `agentsFor` and `agent`, equal the model's. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Result } from "effect";

import {
  agentsExpected,
  agentsForExpected,
  agentsForHeld,
  agentsWhole,
  HUMANS,
  KEYED,
  senderExpected,
  signedW,
  verdictOf,
  walkFor,
} from "./Agents.test-support.ts";
import { answer, humanId, kept, sceneTexture } from "./History.test-support.ts";
import { SEED } from "./Keys.test-support.ts";

const LENGTH = 30;

// AG7. Plant: drop the name check from `#join` (the NameTaken step lands); read presence from `leftBy` alone (a revoke step is red); let `agentsFor` list gone agents (red); give a keyed agent's `agent` answer no `key`
// (red).
it.effect.prop(
  "AG7 the walk: after each of 30 drawn moves, joined, left, a grant of kind agent or human and a revoke, the project's answer, its agents, and for every human and every drawn name agentsFor and agent equal the model's, and the walk lands a joined, a left, a revoke that takes a summoned agent out and a joined that is NameTaken",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { a, steps } = walkFor(scene, LENGTH);
      const { ctx } = a;
      const names = [...ctx.agentNames, KEYED.A.name, KEYED.A2.name];
      let project = a.project;
      const landed = new Set<string>();

      for (const [index, step] of steps.entries()) {
        const label = `step ${index}: ${JSON.stringify(step.move)}`;
        const result = project.apply(kept(signedW(ctx, step.move), a.at));

        expect(answer(result), `${label}: the answer`).toBe(verdictOf(step.verdict));

        if (Result.isFailure(result) || step.verdict._ !== "ok") {
          continue;
        }

        landed.add(step.move._);
        project = result.success;

        const state = step.verdict.state;

        expect(agentsWhole(project), `${label}: the agents`).toEqual(agentsExpected(ctx, state));

        for (const h of HUMANS) {
          const human = humanId(ctx, h);

          expect(agentsForHeld(project, human), `${label}: agentsFor ${h}`).toEqual(
            agentsForExpected(ctx, state, h),
          );

          for (const name of names) {
            expect(project.agent(human, name), `${label}: agent ${h} ${name}`).toEqual(
              senderExpected(ctx, state, h, name),
            );
          }
        }
      }

      expect(
        [...landed].filter((move) => move === "join" || move === "leave").sort(),
        "a joined and a left land",
      ).toEqual(["join", "leave"]);
      expect(
        steps.some((step) => step.takesOut),
        "a revoke takes a summoned agent out with its key",
      ).toBe(true);
      expect(
        steps.some((step) => step.move._ === "join" && verdictOf(step.verdict) === "NameTaken"),
        "a joined meets the name of an agent here",
      ).toBe(true);
    }),
  { arbitrary: { runs: 10, seed: SEED } },
);
