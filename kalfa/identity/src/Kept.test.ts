// K1, kept values: a kept change round-trips through its one text with any whole time from 0 to 2^53 - 1, and a time below 0, not whole or not a number is
// refused, by the constructor and by the text. K2, the stamp kept: the sender the gateway stamped round-trips, and a kept change with none writes the text it
// wrote before. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";

import { contextFor, createdSigned, type Ctx, sceneTexture } from "./History.test-support.ts";
import * as Kept from "./Kept.ts";
import { between, SEED } from "./Keys.test-support.ts";
import { Sender } from "./Sender.ts";
import * as Signed from "./Signed.ts";

const encode = Schema.encodeSync(Kept.Json);

const decode = Schema.decodeUnknownResult(Kept.Json);

/** Whether a constructor call throws. */
const throws = (make: () => unknown): boolean => {
  try {
    make();

    return false;
  } catch {
    return true;
  }
};

// K1. Plant: drop the integer check (1.5 is taken).
it.effect.prop(
  "K1 kept values: every whole time from 0 to 2^53 - 1 round-trips through Kept.Json with the signed change byte for byte, and -1, 1.5 and NaN are refused by the constructor and by the text",
  { scene: sceneTexture, keptAt: between(0, Number.MAX_SAFE_INTEGER) },
  ({ scene, keptAt }) =>
    Effect.sync(() => {
      const signed = createdSigned(contextFor(scene));

      for (const at of [keptAt, 0, Number.MAX_SAFE_INTEGER]) {
        const text = encode(new Kept.Kept({ signed, keptAt: at }));
        const read = decode(text);

        expect(
          Result.isSuccess(read)
            ? {
                keptAt: read.success.keptAt,
                signed: Schema.encodeSync(Signed.Json)(read.success.signed),
              }
            : read.failure,
          `${at} round-trips`,
        ).toEqual({ keptAt: at, signed: Schema.encodeSync(Signed.Json)(signed) });
      }

      const valid = encode(new Kept.Kept({ signed, keptAt: 7 }));

      for (const bad of [-1, 1.5, Number.NaN]) {
        expect(
          throws(() => new Kept.Kept({ signed, keptAt: bad })),
          `${bad}: the constructor refuses it`,
        ).toBe(true);
        expect(
          Result.isFailure(decode(valid.replace('"keptAt":7', `"keptAt":${String(bad)}`))),
          `${bad}: the text is refused`,
        ).toBe(true);
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

/** (k): the stamps one scene can write: one of each sender kind, an agent with and without its key. */
const stampsFor = (ctx: Ctx): ReadonlyArray<Sender> => {
  const key = ctx.world(3).key;
  const actsFor = ctx.human;
  const id = ctx.agentIds[0] ?? expect.fail("an agent id");
  const name = ctx.agentNames[0] ?? expect.fail("an agent name");

  return [
    Sender.cases.window.make({ key, actsFor }),
    Sender.cases.hands.make({ key, actsFor }),
    Sender.cases.command.make({ key, actsFor }),
    Sender.cases.agent.make({ id, name, actsFor, key }),
    Sender.cases.agent.make({ id, name, actsFor }),
  ];
};

// K2. Plant: write `"sentBy":null` when there is none (the pinned text turns); type `sentBy` as `Schema.Unknown` (the refusal lines are read).
it.effect.prop(
  "K2 the stamp kept: a kept change with no stamp, and with a stamp of each sender kind, an agent with and without its key, round-trips through Kept.Json field for field; one with no stamp writes the text it wrote before stamps, with no sentBy key; and a sentBy of an unknown kind or a window with no key is refused by the text",
  { scene: sceneTexture, keptAt: between(0, Number.MAX_SAFE_INTEGER) },
  ({ scene, keptAt }) =>
    Effect.sync(() => {
      const ctx = contextFor(scene);
      const signed = createdSigned(ctx);
      const signedText = Schema.encodeSync(Signed.Json)(signed);
      const stamps = stampsFor(ctx);

      expect(stamps.length, "(k) every stamp class").toBe(5);

      for (const sentBy of [undefined, ...stamps]) {
        const made = new Kept.Kept(
          sentBy === undefined ? { signed, keptAt } : { signed, keptAt, sentBy },
        );
        const read = decode(encode(made));

        expect(
          Result.isSuccess(read)
            ? {
                keptAt: read.success.keptAt,
                signed: Schema.encodeSync(Signed.Json)(read.success.signed),
                sentBy: read.success.sentBy,
                has: "sentBy" in read.success,
              }
            : read.failure,
          `${sentBy?._tag ?? "no stamp"} round-trips`,
        ).toEqual({ keptAt, signed: signedText, sentBy, has: sentBy !== undefined });
      }

      // format: the text a log wrote before stamps were kept, written by hand.
      const before = `{"signed":{"key":"${signed.key}","body":${JSON.stringify(signed.body)},"signature":"${Buffer.from(signed.signature).toString("base64url")}"},"keptAt":${keptAt}}`;

      expect(
        encode(new Kept.Kept({ signed, keptAt })),
        "pinned: no stamp writes the text it wrote before",
      ).toBe(before);
      expect(Result.isSuccess(decode(before)), "and reads it").toBe(true);

      const stamped = (sentBy: string) => `${before.slice(0, -1)},"sentBy":${sentBy}}`;
      const window = JSON.stringify({ _tag: "window", key: ctx.world(3).key, actsFor: ctx.human });

      expect(
        Result.isSuccess(decode(stamped(window))),
        "a window stamp written by hand reads",
      ).toBe(true);

      for (const [note, bad] of [
        ["an unknown kind", window.replace('"window"', '"browser"')],
        ["a window with no key", JSON.stringify({ _tag: "window", actsFor: ctx.human })],
        ["a stamp of null", "null"],
        ["a stamp that is a key id", JSON.stringify(ctx.world(3).key)],
      ] as const) {
        expect(Result.isFailure(decode(stamped(bad))), `${note} is refused`).toBe(true);
      }
    }),
  { arbitrary: { runs: 20, seed: SEED } },
);
