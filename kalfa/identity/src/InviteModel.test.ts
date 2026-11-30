// V1, the model with invites: every invite history, with `historyFor`'s moves mixed in and the clock stepping by nothing, minutes or more than a day, answers
// what the model of `Invite.test-support.ts` answers at every step, and holds the keys, humans, agents and invites the model holds. It runs in memory on every
// pull request. V1.1 checks that the histories reached every reason an invite, an accept or an invite grant can get.
import { expect, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import {
  agentsFor,
  agentsHeld,
  answer,
  keysFor,
  keysHeld,
  kept,
  sceneTexture,
  startProject,
} from "./History.test-support.ts";
import { humansFor, humansHeld, invitesFor, invitesHeld, verdictAnswer } from "./Invite.test-support.ts";
import { inviteHistoryFor } from "./InviteWalk.test-support.ts";
import { SEED } from "./Keys.test-support.ts";

/** Every answer the histories of V1 reached, and every kind of move. */
const reached = new Set<string>();

// V1. Plant: check `NoSheet` after `KeyKnown` (a drawn accept that hits both gets the other reason); decide the day from the invite's time rather than the
// kept time (late accepts land).
it.effect.prop(
  "V1 model: for every invite history, each step's answer, and the keys, humans, agents and invites after it, are the model's",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, steps, models } = inviteHistoryFor(scene);
      let project = startProject(ctx);

      for (const [index, step] of steps.entries()) {
        const result = project.apply(kept(step.signed, step.at));
        const want = verdictAnswer(step.verdict);
        const model = models[index] ?? expect.fail("a model per step");

        reached.add(`${step.move._}: ${want}`);

        expect(answer(result), `step ${index}: ${JSON.stringify(step.move)} at ${step.at}`).toBe(want);
        project = Result.isSuccess(result) ? result.success : project;

        expect(
          {
            keys: keysHeld(project),
            humans: humansHeld(project),
            agents: agentsHeld(project),
            invites: invitesHeld(project),
          },
          `step ${index}: what the project holds`,
        ).toEqual({
          keys: keysFor(ctx, model),
          humans: humansFor(ctx, model),
          agents: agentsFor(ctx, model),
          invites: invitesFor(ctx, model),
        });
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

it("V1.1 scenario: the histories of V1 reached every answer an invite, an accept and an invite grant can get", () => {
  // scenario: a count over V1's own runs; it says the walker's weights reach every class at 100 runs.
  const want = [
    "invite: ok",
    "invite: HumanKnown",
    "invite: UnknownHuman",
    "invite: OtherHuman",
    "invite: KeyKnown",
    "accept: ok",
    "accept: BadSignature",
    "accept: OtherProject",
    "accept: UnknownInvite",
    "accept: InviteExpired",
    "accept: InviteTaken",
    "accept: WrongKind",
    "accept: NoSheet",
    "accept: SheetCarried",
    "accept: KeyKnown",
    "accept: KeyOut",
    "inviteGrant: ok",
    "inviteGrant: UnknownInvite",
    "inviteGrant: NotAccepted",
    "inviteGrant: KeyKnown",
    "inviteGrant: WrongKind",
    "inviteGrant: HumanKnown",
    "inviteGrant: OtherHuman",
    "grant: KeyKnown",
    "grant: ok",
    "revoke: ok",
  ];

  expect(
    want.filter((each) => !reached.has(each)),
    "every answer was reached",
  ).toEqual([]);
});
