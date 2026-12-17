// B1, B2, B3 and J1, a human gets back in with their sheet, and a key of kind human brings a new sheet: each class the plan names, on the recovery scene, in
// memory on every pull request. The scene holds two humans with a key of every kind, a key of each already out, an own invite and a new human waiting.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Option, Result } from "effect";

import {
  agentFor,
  agentsHeld,
  answer,
  keysFor,
  keysHeld,
  kept,
  sceneTexture,
  signedMove,
} from "./History.test-support.ts";
import { humansHeld, inviteGrant, invitesHeld, signedAny } from "./Invite.test-support.ts";
import { type Key, Origin, State } from "./Key.ts";
import { between, SEED } from "./Keys.test-support.ts";
import type { Project } from "./Project.ts";
import {
  headOf,
  judgeR,
  keysAtOf,
  newSheetProbes,
  otherHumanSheet,
  R,
  type RFixture,
  RH,
  recoveryProbes,
  recoveryScene,
  type RProbe,
  sheetProbes,
  tryR,
  validNewSheets,
  validRecoveries,
  verdictOf,
} from "./Recovery.test-support.ts";

const texture = Arbitrary.all({ scene: sceneTexture, t0: between(0, 1_000_000_000_000) });

const F = R.FRESH;

/** The keys of a human in a project, by id. */
const keysOf = (project: Project, human: string): ReadonlyArray<Key> =>
  project.keys.filter((key) => key.human === human);

const liveSheets = (project: Project, human: string): number =>
  project.keys.filter(
    (key) => key.human === human && key.kind === "recovery" && State.guards.in(key.state),
  ).length;

/** Each probe's answer, the model's, and whether the project is unchanged. */
const probed = (probe: RProbe) => {
  const result = tryR(probe.base, probe.move);

  return {
    answer: answer(result),
    model: verdictOf(judgeR(probe.base.state, probe.move, probe.base.at)),
    project: Result.isSuccess(result) ? "changed" : "unchanged",
  };
};

const taken = (fixture: RFixture, move: Parameters<typeof tryR>[1]): Project => {
  const result = tryR(fixture, move);

  if (Result.isFailure(result)) {
    throw new Error(`the move was refused: ${result.failure.reason}`);
  }

  return result.success;
};

// B1. Plant: leave the lost devices in; take out only kinds human and recovery (the client-key line); leave the sheet in (the one-sheet line); overwrite a key
// already out; let the device in under `granted` (the origin line); take out h2's keys too.
it.effect.prop(
  "B1 recovery: after a valid recovery on the scene, every key of h1 that was in, of every kind, other than the sheet, is recovered by the sheet, a key already out keeps its first state, the sheet is spent on the device, the device and the new sheet are in, of h1, added by the sheet, h1 has one live sheet and the same joins, every key and agent of h2 is as before, h1's keyed agent gets no sender, its name lands again on a grant by the new device and its id is AgentKnown, and the waiting own-invite accept can still be granted by the new device",
  { drawn: texture },
  ({ drawn }) =>
    Effect.sync(() => {
      const r = recoveryScene(drawn.scene, drawn.t0);
      const { ctx } = r;
      const key = (n: number) => ctx.world(n).key;
      const h1 = ctx.human;
      const before = r.project;

      expect(keysAtOf(r.state, RH.h1), "h1's last key change is before the head").toBeLessThan(
        headOf(r),
      );

      for (const { note, move } of validRecoveries(r)) {
        const after = taken(r, move);
        const sheet = key(R.S);
        const device = key(F);

        for (const old of keysOf(before, h1)) {
          const now = after.key(old.id).pipe(Option.getOrUndefined);
          const want = !State.guards.in(old.state)
            ? old.state
            : old.id === sheet
              ? State.cases.spent.make({ device })
              : State.cases.recovered.make({ sheet });

          expect(now?.state, `${note}: h1's ${old.kind} key ${old.id}`).toEqual(want);
          expect([now?.kind, now?.origin], `${note}: its kind and origin stay`).toEqual([
            old.kind,
            old.origin,
          ]);
        }

        const addedBy = Origin.cases.added.make({ addedBy: sheet });

        expect(
          after.keys
            .slice(before.keys.length)
            .map((each) => [each.id, each.kind, each.human, each.origin, each.state]),
          `${note}: the device and the new sheet come in, of h1, added by the sheet`,
        ).toEqual([
          [device, "human", h1, addedBy, State.cases.in.make({})],
          [key(F + 1), "recovery", h1, addedBy, State.cases.in.make({})],
        ]);
        expect(liveSheets(after, h1), `${note}: one live sheet`).toBe(1);
        expect(humansHeld(after), `${note}: the same joins`).toEqual(humansHeld(before));

        const h2 = before.humans[1]?.id ?? expect.fail("h2");

        expect(keysOf(after, h2), `${note}: h2's keys as before`).toEqual(keysOf(before, h2));
        expect(
          agentsHeld(after).filter((agent) => agent.human === h2),
          `${note}: h2's agents as before`,
        ).toEqual(agentsHeld(before).filter((agent) => agent.human === h2));
        expect(invitesHeld(after), `${note}: the invites as before`).toEqual(invitesHeld(before));
        expect(Option.isSome(before.sender(key(R.A1))), `${note}: h1's agent had a sender`).toBe(
          true,
        );
        expect(Option.isNone(after.sender(key(R.A1))), `${note}: and has none now`).toBe(true);

        const old =
          agentsHeld(before).find((agent) => Option.contains(agent.key, key(R.A1))) ??
          expect.fail("A1");
        const grantAgent = (
          target: number,
          agent: { readonly id: typeof old.id; readonly name: typeof old.name },
        ) =>
          answer(
            after.apply(
              kept(signedMove(ctx, { _: "grant", signer: F, target, kind: "agent", agent }), r.at),
            ),
          );

        expect(
          grantAgent(F + 2, { id: agentFor(F + 2).id, name: old.name }),
          `${note}: the agent's name lands again`,
        ).toBe("ok");
        expect(
          grantAgent(F + 3, { id: old.id, name: agentFor(F + 3).name }),
          `${note}: its id is AgentKnown`,
        ).toBe("AgentKnown");
        expect(
          answer(after.apply(kept(signedAny(ctx, inviteGrant(F, R.K, R.O, "window")), r.at))),
          `${note}: the waiting own-invite key is granted by the new device`,
        ).toBe("ok");
      }
    }),
  { arbitrary: { runs: 20, seed: SEED } },
);

// B2. Plant: skip NoDevice; drop SeenAhead (the one-past-head line lands); compare with `<` (the exact-boundary line of (e1) is KeysChanged); count only keys that
// came in (the revoke and cascade lines land); stamp the revision for every change, any human ((e1)'s other-human line is KeysChanged); check KeyKnown before
// KeysChanged (the stale line with a used device is KeyKnown).
it.effect.prop(
  "B2 recoveries refused: a recovery with no device, seen past the head, seen before a change to h1's keys of each kind, or a device or sheet already used, each gets its reason in the plan's order, and nothing changes; and each (e1) value lands",
  { drawn: texture },
  ({ drawn }) =>
    Effect.sync(() => {
      const r = recoveryScene(drawn.scene, drawn.t0);

      for (const { note, move } of validRecoveries(r)) {
        expect(answer(tryR(r, move)), `(e1) ${note}`).toBe("ok");
      }

      const probes = recoveryProbes(r);

      expect(probes.length, "every class of (e2)").toBe(18);

      for (const probe of probes) {
        expect(probed(probe), `${probe.cls} ${probe.note}`).toEqual({
          answer: probe.reason,
          model: probe.reason,
          project: "unchanged",
        });
      }
    }),
  { arbitrary: { runs: 20, seed: SEED } },
);

// B3. Plant: leave the spent sheet in (the second recovery lands); let a sheet sign a grant.
it.effect.prop(
  "B3 one device per sheet: a spent, replaced or started-over sheet that signs an added is KeyOut, a sheet that signs a grant, a revoke or an invite and a window key that signs an added are NotHuman, and nothing changes",
  { drawn: texture },
  ({ drawn }) =>
    Effect.sync(() => {
      const r = recoveryScene(drawn.scene, drawn.t0);
      const probes = sheetProbes(r);

      expect(probes.length, "every class of (e3)").toBe(8);

      for (const probe of probes) {
        expect(probed(probe), `${probe.cls} ${probe.note}`).toEqual({
          answer: probe.reason,
          model: probe.reason,
          project: "unchanged",
        });
      }
    }),
  { arbitrary: { runs: 20, seed: SEED } },
);

// J1. Plant: leave the old sheet in; let a device in on this path (the DeviceCarried line lands); replace every human's live sheet ((j3)).
it.effect.prop(
  "J1 new sheet: a key of kind human of h1 brings a new sheet and the old one is replaced by it, the new one is in, added by the signer, h1 has one live sheet and every other key is as before; a device carried, seen past the head, seen before each change to h1's keys and a sheet already used each get their reason; and h2's new sheet replaces only h2's",
  { drawn: texture },
  ({ drawn }) =>
    Effect.sync(() => {
      const r = recoveryScene(drawn.scene, drawn.t0);
      const { ctx } = r;
      const key = (n: number) => ctx.world(n).key;
      const before = r.project;

      for (const { note, move } of validNewSheets(r)) {
        const after = taken(r, move);
        const want = keysFor(ctx, r.state.model).map((each) =>
          each.id === key(R.S)
            ? {
                ...each,
                state: State.cases.replaced.make({
                  replacedBy: key(move.signer),
                  sheet: key(F + 1),
                }),
              }
            : each,
        );

        expect(
          keysHeld(after),
          `(j1) ${note}: the old sheet replaced, the new one in, every other key as before`,
        ).toEqual([
          ...want,
          {
            id: key(F + 1),
            kind: "recovery",
            human: ctx.human,
            origin: Origin.cases.added.make({ addedBy: key(move.signer) }),
            state: State.cases.in.make({}),
          },
        ]);
        expect(liveSheets(after, ctx.human), `(j1) ${note}: one live sheet`).toBe(1);
        expect(humansHeld(after), `(j1) ${note}: the same joins`).toEqual(humansHeld(before));
      }

      const probes = newSheetProbes(r);

      expect(probes.length, "every class of (j2)").toBe(14);

      for (const probe of probes) {
        expect(probed(probe), `${probe.cls} ${probe.note}`).toEqual({
          answer: probe.reason,
          model: probe.reason,
          project: "unchanged",
        });
      }

      const h2 = before.humans[1]?.id ?? expect.fail("h2");
      const after = taken(r, otherHumanSheet(r));

      expect(
        keysHeld(after).slice(0, before.keys.length),
        "(j3) only h2's sheet is replaced",
      ).toEqual(
        keysHeld(before).map((each) =>
          each.id === key(R.S2)
            ? {
                ...each,
                state: State.cases.replaced.make({ replacedBy: key(R.L2), sheet: key(F + 1) }),
              }
            : each,
        ),
      );
      expect(liveSheets(after, ctx.human), "(j3) h1 keeps its sheet").toBe(1);
      expect(liveSheets(after, h2), "(j3) h2 has one live sheet").toBe(1);
    }),
  { arbitrary: { runs: 20, seed: SEED } },
);
