// V5, over rotate histories: the rotate scene, then 8 to 15 drawn moves of grants, revokes, own invites, start-overs, recoveries, new sheets and rotates of any
// key, to a key fresh or used, signed by the new key, an old key or a stranger, with the right stamp or not, then a fixed tail: h1's new window rotates twice,
// h1's sheet recovers with `seen` one before the second rotate, and another device revokes the device that granted the window. After every step each answer,
// the keys and the agents equal the model's, and 2112's Q7, 2113's V2 and 2114's V4 rules hold. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import { agentsHeld, keysFor, keysHeld, sceneTexture } from "./History.test-support.ts";
import { humansFor, humansHeld, invitesFor, invitesHeld } from "./Invite.test-support.ts";
import { InviteState, type Kind, Origin, State } from "./Key.ts";
import { SEED } from "./Keys.test-support.ts";
import type { Project } from "./Project.ts";
import {
  agentsForX,
  rotateHistoryFor,
  runRotateHistory,
  verdictOf,
} from "./Rotate.test-support.ts";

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

/** The keys and agents a landed rotate moved: every key and agent of `after` that is not the very value of `before`, by id. */
const movedBy = (before: Project, after: Project): ReadonlyArray<string> => [
  ...after.keys.filter((key, index) => before.keys[index] !== key).map((key) => `key ${key.id}`),
  ...after.agents
    .filter((agent, index) => before.agents[index] !== agent)
    .map((agent) => `agent ${agent.id}`),
  ...after.humans
    .filter((human, index) => before.humans[index] !== human)
    .map((human) => `human ${human.id}`),
  ...after.invites
    .filter((invite, index) => before.invites[index] !== invite)
    .map((invite) => `invite ${invite.id}`),
];

// V5. Plant: give the next key `granted { grantedBy: old }` (the tail's revoke leaves it in under a device that is out); put out every client key of that
// human (the model line); build the project in `#rotate` without `#with` (h1's keys last changed is not moved, and the tail's added lands); check KeyKnown
// before OtherSender (a drawn rotate that hits both gets the other reason).
it.effect.prop(
  "V5 rotate histories: after every step of every rotate history, each answer, the keys, the agents, the humans and the invites equal the model's, no client key that is in has a granter that is not in, no key that is not in gets a sender, every human has one sheet in, no public key is used twice, and a rotate that lands moves only its old key, its new key and the old key's agent; the tail's two rotates land, its added is KeysChanged and its revoke lands",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { s, steps, states, tailFrom } = rotateHistoryFor(scene);
      const { ctx } = s;
      const runs = runRotateHistory(s, steps);

      expect(broken(s.project), "the scene").toEqual([]);

      let before = s.project;

      for (const [index, { answer, project }] of runs.entries()) {
        const step = steps[index] ?? expect.fail("a step");
        const model = (states[index] ?? expect.fail("a state")).model;
        const note = `step ${index}: ${JSON.stringify(step.move)}`;

        expect(answer, `${note}: the answer`).toBe(verdictOf(step.verdict));
        expect(keysHeld(project), `${note}: the keys`).toEqual(keysFor(ctx, model));
        expect(agentsHeld(project), `${note}: the agents`).toEqual(agentsForX(ctx, model));
        expect(humansHeld(project), `${note}: the humans`).toEqual(humansFor(ctx, model));
        expect(invitesHeld(project), `${note}: the invites`).toEqual(invitesFor(ctx, model));
        expect(broken(project), note).toEqual([]);

        if (step.move._ === "rotate" && answer === "ok") {
          const old = ctx.world(step.move.key).key;
          const agent = before.agents
            .filter((each) => Option.contains(each.key, old))
            .map((each) => `agent ${each.id}`);

          expect(movedBy(before, project), `${note}: what the rotate moved`).toEqual([
            `key ${old}`,
            `key ${ctx.world(step.move.next).key}`,
            ...agent,
          ]);
        }

        before = project;
      }

      // The tail's answers by move, so the chain, the KeysChanged line and the cascade are reached in every run.
      const tail = steps
        .slice(tailFrom)
        .map((each, index) => `${each.move._} ${runs[tailFrom + index]?.answer ?? "none"}`)
        .filter((each) => !each.startsWith("grant"));

      expect(
        tail.slice(-4),
        "the tail: two rotates land, the added is KeysChanged, the revoke lands",
      ).toEqual(["rotate ok", "rotate ok", "added KeysChanged", "revoke ok"]);
    }),
  { arbitrary: { runs: 40, seed: SEED } },
);
