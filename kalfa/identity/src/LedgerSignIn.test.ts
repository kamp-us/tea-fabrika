// I1, the sign-in Identity gives the Ledger object's class (ticket 2091): its check answers a sender exactly for a valid proof of a key that is in, of a
// client kind and not `hands`, and one refusal for everything else, read from the membership log on a real Ledger. The answer is written from the model of
// the history fixture, never from `SignIn.check`. It runs in memory on every pull request, 20 runs: each builds two Ledgers and signs about 30 proofs.
import { expect, it } from "@effect/vitest";
import { RemoteLedger } from "@kalfa/ledger";
import { Context, Effect, Layer } from "effect";

import { finalFixture, kept, N, sceneTexture } from "./History.test-support.ts";
import { between, SEED } from "./Keys.test-support.ts";
import { identityLedger, rawAppend } from "./Ledger.test-support.ts";
import * as MembershipLedger from "./MembershipLedger.ts";
import {
  BAD_SIGNATURES,
  badProof,
  challenges,
  CLASSES,
  expectedFor,
  isChallenge,
  validProof,
} from "./SignIn.test-support.ts";

/** One drawn pick from a list. */
const pick = <A>(list: ReadonlyArray<A>, at: number): A => {
  const found = list[at % list.length];

  if (found === undefined) {
    throw new Error("a law picks from a list that is not empty");
  }

  return found;
};

// I1. Plant: let `hands` in (decisions 1878 and 1882 broken: the hands key is answered SignedIn); answer an unknown key apart from a refusal; skip the
// signature check (a bad signature of a key that is in is let in).
it.effect.prop(
  "I1 Identity's signIn.check answers SignedIn with the sender exactly for a valid proof of a live key whose sender is not hands; a hands sender, an unknown key, a revoked key, a key of no client kind, a bad signature and no project yet each answer the same Refused; and issue gives a challenge, a new one each time",
  {
    scene: sceneTexture,
    challenge: challenges,
    otherChallenge: challenges,
    at: between(0, 1_000_000),
  },
  ({ scene, challenge, otherChallenge, at }) =>
    Effect.gen(function* () {
      const fixture = finalFixture(scene);
      const { ctx } = fixture;
      const remote = Context.get(yield* Layer.build(identityLedger()), RemoteLedger);
      const empty = Context.get(yield* Layer.build(identityLedger()), RemoteLedger);

      for (const signed of fixture.signed) {
        yield* Effect.orDie(rawAppend(remote, kept(signed)));
      }

      const answers: Array<string> = [];

      // Every class of key, the hands key among (q1); each with a valid proof and a bad one.
      for (const [index, n] of [...Object.values(CLASSES).flat(), N.H].entries()) {
        const pair = ctx.world(n);
        const other = ctx.world(n === N.W ? N.A : N.W);
        const how = pick(BAD_SIGNATURES, at + index);

        for (const [signs, proof, kind] of [
          [true, validProof(pair, ctx.project, challenge), "valid"],
          [false, badProof(ctx, how, pair, other, challenge, otherChallenge), how],
        ] as const) {
          const model = expectedFor(ctx, fixture.model, n, signs);
          const want =
            model._ === "sender" && model.sender._tag !== "hands"
              ? { _tag: "SignedIn", answer: { _tag: "SignedIn", sender: model.sender } }
              : { _tag: "Refused", answer: { _tag: "Refused" } };
          const got = yield* MembershipLedger.signIn
            .check(proof, challenge)
            .pipe(Effect.provideService(RemoteLedger, remote));

          expect(got, `key ${n}, ${kind}`).toEqual(want);
          answers.push(
            model._ === "sender" ? `${got._tag} ${model.sender._tag}` : `${got._tag} ${model._}`,
          );

          // No project yet: the same refusal for every proof.
          expect(
            yield* MembershipLedger.signIn
              .check(proof, challenge)
              .pipe(Effect.provideService(RemoteLedger, empty)),
            `key ${n}, ${kind}, no project`,
          ).toEqual({ _tag: "Refused", answer: { _tag: "Refused" } });
        }
      }

      expect(answers, "the hands key is refused, and a window key let in").toEqual(
        expect.arrayContaining([
          "Refused hands",
          "SignedIn window",
          "Refused UnknownKey",
          "Refused SignInRefused",
        ]),
      );

      const first = yield* MembershipLedger.signIn.issue;
      const second = yield* MembershipLedger.signIn.issue;

      expect(
        [isChallenge(first), isChallenge(second), first === second],
        "issue gives a new challenge each time",
      ).toEqual([true, true, false]);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 20, seed: SEED }, timeout: 120_000 },
);
