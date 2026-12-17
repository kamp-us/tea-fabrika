// W1, W2, W3 and Z2, the recovery sheet: its 12 words, the key they make under a label, the signer they give, and a signature real `ssh-keygen` made with
// such a key. They run in memory on every pull request; Z1, which runs `ssh-keygen` itself, is `Sheet.integration.test.ts`.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";

import { WordsRefused } from "./Errors.ts";
import { verifies } from "./internal/ed25519.ts";
import { entropy, words } from "./internal/words.ts";
import { SEED } from "./Keys.test-support.ts";
import {
  derivations,
  entropyOf,
  fromHex,
  keyBytes,
  nodePair,
  readSshsig,
  REFUSED_LABELS,
  refusals,
  sshsigData,
  typed,
  typedForms,
  VECTORS,
  wordsOf,
} from "./Sheet.test-support.ts";
import * as Sheet from "./Sheet.ts";

const label = (text: string): Sheet.Label => Schema.decodeSync(Sheet.Label)(text);

/** The key a typed text gives under a label, or the reason it is refused. */
const keyOf = (text: string, under: Sheet.Label): string =>
  Result.match(Sheet.signer(typed(text), under), {
    onFailure: (refused) => `refused ${refused.reason}`,
    onSuccess: (signer) => signer.key,
  });

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

// W1. Plant: skip the checksum (the checksum line lands); skip `normal` (the tab form is `unknown`); take 24 words (the 24-word line lands).
it.effect.prop(
  "W1 words: Trezor's 12-word vectors give their words and entropy both ways; the words of drawn bytes read back as those bytes, typed with spaces at the ends, runs of spaces, tabs or capital letters they give the same key; 11, 13 and 24 words, the empty text, a word off the list and a failing checksum each get their reason; and WordsRefused holds only its reason",
  { drawn: derivations },
  ({ drawn }) =>
    Effect.sync(() => {
      // vector: Trezor's published BIP39 vectors, 12 words each.
      for (const vector of VECTORS) {
        expect(words(fromHex(vector.entropy)), `vector ${vector.entropy}: its words`).toBe(
          vector.words,
        );

        const read = entropy(vector.words);

        expect(
          Result.isSuccess(read) ? hex(read.success) : read.failure,
          `vector ${vector.entropy}: its entropy`,
        ).toBe(vector.entropy);
      }

      const under = label(drawn.label);
      const written = wordsOf(drawn.entropy);
      const want = nodePair(drawn.entropy, drawn.label).key;

      expect(words(drawn.entropy), "the words of drawn bytes").toBe(written);
      expect(hex(entropyOf(written)), "the hand reader agrees with the hand writer").toBe(
        hex(drawn.entropy),
      );

      for (const { form, typed: text } of typedForms(written)) {
        const read = entropy(text);

        expect(
          Result.isSuccess(read) ? hex(read.success) : read.failure,
          `(w1) ${form}: the bytes`,
        ).toBe(hex(drawn.entropy));
        expect(keyOf(text, under), `(w1) ${form}: the key`).toBe(want);
      }

      for (const refusal of refusals(drawn.entropy, drawn.entropy32, drawn.at)) {
        const answer = Sheet.signer(typed(refusal.typed), under);

        expect(
          Result.isFailure(answer) ? answer.failure.reason : "a signer",
          `(w2) ${refusal.note}`,
        ).toBe(refusal.reason);
        expect(
          Result.isFailure(answer) && Schema.is(WordsRefused)(answer.failure),
          `(w2) ${refusal.note}: WordsRefused`,
        ).toBe(true);

        if (Result.isFailure(answer)) {
          expect(Object.entries(answer.failure), `(w2) ${refusal.note}: only its reason`).toEqual([
            ["_tag", "WordsRefused"],
            ["reason", refusal.reason],
          ]);
        }

        const read = entropy(refusal.typed);

        expect(
          Result.isFailure(read) ? read.failure : "bytes",
          `(w2) ${refusal.note}: internal`,
        ).toBe(refusal.reason);
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// W2. Plant: use the label as the salt; use PBKDF2 (BIP39's seed) in place of HKDF; take 64 bytes and the first 32.
it.effect.prop(
  "W2 key: the key typed words give under a label is Node's HKDF-SHA256 (empty salt, the label as info, 32 bytes) then Node's Ed25519 public key, two labels give two keys, and the labels the schema refuses do not decode",
  { drawn: derivations },
  ({ drawn }) =>
    Effect.sync(() => {
      const written = wordsOf(drawn.entropy);
      const want = nodePair(drawn.entropy, drawn.label).key;

      expect(keyOf(written, label(drawn.label)), "(d) the key").toBe(want);

      if (drawn.other !== drawn.label) {
        const other = keyOf(written, label(drawn.other));

        expect(other, "(d) another label: Node's key under it").toBe(
          nodePair(drawn.entropy, drawn.other).key,
        );
        expect(other, "(d) another label: another key").not.toBe(want);
      }

      for (const refused of REFUSED_LABELS) {
        expect(
          Result.isFailure(Schema.decodeUnknownResult(Sheet.Label)(refused)),
          `the label ${JSON.stringify(refused)}`,
        ).toBe(true);
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// W3. Plant: sign with the entropy as the seed.
it.effect.prop(
  "W3 signer: the sheet signer's signature over drawn bytes checks under Identity's strict verify against its key, and Sheet.make's words, typed back, give a signer for its key",
  { drawn: derivations },
  ({ drawn }) =>
    Effect.gen(function* () {
      const under = label(drawn.label);
      const signer = Sheet.signer(typed(wordsOf(drawn.entropy)), under);

      if (Result.isFailure(signer)) {
        return expect.fail(`the words were refused: ${signer.failure.reason}`);
      }

      const signature = yield* signer.success.sign(drawn.message);

      expect(
        verifies(signature, drawn.message, keyBytes(signer.success.key)),
        "(d) the signature checks",
      ).toBe(true);
      expect(
        verifies(signature, Uint8Array.from([...drawn.message, 0]), keyBytes(signer.success.key)),
        "(d) and not over other bytes",
      ).toBe(false);

      const sheet = yield* Sheet.make(under);
      const back = Sheet.signer(sheet.words, under);

      expect(
        Result.isSuccess(back) ? back.success.key : back.failure.reason,
        "Sheet.make's words give its key",
      ).toBe(sheet.key);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

const FIXTURES = join(import.meta.dirname, "..", "fixtures", "sheet");

const fixture = (name: string): string => readFileSync(join(FIXTURES, name), "utf8");

/** The throwaway words and label the saved signature was made with (fixtures/sheet/README.md). */
const SAVED_WORDS =
  "absurd avoid scissors anxiety gather lottery category door army half long camera";

const SAVED_LABEL = "kalfa-sheet-test";

const NAMESPACE = "kalfa-identity-test";

// Z2. Plant: derive with another label; derive the public key from the entropy.
it.effect(
  "Z2 scenario: a signature real ssh-keygen made with the key of fixed test words checks under Identity's strict verify over SSHSIG's signed data, against the key Sheet.signer gives for those words, and not over a changed text or under another namespace",
  () =>
    // scenario: why not generated: the vector is one real `ssh-keygen` run, saved, so every pull request checks the key's kind without a process.
    Effect.sync(() => {
      const text = new TextEncoder().encode(fixture("text.txt"));
      const saved = readSshsig(fixture("good.sig"));
      const signer = Sheet.signer(typed(SAVED_WORDS), label(SAVED_LABEL));

      if (Result.isFailure(signer)) {
        return expect.fail(`the saved words were refused: ${signer.failure.reason}`);
      }

      const key = keyBytes(signer.success.key);

      expect(
        [saved.magic, saved.version, saved.namespace, saved.hash],
        "an SSHSIG of version 1, sha512",
      ).toEqual(["SSHSIG", 1, NAMESPACE, "sha512"]);
      expect(hex(saved.publicKey), "the key in the blob is the sheet's").toBe(hex(key));
      expect(fixture("sheet.pub").startsWith("ssh-ed25519 "), "a plain ssh-ed25519 line").toBe(
        true,
      );
      expect(
        verifies(saved.signature, sshsigData(NAMESPACE, "sha512", text), key),
        "it checks",
      ).toBe(true);
      expect(
        verifies(
          saved.signature,
          sshsigData(NAMESPACE, "sha512", new TextEncoder().encode(`${fixture("text.txt")}.`)),
          key,
        ),
        "not over a changed text",
      ).toBe(false);
      expect(
        verifies(saved.signature, sshsigData("kalfa-other", "sha512", text), key),
        "not under another namespace",
      ).toBe(false);
    }),
);
