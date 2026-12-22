// A disposable platform credential. Node supplies both ES256 and the independent
// hash of the order. No part of the browser response comes from Identity's verifier.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

import { Result, Schema } from "effect";

import {
  contextFor,
  createdSigned,
  kept,
  sceneTexture,
  type Scene,
  signText,
} from "./History.test-support.ts";
import { Change, PasskeyId, Presence, Project, type ProjectId } from "./index.ts";
import { between, idText, SEED } from "./Keys.test-support.ts";

export const draw = { scene: sceneTexture, text: idText(1, 24), count: between(1, 65535) };
export const settings = { arbitrary: { runs: 6, seed: SEED } };
export const policy = { origin: "https://pay.shop.example:8443", rpId: "shop.example" };
export const Order = Schema.Struct({
  action: Schema.Literals(["buy", "return"]),
  goods: Schema.Struct({ name: Schema.String, count: Schema.Int }),
});
const order = (text: string, count: number): typeof Order.Type => ({
  goods: { count, name: `茶🍵\n"${text}` },
  action: "buy",
});

const digest = (data: string | Buffer) => createHash("sha256").update(data).digest();
const challenge = (stream: string, id: string, body: string) =>
  digest(
    `kalfa-identity-passkey-v1\n${JSON.stringify([stream, id, digest(body).toString("base64url")])}\n`,
  );

export const credential = (
  project: ProjectId,
  marker: string,
  backupEligible = true,
  backedUp = backupEligible,
) => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const point = publicKey.export({ type: "spki", format: "der" }).subarray(-65);
  const key = PasskeyId.make(`es256:${point.toString("base64url")}`);
  const passkey = {
    credential: Buffer.from(`credential-${marker}`).toString("base64url"),
    backupEligible,
    backedUp,
  };
  const grant = Change.Granted.make({ project, kind: "passkey", key, passkey });
  const assertion = (client: Buffer, auth: Buffer): Presence.Assertion => ({
    credential: passkey.credential,
    clientDataJSON: client.toString("base64url"),
    authenticatorData: auth.toString("base64url"),
    signature: sign("sha256", Buffer.concat([auth, digest(client)]), privateKey).toString(
      "base64url",
    ),
  });
  return { grant, key, passkey, assertion };
};

export const authenticator = (flags: number, count = 0, rpId = policy.rpId) => {
  const auth = Buffer.concat([digest(rpId), Buffer.alloc(5)]);
  auth[32] = flags;
  auth.writeUInt32BE(count, 33);
  return auth;
};

export const proof = (scene: Scene, text: string, count: number, eligible = true) => {
  const ctx = contextFor(scene);
  const first = createdSigned(ctx);
  const before = Result.getOrThrow(Project.created(first));
  const device = credential(ctx.project, text, eligible);
  const signed = signText(Change.text(device.grant), ctx.world(0));
  const project = Result.getOrThrow(before.apply(kept(signed)));
  const stream = `orders:${ctx.project}`;
  const id = `entry:${text}`;
  const value = order(text, count);
  const body = JSON.stringify({ action: "buy", goods: { name: value.goods.name, count } }) + "\n";
  const expected = challenge(stream, id, body);
  const data = {
    type: "webauthn.get",
    challenge: expected.toString("base64url"),
    origin: policy.origin,
    crossOrigin: false,
    extra: text,
  };
  const client = Buffer.from(JSON.stringify(data));
  const auth = authenticator(eligible ? 29 : 5);
  const assertion = device.assertion(client, auth);
  const message = Result.getOrThrow(Presence.message(policy, stream, id, Order, value));
  const present = { _tag: "Present", key: device.key, human: ctx.human };
  return {
    ctx,
    first,
    signed,
    before,
    device,
    project,
    stream,
    id,
    value,
    body,
    expected,
    data,
    client,
    auth,
    assertion,
    message,
    present,
  };
};

/** What a browser gives for a new passkey, with each part open to change. */
export const newPasskey = ({
  size,
  synced,
}: {
  readonly size: number;
  readonly synced: boolean;
}) => {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ type: "spki", format: "der" });
  const point = spki.subarray(-65);
  const id = randomBytes(size);
  const challenge = randomBytes(32).toString("base64url");
  const client = { type: "webauthn.create", challenge, origin: policy.origin, crossOrigin: false };
  // The attested key, as CTAP2 orders its fields: EC2, ES256, P-256, x, y.
  const auth = Buffer.concat([
    authenticator(synced ? 93 : 69),
    Buffer.alloc(16),
    Buffer.from([0, id.length]),
    id,
    Buffer.from("a5010203262001215820", "hex"),
    point.subarray(1, 33),
    Buffer.from("225820", "hex"),
    point.subarray(33),
  ]);
  const answer = (parts: {
    client?: Buffer;
    auth?: Buffer;
    spki?: Buffer;
  }): Presence.RegistrationResponse => ({
    credential: id.toString("base64url"),
    publicKey: (parts.spki ?? spki).toString("base64url"),
    authenticatorData: (parts.auth ?? auth).toString("base64url"),
    clientDataJSON: (parts.client ?? Buffer.from(JSON.stringify(client))).toString("base64url"),
  });
  const key = PasskeyId.make(`es256:${point.toString("base64url")}`);
  return { key, challenge, client, auth, spki, answer };
};
