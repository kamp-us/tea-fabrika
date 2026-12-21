// O1 and V4, over recovery histories: the recovery scene, then 8 to 15 drawn moves of grants, revokes, own invites, start-overs, recoveries and new sheets by
// either human, with `seen` drawn at the head, past it and behind it. O1: a sheet's key comes in only by its own human. V4: 2112's Q7 and 2113's V2 rules hold
// after every step. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import { sceneTexture } from "./History.test-support.ts";
import { InviteState, type Kind, Origin, State } from "./Key.ts";
import { SEED } from "./Keys.test-support.ts";
import type { Project } from "./Project.ts";
import { recoveryHistoryFor, runRecoveryHistory } from "./Recovery.test-support.ts";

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

// O1. Plant: give a new sheet to the first human, not the signer's; let `granted` take kind recovery (widen the literal: the walker's kind forms land).
it.effect.prop(
  "O1 a sheet's key comes in only by its own human: over every recovery history, for every key of kind recovery in the project, the first kept change that named its public key was signed by a key that is, or becomes, of the sheet's human",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { r, steps } = recoveryHistoryFor(scene);
      const runs = runRecoveryHistory(r, steps);
      const project = runs.at(-1)?.project ?? r.project;
      const keptValues = [
        ...r.signed,
        ...steps.filter((_, index) => runs[index]?.answer === "ok").map((each) => each.signed),
      ];

      for (const sheet of project.keys.filter((key) => key.kind === "recovery")) {
        const first = keptValues.find((signed) => signed.body.includes(sheet.id));
        const signer =
          first === undefined ? undefined : Option.getOrUndefined(project.key(first.key));

        expect(signer?.human, `the sheet ${sheet.id}: the first change that named it`).toBe(
          sheet.human,
        );
      }
    }),
  { arbitrary: { runs: 60, seed: SEED } },
);

// V4. Plant: take out only kinds human and recovery on a recovery; leave the old sheet in on a new sheet (the one-sheet line).
it.effect.prop(
  "V4 live above through recoveries: after every step of every recovery history, no client key that is in has a granter that is not in, no key that is not in gets a sender, every human has exactly one sheet in, and no public key is used twice",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { r, steps } = recoveryHistoryFor(scene);

      expect(broken(r.project), "the scene").toEqual([]);

      for (const [index, { project }] of runRecoveryHistory(r, steps).entries()) {
        expect(broken(project), `step ${index}: ${JSON.stringify(steps[index]?.move)}`).toEqual([]);
      }
    }),
  { arbitrary: { runs: 60, seed: SEED } },
);
