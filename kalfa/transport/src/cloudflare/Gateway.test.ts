// B1, B2 and the laws of `serve` G1 to G12 (the suite of `GatewayLaws.test-support.ts`) on the stand-in (`@kalfa/transport/cloudflare/memory`), which every pull
// request runs. The same suite runs on real workerd in `GatewayLaws.integration.test.ts`, so the stand-in keeps what the platform does. Each law runs
// on a world of its own, a fresh stand-in holding the fixture app on `serve`. A law that waits for a reply runs on the real clock (`it.live`), so a reply
// that never comes fails after a short wait instead of never ending.
import { expect, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";

import { between, SEED } from "../Transport.test-support.ts";
import { gatewayLaws } from "./GatewayLaws.test-support.ts";
import { memoryWorld } from "./GatewayWorld.test-support.ts";
import { CloseCode, CloseReason, Tag } from "./index.ts";
import { bytesOf, refusedTags, takenTags, tagSeeds } from "./PushLaws.test-support.ts";

gatewayLaws(it.live, memoryWorld, { runs: 300, draws: 1, concurrency: 1 });

const refused = <A>(schema: Schema.Decoder<A>, value: number | string) =>
  Exit.isFailure(Schema.decodeUnknownExit(schema)(value));

// B1. Plant: let `CloseCode` take any `Int`: the codes of (p) pass, red; count `CloseReason` in characters: the 42-character reason passes, red;
// let `CloseCode` take 1001 to 1015: those codes pass, red.
it.effect.prop(
  "B1 property: the close values refuse what the platform refuses: a code under 3000 other than 1000, over 4999 or not whole, and a reason of more than 123 bytes of UTF-8; and take 1000, 3000 to 4999 and a reason of 123 bytes",
  {
    code: between(3000, 4999),
    below: between(1001, 2999),
    above: between(5000, 100_000),
    long: between(124, 300),
    chars: between(1, 41),
  },
  ({ code, below, above, long, chars }) =>
    Effect.sync(() => {
      // Every code of 1001 to 1015 is named, not left to `below`: a draw of 1001 to 2999 reaches a given one of them only by chance.
      for (const number of [
        999,
        ...Array.from({ length: 15 }, (_, index) => 1001 + index),
        2000,
        2999,
        5000,
        1000.5,
        Number.NaN,
        below,
        above,
      ]) {
        expect(refused(CloseCode, number), `${number} is refused as a close code`).toBe(true);
      }

      for (const number of [1000, 3000, 4999, code]) {
        expect(refused(CloseCode, number), `${number} is taken as a close code`).toBe(false);
        expect(CloseCode.make(number), "and made").toBe(number);
      }

      expect(refused(CloseReason, "a".repeat(124)), "124 ASCII bytes are refused").toBe(true);
      expect(refused(CloseReason, "a".repeat(long)), `${long} ASCII bytes are refused`).toBe(true);
      expect(
        refused(CloseReason, "设".repeat(42)),
        "42 characters of three bytes (126 bytes) are refused",
      ).toBe(true);
      expect(
        refused(CloseReason, "é".repeat(62)),
        "62 characters of two bytes (124 bytes) are refused",
      ).toBe(true);
      expect(refused(CloseReason, "a".repeat(123)), "123 ASCII bytes are taken").toBe(false);
      expect(
        refused(CloseReason, "设".repeat(41)),
        "41 characters of three bytes (123 bytes) are taken",
      ).toBe(false);
      expect(
        refused(CloseReason, "设".repeat(chars)),
        `${chars} characters of three bytes are taken`,
      ).toBe(false);
      expect(refused(CloseReason, ""), "an empty reason is taken").toBe(false);
    }),
  { arbitrary: { seed: SEED, runs: 200 } },
);

// B2. Plant: count characters, not bytes: the 128 characters of two bytes (256 bytes) are taken, red; allow 256 bytes: the 255-byte class is
// taken, red; allow the empty tag: red.
it.effect.prop(
  "B2 property: a Tag takes 1 to 254 bytes of UTF-8 and refuses the empty text and 255 bytes or more, counted in bytes for characters of one to four bytes",
  { seed: tagSeeds },
  ({ seed }) =>
    Effect.sync(() => {
      for (const { id, tag } of takenTags(seed)) {
        expect(refused(Tag, tag), `${id} (${bytesOf(tag)} bytes) is taken as a tag`).toBe(false);
        expect(Tag.make(tag), `${id}: and made`).toBe(tag);
      }

      for (const { id, tag } of refusedTags(seed)) {
        expect(refused(Tag, tag), `${id} (${bytesOf(tag)} bytes) is refused as a tag`).toBe(true);
      }
    }),
  { arbitrary: { seed: SEED, runs: 200 } },
);
