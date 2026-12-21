// I3, I5, I6, N1 and R3, joining: a new human joins by an invite, a key of one's own joins with no start-over, the same human starts over, an agent's name is
// unique per human, and a key of one human revokes another human's device. They run in memory on every pull request, on the invite fixture, so every class
// is reached in every run; the draw varies the keys, the ids, the names and the times.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import {
  agentsHeld,
  answer,
  humanId,
  keysHeld,
  kept,
  N,
  sceneTexture,
} from "./History.test-support.ts";
import * as Ids from "./Ids.ts";
import {
  accept,
  foldAny,
  H,
  humansHeld,
  invite,
  inviteFixture,
  inviteGrant,
  inviteTexture,
  own,
  signedAny,
  startOverScene,
  tryAny,
  V,
} from "./Invite.test-support.ts";
import { Join, type Key, Origin, State } from "./Key.ts";
import { SEED } from "./Keys.test-support.ts";
import type { Project } from "./Project.ts";
import { Sender } from "./Sender.ts";

const run = { arbitrary: { runs: 20, seed: SEED } };

/** The keys of a human that are in, of kind recovery: a human has exactly one. */
const liveSheets = (project: Project, human: Ids.HumanId): number =>
  project.keys.filter(
    (key) => key.human === human && key.kind === "recovery" && State.guards.in(key.state),
  ).length;

/** A key as plain data, for a compare. */
const plain = (key: Key | undefined): Key | undefined =>
  key === undefined
    ? undefined
    : { id: key.id, kind: key.kind, human: key.human, origin: key.origin, state: key.state };

// I3. Plant: give the new key the signer's human; leave the sheet out (the one-sheet line); record the inviter as `grantedBy`.
it.effect.prop(
  "I3 a new human joins: once the key that accepted an invite for a new human is granted, the humans are h1 then h2, h2's joins are one invited join with the invite, who invited and who granted, h2's key is in, of kind human, of h2 and granted by the signer, its sheet is in, of kind recovery, each human has exactly one sheet in, and a window key h2's key grants acts for h2",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const fx = inviteFixture(scene, time.t0);
      const { ctx, project } = fx;
      const key = (n: number) => ctx.world(n).key;
      const h2 = humanId(ctx, H.h2);
      const granted = Origin.cases.granted.make({ grantedBy: key(N.L) });

      expect(humansHeld(project), "h1, then h2 by the invite: invited by D, granted by L").toEqual([
        { id: ctx.human, joins: [Join.cases.created.make({})] },
        {
          id: h2,
          joins: [
            Join.cases.invited.make({ invite: key(V.I), invitedBy: key(N.D), grantedBy: key(N.L) }),
          ],
        },
      ]);
      expect(plain(Option.getOrUndefined(project.key(key(V.L2)))), "h2's device").toEqual({
        id: key(V.L2),
        kind: "human",
        human: h2,
        origin: granted,
        state: State.cases.in.make({}),
      });
      expect(plain(Option.getOrUndefined(project.key(key(V.S2)))), "h2's sheet").toEqual({
        id: key(V.S2),
        kind: "recovery",
        human: h2,
        origin: granted,
        state: State.cases.in.make({}),
      });

      for (const human of project.humans) {
        expect(liveSheets(project, human.id), `${human.id} has exactly one sheet in`).toBe(1);
      }

      expect(project.sender(key(V.W2)), "a window key h2's device granted acts for h2").toEqual(
        Option.some(Sender.cases.window.make({ key: key(V.W2), actsFor: h2 })),
      );
    }),
  run,
);

// I5. Plant: run the start-over for an own key; record a join for an own key; let the own key of kind command stay under a revoked granter (its origin
// `created`).
it.effect.prop(
  "I5 an own key joins with no start-over: an own invite of kind human and one of kind command, each accepted and granted by h2's device, let in a key of that kind, of h2, granted by it, while every key of h2 that was in stays in, h2 keeps one sheet and its joins and the humans are as before; revoking the granter takes the command key out and leaves the human key in",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const fx = inviteFixture(scene, time.t0);
      const { ctx } = fx;
      const key = (n: number) => ctx.world(n).key;
      const at = fx.t0 + 10_000;
      const F = V.FRESH;
      const h2 = humanId(ctx, H.h2);
      const after = foldAny(
        fx,
        [
          invite(V.L2, F, H.h2, own("human")),
          invite(V.L2, F + 1, H.h2, own("command")),
          accept(F + 2, F, "human", undefined),
          accept(F + 3, F + 1, "command", undefined),
          inviteGrant(V.L2, F + 2, F, "human"),
          inviteGrant(V.L2, F + 3, F + 1, "command"),
        ].map((move) => ({ move, at })),
      ).project;

      for (const [n, kind] of [
        [F + 2, "human"],
        [F + 3, "command"],
      ] as const) {
        expect(
          plain(Option.getOrUndefined(after.key(key(n)))),
          `the own key of kind ${kind}`,
        ).toEqual({
          id: key(n),
          kind,
          human: h2,
          origin: Origin.cases.granted.make({ grantedBy: key(V.L2) }),
          state: State.cases.in.make({}),
        });
      }

      const wasIn = fx.project.keys.filter(
        (each) => each.human === h2 && State.guards.in(each.state),
      );

      expect(wasIn.length, "h2 had keys in").toBeGreaterThan(3);

      for (const each of wasIn) {
        expect(
          Option.map(after.key(each.id), (found) => found.state),
          `${each.kind} key of h2 stays in`,
        ).toEqual(Option.some(State.cases.in.make({})));
      }

      expect(liveSheets(after, h2), "h2 keeps one sheet").toBe(1);
      expect(humansHeld(after), "the humans and their joins are as before").toEqual(
        humansHeld(fx.project),
      );

      const revoked = Result.getOrUndefined(
        after.apply(kept(signedAny(ctx, { _: "revoke", signer: N.D, target: V.L2 }), at)),
      );
      const out = State.cases.out.make({ revokedBy: key(N.D), revokedKey: key(V.L2) });

      expect(
        Option.map(
          Option.fromNullishOr(revoked).pipe(Option.flatMap((p) => p.key(key(F + 3)))),
          (k) => k.state,
        ),
        "the command key goes with its granter",
      ).toEqual(Option.some(out));
      expect(
        Option.map(
          Option.fromNullishOr(revoked).pipe(Option.flatMap((p) => p.key(key(F + 2)))),
          (k) => k.state,
        ),
        "the human key stays: a device is a root",
      ).toEqual(Option.some(State.cases.in.make({})));
    }),
  run,
);

// I6. Plant: start over only keys of kind human and the sheet (the client-key line); leave the old sheet in; overwrite a key already out; start over the
// signer's human instead of the invite's ((s1)); count an agent here while its key has started over (write `#present` as "not out").
it.effect.prop(
  "I6 the same human starts over: once the key that accepted a same-human invite is granted, by another human's key or by one of their own, every key of the human that was in, of every kind and the sheet, has started over with the signer and the invite, a key already out keeps its first state, the new key and sheet are in, the human has one sheet, the same id and one more join, every key and agent of the other human is as before, and every keyed agent of the human gets no sender, its name lands again on a grant by the new key, and its id is AgentKnown",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const { before, S, at } = startOverScene(inviteFixture(scene, time.t0));
      const { ctx } = before;
      const key = (n: number) => ctx.world(n).key;
      const h2 = humanId(ctx, H.h2);
      const wasIn = before.project.keys.filter(
        (each) => each.human === h2 && State.guards.in(each.state),
      );
      const wasOut = before.project.keys.filter(
        (each) => each.human === h2 && !State.guards.in(each.state),
      );
      const others = before.project.keys.filter((each) => each.human !== h2);

      expect(
        new Set(wasIn.map((each) => each.kind)),
        "h2 holds keys of kind human, recovery, window, agent, computer and command",
      ).toEqual(new Set(["human", "recovery", "window", "agent", "computer", "command"]));
      expect(wasOut.length, "and a key already out").toBeGreaterThan(0);
      expect(
        new Set(others.filter((each) => State.guards.in(each.state)).map((each) => each.kind)),
        "h1 holds the same kinds",
      ).toEqual(new Set(["human", "recovery", "window", "agent", "computer", "command"]));

      for (const [cls, signer] of [
        ["(s1) by h1's device", N.D],
        ["(s2) by h2's second device", S.device],
      ] as const) {
        const granted = before.project.apply(
          kept(signedAny(ctx, inviteGrant(signer, S.key, S.invite)), at),
        );

        if (Result.isFailure(granted)) {
          return expect.fail(`${cls}: ${answer(granted)}`);
        }

        const after = granted.success;
        const startedOver = State.cases.startedOver.make({
          startedOverBy: key(signer),
          invite: key(S.invite),
        });

        for (const each of wasIn) {
          expect(
            Option.map(after.key(each.id), (found) => found.state),
            `${cls}: the ${each.kind} key that was in has started over`,
          ).toEqual(Option.some(startedOver));
        }

        for (const each of wasOut) {
          expect(
            Option.map(after.key(each.id), (found) => found.state),
            `${cls}: a key already out keeps its state`,
          ).toEqual(Option.some(each.state));
        }

        expect(
          [S.key, S.sheet].map((n) => plain(Option.getOrUndefined(after.key(key(n))))),
          `${cls}: the new key and sheet are in`,
        ).toEqual([
          {
            id: key(S.key),
            kind: "human",
            human: h2,
            origin: Origin.cases.granted.make({ grantedBy: key(signer) }),
            state: State.cases.in.make({}),
          },
          {
            id: key(S.sheet),
            kind: "recovery",
            human: h2,
            origin: Origin.cases.granted.make({ grantedBy: key(signer) }),
            state: State.cases.in.make({}),
          },
        ]);
        expect(liveSheets(after, h2), `${cls}: one sheet`).toBe(1);

        const human = Option.getOrUndefined(after.human(h2));
        const was = Option.getOrUndefined(before.project.human(h2));

        expect(human?.joins, `${cls}: the same id, one more join`).toEqual([
          ...(was?.joins ?? []),
          Join.cases.invited.make({
            invite: key(S.invite),
            invitedBy: key(N.D),
            grantedBy: key(signer),
          }),
        ]);
        expect(
          keysHeld(after).filter((each) => each.human !== h2),
          `${cls}: every key of the other human is as before`,
        ).toEqual(keysHeld(before.project).filter((each) => each.human !== h2));
        expect(
          agentsHeld(after).filter((each) => each.human !== h2),
          `${cls}: every agent of the other human is as before`,
        ).toEqual(agentsHeld(before.project).filter((each) => each.human !== h2));

        // Every keyed agent of h2 has left: no sender, its name free for the new key, its id never used again.
        const agents = after.agents.filter((each) => each.human === h2);

        expect(agents.length, `${cls}: h2 had a keyed agent`).toBeGreaterThan(0);

        for (const [index, agent] of agents.entries()) {
          expect(
            Option.flatMap(agent.key, (id) => after.sender(id)),
            `${cls}: agent ${agent.name} gets no sender`,
          ).toEqual(Option.none());

          const target = V.FRESH + 40 + index * 2;
          const sameName = {
            _: "grant",
            signer: S.key,
            target,
            kind: "agent",
            agent: { id: Ids.AgentId.make(`re-${index}`), name: agent.name },
          } as const;
          const sameId = {
            _: "grant",
            signer: S.key,
            target: target + 1,
            kind: "agent",
            agent: { id: agent.id, name: Ids.AgentName.make(`re-${index}`) },
          } as const;

          expect(
            tryAny(after, ctx, sameName, at),
            `${cls}: agent ${agent.name}'s name lands again`,
          ).toBe("ok");
          expect(
            tryAny(after, ctx, sameId, at),
            `${cls}: agent ${agent.name}'s id is never used again`,
          ).toBe("AgentKnown");
        }
      }
    }),
  run,
);

// N1. Plant: drop the human from the name check (the second human's agent is NameTaken).
it.effect.prop(
  "N1 a name is unique per human: an agent of one drawn name granted under h1 and one under h2 both land, and a second agent of that name under h2 is NameTaken",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const fx = inviteFixture(scene, time.t0);
      const { ctx } = fx;
      const at = fx.t0 + 10_000;
      const name = Ids.AgentName.make(`m${ctx.agentNames[0] ?? "x"}`.slice(0, 64));
      const agentGrant = (signer: number, target: number) =>
        ({
          _: "grant",
          signer,
          target,
          kind: "agent",
          agent: { id: Ids.AgentId.make(`m${target}`), name },
        }) as const;
      const one = fx.project.apply(kept(signedAny(ctx, agentGrant(N.D, V.FRESH)), at));

      if (Result.isFailure(one)) {
        return expect.fail(`h1's agent: ${answer(one)}`);
      }

      const two = one.success.apply(kept(signedAny(ctx, agentGrant(V.L2, V.FRESH + 1)), at));

      expect(answer(two), "h2's agent of the same name lands").toBe("ok");

      if (Result.isSuccess(two)) {
        expect(
          tryAny(two.success, ctx, agentGrant(V.L2, V.FRESH + 2), at),
          "a second under h2 is NameTaken",
        ).toBe("NameTaken");
        expect(
          tryAny(two.success, ctx, agentGrant(N.D, V.FRESH + 3), at),
          "and a second under h1",
        ).toBe("NameTaken");
      }
    }),
  run,
);

// R3. Plant: refuse a revoke of another human's key; take out every key of the target's human.
it.effect.prop(
  "R3 a revoke across humans: h2's device revokes h1's device L, L goes out with the client keys it let in, and every other key, of either human, is as it was",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const fx = inviteFixture(scene, time.t0);
      const { ctx, project } = fx;
      const key = (n: number) => ctx.world(n).key;
      const result = project.apply(
        kept(signedAny(ctx, { _: "revoke", signer: V.L2, target: N.L }), fx.t0 + 10_000),
      );

      if (Result.isFailure(result)) {
        return expect.fail(`the revoke: ${answer(result)}`);
      }

      const out = State.cases.out.make({ revokedBy: key(V.L2), revokedKey: key(N.L) });
      const goes = [N.L, N.A, N.C].map(key);
      const leftIn = project.keys.filter(
        (each) => State.guards.in(each.state) && !goes.includes(each.id),
      );

      expect(
        leftIn.some((each) => each.human === ctx.human),
        "h1 keeps other keys",
      ).toBe(true);

      for (const id of goes) {
        expect(
          Option.map(result.success.key(id), (found) => found.state),
          "L and the client keys it let in go",
        ).toEqual(Option.some(out));
      }

      expect(
        keysHeld(result.success).filter((each) => !goes.includes(each.id)),
        "every other key is as it was",
      ).toEqual(keysHeld(project).filter((each) => !goes.includes(each.id)));
    }),
  run,
);
