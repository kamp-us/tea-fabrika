// A3 to A5: histories agree with the model and a project stays a pure, frozen value.
import { expect, it } from "@effect/vitest";
import { Effect, Result } from "effect";

import { holdings, throws } from "./Frozen.test-support.ts";
import {
  agentsFor,
  agentsHeld,
  answer,
  finalFixture,
  historyFor,
  kept,
  keysFor,
  keysHeld,
  type Model,
  modelAfter,
  modelCreated,
  N,
  sceneTexture,
  signedMove,
  startProject,
  succeeded,
} from "./History.test-support.ts";
import { inviteFixture } from "./Invite.test-support.ts";
import { State } from "./Key.ts";
import { SEED } from "./Keys.test-support.ts";
import { revoke } from "./Project.test-support.ts";
import { Project } from "./Project.ts";

const A3_RUNS = 300;

/** What A3 saw across its runs: each answer and each kind of move. */
const tally = new Map<string, number>();

const counted = (kind: string): void => {
  tally.set(kind, (tally.get(kind) ?? 0) + 1);
};

// A3. Plant: let a grant of kind human hang under its granter for the cascade ((a): the human key goes out with its granter); refuse a revoke whose key let nothing in ((c)); drop the cascade;
// put every key a revoked key let in out, of any kind; leave a key's origin as `created` after a grant; check NameTaken before AgentKnown (a grant that hits both gets the
// other reason); add the agent before the KeyKnown check.
it.effect.prop(
  "A3 model: for every history, each step's answer, accepted or refused and with which reason, every key's id, kind, human, origin and state after it, and every agent's id, name, human and key, are the model's",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, steps } = historyFor(scene);
      let project = startProject(ctx);
      counted("case");

      for (const [index, step] of steps.entries()) {
        const result = project.apply(kept(step.signed));
        const label = `step ${index} ${JSON.stringify(step.move)}`;

        counted(`move ${step.move._}`);
        counted(step.verdict._ === "ok" ? "ok" : step.verdict.reason);

        if (step.move._ === "grant" && step.move.kind === "agent") {
          counted(`agent grant ${step.verdict._ === "ok" ? "ok" : step.verdict.reason}`);
        }

        if (step.verdict._ === "ok") {
          expect(answer(result), `${label}: taken`).toBe("ok");
          project = succeeded(result);
          expect(keysHeld(project), `${label}: the keys after it`).toEqual(
            keysFor(ctx, step.verdict.model),
          );
          expect(agentsHeld(project), `${label}: the agents after it`).toEqual(
            agentsFor(ctx, step.verdict.model),
          );
        } else {
          expect(answer(result), `${label}: refused with the model's reason`).toBe(
            step.verdict.reason,
          );
        }
      }

      expect(keysHeld(project), "the keys after the history").toEqual(
        keysFor(ctx, modelAfter(steps)),
      );
      expect(agentsHeld(project), "the agents after the history").toEqual(
        agentsFor(ctx, modelAfter(steps)),
      );
    }),
  { arbitrary: { runs: A3_RUNS, seed: SEED } },
);

it("A3.1 scenario: the histories of A3 reached every answer and every kind of move", () => {
  // scenario: the tally of the law above, read in the same file after it ran; a run filtered to this test alone sees no tally and checks nothing.
  if (tally.size === 0) {
    return;
  }

  expect(tally.get("case") ?? 0, "A3 drew its whole count").toBeGreaterThanOrEqual(A3_RUNS);

  for (const kind of [
    "ok",
    "NotAChange",
    "AlreadyCreated",
    "OtherProject",
    "UnknownKey",
    "KeyOut",
    "BadSignature",
    "NotHuman",
    "KeyKnown",
    "NotIn",
    "SelfRevoke",
    "SheetNotRevoked",
    "AgentKnown",
    "NameTaken",
    "agent grant ok",
    "move grant",
    "move revoke",
    "move created",
    "move other",
    "move form",
    "move kind",
    "move swapped",
    "move forged",
  ]) {
    expect(tally.get(kind) ?? 0, `${kind}: drawn`).toBeGreaterThan(0);
  }
});

/** What must hold of a project after any accepted history: one human, at least one key of kind human that is in, and exactly one sheet that is in. */
const holds = (project: Project): ReadonlyArray<string> => {
  const live = keysHeld(project).filter((key) => State.guards.in(key.state));

  return [
    ...(project.humans.length === 1 ? [] : ["one human"]),
    ...(live.some((key) => key.kind === "human") ? [] : ["a key of kind human in"]),
    ...(live.filter((key) => key.kind === "recovery").length === 1 ? [] : ["exactly one sheet in"]),
  ];
};

// A4. Plant: change the keys list in place and return `this` (a project that was applied changes); allow a self revoke (the sole key of kind human goes out: the last line); let a grant add a
// second sheet; build the answer with a clock or a counter (the same signed value on the same project gives two answers).
it.effect.prop(
  "A4 pure: apply never changes the project it is called on, accepted or refused, the same signed value on the same project gives an equal answer twice, and after any accepted history the human holds a key of kind human that is in and exactly one sheet that is in",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, steps } = historyFor(scene);
      let project = startProject(ctx);

      // The sole key of kind human, and the last one a history left: neither revokes itself.
      const selfRevokes = (from: Project, model: Model, label: string) => {
        for (const row of model.rows.filter(
          (each) => each.kind === "human" && each.out === undefined,
        )) {
          const result = from.apply(kept(signedMove(ctx, revoke(row.n, row.n))));

          expect(
            Result.isSuccess(result) ? holds(result.success) : [],
            `${label}: a self revoke leaves the invariants true`,
          ).toEqual([]);
        }
      };

      selfRevokes(project, modelCreated, "the project as created");

      for (const [index, step] of steps.entries()) {
        const before = keysHeld(project);
        const humans = [...project.humans];
        const first = project.apply(kept(step.signed));
        const second = project.apply(kept(step.signed));

        expect(answer(second), `step ${index}: the same answer twice`).toBe(answer(first));
        expect(keysHeld(project), `step ${index}: the project is as it was`).toEqual(before);
        expect([...project.humans], `step ${index}: and its humans`).toEqual(humans);

        if (Result.isSuccess(first) && Result.isSuccess(second)) {
          expect(keysHeld(second.success), `step ${index}: and the same keys twice`).toEqual(
            keysHeld(first.success),
          );
          expect(holds(first.success), `step ${index}: the invariants hold`).toEqual([]);
          project = first.success;
        }
      }

      selfRevokes(project, modelAfter(steps), "the project after the history");
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// A5. Plant: drop the freeze of each `Key` (an assignment to a key's state goes through); drop the token check (the construct line makes a project); drop the freeze of
// `agents` (a push to the agents goes through); don't freeze an agent's key (an assignment to its value goes through, and the agent's sender is lost); drop the
// freeze of `invites` (a push to the invites goes through).
it.effect.prop(
  "A5 frozen: after any accepted history, in a project with agents in and out, and in one with a second human and invites open, accepted and granted, the keys, the humans, the invites, the agents, every key, its origin and its state, every human, its joins and each join, every invite, what it brings, its state and its sheet, and every agent and its key are frozen, a push or an assignment from untyped code throws, and the constructor without the module's token throws",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, steps } = historyFor(scene);
      const projects = [startProject(ctx)];

      for (const step of steps) {
        const last = projects.at(-1) ?? startProject(ctx);
        const next = last.apply(kept(step.signed));

        if (Result.isSuccess(next)) {
          projects.push(next.success);
        }
      }

      const project = projects.at(-1) ?? startProject(ctx);
      const withAgents = finalFixture(scene).project;
      const withInvites = inviteFixture(scene, scene.picks[0] ?? 0).project;
      projects.push(withAgents, withInvites);
      const stranger = {
        id: ctx.world(N.Z).key,
        kind: "human",
        human: ctx.human,
        origin: { _tag: "created" },
        state: { _tag: "in" },
      };

      for (const each of projects) {
        for (const [name, held] of holdings(each)) {
          expect(Object.isFrozen(held), `${name} is frozen`).toBe(true);
        }
      }

      const before = keysHeld(project);
      const untyped: Record<string, unknown> = Object(project);
      const keys: Array<unknown> = Object(project.keys);
      const humans: Array<unknown> = Object(project.humans);
      const first: Record<string, unknown> = Object(project.keys[0]);
      const state: Record<string, unknown> = Object(project.keys[0]?.state);
      const origin: Record<string, unknown> = Object(project.keys.at(-1)?.origin);

      expect(
        throws(() => keys.push(stranger)),
        "a push to the keys",
      ).toBe(true);
      expect(
        throws(() => humans.push({ id: ctx.human })),
        "a push to the humans",
      ).toBe(true);
      expect(
        throws(() => (keys[0] = stranger)),
        "an assignment into the keys",
      ).toBe(true);
      expect(
        throws(() => (first["kind"] = "window")),
        "an assignment to a key's kind",
      ).toBe(true);
      expect(
        throws(() => (state["_tag"] = "out")),
        "an assignment to a key's state",
      ).toBe(true);
      expect(
        throws(() => (origin["grantedBy"] = stranger.id)),
        "an assignment to a key's origin",
      ).toBe(true);
      expect(
        throws(() => (untyped["keys"] = [stranger])),
        "an assignment of the project's keys",
      ).toBe(true);
      expect(keysHeld(project), "and the project holds what it held").toEqual(before);

      const agents: Array<unknown> = Object(withAgents.agents);
      const agent: Record<string, unknown> = Object(withAgents.agents[0]);
      const agentKey: Record<string, unknown> = Object(withAgents.agents[0]?.key);
      const agentsBefore = agentsHeld(withAgents);
      const sendersBefore = withAgents.keys.map((key) => withAgents.sender(key.id));

      expect(withAgents.agents.length, "the fixture holds agents").toBeGreaterThan(0);
      expect(
        throws(() => agents.push(agent)),
        "a push to the agents",
      ).toBe(true);
      expect(
        throws(() => (agent["name"] = "taken")),
        "an assignment to an agent's name",
      ).toBe(true);
      expect(
        throws(() => (agentKey["value"] = stranger.id)),
        "an assignment to an agent's key",
      ).toBe(true);
      expect(agentsHeld(withAgents), "and the agents are as they were").toEqual(agentsBefore);

      const invites: Array<unknown> = Object(withInvites.invites);
      const inviteState: Record<string, unknown> = Object(withInvites.invites[0]?.state);

      expect(withInvites.invites.length, "the invite fixture holds invites").toBeGreaterThan(0);
      expect(
        throws(() => invites.push(withInvites.invites[0])),
        "a push to the invites",
      ).toBe(true);
      expect(
        throws(() => (inviteState["_tag"] = "open")),
        "an assignment to an invite's state",
      ).toBe(true);
      expect(
        withAgents.keys.map((key) => withAgents.sender(key.id)),
        "and every key's sender is as it was",
      ).toEqual(sendersBefore);

      // No project but those `created` and `apply` make: the constructor takes the module's own token, which no caller holds.
      expect(
        throws(() =>
          Reflect.construct(Project, [
            Symbol("@kalfa/identity/Project"),
            project.id,
            [],
            [stranger],
          ]),
        ),
        "a construct with another token",
      ).toBe(true);
      expect(
        throws(() => Reflect.construct(Project, [project.id, [], [stranger]])),
        "a construct with no token",
      ).toBe(true);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);
