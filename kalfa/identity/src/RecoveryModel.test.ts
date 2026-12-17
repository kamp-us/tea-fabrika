// V3, the model with recoveries: every recovery history answers what the model of `Recovery.test-support.ts` answers at every step, and holds the keys,
// humans, agents and invites the model holds. The model finds when each human's keys last changed by comparing each key's number and why it is out between
// steps, never by object identity. It runs in memory on every pull request. V3.1 checks that the histories reached every answer an `added` can get.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { agentsFor, agentsHeld, keysFor, keysHeld, sceneTexture } from "./History.test-support.ts";
import { humansFor, humansHeld, invitesFor, invitesHeld } from "./Invite.test-support.ts";
import { SEED } from "./Keys.test-support.ts";
import {
  type RState,
  recoveryHistoryFor,
  runRecoveryHistory,
  verdictOf,
} from "./Recovery.test-support.ts";

/** Every class the histories of V3 reached: an `added`'s path and answer. */
const reached = new Set<string>();

/** The path an `added` takes: by a sheet, by a key of kind human, or by another key, as the model holds the signer before the step. */
const pathOf = (state: RState, signer: number): string => {
  const kind = state.model.rows.find((row) => row.n === signer)?.kind;

  return kind === "recovery" ? "recovery" : kind === "human" ? "new sheet" : "other";
};

// V3. Plant: find the last change by comparing list lengths (a revoke after `seen` lands); check SeenAhead after KeyKnown (a drawn `seen` past the head with a
// used key is KeyKnown).
it.effect.prop(
  "V3 model: for every recovery history, each step's answer, and the keys, humans, agents and invites after it, are the model's",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { r, steps, states } = recoveryHistoryFor(scene);
      const runs = runRecoveryHistory(r, steps);

      for (const [index, step] of steps.entries()) {
        const want = verdictOf(step.verdict);
        const run = runs[index] ?? expect.fail("a run per step");
        const state = states[index] ?? expect.fail("a state per step");
        const before = states[index - 1] ?? r.state;

        if (step.move._ === "added") {
          reached.add(`${pathOf(before, step.move.signer)}: ${want}`);
        }

        expect(run.answer, `step ${index}: ${JSON.stringify(step.move)}`).toBe(want);
        expect(run.project.revision, `step ${index}: the revision`).toBe(state.revision);
        expect(
          {
            keys: keysHeld(run.project),
            humans: humansHeld(run.project),
            agents: agentsHeld(run.project),
            invites: invitesHeld(run.project),
          },
          `step ${index}: what the project holds`,
        ).toEqual({
          keys: keysFor(r.ctx, state.model),
          humans: humansFor(r.ctx, state.model),
          agents: agentsFor(r.ctx, state.model),
          invites: invitesFor(r.ctx, state.model),
        });
      }
    }),
  { arbitrary: { runs: 60, seed: SEED } },
);

it("V3.1 scenario: the histories of V3 reached every answer a recovery and a new sheet can get, and an added signed by a key that is out or of another kind", () => {
  // scenario: a count over V3's own runs; it says the walker's weights reach every class at 60 runs.
  const want = [
    "recovery: ok",
    "recovery: NoDevice",
    "recovery: SeenAhead",
    "recovery: KeysChanged",
    "recovery: KeyKnown",
    "new sheet: ok",
    "new sheet: DeviceCarried",
    "new sheet: SeenAhead",
    "new sheet: KeysChanged",
    "new sheet: KeyKnown",
    "recovery: KeyOut",
    "other: NotHuman",
  ];

  expect(
    want.filter((each) => !reached.has(each)),
    "every class was reached",
  ).toEqual([]);
});
