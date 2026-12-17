// AG6, AG8 and N2, leaving with a key: every way a key of kind human goes out makes the agents it summoned leave and nothing else, a rotate makes none
// leave, a summon leaves an `added`'s `seen` alone, and a name is unique per human among summoned and keyed agents. They run in memory on every pull request,
// on the invite fixture and the recovery scene; the draw varies the keys, the ids, the names and the times.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import {
  type AFixture,
  agentScene,
  agentsExpected,
  agentsForExpected,
  agentsForHeld,
  agentsWhole,
  foldW,
  fresh,
  fromInvite,
  G,
  HUMANS,
  join,
  leave,
  recovered,
  senderExpected,
  signedW,
  startedOver,
  tryOn,
  tryW,
} from "./Agents.test-support.ts";
import * as Change from "./Change.ts";
import {
  answer,
  humanId,
  kept,
  N,
  type Named,
  sceneTexture,
  signText,
} from "./History.test-support.ts";
import { H, inviteFixture, inviteTexture, V } from "./Invite.test-support.ts";
import { Kept } from "./Kept.ts";
import { SEED } from "./Keys.test-support.ts";
import type { Project } from "./Project.ts";
import { added, R, recoveryScene, signedR } from "./Recovery.test-support.ts";

const runs = (count: number) => ({ arbitrary: { runs: count, seed: SEED } });

/** A gone agent: no sender, its name lands on a new joined by a key of its human that is in, and its id is AgentKnown. */
const gone = (
  project: Project,
  a: Pick<AFixture, "ctx" | "at">,
  h: number,
  signer: number,
  agent: Named,
  note: string,
): void => {
  const other = fresh(a.ctx, "gn", 2);

  expect(project.agent(humanId(a.ctx, h), agent.name), `${note}: agent is none`).toEqual(
    Option.none(),
  );
  expect(
    project.agentsFor(humanId(a.ctx, h)).some((each) => each.id === agent.id),
    `${note}: agentsFor drops it`,
  ).toBe(false);
  expect(
    tryOn(project, a.ctx, join(signer, other.id, agent.name), a.at),
    `${note}: the name is free`,
  ).toBe("ok");
  expect(
    tryOn(project, a.ctx, join(signer, agent.id, other.name), a.at),
    `${note}: the id is never used again`,
  ).toBe("AgentKnown");
};

/** A rotate of a client key of the project to a fresh key, sent over the key's own connection. */
const rotated = (a: AFixture, n: number, next: number): Project => {
  const sentBy =
    Option.getOrUndefined(a.project.sender(a.ctx.world(n).key)) ??
    expect.fail(`key ${n} has a sender`);
  const change = Change.Rotated.make({
    project: a.ctx.project,
    key: a.ctx.world(n).key,
    next: a.ctx.world(next).key,
  });
  const applied = a.project.apply(
    new Kept({ signed: signText(Change.text(change), a.ctx.world(next)), keptAt: a.at, sentBy }),
  );

  return Result.isSuccess(applied)
    ? applied.success
    : expect.fail(`the rotate of ${n}: ${answer(applied)}`);
};

/** The summoned agents of a project, as plain data. */
const summonedOf = (project: Project) =>
  agentsWhole(project).filter((agent) => agent._tag === "summoned");

// AG6. Plant: make a revoke take out the agents of every key it let in (s2 leaves); key presence on the human, not the key (s1's sibling of another key
// leaves); make a rotate put the human's agents out (the rotate lines are red).
it.effect.prop(
  "AG6 leaving with a key: when D revokes L, the agent L summoned leaves and the agent of a key of kind human L granted stays, as do D's and h2's; a key revoked by its own human or by the other, a start-over and a recovery each make the agents of that key leave: agent is none, the name is free and the id is AgentKnown; a rotate of h1's window key or of a keyed agent's key makes no summoned agent leave; and once every key of kind human of h2 is out, agentsFor(h2) is empty",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const fx = fromInvite(inviteFixture(scene, time.t0));
      const { ctx } = fx;
      const s1 = fresh(ctx, "k1", 0);
      const s2 = fresh(ctx, "k2", 1);
      const s3 = fresh(ctx, "k3", 2);
      const s4 = fresh(ctx, "k4", 0);
      const Gk = G.FRESH + 1;
      const scene1 = foldW(fx, [
        join(N.L, s1.id, s1.name),
        { _: "grant", signer: N.L, target: Gk, kind: "human" },
        join(Gk, s2.id, s2.name),
        join(N.D, s3.id, s3.name),
        join(V.L2, s4.id, s4.name),
      ]);
      const out = foldW(scene1, [{ _: "revoke", signer: N.D, target: N.L }]);

      expect(agentsWhole(out.project), "(k) the agents are the model's").toEqual(
        agentsExpected(ctx, out.state),
      );
      gone(out.project, out, H.h1, N.D, s1, "(k) L's own summon");

      for (const [note, named, h] of [
        ["(k) the summon of the key L granted", s2, H.h1],
        ["(k) D's summon", s3, H.h1],
        ["(k) h2's summon", s4, H.h2],
      ] as const) {
        expect(out.project.agent(humanId(ctx, h), named.name), `${note} stays`).toEqual(
          senderExpected(ctx, out.state, h, named.name),
        );
        expect(
          Option.isSome(out.project.agent(humanId(ctx, h), named.name)),
          `${note} is here`,
        ).toBe(true);
      }

      for (const h of HUMANS) {
        expect(agentsForHeld(out.project, humanId(ctx, h)), `(k) agentsFor ${h}`).toEqual(
          agentsForExpected(ctx, out.state, h),
        );
      }

      // A rotate of h1's window key, and of keyed agent A's key: every summoned agent stays.
      for (const [note, n] of [
        ["h1's window key", N.W],
        ["keyed agent A's key", N.A],
      ] as const) {
        const after = rotated(scene1, n, G.FRESH + 50);

        expect(
          summonedOf(after),
          `(k) a rotate of ${note}: every summoned agent is as it was`,
        ).toEqual(summonedOf(scene1.project));

        for (const named of [s1, s2, s3]) {
          expect(
            Option.isSome(after.agent(ctx.human, named.name)),
            `(k) a rotate of ${note}: ${named.name} is here`,
          ).toBe(true);
        }
      }

      // Every key of kind human of h2 goes out: h2 has no agent left, keyed or summoned.
      const noH2 = foldW(scene1, [{ _: "revoke", signer: N.D, target: V.L2 }]);

      expect(agentsForHeld(noH2.project, humanId(ctx, H.h2)), "(k) h2 has no agent left").toEqual(
        [],
      );
      expect(agentsForExpected(ctx, noH2.state, H.h2), "(k) and the model says so").toEqual([]);

      // (l4) on the agent scene: a key revoked by its own human, by the other human, a start-over.
      const a = agentScene(scene, time.t0);

      gone(a.project, a, H.h1, N.D, a.s.keyOut, "(l4) the summoning key revoked by h1");
      gone(a.project, a, H.h1, N.D, a.s.otherOut, "(l4) the summoning key revoked by h2");

      const over = startedOver(a);

      gone(over.project, a, H.h2, over.key, a.s.h2, "(l4) h2 started over");
      expect(
        Option.isSome(over.project.agent(ctx.human, a.s.here.name)),
        "(l4) h2's start-over leaves h1's agent here",
      ).toBe(true);

      const back = recovered(scene, time.t0);

      gone(
        back.project,
        { ctx: back.ctx, at: time.t0 },
        0,
        back.device,
        back.agent,
        "(l4) h1 recovered",
      );
    }),
  runs(5),
);

// AG8. Plant: stamp `#keysAt` on a join (the recovery is KeysChanged).
it.effect.prop(
  "AG8 joins leave seen alone: on the recovery scene, a recovery whose seen is the revision before a joined of its own human, by its own device, still lands, and so does a new sheet whose seen is that revision",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const r = recoveryScene(scene, time.t0);
      const before = r.project.revision;
      const agent = fresh(r.ctx, "s8", 0);
      const joined = r.project.apply(kept(signedW(r.ctx, join(R.D, agent.id, agent.name)), r.at));

      if (Result.isFailure(joined)) {
        return expect.fail(`the summon: ${answer(joined)}`);
      }

      for (const [note, move] of [
        ["a recovery", added(R.S, R.FRESH, R.FRESH + 1, before)],
        ["a new sheet", added(R.D, undefined, R.FRESH + 1, before)],
      ] as const) {
        expect(
          answer(joined.success.apply(kept(signedR(r.ctx, move), r.at))),
          `${note} seen before the summon`,
        ).toBe("ok");
      }
    }),
  runs(5),
);

// N2. Plant: drop the human from the name check (h2's line is NameTaken); leave summoned agents out of `#grant`'s name check (the grant line lands).
it.effect.prop(
  "N2 names per human with summons: a joined of one name under h1 and one under h2 both land, a second joined of it under either is NameTaken, a grant of kind agent of it under h1 is NameTaken, and once h1's summoned agent leaves, that grant lands",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const fx = fromInvite(inviteFixture(scene, time.t0));
      const name = fresh(fx.ctx, "nm", 0).name;
      const id = (n: number) => fresh(fx.ctx, `i${n}`, n).id;
      const one = foldW(fx, [join(N.D, id(1), name)]);

      expect(tryW(one, join(V.L2, id(2), name)), "h2's summon of the same name").toBe("ok");

      const two = foldW(one, [join(V.L2, id(2), name)]);
      const grant = {
        _: "grant",
        signer: N.L,
        target: G.FRESH,
        kind: "agent",
        agent: { id: id(5), name },
      } as const;

      expect(tryW(two, join(V.L2, id(3), name)), "a second under h2").toBe("NameTaken");
      expect(tryW(two, join(N.L, id(4), name)), "a second under h1").toBe("NameTaken");
      expect(tryW(two, grant), "a grant of that name under h1").toBe("NameTaken");

      const left = foldW(two, [leave(N.L, id(1))]);

      expect(tryW(left, grant), "once h1's summoned agent leaves, the grant lands").toBe("ok");
    }),
  runs(5),
);
