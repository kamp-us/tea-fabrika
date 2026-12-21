// AG1 to AG5, AG9 and A9, a summoned agent joins and leaves: a `joined` lands as a summoned agent with no key, joins that meet an agent by id or name are
// refused or land as the plan lists, the gates every signed change meets, a `left` lands and frees the name and never the id, leaves are refused in the plan's
// order, `agent` gives a keyed agent the very sender its key gets, and every value a summon or a leave makes is frozen. They run in memory on every pull
// request, on the agent scene (the invite fixture with summoned agents here and gone), so every class is reached in every run; the draw varies the keys, the
// ids, the names and the times.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import {
  type AFixture,
  agentScene,
  agentsExpected,
  agentsForExpected,
  agentsForHeld,
  agentsWhole,
  fresh,
  gateProbes,
  HUMANS,
  joinProbes,
  KEYED,
  join,
  leaveProbes,
  recovered,
  senderExpected,
  signedW,
  startedOver,
  type Summons,
  tryOn,
  tryW,
  judgeW,
  validJoins,
  validLeaves,
  verdictOf,
  type WMove,
} from "./Agents.test-support.ts";
import { holdings } from "./Frozen.test-support.ts";
import { answer, humanId, kept, N, sceneTexture } from "./History.test-support.ts";
import { AgentName } from "./Ids.ts";
import { H, inviteTexture, V } from "./Invite.test-support.ts";
import { SEED } from "./Keys.test-support.ts";
import type { Project } from "./Project.ts";
import { Sender } from "./Sender.ts";

const runs = (count: number) => ({ arbitrary: { runs: count, seed: SEED } });

/** The human number of a key of the scene that signs a join: h2's device is h2's, every other signer here is h1's. */
const humanOf = (signer: number): number => (signer === V.L2 ? H.h2 : H.h1);

/** The project a move lands at, and the state the model then holds, or a failure of the law. */
const landed = (a: AFixture, move: WMove, note: string): AFixture => {
  const applied = a.project.apply(kept(signedW(a.ctx, move), a.at));
  const verdict = judgeW(a.state, move, a.at);

  if (Result.isFailure(applied) || verdict._ !== "ok") {
    return expect.fail(
      `${note}: the project gave ${answer(applied)} and the model ${verdictOf(verdict)}`,
    );
  }

  return { ...a, project: applied.success, state: verdict.state };
};

/** Each key, human and invite of `after` is the very value it was in `before`, in the same place. */
const sameKeysHumansInvites = (before: Project, after: Project, note: string): void => {
  expect(after.keys.length, `${note}: no key more`).toBe(before.keys.length);
  expect(after.humans.length, `${note}: no human more`).toBe(before.humans.length);
  expect(after.invites.length, `${note}: no invite more`).toBe(before.invites.length);

  for (const [index, key] of before.keys.entries()) {
    expect(after.keys[index], `${note}: key ${index} is the very value it was`).toBe(key);
  }

  for (const [index, human] of before.humans.entries()) {
    expect(after.humans[index], `${note}: human ${index} is the very value it was`).toBe(human);
  }

  for (const [index, invite] of before.invites.entries()) {
    expect(after.invites[index], `${note}: invite ${index} is the very value it was`).toBe(invite);
  }
};

/** A refused move leaves the project it was tried on as it was, and the model agrees with the answer. */
const checkProbe = (
  a: AFixture,
  probe: { cls: string; note: string; move: WMove; reason: string },
): void => {
  const label = `${probe.cls} ${probe.note}`;
  const before = agentsWhole(a.project);

  expect(tryW(a, probe.move), label).toBe(probe.reason);
  expect(verdictOf(judgeW(a.state, probe.move, a.at)), `${label}: the model agrees`).toBe(
    probe.reason,
  );
  expect(agentsWhole(a.project), `${label}: the project tried on is as it was`).toEqual(before);
};

// AG1. Plant: give the agent a key (the no-key line); take `human` from the project's first human, not the signer's (L2's line).
it.effect.prop(
  "AG1 a summon lands: a joined of a fresh id and name signed by D, by L and by h2's device lands at the next revision, the agent is last on agents as summoned with the id, the name, the signer's human, no key, summonedBy the signer and leftBy none, every key, human, invite and other agent is the very value it was, agent(human, name) is the sender with no key, and agentsFor(human) holds it last",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const a = agentScene(scene, time.t0);
      const { ctx } = a;

      for (const { note, move } of validJoins(a)) {
        if (move._ !== "join") {
          return expect.fail("a join");
        }

        const after = landed(a, move, note);
        const project = after.project;
        const human = humanId(ctx, humanOf(move.signer));
        const agent = {
          _tag: "summoned",
          id: move.id,
          name: move.name,
          human,
          key: Option.none(),
          summonedBy: ctx.world(move.signer).key,
          leftBy: Option.none(),
        };

        expect(project.revision, `${note}: the next revision`).toBe(a.project.revision + 1);
        expect(agentsWhole(project).at(-1), `${note}: the agent is last, summoned`).toEqual(agent);
        expect(agentsWhole(project), `${note}: the agents are the model's`).toEqual(
          agentsExpected(ctx, after.state),
        );
        expect(project.agents.length, `${note}: one agent more`).toBe(a.project.agents.length + 1);

        for (const [index, each] of a.project.agents.entries()) {
          expect(project.agents[index], `${note}: agent ${index} is the very value it was`).toBe(
            each,
          );
        }

        sameKeysHumansInvites(a.project, project, note);

        const sender = project.agent(human, move.name);

        expect(sender, `${note}: the sender of the summoned agent`).toEqual(
          Option.some(Sender.cases.agent.make({ id: move.id, name: move.name, actsFor: human })),
        );
        expect(
          Option.exists(sender, (found) => "key" in found),
          `${note}: the sender holds no key`,
        ).toBe(false);
        expect(agentsForHeld(project, human).at(-1), `${note}: agentsFor holds it last`).toEqual(
          agent,
        );
      }
    }),
  runs(10),
);

// AG2. Plant: check only agents that are here for the id (the gone lines land); count a gone agent's name ((j3)'s gone lines are NameTaken); drop the human
// from the name check (A2's line is NameTaken); check the name before the id (the both line is NameTaken); leave summoned agents out of `#grant`'s checks
// ((j4) lands).
it.effect.prop(
  "AG2 joins refused: a joined or a grant of kind agent that meets an agent the project has had gets AgentKnown for any agent's id, keyed or summoned, here or gone, NameTaken for the name of an agent of the same human that is here, lands on a name of the other human or of an agent gone, AgentKnown when it hits both, and leaves the project as it was",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const a = agentScene(scene, time.t0);
      const probes = joinProbes(a);

      expect(new Set(probes.map((probe) => probe.cls)), "every class").toEqual(
        new Set(["(j2)", "(j3)", "(j4)"]),
      );

      for (const probe of probes) {
        checkProbe(a, probe);
      }
    }),
  runs(10),
);

// AG3. Plant: handle `joined` and `left` right after `read`, before the kind check (the NotHuman lines land); let a `recovery` signer through as for `added`
// (its line lands).
it.effect.prop(
  "AG3 the gates: a joined and a left signed by a key of kind window, agent, computer, command or recovery are NotHuman, by a key that is out KeyOut, by a key never had UnknownKey, for the other project OtherProject, and signed over other bytes BadSignature, and the project is as it was",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const a = agentScene(scene, time.t0);

      for (const probe of gateProbes(a)) {
        checkProbe(a, probe);
      }
    }),
  runs(5),
);

/** After a leave of the agent here: its name lands on a new joined and on a grant, its id is AgentKnown. */
const nameFreeIdKept = (a: AFixture, s: Summons, note: string): void => {
  const other = fresh(a.ctx, "af", 1);

  expect(tryW(a, join(N.D, other.id, s.here.name)), `${note}: the name lands on a new joined`).toBe(
    "ok",
  );
  expect(
    tryW(a, {
      _: "grant",
      signer: N.D,
      target: V.FRESH + 500,
      kind: "agent",
      agent: { id: other.id, name: s.here.name },
    }),
    `${note}: the name lands on a grant`,
  ).toBe("ok");
  expect(tryW(a, join(N.D, s.here.id, other.name)), `${note}: the id is never used again`).toBe(
    "AgentKnown",
  );
};

// AG4. Plant: free the id on a leave (the id line lands); accept a `left` only from `summonedBy` (L's line is refused); remove the agent from `agents` (the
// AgentKnown line lands).
it.effect.prop(
  "AG4 a leave lands: a left of the agent here, signed by the key that summoned it or by another key of kind human of its human, sets leftBy to the signer and changes nothing else; after it agent(h1, name) is none, agentsFor(h1) drops it, its name lands on a new joined and on a grant, and its id is AgentKnown",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const a = agentScene(scene, time.t0);
      const { ctx, s } = a;
      const h1 = humanId(ctx, H.h1);

      for (const { note, move, signer } of validLeaves(a)) {
        const after = landed(a, move, note);
        const project = after.project;
        const index = a.project.agents.findIndex((agent) => agent.id === s.here.id);
        const was = a.project.agents[index] ?? expect.fail("the agent here");

        expect(project.revision, `${note}: the next revision`).toBe(a.project.revision + 1);
        expect(
          { ...project.agents[index] },
          `${note}: leftBy is the signer, nothing else changes`,
        ).toEqual({
          ...was,
          leftBy: Option.some(ctx.world(signer).key),
        });
        expect(agentsWhole(project), `${note}: the agents are the model's`).toEqual(
          agentsExpected(ctx, after.state),
        );

        for (const [at, each] of a.project.agents.entries()) {
          if (at !== index) {
            expect(project.agents[at], `${note}: agent ${at} is the very value it was`).toBe(each);
          }
        }

        sameKeysHumansInvites(a.project, project, note);
        expect(project.agent(h1, s.here.name), `${note}: agent is none`).toEqual(Option.none());
        expect(
          agentsForHeld(project, h1).some((agent) => agent.id === s.here.id),
          `${note}: agentsFor drops it`,
        ).toBe(false);
        nameFreeIdKept(after, s, note);
      }
    }),
  runs(10),
);

// AG5. Plant: let a `left` of a keyed agent revoke its key (the NotSummoned lines land); let any human's key sign (the (l3) lines land); store presence on a
// leave and not derive it from `summonedBy` (the revoke, start-over and recovery lines of (l4) land); check presence before the human ((l3)'s gone line is
// AgentLeft).
it.effect.prop(
  "AG5 leaves refused: a left of an id never joined is UnknownAgent, of a keyed agent in or out NotSummoned, signed by a key of the other human OtherHuman whether the agent is here or gone, and of an agent gone AgentLeft, whether it left by a left, its summoning key was revoked by its own human or by the other, its human started over or recovered with the sheet; the project is as it was",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const a = agentScene(scene, time.t0);
      const probes = leaveProbes(a);

      expect(new Set(probes.map((probe) => probe.cls)), "every class").toEqual(
        new Set(["(l2)", "(l3)", "(l4)"]),
      );

      for (const probe of probes) {
        checkProbe(a, probe);
      }

      const over = startedOver(a);

      expect(
        tryOn(over.project, a.ctx, join(over.key, a.s.h2.id, a.s.h2.name), a.at),
        "(l4) start-over: the id",
      ).toBe("AgentKnown");
      expect(
        tryOn(over.project, a.ctx, { _: "leave", signer: over.key, agent: a.s.h2.id }, a.at),
        "(l4) h2 started over: its summoned agent has left",
      ).toBe("AgentLeft");

      const back = recovered(scene, time.t0);

      expect(
        tryOn(
          back.project,
          back.ctx,
          { _: "leave", signer: back.device, agent: back.agent.id },
          time.t0,
        ),
        "(l4) h1 recovered with the sheet: its summoned agent has left",
      ).toBe("AgentLeft");
    }),
  runs(10),
);

// AG9. Plant: answer the first agent of that name, ignoring the human (the other-human line is some).
it.effect.prop(
  "AG9 agent matches sender: for every keyed agent here, agent(human, name) equals sender(key); after a summon, agent gives the summoned sender; for every human, a name never used and another human's agent's name are none",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const a = agentScene(scene, time.t0);
      const { ctx, project } = a;
      const keyed = project.agents.filter((agent) => agent._tag === "keyed");

      expect(keyed.length, "the scene holds keyed agents").toBeGreaterThan(1);

      for (const agent of keyed) {
        const here = Option.exists(agent.key, (id) => Option.isSome(project.sender(id)));
        const expected = here
          ? Option.flatMap(agent.key, (id) => project.sender(id))
          : Option.none();

        expect(project.agent(agent.human, agent.name), `keyed ${agent.id}`).toEqual(expected);
      }

      const never = AgentName.make("never-used");

      for (const h of HUMANS) {
        const human = humanId(ctx, h);
        const other = h === H.h1 ? KEYED.A2.name : KEYED.A.name;

        expect(project.agent(human, never), `${h}: a name never used`).toEqual(Option.none());
        expect(project.agent(human, other), `${h}: another human's agent's name`).toEqual(
          Option.none(),
        );
        expect(project.agent(human, a.s.here.name), `${h}: h1's summoned name`).toEqual(
          senderExpected(ctx, a.state, h, a.s.here.name),
        );
        expect(agentsForHeld(project, human), `${h}: agentsFor`).toEqual(
          agentsForExpected(ctx, a.state, h),
        );
      }

      const [first] = validJoins(a);
      const move = first?.move ?? expect.fail("a join");
      const after = landed(a, move, "the summon");

      if (move._ !== "join") {
        return expect.fail("a join");
      }

      expect(after.project.agent(ctx.human, move.name), "the summoned sender").toEqual(
        senderExpected(ctx, after.state, H.h1, move.name),
      );
      expect(after.project.agent(humanId(ctx, H.h2), move.name), "not h2's").toEqual(Option.none());
    }),
  runs(5),
);

// A9. Plant: freeze the agent but not `leftBy` (the left-by line is not frozen).
it.effect.prop(
  "A9 frozen: after a summon, a leave and a revoke that takes a summoned agent out, every value a project holds that untyped code could change is frozen, a summoned agent's leftBy once some included, and a summoned agent's key is none",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const a = agentScene(scene, time.t0);
      const [first] = validJoins(a);
      const joined = landed(a, first?.move ?? expect.fail("a join"), "the summon");
      const [byD] = validLeaves(a);
      const left = landed(joined, byD?.move ?? expect.fail("a leave"), "the leave");
      const revoked = landed(left, { _: "revoke", signer: N.L, target: N.D }, "the revoke of D");

      for (const [note, project] of [
        ["after the summon", joined.project],
        ["after the leave", left.project],
        ["after the revoke", revoked.project],
      ] as const) {
        const held = holdings(project);

        expect(
          held.some(([name]) => name.endsWith("left by")),
          `${note}: a summoned agent's leftBy is some and held`,
        ).toBe(true);

        for (const [name, value] of held) {
          expect(Object.isFrozen(value), `${note}: ${name} is frozen`).toBe(true);
        }

        for (const agent of project.agents) {
          if (agent._tag === "summoned") {
            expect(agent.key, `${note}: a summoned agent holds no key`).toEqual(Option.none());
          }
        }
      }
    }),
  runs(5),
);
