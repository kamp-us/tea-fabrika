// I1, I2, I4 and F1, the invite: what an `invited` makes, what an `accepted` makes and every reason each is refused for, the grants of an invite that are
// refused, and the one text an invite key signs. They run in memory on every pull request. Each class law builds every class it names in every run, on the
// invite fixture, so every class is reached in every run; the draw varies the keys, the ids, the names and the times.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import * as Change from "./Change.ts";
import {
  agentsHeld,
  answer,
  contextFor,
  humanId,
  keysHeld,
  kept,
  N,
  sceneTexture,
} from "./History.test-support.ts";
import {
  acceptProbes,
  grantProbes,
  humansHeld,
  inviteFixture,
  inviteProbes,
  invitesFor,
  invitesHeld,
  inviteTexture,
  judgeAny,
  probeAnswer,
  signedAny,
  signInTextOf,
  V,
  validAccepts,
  validInvites,
  withSameInvite,
} from "./Invite.test-support.ts";
import { InviteState } from "./Key.ts";
import { type Pair, SEED, utf8 } from "./Keys.test-support.ts";
import type { Project } from "./Project.ts";
import * as Signed from "./Signed.ts";
import { challenges, validProof } from "./SignIn.test-support.ts";
import * as SignIn from "./SignIn.ts";

const run = { arbitrary: { runs: 20, seed: SEED } };

/** What a project holds that an invite or an accept must leave as it was: its keys, humans and agents, and every key's sender. */
const besideInvites = (project: Project) => ({
  keys: keysHeld(project),
  humans: humansHeld(project),
  agents: agentsHeld(project),
  senders: project.keys.map((key) => project.sender(key.id)),
});

// I1. Plant: skip `HumanKnown` (the new-human line is taken); let any key of kind human sign an own invite (the `OtherHuman` line is taken); check the invite
// key against `keys` only (the earlier-invite and waiting-sheet lines are taken).
it.effect.prop(
  "I1 invites: an invite of each kind, kept at a later time, at 0 behind the clock or past a day, lands open with its id, human and what it brings as signed, made by the signer at the time it was kept, and nothing else changes; a new human already in, the same human not in, another human's own key, and an invite key the project used as a key, an invite, a waiting key or a waiting sheet each get their reason",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const fx = inviteFixture(scene, time.t0);
      const { ctx, project } = fx;
      const times = [fx.t0 + 10_000, 0, fx.t0 + 4000 + 86_400_001];

      for (const { note, move } of validInvites()) {
        for (const at of times) {
          const next = project.apply(kept(signedAny(ctx, move), at));
          const verdict = judgeAny(fx.model, move, at);

          if (Result.isFailure(next) || verdict._ !== "ok" || move._ !== "invite") {
            return expect.fail(`(i1) ${note} at ${at}: ${answer(next)}`);
          }

          const made = next.success.invites.at(-1);

          expect(
            made,
            `(i1) ${note} at ${at}: the invite as signed, made by the signer at the time it was kept`,
          ).toEqual({
            id: ctx.world(move.invite).key,
            human: humanId(ctx, move.human),
            brings:
              move.brings._ === "ownKey"
                ? { _tag: "ownKey", kind: move.brings.kind }
                : { _tag: move.brings._ },
            invitedBy: ctx.world(move.signer).key,
            invitedAt: at,
            state: InviteState.cases.open.make({}),
          });
          expect(made?.state, `(i1) ${note} at ${at}: open`).toEqual(
            InviteState.cases.open.make({}),
          );
          expect(
            invitesHeld(next.success),
            `(i1) ${note} at ${at}: the invites before it, then it`,
          ).toEqual(invitesFor(ctx, verdict.model));
          expect(
            besideInvites(next.success),
            `(i1) ${note} at ${at}: nothing else changes`,
          ).toEqual(besideInvites(project));
        }
      }

      for (const probe of inviteProbes(fx)) {
        expect(probeAnswer(probe), `${probe.cls} ${probe.note}`).toBe(probe.reason);
      }
    }),
  run,
);

// I2. Plant: drop the check that the envelope names the accepting key (the envelope line is taken); skip the invite signature (the bent lines are taken);
// leave the project out of the accept text (the other-project signature line is taken); count the day with `<` (the exact-day line is refused); check
// `InviteTaken` before the signatures (a forged accept of a taken invite gets `InviteTaken`); let the accepted key in at once (the keys line).
it.effect.prop(
  "I2 accepts: an accept of each kind lands with the invite accepted by its key, kind and sheet, the keys, humans, agents and every key's sender as before, and SignIn still answers UnknownKey for the accepting key; each accept that fails one check, and one signed by a key of the project, in or out, gets its reason in the plan's order",
  { scene: sceneTexture, time: inviteTexture, challenge: challenges },
  ({ scene, time, challenge }) =>
    Effect.sync(() => {
      const plain = inviteFixture(scene, time.t0);
      const fx = withSameInvite(plain);
      const { ctx, project } = fx;

      for (const { note, move, at } of validAccepts(fx)) {
        const next = project.apply(kept(signedAny(ctx, move), at));
        const verdict = judgeAny(fx.model, move, at);

        if (Result.isFailure(next) || verdict._ !== "ok" || move._ !== "accept") {
          return expect.fail(`(a1) ${note}: ${answer(next)}`);
        }

        const taken = next.success.invites.find((each) => each.id === ctx.world(move.invite).key);

        expect(taken?.state, `(a1) ${note}: the invite is accepted`).toEqual(
          InviteState.cases.accepted.make({
            key: ctx.world(move.device).key,
            kind: move.kind,
            sheet:
              move.sheet === undefined ? Option.none() : Option.some(ctx.world(move.sheet).key),
          }),
        );
        expect(invitesHeld(next.success), `(a1) ${note}: the invites`).toEqual(
          invitesFor(ctx, verdict.model),
        );
        expect(
          besideInvites(next.success),
          `(a1) ${note}: the keys, humans, agents and senders`,
        ).toEqual(besideInvites(project));

        const proved = SignIn.check(
          next.success,
          validProof(ctx.world(move.device), ctx.project, challenge),
          challenge,
        );

        expect(
          Result.isFailure(proved) ? proved.failure._tag : "a sender",
          `(a1) ${note}: the accepting key still waits`,
        ).toBe("UnknownKey");
      }

      const probes = acceptProbes(plain);

      expect(
        new Set(probes.map((probe) => probe.reason)).size,
        "every reason of the accept path, KeyOut included, is reached",
      ).toBe(10);

      for (const probe of probes) {
        expect(probeAnswer(probe), `${probe.cls} ${probe.note}`).toBe(probe.reason);
      }
    }),
  run,
);

// I4. Plant: drop the match of the accepted key (the other-key line is taken); count waiting keys out of `KeyKnown` ((g3) lands); skip `HumanKnown` at the
// grant (the made-since line lands); skip `OtherHuman` on an own grant (it lands).
it.effect.prop(
  "I4 invite grants refused: an invite never had, an open invite, a key that did not accept it, a second grant, another kind, a new human made since by another invite, an own key granted by another human's key, and a grant with no invite of a waiting key, a waiting sheet or an invite key each get their reason, and the project is as it was",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      for (const probe of grantProbes(inviteFixture(scene, time.t0))) {
        const before = {
          ...besideInvites(probe.base.project),
          invites: invitesHeld(probe.base.project),
        };

        expect(probeAnswer(probe), `${probe.cls} ${probe.note}`).toBe(probe.reason);
        expect(
          { ...besideInvites(probe.base.project), invites: invitesHeld(probe.base.project) },
          `${probe.cls} ${probe.note}: nothing changes`,
        ).toEqual(before);
      }
    }),
  run,
);

/** A signer that keeps every call it gets, in one list shared with the other signer, and answers what its pair signs. */
const recording = (
  who: string,
  pair: Pair,
  calls: Array<{ readonly who: string; readonly bytes: Uint8Array; readonly answered: Uint8Array }>,
) => ({
  key: pair.key,
  sign: (bytes: Uint8Array) =>
    Effect.sync(() => {
      const answered = pair.signBytes(bytes);
      calls.push({ who, bytes: Uint8Array.from(bytes), answered });

      return answered;
    }),
});

// F1. Plant: drop the last line feed; sign the key id alone; sign with the device signer.
it.effect.prop(
  "F1 format: Signed.accept calls the invite signer once with exactly the UTF-8 bytes of the fixed first line, the project, the invite and the accepting key, each ending in a line feed, then the device signer once with the change text, and the change carries what each answered; an accept text is no change and no sign-in text of the same values",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const ctx = contextFor(scene);
      const device = ctx.world(1);
      const inviteKey = ctx.world(2);
      const sheet = ctx.world(3);
      // format: the accept text, written here by hand.
      const text = `kalfa-identity-accept\n${ctx.project}\n${inviteKey.key}\n${device.key}\n`;

      for (const answer of [
        { project: ctx.project, kind: "human", sheet: sheet.key },
        { project: ctx.project, kind: "command" },
      ] as const) {
        const calls: Array<{
          readonly who: string;
          readonly bytes: Uint8Array;
          readonly answered: Uint8Array;
        }> = [];
        const signed = yield* Signed.accept(
          answer,
          recording("device", device, calls),
          recording("invite", inviteKey, calls),
        );

        expect(
          calls.map((call) => [call.who, new TextDecoder().decode(call.bytes)]),
          `${answer.kind}: the invite signer once with the accept text, then the device once with the change text`,
        ).toEqual([
          ["invite", text],
          ["device", signed.body],
        ]);
        expect(calls[0]?.bytes, `${answer.kind}: exactly the UTF-8 bytes`).toEqual(utf8(text));

        const read = Change.read(signed.body);
        const change =
          Result.isSuccess(read) && Change.Change.guards.accepted(read.success)
            ? read.success
            : undefined;

        expect(change, `${answer.kind}: the change as accepted`).toEqual(
          Change.Accepted.make({
            project: ctx.project,
            invite: inviteKey.key,
            key: device.key,
            kind: answer.kind,
            ...("sheet" in answer ? { sheet: answer.sheet } : {}),
            inviteSignature: calls[0]?.answered ?? new Uint8Array(64),
          }),
        );
        expect(signed.key, `${answer.kind}: the device's key`).toBe(device.key);
        expect(signed.signature, `${answer.kind}: what the device answered`).toEqual(
          calls[1]?.answered,
        );
      }

      expect(Result.isFailure(Change.read(text)), "an accept text is no change").toBe(true);

      for (const value of [inviteKey.key, device.key, ctx.project, "A".repeat(43)]) {
        expect(text, "no sign-in text of the same values").not.toBe(
          signInTextOf(ctx.project, value),
        );
      }

      expect(text.split("\n")[0], "its first line is its own").not.toBe(
        signInTextOf(ctx.project, "x").split("\n")[0],
      );
      expect(V.FRESH > N.Z, "the invite numbers are past the history's").toBe(true);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);
