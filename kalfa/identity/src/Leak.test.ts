// X1, X2, X3 and X4, the laws that nothing carries a private key, a signature or a signed text but `Signed`, and that sign-in carries no private key, proof signature,
// sign-in text or challenge. A project is built, signed values of every class are applied and refused, and every change is signed by a
// stand-in signer that keeps its private key in plain sight, and then the key, each signature and each body are looked for, in every form another system writes them in (as they are, JSON-escaped, base64,
// base64url, hex, and a byte string's numbers), in every place a value can land: a span's name, attributes, events and end, a log line, a refusal as text, as JSON, as a cause and as `inspect` shows it,
// and each property of a project and of a key. A scenario may supplement this, never replace it.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Option, Predicate, Result, type Tracer } from "effect";
import { Base64, Base64Url } from "effect/encoding";

import * as Change from "./Change.ts";
import {
  agentFor,
  changesFor,
  finalFixture,
  flipped,
  GRANT_KINDS,
  kept,
  type Move,
  N,
  type Scene,
  sceneTexture,
  signedMove,
} from "./History.test-support.ts";
import {
  acceptProbes,
  grantProbes,
  inviteFixture,
  inviteProbes,
  inviteTexture,
  NEVER,
  OTHER,
  probeAnswer,
  SAME_INVITE,
  signedAny,
  V,
  validAccepts,
  withSameInvite,
} from "./Invite.test-support.ts";
import { failingSigner, Refused, SEED, utf8, watched } from "./Keys.test-support.ts";
import { brokenLog, counts, failingLog, failures, serviceOver } from "./Log.test-support.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import * as Signed from "./Signed.ts";
import {
  BAD_SIGNATURES,
  badProof,
  CLASSES,
  challenges,
  signInText,
  validProof,
  WRONG_LENGTHS,
  wrongLength,
} from "./SignIn.test-support.ts";
import * as SignIn from "./SignIn.ts";

// ---- sign flows: what a leak law watches

/** One move of each class the plan names, valid or not: every refusal reason is reached, and a grant and a revoke that are taken. The first two are an agent grant
 * that names an id used before (`AgentKnown`) and one that names a name in use (`NameTaken`). */
const PROBE_MOVES: ReadonlyArray<Move> = [
  { _: "grant", signer: N.D, target: 310, kind: "agent", agent: agentFor(N.R2) },
  {
    _: "grant",
    signer: N.D,
    target: 311,
    kind: "agent",
    agent: { id: agentFor(311).id, name: agentFor(N.A).name },
  },
  { _: "grant", signer: N.D, target: 300, kind: "window" },
  { _: "grant", signer: N.L, target: 301, kind: "human" },
  { _: "revoke", signer: N.L, target: N.W },
  { _: "grant", signer: N.Z, target: 302, kind: "window" },
  { _: "grant", signer: N.P, target: 303, kind: "window" },
  { _: "grant", signer: N.W, target: 304, kind: "window" },
  { _: "grant", signer: N.D, target: N.L, kind: "window" },
  { _: "revoke", signer: N.D, target: N.Z },
  { _: "revoke", signer: N.D, target: N.D },
  { _: "revoke", signer: N.D, target: N.S },
  { _: "swapped", signer: N.D, target: 305 },
  { _: "forged", envelope: N.L, signedBy: N.D, target: 306 },
  { _: "form", signer: N.D, target: 307, form: "an extra key" },
  { _: "kind", signer: N.D, target: 308, kind: "passkey" },
  { _: "other", signer: N.D, target: 309 },
  { _: "created", signer: N.D },
];

/**
 * The sign flows of a scene: every change it can write, each signed by the device's stand-in Signer and by a Signer that fails, and one signed value of each
 * class, applied to the final fixture.
 */
const signFlows = (scene: Scene) => {
  const fixture = finalFixture(scene);
  const { ctx } = fixture;

  return {
    fixture,
    signer: ctx.world(N.D),
    changes: changesFor(scene),
    applies: PROBE_MOVES.map((move) => signedMove(ctx, move)),
    pairs: Object.values(N).map((n) => ctx.world(n)),
  };
};

/** Everything `inspect` can show, on one line, so a byte string prints its numbers with `, ` between. */
const WHOLE = {
  depth: null,
  showHidden: true,
  breakLength: Infinity,
  maxArrayLength: null,
} as const;

/**
 * How a span ended, as an exporter would say it: the failure's cause when it failed, and nothing of a value it succeeded with, since the native span keeps the exit
 * in memory and no exporter sends a success value.
 */
const ending = (span: Tracer.Span): string => {
  const status = span.status;

  if (!Predicate.hasProperty(status, "exit")) {
    return "started";
  }

  const exit = status.exit;

  return Exit.isFailure(exit)
    ? `${Cause.pretty(exit.cause)}\n${inspect(exit.cause, WHOLE)}`
    : "ended";
};

/** The text a span holds: its name, its attributes, its events and how it ended. */
const spanText = (span: Tracer.Span): string =>
  [
    span.name,
    ...[...span.attributes].map(
      ([key, value]) => `${key}=${Predicate.isString(value) ? value : inspect(value, WHOLE)}`,
    ),
    inspect(Predicate.hasProperty(span, "events") ? span.events : [], WHOLE),
    ending(span),
  ].join("\n");

// ---- looking for a value in every form another system writes it in

/** The forms of a byte string: JSON's object of its numbers, base64, base64url, hex, and its numbers as an array prints them. */
const byteForms = (found: Uint8Array): ReadonlyArray<string> => [
  JSON.stringify(found),
  Base64.encode(found),
  Base64Url.encode(found),
  Array.from(found, (each) => each.toString(16).padStart(2, "0")).join(""),
  Array.from(found).join(","),
  Array.from(found).join(", "),
];

/** The forms of a text: as it is, as JSON writes it, and its UTF-8 bytes' forms. */
const textForms = (found: string): ReadonlyArray<string> => [
  found,
  JSON.stringify(found).slice(1, -1),
  ...byteForms(utf8(found)),
];

/** Every way a program shows a thing as text. */
const displays = (thing: object): ReadonlyArray<string> => [
  String(thing),
  JSON.stringify(thing) ?? "",
  inspect(thing, WHOLE),
  inspect(thing, { ...WHOLE, customInspect: false }),
];

/** The needles that some text holds, cut short so a report never prints a secret in full. */
const showsAny = (
  texts: ReadonlyArray<string>,
  needles: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  // One text, joined by a NUL no needle holds, so each needle is looked for once. White space is left out of both sides: `inspect` pads the numbers of a byte string into columns.
  const squeeze = (text: string): string => text.replaceAll(/\s+/gu, "");
  const all = squeeze(texts.join("\u0000"));

  return needles
    .filter((needle) => needle !== "" && all.includes(squeeze(needle)))
    .map((needle) => needle.slice(0, 12));
};

// X1. [secrets] Plant: annotate the span with the signature in base64url; put the body in `ChangeRefused`'s message; keep the signature on the `Key` it let in; annotate the span with the signer (its private key
// shows); log the body at debug level in `apply`; put the private key's hex in the span's name; annotate the span with the body as JSON.
it.effect.prop(
  "X1 leaks: [secrets] no span, log line, refusal, project or key holds the private key, a signature or a signed text, in any form, whether a change is signed, the signer fails, a change is taken or a change is refused",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const { fixture, signer: pair, changes, applies: probes, pairs } = signFlows(scene);
      const everySigned = [...fixture.signed, ...probes];

      const secretNeedles = pairs.flatMap((pair) => byteForms(pair.secret));
      const signatureNeedles = everySigned.flatMap((signed) => byteForms(signed.signature));
      const bodyNeedles = everySigned.flatMap((signed) => textForms(signed.body));

      // Everything the flows print: spans and log lines, refusals, projects and keys. A `Signed` holds the body and the signature on purpose, so it is read only for the private key.
      const printed: Array<string> = [];
      const signedPrinted: Array<string> = [];

      // The sign flow: every change signed by a stand-in signer that holds its private key as a plain property, and a signer that fails with its own error.
      for (const change of changes) {
        const signing = yield* watched(Signed.make(change, pair));

        const refusing = yield* watched(
          Signed.make(change, failingSigner(pair.key, new Refused({ reason: "locked" }))),
        );

        expect(Exit.isSuccess(signing.exit), `${change._tag}: the sign flow signs`).toBe(true);
        expect(Exit.isFailure(refusing.exit), `${change._tag}: the failing flow fails`).toBe(true);

        printed.push(
          ...signing.spans.map(spanText),
          ...signing.logs,
          ...refusing.spans.map(spanText),
          ...refusing.logs,
        );

        if (Exit.isSuccess(signing.exit)) {
          signedPrinted.push(...displays(signing.exit.value));
        }

        if (Exit.isFailure(refusing.exit)) {
          printed.push(Cause.pretty(refusing.exit.cause));
        }
      }

      // The apply flow: every probe, refused or taken, under a watcher, and each refusal as text.
      let refusals = 0;
      let taken = 0;

      for (const signed of probes) {
        const { exit, spans, logs } = yield* watched(
          Effect.sync(() => fixture.project.apply(kept(signed))),
        );

        printed.push(...spans.map(spanText), ...logs);

        if (Exit.isSuccess(exit) && Result.isFailure(exit.value)) {
          const error = exit.value.failure;
          refusals += 1;
          printed.push(
            ...displays(error),
            error.message,
            Cause.pretty(Cause.fail(error)),
            error.reason,
          );
        }

        if (Exit.isSuccess(exit) && Result.isSuccess(exit.value)) {
          taken += 1;
          const project = exit.value.success;
          printed.push(
            ...displays(project),
            ...project.keys.flatMap((key) => displays(key)),
            ...displays(project.keys),
            ...displays(project.humans),
          );
        }
      }

      // The project as it stands, and each of its keys.
      printed.push(
        ...displays(fixture.project),
        ...fixture.project.keys.flatMap((key) => displays(key)),
      );

      expect(GRANT_KINDS.length, "the five kinds a grant takes").toBe(5);
      expect(refusals, "the generator reaches the refusals").toBeGreaterThanOrEqual(12);
      expect(taken, "and the changes that are taken").toBeGreaterThanOrEqual(3);
      expect(printed.length > 100, "a flow printed what the law looks through").toBe(true);

      expect(
        showsAny([...printed, ...signedPrinted], secretNeedles),
        "no private key, anywhere",
      ).toEqual([]);
      expect(showsAny(printed, signatureNeedles), "no signature, outside a Signed").toEqual([]);
      expect(showsAny(printed, bodyNeedles), "no signed text, outside a Signed").toEqual([]);
    }),
  { arbitrary: { runs: 20, seed: SEED } },
);

// X2. Plant: annotate the submit span with the body; put the signature in the BadRow's message.
it.effect.prop(
  "X2 leaks: no span, IdentityUnavailable or ChangeRefused of a submit that is kept, resent, refused or unavailable holds the private key, a signature or a signed text, in any form",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const { fixture, applies: probes, pairs } = signFlows(scene);
      const bad = flipped(probes[0] ?? fixture.signed[0] ?? expect.fail("a signed value"), 0, 0);
      const everySigned = [...fixture.signed, ...probes, bad];

      const secretNeedles = pairs.flatMap((pair) => byteForms(pair.secret));
      const signatureNeedles = everySigned.flatMap((signed) => byteForms(signed.signature));
      const bodyNeedles = everySigned.flatMap((signed) => textForms(signed.body));
      const printed: Array<string> = [];
      const outcomes = { kept: 0, resent: 0, refused: 0, unavailable: 0 };

      const record = (exit: Exit.Exit<unknown, unknown>) => {
        if (Exit.isFailure(exit)) {
          printed.push(Cause.pretty(exit.cause), inspect(exit.cause, WHOLE));

          for (const error of Option.toArray(Cause.findErrorOption(exit.cause))) {
            if (Predicate.isObject(error)) {
              printed.push(...displays(error));
            }

            if (Predicate.isTagged(error, "ChangeRefused")) {
              outcomes.refused += 1;
            }

            if (Predicate.isTagged(error, "IdentityUnavailable")) {
              outcomes.unavailable += 1;
            }
          }
        }
      };

      // Kept, resent and refused: the fixture's values, each twice, then every probe.
      const { spans: kept } = yield* watched(
        Effect.gen(function* () {
          const { membership } = yield* serviceOver((log) => log);

          for (const signed of [...fixture.signed, ...fixture.signed.slice(0, 1), ...probes]) {
            const exit = yield* Effect.exit(membership.submit(signed));
            record(exit);
            outcomes.kept += Exit.isSuccess(exit) ? 1 : 0;
          }
        }),
      );

      // Unavailable: a log that holds a forged change after the good ones (a BadRow), and one that cannot be reached.
      const { spans: broken } = yield* watched(
        Effect.gen(function* () {
          const log = yield* brokenLog(fixture.signed, bad);
          const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));
          record(yield* Effect.exit(membership.submit(probes[0] ?? bad)));
          record(yield* Effect.exit(membership.view));

          const [down] = failures("down");
          const { membership: unreachable } = yield* serviceOver((inner) =>
            failingLog(inner, "append", down?.failure ?? expect.fail("a failure"), counts()),
          );
          record(yield* Effect.exit(unreachable.submit(fixture.signed[0] ?? bad)));
        }),
      );

      printed.push(...[...kept, ...broken].map(spanText));
      outcomes.resent = kept.filter(
        (span) => span.attributes.get("kalfa.identity.answer") === "resent",
      ).length;

      expect(outcomes.kept, "values are kept and resent").toBeGreaterThan(fixture.signed.length);
      expect(outcomes.resent, "a value is resent").toBeGreaterThanOrEqual(1);
      expect(outcomes.refused, "values are refused").toBeGreaterThanOrEqual(10);
      expect(outcomes.unavailable, "the log is unavailable").toBe(3);

      expect(showsAny(printed, secretNeedles), "no private key, anywhere").toEqual([]);
      expect(showsAny(printed, signatureNeedles), "no signature").toEqual([]);
      expect(showsAny(printed, bodyNeedles), "no signed text").toEqual([]);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// X3. [secrets] Plant: annotate the prove span with the signature; put the challenge in the span; keep the proof on `UnknownKey`.
it.effect.prop(
  "X3 leaks: [secrets] no span, log line, SignInRefused, UnknownKey or Sender of a prove that succeeds, a prove whose signer fails, or a check of a proof of any class holds a private key, a proof's signature, the sign-in text or its challenge, in any form",
  { scene: sceneTexture, challenge: challenges, otherChallenge: challenges },
  ({ scene, challenge, otherChallenge }) =>
    Effect.gen(function* () {
      const { fixture, pairs } = signFlows(scene);
      const { ctx, project } = fixture;
      const signer = ctx.world(N.W);
      const printed: Array<string> = [];

      // The prove flows: one that signs, one whose signer fails with its own error.
      const proving = yield* watched(SignIn.prove(ctx.project, challenge, signer));
      const failing = yield* watched(
        SignIn.prove(
          ctx.project,
          challenge,
          failingSigner(signer.key, new Refused({ reason: "offline" })),
        ),
      );

      expect(Exit.isSuccess(proving.exit), "the prove flow proves").toBe(true);
      expect(Exit.isFailure(failing.exit), "the failing flow fails").toBe(true);

      printed.push(
        ...proving.spans.map(spanText),
        ...proving.logs,
        ...failing.spans.map(spanText),
        ...failing.logs,
      );

      if (Exit.isFailure(failing.exit)) {
        printed.push(Cause.pretty(failing.exit.cause), inspect(failing.exit.cause, WHOLE));
      }

      // The check flow: one proof of each class.
      const proved = Exit.isSuccess(proving.exit) ? proving.exit.value : expect.fail("a proof");
      const proofs = [
        proved,
        ...Object.values(CLASSES)
          .flat()
          .map((n) => validProof(ctx.world(n), ctx.project, challenge)),
        ...BAD_SIGNATURES.map((how) =>
          badProof(ctx, how, ctx.world(N.Z), signer, challenge, otherChallenge),
        ),
        ...BAD_SIGNATURES.map((how) =>
          badProof(ctx, how, ctx.world(N.H), signer, challenge, otherChallenge),
        ),
        ...WRONG_LENGTHS.map((length) =>
          wrongLength(ctx.world(N.C), ctx.project, challenge, length),
        ),
      ];
      const seen = new Set<string>();

      for (const proof of proofs) {
        const { exit, spans, logs } = yield* watched(
          Effect.sync(() => SignIn.check(project, proof, challenge)),
        );

        printed.push(...spans.map(spanText), ...logs);

        if (Exit.isSuccess(exit)) {
          const result = exit.value;

          if (Result.isSuccess(result)) {
            seen.add("sender");
            printed.push(...displays(result.success), ...Object.values(result.success).map(String));
          } else {
            seen.add(result.failure._tag);
            printed.push(
              ...displays(result.failure),
              result.failure.message,
              Cause.pretty(Cause.fail(result.failure)),
            );
          }
        }
      }

      expect(
        [...seen].toSorted(),
        "the flows reach a sender, an unknown key and a refusal",
      ).toEqual(["SignInRefused", "UnknownKey", "sender"]);

      const texts = [challenge, otherChallenge].flatMap((each) => [
        signInText(ctx.project, each),
        signInText(ctx.other, each),
        each,
      ]);

      expect(
        showsAny(
          printed,
          pairs.flatMap((pair) => byteForms(pair.secret)),
        ),
        "no private key",
      ).toEqual([]);
      expect(
        showsAny(
          printed,
          proofs.flatMap((proof) => byteForms(proof.signature)),
        ),
        "no signature",
      ).toEqual([]);
      expect(
        showsAny(printed, texts.flatMap(textForms)),
        "no sign-in text and no challenge",
      ).toEqual([]);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// X4. [secrets] Plant: annotate `identity.accept` with the invite signature; keep the signature on the invite record; put the invite key's private key in the
// accept span.
it.effect.prop(
  "X4 leaks: [secrets] no span, log line, ChangeRefused or field of a project of an accept that succeeds, an accept whose device signer fails, one whose invite signer fails, or an apply of every class of refused invite, accept and invite grant holds an invite key's private key or an invite signature, in any form",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.gen(function* () {
      const plain = inviteFixture(scene, time.t0);
      const fx = withSameInvite(plain);
      const { ctx } = fx;
      const inviteKeys = [V.I, V.J, V.K, V.O, SAME_INVITE, NEVER, OTHER].map((n) => ctx.world(n));
      const printed: Array<string> = [];
      const signatures: Array<Uint8Array> = [];

      /** Keeps the invite signature a signed value carries, if it is an accept. */
      const keepSignature = (signed: Signed.Signed) => {
        const read = Change.read(signed.body);

        if (Result.isSuccess(read) && read.success._tag === "accepted") {
          signatures.push(read.success.inviteSignature);
        }
      };

      // The accept flows: one that signs, one whose device signer fails, one whose invite signer fails.
      for (const { move } of validAccepts(fx)) {
        if (move._ !== "accept") {
          return expect.fail("an accept");
        }

        const device = ctx.world(move.device);
        const inviteKey = ctx.world(move.invite);
        const answer = { project: ctx.project, kind: move.kind };
        const flows = [
          yield* watched(Signed.accept(answer, device, inviteKey)),
          yield* watched(
            Signed.accept(
              answer,
              failingSigner(device.key, new Refused({ reason: "locked" })),
              inviteKey,
            ),
          ),
          yield* watched(
            Signed.accept(
              answer,
              device,
              failingSigner(inviteKey.key, new Refused({ reason: "offline" })),
            ),
          ),
        ];

        expect(
          flows.map((flow) => Exit.isSuccess(flow.exit)),
          "one signs, two fail",
        ).toEqual([true, false, false]);

        for (const flow of flows) {
          printed.push(...flow.spans.map(spanText), ...flow.logs);

          if (Exit.isSuccess(flow.exit)) {
            keepSignature(flow.exit.value);
          } else {
            printed.push(Cause.pretty(flow.exit.cause), inspect(flow.exit.cause, WHOLE));
          }
        }
      }

      // The apply flows: every class of refused invite, accept and invite grant, and the valid accepts, each under a watcher.
      const probes = [...inviteProbes(plain), ...acceptProbes(plain), ...grantProbes(plain)];
      let refusals = 0;

      for (const probe of probes) {
        const signed = signedAny(probe.base.ctx, probe.move);
        keepSignature(signed);

        const { exit, spans, logs } = yield* watched(
          Effect.sync(() => probe.base.project.apply(kept(signed, probe.at))),
        );

        printed.push(...spans.map(spanText), ...logs);

        if (Exit.isSuccess(exit) && Result.isFailure(exit.value)) {
          const error = exit.value.failure;
          refusals += 1;
          printed.push(
            ...displays(error),
            error.message,
            Cause.pretty(Cause.fail(error)),
            error.reason,
          );
        }

        expect(probeAnswer(probe), `${probe.cls} ${probe.note}`).toBe(probe.reason);
      }

      // Every project an accept or a grant of an invite made, every field of it.
      for (const signed of fx.signed) {
        keepSignature(signed);
      }

      printed.push(
        ...displays(fx.project),
        ...displays(fx.project.invites),
        ...fx.project.invites.flatMap((invite) => [...displays(invite), ...displays(invite.state)]),
        ...displays(fx.project.humans),
        ...fx.project.keys.flatMap((key) => displays(key)),
      );

      expect(refusals, "every probe is refused").toBe(probes.length);
      expect(signatures.length, "the flows carried invite signatures").toBeGreaterThan(
        probes.length / 2,
      );
      expect(
        showsAny(
          printed,
          inviteKeys.flatMap((pair) => byteForms(pair.secret)),
        ),
        "no invite key's private key",
      ).toEqual([]);
      expect(showsAny(printed, signatures.flatMap(byteForms)), "no invite signature").toEqual([]);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);
