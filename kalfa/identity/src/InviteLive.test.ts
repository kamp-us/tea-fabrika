// V2, live above through start-overs (2112's Q7 over invite histories): after every step of every invite history, and in the start-over scene, no client key
// that is in has a granter that is not in, no key that is not in gets a sender, every human has exactly one sheet in, and no public key appears twice across
// the keys, the invites and the keys and sheets that wait on an accepted invite. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import { kept, sceneTexture } from "./History.test-support.ts";
import {
  inviteFixture,
  inviteGrant,
  inviteTexture,
  signedAny,
  startOverScene,
} from "./Invite.test-support.ts";
import { inviteHistoryFor, runInviteHistory } from "./InviteWalk.test-support.ts";
import { InviteState, type Kind, Origin, State } from "./Key.ts";
import { SEED } from "./Keys.test-support.ts";
import type { Project } from "./Project.ts";

const CLIENT_KINDS: ReadonlyArray<Kind> = ["window", "agent", "computer", "command"];

/** What does not hold in a project: one line per broken rule, none when all hold. */
const broken = (project: Project): ReadonlyArray<string> => {
  const found: Array<string> = [];

  for (const key of project.keys) {
    const isIn = State.guards.in(key.state);

    if (
      isIn &&
      CLIENT_KINDS.some((kind) => kind === key.kind) &&
      Origin.guards.granted(key.origin)
    ) {
      const granter = project.key(key.origin.grantedBy);

      if (!Option.exists(granter, (each) => State.guards.in(each.state))) {
        found.push(`a ${key.kind} key is in under a granter that is not in`);
      }
    }

    if (!isIn && Option.isSome(project.sender(key.id))) {
      found.push(`a ${key.kind} key that is not in gets a sender`);
    }
  }

  for (const human of project.humans) {
    const sheets = project.keys.filter(
      (key) => key.human === human.id && key.kind === "recovery" && State.guards.in(key.state),
    ).length;

    if (sheets !== 1) {
      found.push(`a human has ${sheets} sheets in`);
    }
  }

  const texts = [
    ...project.keys.map((key) => key.id),
    ...project.invites.flatMap((invite) =>
      InviteState.guards.accepted(invite.state)
        ? [invite.id, invite.state.key, ...Option.toArray(invite.state.sheet)]
        : [invite.id],
    ),
  ];

  if (new Set(texts).size !== texts.length) {
    found.push("a public key is used twice");
  }

  return found;
};

// V2. Plant: start over only keys of kind human (a client key in under a granter that started over); let a direct grant take a waiting key (the once line).
it.effect.prop(
  "V2 live above: after every step of every invite history, and after each start-over of the start-over scene, no client key that is in has a granter that is not in, no key that is not in gets a sender, every human has exactly one sheet in, and no public key is used twice",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const { ctx, steps } = inviteHistoryFor(scene);

      for (const [index, { project }] of runInviteHistory(ctx, steps).entries()) {
        expect(broken(project), `step ${index}: ${JSON.stringify(steps[index]?.move)}`).toEqual([]);
      }

      const { before, S, at } = startOverScene(inviteFixture(scene, time.t0));

      for (const signer of [0, S.device]) {
        const after = before.project.apply(
          kept(signedAny(before.ctx, inviteGrant(signer, S.key, S.invite)), at),
        );

        expect(
          Result.isSuccess(after) ? broken(after.success) : ["the start-over was refused"],
          `(s) by ${signer}`,
        ).toEqual([]);
      }
    }),
  { arbitrary: { runs: 60, seed: SEED } },
);
