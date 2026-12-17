// S1 to S4, what `make` signs and what it answers: the exact bytes, the checks a project makes of a signature from Secrets' kind of signer, the signer's own error, and
// a signature of the wrong length. They run in memory on every pull request: WebCrypto, which S2 uses, is part of Node.
import { createPublicKey, verify } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Layer, Predicate, Result } from "effect";
import { Signature, SecureRandom } from "effect/crypto";
import type { CryptoError } from "effect/crypto";

import * as Change from "./Change.ts";
import {
  answer,
  changesFor,
  contextFor,
  createdSigned,
  fixedScene,
  granted,
  kept,
  sceneTexture,
  startProject,
} from "./History.test-support.ts";
import * as Ids from "./Ids.ts";
import {
  type Pair,
  pastPointCheck,
  Refused,
  SEED,
  SMALL_ORDER,
  utf8,
  watched,
} from "./Keys.test-support.ts";
import { Project } from "./Project.ts";
import * as Signed from "./Signed.ts";

/** The DER prefix of an Ed25519 public key in SPKI: the 32 bytes of the key follow it. */
const SPKI = Uint8Array.from([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

/** Node's public key object of a key id, so a law checks a signature with a second implementation. */
const publicKeyOf = (key: Ids.KeyId) =>
  createPublicKey({ key: Buffer.concat([SPKI, Ids.publicKey(key)]), format: "der", type: "spki" });

/** A signer that signs as a pair does, and keeps every call and every answer. */
const recording = (pair: Pair) => {
  const calls: Array<Uint8Array> = [];
  const answers: Array<Uint8Array> = [];

  const signer: Signed.Signer<never, never> = {
    key: pair.key,
    sign: (bytes) =>
      Effect.sync(() => {
        calls.push(bytes);
        const answered = pair.signBytes(bytes);
        answers.push(answered);

        return answered;
      }),
  };

  return { signer, calls, answers };
};

// S1. Plant: sign the body without its line feed; call `sign` twice; put the change's own key in `Signed.key`; sign the change's JSON in another key order.
it.effect.prop(
  "S1 make: for every change, the signed body is its exact text, the key is the signer's, the signature is what the signer answered, and the signer was called once with the UTF-8 bytes of the body",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const ctx = contextFor(scene);
      const pair = ctx.world(0);

      for (const change of changesFor(scene)) {
        const { signer, calls, answers } = recording(pair);
        const signed = yield* Signed.make(change, signer);

        expect(signed.body, `${change._tag}: the exact text`).toBe(Change.text(change));
        expect(signed.key, `${change._tag}: the signer's key, not a key the change names`).toBe(
          pair.key,
        );
        expect(calls.length, `${change._tag}: the signer is called once`).toBe(1);
        expect(calls[0], `${change._tag}: with the bytes of the body`).toEqual(utf8(signed.body));
        expect(signed.signature, `${change._tag}: the signature is the signer's answer`).toEqual(
          answers[0],
        );
        expect(
          verify(null, utf8(signed.body), publicKeyOf(pair.key), signed.signature),
          `${change._tag}: and it checks, by Node's own verify`,
        ).toBe(true);
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

/** Effect's own Ed25519 on WebCrypto, as Secrets signs (it runs on the same services). */
const webCrypto = Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

/** The 32 bytes of a point of order 1: the neutral point. Its encoding is a 1 and 31 zeros. */
const NEUTRAL = Uint8Array.from([1, ...Array.from({ length: 31 }, () => 0)]);

// S2. Plant: verify a SHA-512 hash of the body (Ed25519ph) in place of the body; verify with the key of the first key in the project in place of the signed key;
// skip the verify.
it.effect.prop(
  "S2 webcrypto: a key made by WebCrypto through Effect's Signature service signs a created and a granted change that Project.created and apply take, each is refused with one byte of the body changed, and a small-order key with the all-pass signature signs nothing",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const ctx = contextFor(scene);
      const crypto = yield* Signature.Signature;
      const { privateKey, publicKey } = yield* crypto.generateKeyPair(Signature.ed25519);
      const device = Ids.fromPublicKey(yield* Signature.toBytes(publicKey));

      const signer: Signed.Signer<CryptoError.CryptoError, never> = {
        key: device,
        sign: (bytes) => crypto.sign(privateKey, bytes),
      };

      const created = yield* Signed.make(
        Change.Created.make({
          project: ctx.project,
          human: ctx.human,
          device,
          sheet: ctx.world(1).key,
        }),
        signer,
      );

      const started = Project.created(created);

      expect(answer(started), "a created change signed by WebCrypto is taken").toBe("ok");

      const grantSigned = yield* Signed.make(
        Change.Granted.make({ project: ctx.project, key: ctx.world(10).key, kind: "window" }),
        signer,
      );

      const project = Result.isSuccess(started) ? started.success : startProject(ctx);

      expect(answer(project.apply(kept(grantSigned))), "and a granted change").toBe("ok");

      // One byte of the body changed, to another letter of an id: the body is still a change, so it is the signature that refuses it.
      const changed = (signed: Signed.Signed): Signed.Signed => {
        const at = signed.body.indexOf('"project":"') + '"project":"'.length;

        return new Signed.Signed({
          key: signed.key,
          body: `${signed.body.slice(0, at)}${signed.body[at] === "x" ? "y" : "x"}${signed.body.slice(at + 1)}`,
          signature: signed.signature,
        });
      };

      expect(
        answer(Project.created(changed(created))),
        "a created change with one byte changed",
      ).toBe("BadSignature");
      expect(
        answer(project.apply(kept(changed(grantSigned)))),
        "a granted change with one byte changed",
      ).toBe("BadSignature");

      // A small-order public key checks every message under a signature of the neutral point and zero, when the check is the loose one (ZIP 215). No key id
      // holds one, so a created change that names one as its device is no change, and a value past the types that names one as its key is no key of the project.
      const allPass = Uint8Array.from([...NEUTRAL, ...new Uint8Array(32)]);

      for (const point of SMALL_ORDER) {
        const small = pastPointCheck(point);
        const body = Change.text(
          Change.Created.make({
            project: ctx.project,
            human: ctx.human,
            device: ctx.world(0).key,
            sheet: ctx.world(1).key,
          }),
        ).replace(ctx.world(0).key, small);

        expect(
          answer(
            Project.created(
              new Signed.Signed({ key: small, body, signature: allPass }, { disableChecks: true }),
            ),
          ),
          "a created change by a small-order key",
        ).toBe("NotAChange");
        expect(
          answer(
            project.apply(
              kept(
                new Signed.Signed(
                  { key: small, body: Change.text(granted(ctx, 10, "window")), signature: allPass },
                  { disableChecks: true },
                ),
              ),
            ),
          ),
          "a grant signed by a small-order key",
        ).toBe("UnknownKey");
      }

      expect(
        answer(startProject(ctx).apply(kept(createdSigned(ctx)))),
        "a created change is no change for apply",
      ).toBe("AlreadyCreated");
    }).pipe(Effect.provide(webCrypto)),
  { arbitrary: { runs: 20, seed: SEED } },
);

// S3. Plant: turn the signer's error into a defect; catch it and answer a `Signed` with an empty signature; end the span with a success.
it.effect.prop(
  "S3 signer error: a signer that fails with its own error makes `make` fail with that very error and no Signed, and the span ends with it",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const ctx = contextFor(scene);
      const pair = ctx.world(0);

      for (const change of changesFor(scene)) {
        const error = new Refused({ reason: "locked" });
        const signer: Signed.Signer<Refused, never> = {
          key: pair.key,
          sign: () => Effect.fail(error),
        };
        const { exit, spans } = yield* watched(Signed.make(change, signer));

        const failures = Exit.isFailure(exit)
          ? exit.cause.reasons.flatMap((reason) =>
              Cause.isFailReason(reason) ? [reason.error] : [],
            )
          : [];

        const others = Exit.isFailure(exit)
          ? exit.cause.reasons.filter((reason) => !Cause.isFailReason(reason))
          : [];

        expect(Exit.isFailure(exit), `${change._tag}: no Signed is made`).toBe(true);
        expect(failures.length, `${change._tag}: one failure`).toBe(1);
        expect(failures[0], `${change._tag}: and it is the signer's own, as it is`).toBe(error);
        expect(others, `${change._tag}: no defect and no interrupt beside it`).toEqual([]);

        const span = spans.find((each) => each.name === "identity.sign");
        const ended =
          span !== undefined && Predicate.hasProperty(span.status, "exit")
            ? span.status.exit
            : undefined;

        const ending =
          ended !== undefined && Exit.isFailure(ended)
            ? ended.cause.reasons.flatMap((reason) =>
                Cause.isFailReason(reason) ? [reason.error] : [],
              )
            : [];

        expect(ending[0], `${change._tag}: the span ends with that error`).toBe(error);
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// S4. Plant: build `Signed` with `makeUnsafe`, skipping the signature's length check (a 63 and a 65 byte answer make a Signed); turn a wrong length into a typed failure.
it.effect(
  "S4 scenario: a signature of another length than 64 bytes gets past the types only as a defect, and no Signed is made",
  () =>
    Effect.gen(function* () {
      // scenario: one signer for each length; a length is a fact of the signer, not of a drawn change.
      const scene = fixedScene(7);
      const pair = contextFor(scene).world(0);
      const change = changesFor(scene)[1];

      if (change === undefined) {
        return yield* Effect.die("the scene gave no change");
      }

      for (const length of [0, 1, 32, 63, 65, 128]) {
        const signer: Signed.Signer<never, never> = {
          key: pair.key,
          sign: () => Effect.succeed(new Uint8Array(length)),
        };

        const exit = yield* Effect.exit(Signed.make(change, signer));
        const reasons = Exit.isFailure(exit) ? exit.cause.reasons : [];

        expect(Exit.isFailure(exit), `${length} bytes: no Signed is made`).toBe(true);
        expect(
          reasons.length > 0 && reasons.every((reason) => Cause.isDieReason(reason)),
          `${length} bytes: a defect and no typed error`,
        ).toBe(true);
      }
    }),
);
