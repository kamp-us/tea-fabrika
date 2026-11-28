// I1, the ids: what a key id, a project id and a human id are. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Option, Schema } from "effect";
import { between, bytes, idText, SEED } from "./Identity.test-support.ts";
import * as Ids from "./Ids.ts";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const takes = (schema: Schema.Decoder<unknown>, candidate: string): boolean =>
  Option.isSome(Schema.decodeUnknownOption(schema)(candidate));

/** A text and the class it is of: `id` says which class, so a failure names it. */
interface Case {
  readonly id: string;
  readonly text: string;
}

const texture = Arbitrary.all({
  key: bytes(32),
  name: idText(1, 64),
  long: idText(65, 70),
  place: between(0, 63),
  length: between(1, 64),
});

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

const KEY_CLASSES = 10 + BAD_CHARS.length * 2 + 3;

/** Names the schema must refuse. */
const refusedNames = (name: string, long: string, place: number, length: number): ReadonlyArray<Case> => [
  { id: "empty", text: "" },
  { id: "65 characters", text: long.slice(0, 65) },
  { id: "65 characters of one kind", text: "a".repeat(65) },
  ...BAD_CHARS.flatMap((bad) => [
    { id: `${JSON.stringify(bad)} in the middle`, text: `${name.slice(0, place)}${bad}${name.slice(place + 1)}` },
    { id: `${JSON.stringify(bad)} at the start`, text: `${bad}${name.slice(0, length)}` },
    { id: `${JSON.stringify(bad)} at the end`, text: `${name.slice(0, length)}${bad}` },
  ]),
];

// I1. Plant: drop the write-back compare from `KeyId`'s check ((u) passes); let 44 characters through (the pattern's `{43}` made `{43,44}`); let `.` into `HumanId` (the pattern's class made to hold it);
// let 65 characters into `ProjectId`; let the empty text into either; drop the end anchor of `KeyId`'s pattern (a bad last character passes).
it.effect.prop(
  "I1 ids: a key id is `ed25519:` and the 43 base64url characters of its 32 bytes and no other text, and a project id and a human id are 1 to 64 letters, digits, `-` and `_`, whatever text is drawn",
  { texture },
  ({ texture }) =>
    Effect.sync(() => {
      const made = Ids.fromPublicKey(texture.key);
      const suffix = made.slice("ed25519:".length);

      expect(made.startsWith("ed25519:"), "the prefix").toBe(true);
      expect(suffix, "43 characters of base64url").toMatch(/^[A-Za-z0-9_-]{43}$/u);
      expect(takes(Ids.KeyId, made), "the id of a key is a key id").toBe(true);
      expect(Ids.publicKey(made), "and its 32 bytes come back").toEqual(texture.key);
      expect(Ids.fromPublicKey(Ids.publicKey(made)), "and the id of those bytes is the same id").toBe(made);

      const keys = refusedKeys(suffix);
      expect(keys.length, "the generator reaches every refused key class").toBe(KEY_CLASSES);

      for (const each of keys) {
        expect(takes(Ids.KeyId, each.text), `${each.id}: ${JSON.stringify(each.text.slice(0, 60))} is no key id`).toBe(
          false,
        );
      }

      for (const schema of [Ids.ProjectId, Ids.HumanId]) {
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

        for (const each of refusedNames(texture.name, texture.long, texture.place, texture.length)) {
          expect(takes(schema, each.text), `${each.id}: ${JSON.stringify(each.text.slice(0, 40))} is no id`).toBe(
            false,
          );
        }
      }
    }),
  { arbitrary: { runs: 300, seed: SEED } },
);
