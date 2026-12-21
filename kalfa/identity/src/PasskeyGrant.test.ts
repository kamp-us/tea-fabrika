import { expect, it } from "@effect/vitest";
import { Option, Result, Schema } from "effect";

import {
  agentFor,
  answer,
  contextFor,
  humanId,
  kept,
  N,
  signText,
  startProject,
} from "./History.test-support.ts";
import { Change, KeyId, SignIn, Signed } from "./index.ts";
import {
  H,
  inviteFixture,
  inviteGrant,
  signedAny,
  startOverScene,
  V,
} from "./Invite.test-support.ts";
import { credential, draw, settings } from "./Presence.test-support.ts";

it.prop(
  "P2 the signed grant keeps exactly the point, credential and both backup facts",
  draw,
  ({ scene, text }) => {
    const ctx = contextFor(scene);
    for (const [eligible, backedUp] of [
      [true, true],
      [true, false],
      [false, false],
    ] as const) {
      const { grant, key, passkey } = credential(ctx.project, text, eligible, backedUp);
      const value = { _tag: "granted", project: ctx.project, key, kind: "passkey", passkey };
      const body = JSON.stringify(value) + "\n";
      expect(Change.text(grant)).toBe(body);
      expect(Result.getOrThrow(Change.read(body))).toEqual(value);
      const project = Result.getOrThrow(
        startProject(ctx).apply(kept(signText(body, ctx.world(N.D)))),
      );
      const held = Option.getOrThrow(project.key(key));
      if (held.kind !== "passkey") return expect.fail("a passkey");
      expect(held.passkey).toEqual(passkey);
      expect(Object.isFrozen(held.passkey)).toBe(true);
      expect(held.origin).toEqual({ _tag: "granted", grantedBy: ctx.world(N.D).key });
      const ordinary = {
        _tag: "granted",
        project: ctx.project,
        key: ctx.world(N.W).key,
        kind: "window",
      };
      expect(Change.text(Result.getOrThrow(Change.read(JSON.stringify(ordinary) + "\n")))).toBe(
        JSON.stringify(ordinary) + "\n",
      );
      const invalidPoint = Buffer.alloc(65);
      invalidPoint[0] = 4;
      for (const bad of [
        { ...value, key: ordinary.key },
        { ...value, passkey: undefined },
        { ...value, kind: "window" },
        { ...value, kind: "window", passkey: undefined },
        { ...ordinary, passkey },
        { ...ordinary, kind: "hands", passkey },
        { ...value, kind: "hands", passkey: undefined },
        { ...value, invite: ctx.world(N.L).key },
        { ...value, agent: agentFor(1) },
        { ...value, passkey: { ...passkey, backupEligible: false, backedUp: true } },
        { ...value, passkey: { ...passkey, extra: true } },
        { ...value, passkey: { ...passkey, backedUp: undefined } },
        ...["", "Zg=", "Zh", "+/", "a"].map((credential) => ({
          ...value,
          passkey: { ...passkey, credential },
        })),
        ...[key + "=", key.slice(0, -1), "es256:" + invalidPoint.toString("base64url")].map(
          (key) => ({ ...value, key }),
        ),
      ])
        expect(Result.isFailure(Change.readKept(JSON.stringify(bad) + "\n"))).toBe(true);
    }
  },
  settings,
);

it.prop(
  "P3 only live human devices grant, credentials cannot move and passkeys never act as clients",
  draw,
  ({ scene, text }) => {
    const { ctx, project } = inviteFixture(scene, 0);
    const { grant, key, passkey } = credential(ctx.project, text);
    const other = credential(ctx.project, text + "!");
    const body = Change.text(grant);
    for (const signer of [N.S, N.C, N.W, N.A, N.H, N.P, N.Z]) {
      expect(answer(project.apply(kept(signText(body, ctx.world(signer)))))).toBe(
        signer === N.Z ? "UnknownKey" : signer === N.P ? "KeyOut" : "NotHuman",
      );
    }
    expect(
      answer(
        project.apply(
          kept(signText(Change.text({ ...grant, project: ctx.other }), ctx.world(N.D))),
        ),
      ),
    ).toBe("OtherProject");
    for (const signer of [N.D, N.L]) {
      const next = Result.getOrThrow(project.apply(kept(signText(body, ctx.world(signer)))));
      expect(Option.getOrThrow(next.key(key)).human).toBe(ctx.human);
      const out = Change.Revoked.make({ project: ctx.project, key });
      const revoked = Result.getOrThrow(
        next.apply(kept(signText(Change.text(out), ctx.world(N.L)))),
      );
      for (const at of [next, revoked]) {
        const asDevice = KeyId.make(key, { disableChecks: true });
        expect(Option.isNone(at.sender(key))).toBe(true);
        const fake = { key: asDevice, signature: new Uint8Array(64) };
        expect(
          Result.getFailure(SignIn.check(at, fake, SignIn.fromBytes(new Uint8Array(32)))).pipe(
            Option.getOrThrow,
          )._tag,
        ).toBe("SignInRefused");
        for (const change of [other.grant, out]) {
          const fields = { ...fake, body: Change.text(change) };
          expect(
            Result.isFailure(
              Schema.decodeUnknownResult(Signed.Signed)({
                ...fields,
                signature: Buffer.from(fake.signature).toString("base64url"),
              }),
            ),
          ).toBe(true);
          const envelope = kept(signText(fields.body, ctx.world(N.D)));
          Object.defineProperty(envelope.signed, "key", { value: asDevice });
          expect(Result.isFailure(at.apply(envelope))).toBe(true);
        }
        for (const reused of [
          { ...other.grant, passkey },
          { ...other.grant, key },
        ]) {
          expect(answer(at.apply(kept(signText(Change.text(reused), ctx.world(V.L2)))))).toBe(
            "KeyKnown",
          );
        }
        const two = Result.getOrThrow(
          at.apply(kept(signText(Change.text(other.grant), ctx.world(V.L2)))),
        );
        expect(Option.getOrThrow(two.key(other.key)).human).toBe(humanId(ctx, H.h2));
      }
    }
  },
  settings,
);

it.prop(
  "P4 only starting the same human over clears the first-passkey rule",
  draw,
  ({ scene, text }) => {
    const { before, S, at } = startOverScene(inviteFixture(scene, 0));
    const { ctx, project } = before;
    const { grant, key } = credential(ctx.project, text);
    const fresh = credential(ctx.project, text + "!").grant;
    const signed = (change: Change.Change, n: number) =>
      kept(signText(Change.text(change), ctx.world(n)), at);
    const live = Result.getOrThrow(project.apply(signed(grant, V.L2)));
    const revoke = Change.Revoked.make({ project: ctx.project, key });
    expect(answer(live.apply(signed(revoke, N.D)))).toBe("OtherHuman");
    const revoked = Result.getOrThrow(live.apply(signed(revoke, S.device)));
    const recovery = Change.Added.make({
      project: ctx.project,
      seen: live.revision,
      device: ctx.world(301).key,
      sheet: ctx.world(302).key,
    });
    const recovered = Result.getOrThrow(live.apply(signed(recovery, V.S2)));
    expect(Option.getOrThrow(revoked.key(key)).state).toEqual({
      _tag: "out",
      revokedKey: key,
      revokedBy: ctx.world(S.device).key,
    });
    expect(Option.getOrThrow(recovered.key(key)).state._tag).toBe("recovered");
    for (const [state, device] of [
      [live, V.L2],
      [revoked, S.device],
      [recovered, 301],
    ] as const) {
      const sheet = Change.Added.make({
        project: ctx.project,
        seen: state.revision,
        sheet: ctx.world(303).key,
      });
      for (const change of [fresh, sheet])
        expect(answer(state.apply(signed(change, device)))).toBe("PasskeyRequired");
      const reset = Result.getOrThrow(
        state.apply(kept(signedAny(ctx, inviteGrant(N.D, S.key, S.invite)), at)),
      );
      expect(answer(reset.apply(signed(fresh, S.key)))).toBe("ok");
      expect(answer(reset.apply(signed(grant, S.key)))).toBe("KeyKnown");
    }
    expect(Option.getOrThrow(live.key(key)).state._tag).toBe("in");
  },
  settings,
);
