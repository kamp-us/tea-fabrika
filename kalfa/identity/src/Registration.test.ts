import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Result, Schema } from "effect";

import { Presence } from "./index.ts";
import { SEED } from "./Keys.test-support.ts";
import { newPasskey, policy, settings } from "./Presence.test-support.ts";

const bytes = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 })));
const draw = { size: bytes, synced: Arbitrary.schema(Schema.Boolean), seed: bytes };
const flip = (data: Buffer, at: number) => {
  const copy = Buffer.from(data);
  copy[at] = copy[at]! ^ 1;
  return copy;
};
const EXTRA = 128;
/** The same data with the mark for extensions, and what a security key then says after its public key. */
const extended = (auth: Buffer) => {
  const said = Buffer.concat([auth, Buffer.from("a16b6372656450726f7465637403", "hex")]);
  said[32] = said[32]! ^ EXTRA;
  return said;
};

// Plants, one each: skip the check of the type, the challenge, the origin, a frame of another site, the RP id's hash,
// each mark, the length, the algorithm, the key, the credential's id or spelling, or bytes that are no text; take bytes
// with no mark, or the mark with no bytes.
it.effect.prop(
  "K1 a browser's new passkey gives its key, id and backup marks, and any one thing wrong is refused",
  draw,
  ({ size, synced, seed }) =>
    Effect.sync(() => {
      const fresh = newPasskey({ size, synced });
      const good = fresh.answer({});
      const read = (answer: Presence.RegistrationResponse) =>
        Presence.registered(policy, fresh.challenge, answer);
      for (const each of [good, fresh.answer({ auth: extended(fresh.auth) })])
        expect(Result.getOrThrow(read(each))).toEqual({
          key: fresh.key,
          passkey: { credential: good.credential, backupEligible: synced, backedUp: synced },
        });
      const { auth, client, spki } = fresh;
      const at = (offset: number) => auth.length - 77 + offset;
      const other = newPasskey({ size, synced });
      const text = (more: object) => Buffer.from(JSON.stringify({ ...client, ...more }));
      const flags = (mark: number) => {
        const copy = Buffer.from(auth);
        copy[32] = copy[32]! ^ mark;
        return copy;
      };
      const wrong: Record<string, Parameters<typeof fresh.answer>[0]> = {
        type: { client: text({ type: "webauthn.get" }) },
        challenge: { client: text({ challenge: other.challenge }) },
        origin: { client: text({ origin: "https://evil.shop.example:8443" }) },
        framed: { client: text({ crossOrigin: true }) },
        "not text": { client: Buffer.from([0xff, 0xfe]) },
        // A field we don't read may hold anything, but it must be text.
        "a byte that is no text": {
          client: Buffer.from(text({ more: "\u00ff" }).toString("utf8"), "latin1"),
        },
        "rp id": { auth: flip(auth, seed % 32) },
        present: { auth: flags(1) },
        verified: { auth: flags(4) },
        "has a key": { auth: flags(64) },
        "extensions, with none said": { auth: flags(EXTRA) },
        "backed up alone": { auth: flags(synced ? 8 : 16) },
        longer: { auth: Buffer.concat([auth, Buffer.from([0])]) },
        shorter: { auth: auth.subarray(0, -1) },
        "id length": { auth: flip(auth, 54) },
        "credential id": { auth: flip(auth, 55 + (seed % size)) },
        algorithm: { auth: flip(auth, at(4)) },
        curve: { auth: flip(auth, at(6)) },
        key: { auth: flip(auth, at(10 + (seed % 32))) },
        "reported key": { spki: other.spki },
        "reported form": { spki: flip(spki, seed % 26) },
        "reported point": { spki: flip(spki, 26) },
        "both keys off the curve": {
          auth: flip(auth, auth.length - 1),
          spki: flip(spki, spki.length - 1),
        },
      };
      for (const [name, patch] of Object.entries(wrong)) {
        expect(Result.isFailure(read(fresh.answer(patch))), name).toBe(true);
        // What a security key says at the end excuses nothing before it. Bytes with no mark are "longer" already.
        if (name !== "longer" && name !== "shorter") {
          const more = { ...patch, auth: extended(patch.auth ?? auth) };
          expect(Result.isFailure(read(fresh.answer(more))), "extended: " + name).toBe(true);
        }
      }
      // One bit away, since another short id drawn at random may be the same one.
      const id = Buffer.from(good.credential, "base64url");
      const credential = flip(id, seed % size).toString("base64url");
      expect(Result.isFailure(read({ ...good, credential }))).toBe(true);
      // The same bytes under another spelling would be a second name for one passkey.
      for (const spelling of ["\n", "="])
        expect(Result.isFailure(read({ ...good, credential: good.credential + spelling }))).toBe(
          true,
        );
      expect(Result.isFailure(Presence.registered(policy, other.challenge, good))).toBe(true);
      expect(
        Result.isFailure(
          Presence.registered({ ...policy, rpId: "pay.shop.example" }, fresh.challenge, good),
        ),
      ).toBe(true);
    }),
  { arbitrary: { ...settings.arbitrary, seed: SEED } },
);
