// What the sign-in laws of `@kalfa/identity` share: challenges and texts that are none, the sign-in text written by hand, proofs of every class the plan
// names, the sender the model says a key gets, and the sign-in flows a leak law watches. Every generator is an Effect `Arbitrary`.
//
// The sign-in text here is written from the plan, not taken from the product, so a law that compares bytes never leans on the product's own text.
import { Arbitrary, Schema } from "effect";

import * as Change from "./Change.ts";
import { type Ctx, fold, granted, type Model, N, signText } from "./History.test-support.ts";
import type * as Ids from "./Ids.ts";
import { bytes, type Pair, utf8 } from "./Keys.test-support.ts";
import type { Project } from "./Project.ts";
import { Sender } from "./Sender.ts";
import * as SignIn from "./SignIn.ts";

/** The sign-in text, written by hand: the fixed first line, the project and the challenge, each ending in a line feed. */
export const signInText = (project: string, challenge: string): string =>
  `kalfa-identity-sign-in\n${project}\n${challenge}\n`;

// ---- (q0): challenges

/** (q0): 32 drawn bytes, through `fromBytes`. */
export const challenges: Arbitrary.Arbitrary<SignIn.Challenge> = bytes(32).pipe(
  Arbitrary.map(SignIn.fromBytes),
);

const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** (q0): texts near a challenge that are none: a character short or over, a `=`, a character outside base64url, and a last character with spare bits set. */
export const notChallenges = (
  challenge: SignIn.Challenge,
): ReadonlyArray<{ readonly id: string; readonly text: string }> => {
  const last = BASE64URL.indexOf(challenge.at(-1) ?? "A");

  return [
    { id: "42 characters", text: challenge.slice(0, 42) },
    { id: "44 characters", text: `${challenge}A` },
    { id: "a padding =", text: `${challenge.slice(0, 42)}=` },
    { id: "a + outside base64url", text: `+${challenge.slice(1)}` },
    { id: "a / outside base64url", text: `${challenge.slice(0, 20)}/${challenge.slice(21)}` },
    { id: "a line feed", text: `${challenge.slice(0, 42)}\n` },
    // The last of 43 characters carries 6 bits, and 32 bytes use only its top 4: any of the low 2 set is a second text for no value.
    {
      id: "spare bits set",
      text: `${challenge.slice(0, 42)}${BASE64URL[(last & ~3) | (1 + (last % 3))] ?? "B"}`,
    },
  ];
};

// ---- proofs

/** A proof whose envelope names `named` and whose signature is `signer`'s over `text`. */
export const proofOf = (text: string, signer: Pair, named: Pair = signer): SignIn.Proof =>
  SignIn.Proof.make({ key: named.key, signature: signer.signBytes(utf8(text)) });

/** A valid proof: the key signs the sign-in text of this project and this challenge. */
export const validProof = (pair: Pair, project: string, challenge: string): SignIn.Proof =>
  proofOf(signInText(project, challenge), pair);

/** The ways a proof fails the signature check, each with the key it names left as it is. (q7) needs another key, given as `other`. */
export const BAD_SIGNATURES = [
  "(q5) another key's signature",
  "(q5) over another text",
  "(q6) another challenge",
  "(q6) another project's text",
  "(q6) the challenge alone",
  "(q6) no last line feed",
  "(q6) a change text",
] as const;

type BadSignature = (typeof BAD_SIGNATURES)[number];

/** A proof named for `pair` whose signature does not check: by another key, or by `pair` over bytes that are not this project's sign-in text with this challenge. */
export const badProof = (
  ctx: Ctx,
  how: BadSignature,
  pair: Pair,
  other: Pair,
  challenge: SignIn.Challenge,
  otherChallenge: SignIn.Challenge,
): SignIn.Proof => {
  switch (how) {
    case "(q5) another key's signature":
      return proofOf(signInText(ctx.project, challenge), other, pair);
    case "(q5) over another text":
      return proofOf(`${signInText(ctx.project, challenge)}x`, pair);
    case "(q6) another challenge":
      return validProof(pair, ctx.project, otherChallenge);
    case "(q6) another project's text":
      return validProof(pair, ctx.other, challenge);
    case "(q6) the challenge alone":
      return proofOf(challenge, pair);
    case "(q6) no last line feed":
      return proofOf(signInText(ctx.project, challenge).slice(0, -1), pair);
    case "(q6) a change text":
      return proofOf(Change.text(granted(ctx, 900, "window")), pair);
  }
};

/** (q8): a proof whose signature is not 64 bytes, made past the schema: the real signature cut short or run on. */
export const wrongLength = (
  pair: Pair,
  project: string,
  challenge: string,
  length: number,
): SignIn.Proof => {
  const real = pair.signBytes(utf8(signInText(project, challenge)));
  const signature =
    length <= real.length
      ? real.slice(0, length)
      : Uint8Array.from([...real, ...new Uint8Array(length - real.length)]);

  return SignIn.Proof.make({ key: pair.key, signature }, { disableChecks: true });
};

/** The lengths (q8) draws: the edges of both sides, and none of 64. */
export const WRONG_LENGTHS = [0, 63, 65] as const;

// ---- the model's answer

/** What `check` must answer, written from the model: a sender's encoded form, `UnknownKey` with its key, or `SignInRefused`. */
type Expected =
  | { readonly _: "sender"; readonly sender: Sender }
  | { readonly _: "UnknownKey"; readonly key: Ids.KeyId }
  | { readonly _: "SignInRefused" };

/** The sender the model says a key of a number gets: none unless the key is in and of a client kind. */
export const modelSender = (ctx: Ctx, model: Model, n: number): Sender | undefined => {
  const row = model.rows.find((each) => each.n === n);

  if (row === undefined || row.out !== undefined) {
    return undefined;
  }

  const key = ctx.world(n).key;

  switch (row.kind) {
    case "window":
    case "computer":
    case "command":
      return Sender.cases[row.kind].make({ key, actsFor: ctx.human });
    case "agent":
      return row.agent === undefined
        ? undefined
        : Sender.cases.agent.make({
            id: row.agent.id,
            name: row.agent.name,
            actsFor: ctx.human,
            key,
          });
    default:
      return undefined;
  }
};

/** What `check` must answer for a proof named for the key of a number, by whether its signature checks over this project's text with this challenge. */
export const expectedFor = (ctx: Ctx, model: Model, n: number, signs: boolean): Expected => {
  if (!signs) {
    return { _: "SignInRefused" };
  }

  if (!model.rows.some((row) => row.n === n)) {
    return { _: "UnknownKey", key: ctx.world(n).key };
  }

  const sender = modelSender(ctx, model, n);

  return sender === undefined ? { _: "SignInRefused" } : { _: "sender", sender };
};

/** What `check` answered, in the shape of `Expected`. */
export const answered = (result: ReturnType<typeof SignIn.check>): Expected => {
  if (result._tag === "Success") {
    return { _: "sender", sender: result.success };
  }

  const error = result.failure;

  return error._tag === "UnknownKey" ? { _: "UnknownKey", key: error.key } : { _: "SignInRefused" };
};

// ---- the classes, on the history fixture

/**
 * The fixture's keys by class: (q1) a key of each client kind that is in, (q2) the device and a second key of kind human, and the sheet, (q3) a client key out
 * by name and client keys out with their granter, (q4) a key the project never had.
 */
export const CLASSES = {
  q1: [N.W, N.A, N.H, N.C],
  q2: [N.D, N.L, N.S],
  q3: [N.Q, N.PW, N.R1, N.R2, N.R3, N.R4],
  q4: [N.Z],
} as const;

/** (q10): the scene's other project, created by the same device and sheet, with the same window key granted: one key in two projects. */
export const otherProject = (ctx: Ctx): Project =>
  fold({ ...ctx, project: ctx.other }, undefined, [
    { _: "grant", signer: N.D, target: N.W, kind: "window" },
  ]).project;

/** (q9): the sign-in text, signed by a key, given as a signed change. */
export const signInAsChange = (pair: Pair, project: string, challenge: string) =>
  signText(signInText(project, challenge), pair);

/** A challenge made past the schema, for a law that offers a text the schema refuses. */
export const pastSchema = (text: string): SignIn.Challenge =>
  SignIn.Challenge.make(text, { disableChecks: true });

/** Whether a text is a challenge, by the schema. */
export const isChallenge = Schema.is(SignIn.Challenge);
