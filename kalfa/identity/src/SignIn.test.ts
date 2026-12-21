// Q1 to Q9 and A8, sign-in: what `check` answers for every class of proof the plan names, the exact bytes `prove` signs, that a sign-in text and a change never
// meet, that a proof is bound to its challenge and its project, the sender each kind gets, that every key above a sender is live, the one refusal, and that
// `sender` and `check` give the same sender. They run in memory on every pull request. Each law that names a class makes one value of it in every run.
import { expect, it } from "@effect/vitest";
import { Effect, Equal, Option, Result, Schema } from "effect";

import * as Change from "./Change.ts";
import { SignInRefused } from "./Errors.ts";
import {
  agentFor,
  answer,
  contextFor,
  type Ctx,
  finalFixture,
  fold,
  historyFor,
  kept,
  type Model,
  modelAfter,
  N,
  sceneTexture,
  startProject,
} from "./History.test-support.ts";
import * as Ids from "./Ids.ts";
import { State } from "./Key.ts";
import { between, bytes, idText, SEED, utf8 } from "./Keys.test-support.ts";
import { serviceOver } from "./Log.test-support.ts";
import type { Project } from "./Project.ts";
import { Sender } from "./Sender.ts";
import * as Signed from "./Signed.ts";
import {
  answered,
  BAD_SIGNATURES,
  badProof,
  CLASSES,
  challenges,
  expectedFor,
  isChallenge,
  modelSender,
  notChallenges,
  otherProject,
  pastSchema,
  proofOf,
  signInAsChange,
  signInText,
  validProof,
  WRONG_LENGTHS,
  wrongLength,
} from "./SignIn.test-support.ts";
import * as SignIn from "./SignIn.ts";

/** The project after a history, and the model it must match. */
const afterHistory = (steps: ReturnType<typeof historyFor>["steps"], ctx: Ctx): Project =>
  steps.reduce((project, step) => {
    const applied = project.apply(kept(step.signed));

    return Result.isSuccess(applied) ? applied.success : project;
  }, startProject(ctx));

/** The key numbers a law probes in a model: each row, and a key no row holds. */
const probed = (model: Model, stranger: number): ReadonlyArray<number> => [
  ...model.rows.map((row) => row.n),
  stranger,
];

/** One drawn pick from a list. */
const pick = <A>(list: ReadonlyArray<A>, at: number): A => {
  const found = list[at % list.length];

  if (found === undefined) {
    throw new Error("a law picks from a list that is not empty");
  }

  return found;
};

// Q1. Plant: answer `UnknownKey` for any key the project lacks, signature or not ((q5) red); give a sender to a key that is out ((q3) red); let kind human in ((q2) red).
it.effect.prop(
  "Q1 check: for every history and every class of proof, check answers the sender the model gives exactly when the key is in, of a client kind and the signature is over this project's text with this challenge, UnknownKey with that key exactly when the signature checks and the project never had the key, and SignInRefused otherwise",
  {
    scene: sceneTexture,
    challenge: challenges,
    otherChallenge: challenges,
    at: between(0, 1_000_000),
  },
  ({ scene, challenge, otherChallenge, at }) =>
    Effect.sync(() => {
      const fixture = finalFixture(scene);
      const { ctx } = fixture;
      const { steps } = historyFor(scene);
      const history = afterHistory(steps, ctx);
      const historyModel = modelAfter(steps);

      const cases: Array<{
        readonly label: string;
        readonly project: Project;
        readonly model: Model;
        readonly n: number;
      }> = [
        // The fixture: one key of each class, drawn from its members, so every class is reached in every run.
        ...Object.entries(CLASSES).map(([cls, members]) => ({
          label: `(${cls})`,
          project: fixture.project,
          model: fixture.model,
          n: pick(members, at),
        })),
        // The history: three of its keys and a stranger.
        ...[0, 1, 2].map((offset) => ({
          label: "history",
          project: history,
          model: historyModel,
          n: pick(probed(historyModel, 7000), at + offset * 7),
        })),
      ];

      const seen = new Set<string>();

      for (const [index, { label, project, model, n }] of cases.entries()) {
        const pair = ctx.world(n);
        const other = ctx.world(
          pick(CLASSES.q1, at + index + 1) === n ? N.X : pick(CLASSES.q1, at + index + 1),
        );
        const how = pick(BAD_SIGNATURES, at + index);

        for (const [signs, proof, kind] of [
          [true, validProof(pair, ctx.project, challenge), "valid"],
          [false, badProof(ctx, how, pair, other, challenge, otherChallenge), how],
        ] as const) {
          const expected = expectedFor(ctx, model, n, signs);
          seen.add(expected._);

          expect(
            answered(SignIn.check(project, proof, challenge)),
            `${label} key ${n}, ${kind}`,
          ).toEqual(expected);
        }
      }

      expect(
        [...seen].toSorted(),
        "every run reaches a sender, an unknown key and a refusal",
      ).toEqual(["SignInRefused", "UnknownKey", "sender"]);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// Q2. Plant: look the key up before the verify ((q5) answers UnknownKey); verify against the first key of the project in place of the named one ((q7) is admitted).
it.effect.prop(
  "Q2 signature first: a proof whose signature does not check is SignInRefused, never UnknownKey, for a key the project never had, a key in of a client kind, and an envelope that names one client key in with another's signature",
  { scene: sceneTexture, challenge: challenges, otherChallenge: challenges },
  ({ scene, challenge, otherChallenge }) =>
    Effect.sync(() => {
      const { ctx, project } = finalFixture(scene);
      const refused: Array<string> = [];

      // (q5): a key the project never had, with every bad signature. (q6): each key in and of a client kind, with every bad signature.
      for (const n of [N.Z, ...CLASSES.q1]) {
        for (const how of BAD_SIGNATURES) {
          const proof = badProof(ctx, how, ctx.world(n), ctx.world(N.D), challenge, otherChallenge);
          refused.push(`${n} ${how}: ${answered(SignIn.check(project, proof, challenge))._}`);
        }
      }

      // (q7): each client key in, named, with each other client key's valid signature, and the device's.
      for (const named of CLASSES.q1) {
        for (const signer of [...CLASSES.q1, N.D].filter((each) => each !== named)) {
          const proof = proofOf(
            signInText(ctx.project, challenge),
            ctx.world(signer),
            ctx.world(named),
          );
          refused.push(
            `(q7) ${named} named, ${signer} signs: ${answered(SignIn.check(project, proof, challenge))._}`,
          );
        }
      }

      expect(
        refused.filter((line) => !line.endsWith(": SignInRefused")),
        "every one is SignInRefused",
      ).toEqual([]);
      expect(refused.length, "the generator reaches (q5), (q6) and (q7)").toBe(
        5 * BAD_SIGNATURES.length + CLASSES.q1.length * CLASSES.q1.length,
      );
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

/** A signer that records each call and answers fixed bytes. */
const recording = (key: Ids.KeyId, signature: Uint8Array) => {
  const calls: Array<Uint8Array> = [];

  return {
    calls,
    signer: {
      key,
      sign: (message: Uint8Array) =>
        Effect.sync(() => {
          calls.push(Uint8Array.from(message));

          return signature;
        }),
    },
  };
};

// Q3. Plant: drop the last line feed; put the challenge before the project; sign the challenge alone; call the signer twice.
it.effect.prop(
  "Q3 format: prove calls the signer once, with exactly the UTF-8 bytes of the fixed first line, the project and the challenge, each ending in a line feed, and the proof holds the signer's key and what the signer answered",
  { scene: sceneTexture, challenge: challenges, project: idText(1, 64), signature: bytes(64) },
  ({ scene, challenge, project, signature }) =>
    Effect.gen(function* () {
      const id = Schema.decodeSync(Ids.ProjectId)(project);
      const pair = contextFor(scene).world(N.C);
      const { calls, signer } = recording(pair.key, signature);

      const proof = yield* SignIn.prove(id, challenge, signer);

      expect(calls.length, "the signer is called once").toBe(1);
      expect(Buffer.from(calls[0] ?? new Uint8Array()).toString("utf8"), "the bytes signed").toBe(
        `kalfa-identity-sign-in\n${project}\n${challenge}\n`,
      );
      expect(calls[0], "as UTF-8").toEqual(utf8(signInText(project, challenge)));
      expect(proof.key, "the signer's key").toBe(pair.key);
      expect(proof.signature, "what the signer answered").toEqual(signature);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// Q3.1. Plant: as Q3, and widen `Challenge` to any text (a near miss is taken).
it.effect.prop(
  "Q3.1 challenge: 32 drawn bytes make a challenge of 43 base64url characters that decodes back to them, and every near miss, a character short or over, a padding, a character outside base64url, a line feed or spare bits set, is no challenge",
  { drawn: bytes(32) },
  ({ drawn }) =>
    Effect.sync(() => {
      const challenge = SignIn.fromBytes(drawn);

      expect(challenge.length, "43 characters").toBe(43);
      expect(Buffer.from(challenge, "base64url"), "the bytes it was made from").toEqual(
        Buffer.from(drawn),
      );
      expect(isChallenge(challenge), "the schema takes it").toBe(true);

      for (const { id, text } of notChallenges(challenge)) {
        expect(isChallenge(text), `${id}: ${JSON.stringify(text)}`).toBe(false);
      }

      for (const length of [0, 16, 31, 33, 64]) {
        expect(
          Result.isFailure(Result.try(() => SignIn.fromBytes(new Uint8Array(length)))),
          `${length} bytes is a defect`,
        ).toBe(true);
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// Q4. Plant: widen `Challenge` to any text and sign the challenge alone (a change text offered as a challenge passes the schema, and the signed proof lands in apply).
it.effect.prop(
  "Q4 never meet: every sign-in text starts with the fixed first line and is no change, a change text is no challenge and a proof over it as one never lands as a change, a sign-in text signed by a human key is refused by apply and by submit with nothing kept, and a proof over a change text is SignInRefused",
  { scene: sceneTexture, challenge: challenges, otherChallenge: challenges },
  ({ scene, challenge, otherChallenge }) =>
    Effect.gen(function* () {
      const { ctx, project, signed } = finalFixture(scene);
      const device = ctx.world(N.D);
      const text = signInText(ctx.project, challenge);

      expect(text.startsWith("kalfa-identity-sign-in\n"), "the fixed first line").toBe(true);
      expect(Result.isFailure(Change.read(text)), "a sign-in text is no change").toBe(true);

      // Change texts offered as challenges: the schema refuses each, and a proof over one, made past the schema, never lands as that change.
      const offered = [
        Change.text(
          Change.Granted.make({ project: ctx.project, key: ctx.world(901).key, kind: "window" }),
        ),
        Change.text(Change.Revoked.make({ project: ctx.project, key: ctx.world(N.W).key })),
      ];

      for (const body of offered) {
        expect(isChallenge(body), `a change text is no challenge: ${body.slice(0, 30)}`).toBe(
          false,
        );

        const proof = yield* SignIn.prove(ctx.project, pastSchema(body), device);
        const landed = project.apply(
          kept(new Signed.Signed({ key: device.key, body, signature: proof.signature })),
        );

        expect(
          answer(landed),
          `the proof's signature does not land as the change: ${body.slice(0, 30)}`,
        ).not.toBe("ok");
      }

      // (q9): a sign-in text signed by a key of kind human that is in, as a signed change, to apply and to a Membership that holds the project.
      const q9 = signInAsChange(device, ctx.project, challenge);

      expect(answer(project.apply(kept(q9))), "(q9) apply").toBe("NotAChange");

      const { inner, membership } = yield* serviceOver((log) => log);

      for (const each of signed) {
        yield* membership.submit(each);
      }

      const before = (yield* inner.read(Ids.Revision.make(0))).length;
      const error = yield* Effect.flip(membership.submit(q9));

      expect(error._tag === "ChangeRefused" ? error.reason : error._tag, "(q9) submit").toBe(
        "NotAChange",
      );
      expect((yield* inner.read(Ids.Revision.make(0))).length, "(q9) nothing kept").toBe(before);

      // (q6): a proof over a change text.
      const overChange = badProof(
        ctx,
        "(q6) a change text",
        ctx.world(N.W),
        device,
        challenge,
        otherChallenge,
      );

      expect(
        answered(SignIn.check(project, overChange, challenge))._,
        "(q6) over a change text",
      ).toBe("SignInRefused");
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// Q5. Plant: leave the project out of the sign-in text ((q10) is admitted at the other project).
it.effect.prop(
  "Q5 bound: a proof made for one challenge is SignInRefused under any other, and a proof by a key in two projects, made for one, is SignInRefused at the other and admitted at its own",
  { scene: sceneTexture, challenge: challenges, otherChallenge: challenges },
  ({ scene, challenge, otherChallenge }) =>
    Effect.sync(() => {
      const { ctx, project } = finalFixture(scene);
      const other = otherProject(ctx);

      expect(otherChallenge === challenge, "two drawn challenges differ").toBe(false);

      for (const n of CLASSES.q1) {
        const proof = validProof(ctx.world(n), ctx.project, challenge);

        expect(
          answered(SignIn.check(project, proof, challenge))._,
          `key ${n}: admitted with its own challenge`,
        ).toBe("sender");
        expect(
          answered(SignIn.check(project, proof, otherChallenge))._,
          `key ${n}: refused under another`,
        ).toBe("SignInRefused");
      }

      // (q10): the window key is in both projects.
      const window = ctx.world(N.W);
      const here = validProof(window, ctx.project, challenge);
      const there = validProof(window, ctx.other, challenge);

      expect(
        answered(SignIn.check(other, there, challenge))._,
        "(q10) admitted at the project it was made for",
      ).toBe("sender");
      expect(
        answered(SignIn.check(other, here, challenge))._,
        "(q10) refused at the other project",
      ).toBe("SignInRefused");
      expect(answered(SignIn.check(project, there, challenge))._, "(q10) and the other way").toBe(
        "SignInRefused",
      );
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// Q6. Plant: answer the window case for every client kind (the computer and command lines are red); drop the agent's name; answer an agent sender with no key for a keyed
// agent.
it.effect.prop(
  "Q6 kinds: a window, computer or command key that is in gets that case with its key and the human it acts for, an agent key gets the agent case with its grant's id and name, its key and its human, a command key granted by a device acts for that device's human, and a key of kind human or the sheet is refused",
  { scene: sceneTexture, challenge: challenges, at: between(0, 1_000_000) },
  ({ scene, challenge, at }) =>
    Effect.sync(() => {
      const base = finalFixture(scene);
      const { ctx } = base;
      const drawn = { id: pick(scene.agentIds, at), name: pick(scene.agentNames, at + 1) };
      // A command and an agent granted by the device: the agent named with the scene's drawn id and name.
      const fixture = fold(ctx, base, [
        { _: "grant", signer: N.D, target: 500, kind: "command" },
        { _: "grant", signer: N.D, target: 501, kind: "agent", agent: drawn },
      ]);
      const { project } = fixture;
      const key = (n: number) => ctx.world(n).key;
      const admitted = (n: number) =>
        answered(
          SignIn.check(project, validProof(ctx.world(n), ctx.project, challenge), challenge),
        );
      const actsFor = ctx.human;

      expect(admitted(N.W), "window").toEqual({
        _: "sender",
        sender: Sender.cases.window.make({ key: key(N.W), actsFor }),
      });
      expect(admitted(N.H), "computer").toEqual({
        _: "sender",
        sender: Sender.cases.computer.make({ key: key(N.H), actsFor }),
      });
      expect(admitted(N.C), "command, granted by a second human key").toEqual({
        _: "sender",
        sender: Sender.cases.command.make({ key: key(N.C), actsFor }),
      });
      expect(admitted(500), "command, granted by the device").toEqual({
        _: "sender",
        sender: Sender.cases.command.make({ key: key(500), actsFor }),
      });
      expect(admitted(N.A), "agent, with its grant's id and name").toEqual({
        _: "sender",
        sender: Sender.cases.agent.make({
          id: agentFor(N.A).id,
          name: agentFor(N.A).name,
          actsFor,
          key: key(N.A),
        }),
      });
      expect(admitted(501), "agent, with a drawn id and name").toEqual({
        _: "sender",
        sender: Sender.cases.agent.make({ id: drawn.id, name: drawn.name, actsFor, key: key(501) }),
      });

      for (const n of CLASSES.q2) {
        expect(admitted(n)._, `(q2) key ${n} is refused`).toBe("SignInRefused");
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

/** The keys of a project that break "every key above is live": a client key that is in under a granter that is out. */
const underOut = (project: Project): ReadonlyArray<string> =>
  project.keys.flatMap((key) => {
    if (!State.guards.in(key.state) || key.kind === "human" || key.origin._tag !== "granted") {
      return [];
    }

    const granter = project.key(key.origin.grantedBy);

    return Option.match(granter, {
      onNone: () => [`${key.id}: its granter is no key`],
      onSome: (found) =>
        State.guards.in(found.state)
          ? []
          : [`${key.id} (${key.kind}) is in under ${found.id}, out`],
    });
  });

/** The keys that are out and still get a sender. */
const outWithSender = (project: Project): ReadonlyArray<string> =>
  project.keys
    .filter((key) => !State.guards.in(key.state) && Option.isSome(project.sender(key.id)))
    .map((key) => `${key.id} (${key.kind}) is out and gets a sender`);

// Q7. Plant: stop the revoke's cascade for command keys; skip the in check in `sender` ((q3) gets a sender).
it.effect.prop(
  "Q7 live above: after every step of every history, with agent grants that reuse ids and names mixed in, no client key that is in has a granter that is out, and no key that is out gets a sender",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, steps } = historyFor(scene);
      let project = startProject(ctx);

      for (const [index, step] of steps.entries()) {
        const applied = project.apply(kept(step.signed));
        project = Result.isSuccess(applied) ? applied.success : project;

        expect(
          [...underOut(project), ...outWithSender(project)],
          `step ${index} ${JSON.stringify(step.move)}`,
        ).toEqual([]);
      }

      // The fixture: a human key out with each kind of client key it let in, and a window key out by name.
      const { project: fixture } = finalFixture(scene);

      expect([...underOut(fixture), ...outWithSender(fixture)], "the fixture").toEqual([]);
      expect(
        CLASSES.q3.every((n) => Option.isNone(fixture.sender(ctx.world(n).key))),
        "(q3) every key out gets none",
      ).toBe(true);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

/** Every way a program shows a refusal. */
const shown = (error: SignInRefused) => ({
  json: Schema.encodeSync(Schema.fromJsonString(SignInRefused))(error),
  message: error.message,
  text: String(error),
  own: Object.keys(error).filter((name) => name !== "_tag"),
});

// Q8. Plant: add a `reason` field to SignInRefused; write the kind into its message.
it.effect.prop(
  "Q8 one answer: every SignInRefused that a key of kind human, the sheet, a key that is out, a bad signature of any kind or a signature of a wrong length makes is equal to every other in Equal, in its JSON, in its message and as text, and has no own field but its tag",
  { scene: sceneTexture, challenge: challenges, otherChallenge: challenges },
  ({ scene, challenge, otherChallenge }) =>
    Effect.sync(() => {
      const { ctx, project } = finalFixture(scene);
      const proofs = [
        ...[...CLASSES.q2, ...CLASSES.q3].map((n) =>
          validProof(ctx.world(n), ctx.project, challenge),
        ),
        ...BAD_SIGNATURES.flatMap((how) =>
          [N.Z, N.W].map((n) =>
            badProof(ctx, how, ctx.world(n), ctx.world(N.A), challenge, otherChallenge),
          ),
        ),
        ...WRONG_LENGTHS.map((length) =>
          wrongLength(ctx.world(N.H), ctx.project, challenge, length),
        ),
      ];

      const refusals = proofs.map((proof) => {
        const result = SignIn.check(project, proof, challenge);

        return Result.isFailure(result) && result.failure._tag === "SignInRefused"
          ? result.failure
          : expect.fail(`a refusal was expected, got ${JSON.stringify(answered(result))}`);
      });

      const first = refusals[0] ?? expect.fail("a refusal");

      expect(shown(first).own, "no own field but the tag").toEqual([]);

      for (const [index, refusal] of refusals.entries()) {
        expect(Equal.equals(refusal, first), `refusal ${index}: Equal`).toBe(true);
        expect(shown(refusal), `refusal ${index}: JSON, message and text`).toEqual(shown(first));
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// Q9. Plant: make `sender` answer some for a key that is out while check refuses it ((q3) red); let check build its own sender that names computer keys window.
it.effect.prop(
  "Q9 the same sender: for every history and every key, project.sender gives some sender exactly when a valid proof by that key checks to that sender, and none when it checks to UnknownKey or SignInRefused",
  { scene: sceneTexture, challenge: challenges, at: between(0, 1_000_000) },
  ({ scene, challenge, at }) =>
    Effect.sync(() => {
      const fixture = finalFixture(scene);
      const { ctx } = fixture;
      const { steps } = historyFor(scene);
      const history = afterHistory(steps, ctx);
      const model = modelAfter(steps);

      const cases = [
        ...Object.values(CLASSES).map((members) => ({
          project: fixture.project,
          n: pick(members, at),
        })),
        ...[0, 1, 2, 3].map((offset) => ({
          project: history,
          n: pick(probed(model, 7001), at + offset * 11),
        })),
      ];

      for (const { project, n } of cases) {
        const key = ctx.world(n).key;
        const checked = answered(
          SignIn.check(project, validProof(ctx.world(n), project.id, challenge), challenge),
        );
        const sender = project.sender(key);

        expect(
          Option.match(sender, {
            onNone: () => "none",
            onSome: (found) => ({ _: "sender", sender: found }),
          }),
          `key ${n}`,
        ).toEqual(checked._ === "sender" ? checked : "none");
      }

      // And with no proof at all, sender agrees with the model for every key of the history.
      for (const n of probed(model, 7002)) {
        expect(
          Option.getOrUndefined(history.sender(ctx.world(n).key)),
          `key ${n}, from the model`,
        ).toEqual(modelSender(ctx, model, n));
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// A8. Plant: drop the catch in `internal/ed25519.ts` (noble's RangeError escapes check).
it.effect.prop(
  "A8 wrong length: a proof whose signature is 0, 63, 65 or a drawn other number of bytes is SignInRefused from check, for a key of every class, and never throws",
  { scene: sceneTexture, challenge: challenges, length: between(66, 130) },
  ({ scene, challenge, length }) =>
    Effect.sync(() => {
      const { ctx, project } = finalFixture(scene);
      const wrong: Array<string> = [];

      for (const n of Object.values(CLASSES).flat()) {
        for (const each of [...WRONG_LENGTHS, length]) {
          const result = Result.try(() =>
            SignIn.check(
              project,
              wrongLength(ctx.world(n), ctx.project, challenge, each),
              challenge,
            ),
          );
          const got = Result.isFailure(result)
            ? `threw ${String(result.failure)}`
            : answered(result.success)._;

          if (got !== "SignInRefused") {
            wrong.push(`key ${n}, ${each} bytes: ${got}`);
          }
        }
      }

      expect(wrong, "every one is SignInRefused").toEqual([]);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

const ProofJson = Schema.fromJsonString(SignIn.Proof);

// Q11. Plant: drop the 64-byte check on a Proof's signature (a proof of 63 or 65 bytes decodes).
it.effect.prop(
  "Q11 proof on a wire: a proof written as JSON with its signature in base64url decodes back only when the signature is exactly 64 bytes, never 0, 63, 65 or another drawn length",
  {
    scene: sceneTexture,
    challenge: challenges,
    short: between(1, 62),
    long: between(66, 130),
    noise: bytes(130),
  },
  ({ scene, challenge, short, long, noise }) =>
    Effect.sync(() => {
      const pair = contextFor(scene).world(N.W);
      const real = pair.signBytes(utf8(signInText(contextFor(scene).project, challenge)));
      const wire = (signature: Uint8Array) =>
        JSON.stringify({ key: pair.key, signature: Buffer.from(signature).toString("base64url") });

      const decoded = Schema.decodeUnknownResult(ProofJson)(wire(real));

      expect(
        Result.isSuccess(decoded) ? decoded.success.signature : decoded.failure,
        "64 bytes decode",
      ).toEqual(real);

      for (const length of [0, 63, 65, short, long]) {
        const signature =
          length <= 64
            ? real.slice(0, length)
            : Uint8Array.from([...real, ...noise.slice(0, length - 64)]);

        expect(
          Result.isFailure(Schema.decodeUnknownResult(ProofJson)(wire(signature))),
          `${length} bytes do not`,
        ).toBe(true);
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);
