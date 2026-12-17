// V1, the model with invites: every invite history, with `historyFor`'s moves mixed in and the clock stepping by nothing, minutes or more than a day, answers
// what the model of `Invite.test-support.ts` answers at every step, and holds the keys, humans, agents and invites the model holds. It runs in memory on every
// pull request. V1.1 checks that the histories reached every class the plan names: each reason, each kind of invite, each bend of an accept, and an accept kept
// behind its invite's time.
import { expect, it } from "@effect/vitest";
import { Effect, Result } from "effect";

import {
  agentsFor,
  agentsHeld,
  answer,
  keysFor,
  keysHeld,
  kept,
  type Model,
  modelCreated,
  sceneTexture,
  startProject,
} from "./History.test-support.ts";
import {
  humansFor,
  humansHeld,
  invitesFor,
  invitesHeld,
  verdictAnswer,
} from "./Invite.test-support.ts";
import { inviteHistoryFor, type TimedStep } from "./InviteWalk.test-support.ts";
import { SEED } from "./Keys.test-support.ts";

/** Every class the histories of V1 reached: a move's kind and answer, and for an invite move the kind of invite, the bend and the time. */
const reached = new Set<string>();

/**
 * The classes one step reaches: its kind and answer; for an invite, an accept or an invite grant, also what the invite brings (`never` for one the project never
 * had); for a bent accept, its bend; and for an accept kept behind its invite's time, that.
 */
const classesOf = (step: TimedStep, before: Model, want: string): ReadonlyArray<string> => {
  const move = step.move;
  const classes = [`${move._}: ${want}`];

  if (move._ === "invite") {
    return [...classes, `${move._} ${move.brings._}: ${want}`];
  }

  if (move._ !== "accept" && move._ !== "inviteGrant") {
    return classes;
  }

  const invite = before.invites.find((each) => each.n === move.invite);
  const brings = invite?.brings._ ?? "never";

  if (move._ === "inviteGrant") {
    return [...classes, `${move._} ${brings}: ${want}`];
  }

  return [
    ...classes,
    move.bent === undefined ? `${move._} ${brings}: ${want}` : `${move._} [${move.bent}]: ${want}`,
    ...(invite !== undefined && step.at < invite.invitedAt
      ? [`accept behind its invite's time: ${want}`]
      : []),
  ];
};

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

        for (const each of classesOf(step, models[index - 1] ?? modelCreated, want)) {
          reached.add(each);
        }

        expect(answer(result), `step ${index}: ${JSON.stringify(step.move)} at ${step.at}`).toBe(
          want,
        );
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

it("V1.1 scenario: the histories of V1 reached every class the plan names: each answer an invite, an accept and an invite grant can get, each kind of invite, each bend of an accept, and an accept kept behind its invite's time", () => {
  // scenario: a count over V1's own runs; it says the walker's weights reach every class at 100 runs.
  const want = [
    "invite newHuman: ok",
    "invite sameHuman: ok",
    "invite ownKey: ok",
    "invite newHuman: HumanKnown",
    "invite sameHuman: UnknownHuman",
    "invite ownKey: OtherHuman",
    "invite: KeyKnown",
    "accept newHuman: ok",
    "accept sameHuman: ok",
    "accept ownKey: ok",
    "accept [envelope names another key]: BadSignature",
    "accept [envelope signed over another text]: BadSignature",
    "accept [another project]: OtherProject",
    "accept [invite signature by another key]: BadSignature",
    "accept [invite signature over another key]: BadSignature",
    "accept [invite signature over another project]: BadSignature",
    "accept [invite signature over the bare key id]: BadSignature",
    "accept [invite signature over a sign-in text]: BadSignature",
    "accept never: UnknownInvite",
    "accept: InviteExpired",
    "accept: InviteTaken",
    "accept newHuman: WrongKind",
    "accept sameHuman: WrongKind",
    "accept ownKey: WrongKind",
    "accept newHuman: NoSheet",
    "accept sameHuman: NoSheet",
    "accept ownKey: SheetCarried",
    "accept: KeyKnown",
    "accept: KeyOut",
    "accept behind its invite's time: ok",
    "inviteGrant newHuman: ok",
    "inviteGrant sameHuman: ok",
    "inviteGrant ownKey: ok",
    "inviteGrant never: UnknownInvite",
    "inviteGrant: NotAccepted",
    "inviteGrant: KeyKnown",
    "inviteGrant: WrongKind",
    "inviteGrant newHuman: HumanKnown",
    "inviteGrant ownKey: OtherHuman",
    "grant: KeyKnown",
    "grant: ok",
    "revoke: ok",
  ];

  expect(
    want.filter((each) => !reached.has(each)),
    "every class was reached",
  ).toEqual([]);
});
