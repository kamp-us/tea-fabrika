import { expect, it } from "@effect/vitest";
import { Option, Result, Schema } from "effect";

import { kept, signText } from "./History.test-support.ts";
import { Change, Presence, PresenceRefused } from "./index.ts";
import {
  authenticator,
  credential,
  draw,
  Order,
  policy,
  proof,
  settings,
} from "./Presence.test-support.ts";

const refused = (result: ReturnType<typeof Presence.check>) => {
  const error = Option.getOrThrow(Result.getFailure(result));
  expect(error).toBeInstanceOf(PresenceRefused);
  expect(JSON.stringify(error)).toEqual(JSON.stringify(new PresenceRefused({})));
};

it.prop(
  "P5 the exact kept stream, id and schema-ordered order give the same proof twice",
  draw,
  ({ scene, text, count }) => {
    const { message, stream, id, value, body, project, assertion, expected, present } = proof(
      scene,
      text,
      count,
    );
    expect(message.body).toBe(body);
    expect(Presence.fingerprint(message)).toEqual(new Uint8Array(expected));
    const read = Result.getOrThrow(Presence.read(policy, stream, id, Order, body));
    for (const exact of [message, read, read]) {
      expect(Result.getOrThrow(Presence.check(project, assertion, exact))).toEqual(present);
    }
    for (const changed of [
      Presence.message(policy, stream + "x", id, Order, value),
      Presence.message(policy, stream, id + "x", Order, value),
      Presence.message(policy, stream, id, Order, { ...value, action: "return" }),
      Presence.message(policy, stream, id, Order, {
        ...value,
        goods: { ...value.goods, count: count + 1 },
      }),
    ])
      refused(Presence.check(project, assertion, Result.getOrThrow(changed)));
    const extra = { ...value, goods: { ...value.goods, extra: text } };
    expect(Result.isFailure(Presence.message(policy, stream, id, Order, extra))).toBe(true);
    for (const bad of [
      body.trim(),
      body + "\n",
      body.replace("\n", "\r\n"),
      JSON.stringify(value) + "\n",
      JSON.stringify(extra) + "\n",
    ]) {
      expect(Result.isFailure(Presence.read(policy, stream, id, Order, bad))).toBe(true);
    }
  },
  settings,
);

it.prop(
  "P5 a writer refuses values JSON would lose, even when the reader accepts null",
  draw,
  ({ text, count }) => {
    const Amount = Schema.Struct({ amount: Schema.Number });
    const Quantity = Schema.Struct({ name: Schema.String, quantity: Schema.NullOr(Schema.Number) });
    const stream = "orders:" + text;
    const id = "entry:" + count;
    for (const quantity of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0]) {
      expect(
        Result.isFailure(Presence.message(policy, stream, id, Amount, { amount: quantity })),
      ).toBe(true);
      expect(
        Result.isFailure(Presence.message(policy, stream, id, Quantity, { name: text, quantity })),
      ).toBe(true);
    }
    const NegativeZero = Schema.Number.check(Schema.makeFilter((number) => Object.is(number, -0)));
    expect(Result.isFailure(Presence.message(policy, stream, id, NegativeZero, -0))).toBe(true);
    const Adjustments = Schema.Struct({
      order: Schema.String,
      deltas: Schema.Array(Schema.Number),
    });
    expect(
      Result.isFailure(
        Presence.message(policy, stream, id, Adjustments, { order: text, deltas: [count, -0] }),
      ),
    ).toBe(true);
    for (const quantity of [null, count, 0]) {
      const value = { name: text, quantity };
      const message = Result.getOrThrow(Presence.message(policy, stream, id, Quantity, value));
      expect(message.body).toBe(JSON.stringify(value) + "\n");
      expect(Result.getOrThrow(Presence.read(policy, stream, id, Quantity, message.body))).toEqual(
        message,
      );
    }
    const Converted = Schema.Struct({ name: Schema.String, quantity: Schema.NumberFromString });
    const converted = Result.getOrThrow(
      Presence.message(policy, stream, id, Converted, { quantity: count, name: text }),
    );
    expect(converted.body).toBe(JSON.stringify({ name: text, quantity: String(count) }) + "\n");
    expect(Result.getOrThrow(Presence.read(policy, stream, id, Converted, converted.body))).toEqual(
      converted,
    );
  },
  settings,
);

it.prop(
  "P6 a direct RP or its configured parent works with or without a same-origin marker",
  draw,
  ({ scene, text, count }) => {
    const { project, stream, id, value, device, data, present } = proof(scene, text, count);
    for (const rpId of [new URL(policy.origin).hostname, policy.rpId]) {
      const message = Result.getOrThrow(
        Presence.message({ ...policy, rpId }, stream, id, Order, value),
      );
      for (const crossOrigin of [false, undefined]) {
        const client = Buffer.from(JSON.stringify({ ...data, crossOrigin }));
        const assertion = device.assertion(client, authenticator(13, count, rpId));
        expect(Result.getOrThrow(Presence.check(project, assertion, message))).toEqual(present);
      }
    }
  },
  settings,
);

it.prop(
  "P6 signed browser fields and both authenticator marks agree with the message, RP and registration",
  draw,
  ({ scene, text, count }) => {
    for (const eligible of [true, false]) {
      const { message, project, client, auth, data, device, present, stream, id, value } = proof(
        scene,
        text,
        count,
        eligible,
      );
      const check = (client: Buffer, auth: Buffer) =>
        Presence.check(project, device.assertion(client, auth), message);
      const flags = eligible ? 13 : 5;
      for (const good of eligible ? [13, 29] : [5]) {
        for (const counter of [0, count])
          expect(Result.getOrThrow(check(client, authenticator(good, counter)))).toEqual(present);
      }
      for (const clientData of [
        { type: "webauthn.create" },
        { origin: "https://shop.example" },
        { origin: "https://pay.shop.example" },
        { challenge: data.challenge + "=" },
        { challenge: "other" },
        { crossOrigin: true },
        { crossOrigin: "false" },
      ])
        refused(check(Buffer.from(JSON.stringify({ ...data, ...clientData })), auth));
      const badUtf8 = Buffer.concat([
        client.subarray(0, -1),
        Buffer.from(',"x":"'),
        Buffer.from([255]),
        Buffer.from('"}'),
      ]);
      for (const bad of [badUtf8, Buffer.from("{"), Buffer.from("null")]) refused(check(bad, auth));
      for (const invalid of [
        flags - 1,
        flags - 4,
        flags - 5,
        flags | 2,
        flags | 32,
        flags | 64,
        flags | 128,
        21,
        eligible ? 5 : 13,
      ]) {
        refused(check(client, authenticator(invalid)));
      }
      for (const bad of [
        authenticator(flags, count, "other.example"),
        auth.subarray(0, 36),
        Buffer.concat([auth, Buffer.alloc(1)]),
      ])
        refused(check(client, bad));
      for (const bad of [
        { origin: "http://pay.shop.example" },
        { origin: policy.origin + "/" },
        { rpId: "hop.example" },
        { rpId: "other.example" },
        { origin: "invalid" },
      ]) {
        expect(
          Result.isFailure(Presence.message({ ...policy, ...bad }, stream, id, Order, value)),
        ).toBe(true);
      }
    }
  },
  settings,
);

it.prop(
  "P7 only the live credential verifies its original bytes and DER signature, with one empty refusal",
  draw,
  ({ scene, text, count }) => {
    const { ctx, project, before, message, assertion, device, client, auth } = proof(
      scene,
      text,
      count,
    );
    const other = credential(ctx.project, text + "!");
    const out = Change.Revoked.make({ project: ctx.project, key: device.key });
    const revoked = Result.getOrThrow(
      project.apply(kept(signText(Change.text(out), ctx.world(0)))),
    );
    for (const at of [before, revoked]) refused(Presence.check(at, assertion, message));
    const der = Buffer.from(assertion.signature, "base64url");
    der[der.length - 1] = (der.at(-1) ?? 0) ^ 1;
    const changed = authenticator(29, count);
    for (const bad of [
      { credential: other.passkey.credential },
      { signature: other.assertion(client, auth).signature },
      { signature: der.toString("base64url") },
      { signature: "AA" },
      { clientDataJSON: Buffer.concat([client, Buffer.from(" ")]).toString("base64url") },
      { authenticatorData: changed.toString("base64url") },
      ...Object.entries(assertion).flatMap(([field, value]) =>
        ["", "!!", value + "="].map((bad) => ({ [field]: bad })),
      ),
    ])
      refused(Presence.check(project, { ...assertion, ...bad }, message));
  },
  settings,
);

it.prop(
  "P8 an open policy accepts synced and device keys and only listed keys pass a restricted policy",
  draw,
  ({ scene, text, count }) => {
    for (const eligible of [true, false]) {
      const { ctx, project, assertion, device, present, stream, id, value } = proof(
        scene,
        text,
        count,
        eligible,
      );
      const other = credential(ctx.project, text + "!");
      const check = (holders: Presence.Holders) =>
        Presence.check(
          project,
          assertion,
          Result.getOrThrow(Presence.message({ ...policy, holders }, stream, id, Order, value)),
        );
      expect(Result.getOrThrow(check({ _tag: "open" }))).toEqual(present);
      expect(Result.getOrThrow(check({ _tag: "only", keys: [other.key, device.key] }))).toEqual(
        present,
      );
      refused(check({ _tag: "only", keys: [] }));
      refused(check({ _tag: "only", keys: [other.key] }));
    }
  },
  settings,
);
