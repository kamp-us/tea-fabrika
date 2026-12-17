// I1, the ids: what a key id, a project id, a human id, an agent id and an agent name are. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { Arbitrary, Effect, Option, Schema } from "effect";

import * as Ids from "./Ids.ts";
import {
  between,
  bytes,
  idText,
  NON_CANONICAL,
  notAPoint,
  pairs,
  SEED,
  SMALL_ORDER,
} from "./Keys.test-support.ts";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const takes = (schema: Schema.Decoder<unknown>, candidate: string): boolean =>
  Option.isSome(Schema.decodeUnknownOption(schema)(candidate));

/** A text and the class it is of: `id` says which class, so a failure names it. */
interface Case {
  readonly id: string;
  readonly text: string;
}

const texture = Arbitrary.all({
  pair: pairs,
  noise: bytes(32),
  name: idText(1, 64),
  long: idText(65, 70),
  place: between(0, 63),
  length: between(1, 64),
  entry: Arbitrary.schema(EntryId),
  text: Arbitrary.schema(Schema.String),
  over: between(256, 4096),
});

/** Every character an agent id may hold beyond a name's: the Ledger's entry id takes `.` and `:` too. */
const ENTRY_EXTRA = [".", ":"];

// Characters no id holds: each way a character can be wrong, from a space to a lone high surrogate.
const BAD_CHARS = [" ", ".", "/", ":", "+", "=", "é", "设", "😀", "\n", "%", "\ud800"];

/** Key ids the schema must refuse: one of each class in the plan's I1. */
const refusedKeys = (suffix: string): ReadonlyArray<Case> => {
  const last = ALPHABET.indexOf(suffix.slice(-1));

  return [
    { id: "another prefix", text: `ed448:${suffix}` },
    { id: "a capital prefix", text: `ED25519:${suffix}` },
    { id: "no prefix", text: suffix },
    { id: "no text", text: "" },
    { id: "the prefix alone", text: "ed25519:" },
    { id: "42 characters", text: `ed25519:${suffix.slice(0, 42)}` },
    { id: "44 characters", text: `ed25519:${suffix}A` },
    { id: "44 characters of one kind", text: `ed25519:${"A".repeat(44)}` },
    { id: "padded", text: `ed25519:${suffix.slice(0, 42)}=` },
    { id: "padded to 44", text: `ed25519:${suffix}=` },
    ...BAD_CHARS.map((bad) => ({
      id: `${JSON.stringify(bad)} in the middle`,
      text: `ed25519:${suffix.slice(0, 20)}${bad}${suffix.slice(21)}`,
    })),
    ...BAD_CHARS.map((bad) => ({
      id: `${JSON.stringify(bad)} at the end`,
      text: `ed25519:${suffix.slice(0, 42)}${bad}`,
    })),
    // (u): the last of 43 characters has two bits a 32-byte key never sets. Any of those on gives the same bytes as the real id, and no text of its own.
    ...[1, 2, 3].map((bits) => ({
      id: `(u) the last character with low bits ${bits}`,
      text: `ed25519:${suffix.slice(0, 42)}${ALPHABET[last + bits]}`,
    })),
  ];
};

/** The text of a key id over 32 bytes, written here so the product's own `fromPublicKey` never makes it. */
const idOf = (bytes32: Uint8Array): string =>
  `ed25519:${Buffer.from(bytes32).toString("base64url")}`;

/** Key ids that pass the pattern and the write-back, and are no key: (x) 32 bytes that are no point, (y) each of the 8 points of small order, and (n) each of the 20 non-canonical encodings of a point. */
const refusedPoints = (noise: Uint8Array): ReadonlyArray<Case> => [
  { id: "(x) 32 bytes that are no point", text: idOf(notAPoint(noise)) },
  ...SMALL_ORDER.map((point, index) => ({
    id: `(y) small-order point ${index}`,
    text: idOf(point),
  })),
  // (n): a second text for a real point, its y written as p + k. A loose decode takes it, so only the strict one refuses it.
  ...NON_CANONICAL.map((point, index) => ({
    id: `(n) non-canonical point ${index}`,
    text: idOf(point),
  })),
];

const KEY_CLASSES = 10 + BAD_CHARS.length * 2 + 3 + 1 + 8 + 20;

/** Names the schema must refuse. */
const refusedNames = (
  name: string,
  long: string,
  place: number,
  length: number,
): ReadonlyArray<Case> => [
  { id: "empty", text: "" },
  { id: "65 characters", text: long.slice(0, 65) },
  { id: "65 characters of one kind", text: "a".repeat(65) },
  ...BAD_CHARS.flatMap((bad) => [
    {
      id: `${JSON.stringify(bad)} in the middle`,
      text: `${name.slice(0, place)}${bad}${name.slice(place + 1)}`,
    },
    { id: `${JSON.stringify(bad)} at the start`, text: `${bad}${name.slice(0, length)}` },
    { id: `${JSON.stringify(bad)} at the end`, text: `${name.slice(0, length)}${bad}` },
  ]),
];

// I1. Plant: drop the write-back compare from `KeyId`'s check ((u) passes); drop the point check ((x) passes); decode with `zip215: true` and skip
// `isSmallOrder` ((y) passes); decode with `zip215: true` and keep `isSmallOrder` ((n) passes); let 44 characters through (the pattern's `{43}` made `{43,44}`); let `.` into `HumanId` (the pattern's class made to hold it);
// loosen `AgentId` to 4096 characters; loosen `AgentName` to any text.
it.effect.prop(
  "I1 ids: a key id is `ed25519:` and the 43 base64url characters of a real Ed25519 public key and no other text, never bytes that are no point, a point of small order or a second text for a point, a project id, a human id and an agent name are 1 to 64 letters, digits, `-` and `_`, and an agent id is exactly a Ledger entry id, whatever text is drawn",
  { texture },
  ({ texture }) =>
    Effect.sync(() => {
      const key = Ids.publicKey(texture.pair.key);
      const made = Ids.fromPublicKey(key);
      const suffix = made.slice("ed25519:".length);

      expect(made.startsWith("ed25519:"), "the prefix").toBe(true);
      expect(suffix, "43 characters of base64url").toMatch(/^[A-Za-z0-9_-]{43}$/u);
      expect(takes(Ids.KeyId, made), "the id of a key is a key id").toBe(true);
      expect(Ids.publicKey(made), "and its 32 bytes come back").toEqual(key);
      expect(
        Ids.fromPublicKey(Ids.publicKey(made)),
        "and the id of those bytes is the same id",
      ).toBe(made);

      expect(made, "the id of a key is the text written here").toBe(idOf(key));

      const keys = [...refusedKeys(suffix), ...refusedPoints(texture.noise)];
      expect(keys.length, "the generator reaches every refused key class").toBe(KEY_CLASSES);

      for (const each of keys) {
        expect(
          takes(Ids.KeyId, each.text),
          `${each.id}: ${JSON.stringify(each.text.slice(0, 60))} is no key id`,
        ).toBe(false);
      }

      for (const point of [notAPoint(texture.noise), ...SMALL_ORDER, ...NON_CANONICAL]) {
        expect(
          () => Ids.fromPublicKey(point),
          "32 bytes that are no key are a defect for fromPublicKey",
        ).toThrow();
      }

      // An agent id is a Ledger entry id, and no other text: every entry id is one, and a drawn text is one exactly when the Ledger takes it.
      const entryLike = [
        texture.entry,
        texture.text,
        `${texture.name}.${texture.name}:x`,
        "a".repeat(255),
        "a".repeat(256),
        "a".repeat(texture.over),
        "",
        ...BAD_CHARS.map((bad) => `${texture.name.slice(0, texture.length)}${bad}`),
      ];

      expect(takes(Ids.AgentId, texture.entry), "every drawn entry id is an agent id").toBe(true);

      for (const text of entryLike) {
        expect(
          takes(Ids.AgentId, text),
          `${JSON.stringify(text.slice(0, 40))} (${text.length}): as the Ledger says`,
        ).toBe(takes(EntryId, text));
      }

      for (const schema of [Ids.ProjectId, Ids.HumanId, Ids.AgentName]) {
        const accepted = [
          texture.name.slice(0, 1),
          texture.name,
          texture.name.slice(0, texture.length),
          "a".repeat(64),
          ALPHABET,
        ];

        for (const text of accepted) {
          expect(takes(schema, text), `${text.length} characters of an id are an id`).toBe(true);
          expect(Schema.decodeUnknownSync(schema)(text), "and the id is its text").toBe(text);
        }

        for (const each of [
          ...refusedNames(texture.name, texture.long, texture.place, texture.length),
          ...ENTRY_EXTRA.map((extra) => ({
            id: `an entry id's ${extra}`,
            text: `${texture.name.slice(0, 30)}${extra}`,
          })),
          {
            id: "a drawn text that is no id",
            text: /^[A-Za-z0-9_-]{1,64}$/u.test(texture.text) ? " " : texture.text,
          },
        ]) {
          expect(
            takes(schema, each.text),
            `${each.id}: ${JSON.stringify(each.text.slice(0, 40))} is no id`,
          ).toBe(false);
        }
      }
    }),
  { arbitrary: { runs: 300, seed: SEED } },
);
