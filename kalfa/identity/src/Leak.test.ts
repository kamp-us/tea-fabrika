// X1, the laws that nothing carries a private key, a signature or a signed text but `Signed`. A project is built, signed values of every class are applied and refused, and every change is signed by a
// stand-in signer that keeps its private key in plain sight, and then the key, each signature and each body are looked for, in every form another system writes them in (as they are, JSON-escaped, base64,
// base64url, hex, and a byte string's numbers), in every place a value can land: a span's name, attributes, events and end, a log line, a refusal as text, as JSON, as a cause and as `inspect` shows it,
// and each property of a project and of a key. A scenario may supplement this, never replace it.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Result } from "effect";
import {
  byteForms,
  displays,
  finalFixture,
  GRANT_KINDS,
  N,
  Refused,
  SEED,
  sceneTexture,
  showsAny,
  signedMove,
  spanText,
  textForms,
  watched,
  changesFor,
  type Move,
} from "./Identity.test-support.ts";
import * as Signed from "./Signed.ts";

/** One move of each class the plan names, valid or not: every refusal reason is reached, and the grant and the revoke that are taken. */
const probeMoves = (): ReadonlyArray<Move> => [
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

// X1. [secrets] Plant: annotate the span with the signature in base64url; put the body in `ChangeRefused`'s message; keep the signature on the `Key` it let in; annotate the span with the signer (its private key
// shows); log the body at debug level in `apply`; put the private key's hex in the span's name; annotate the span with the body as JSON.
it.effect.prop(
  "X1 leaks: [secrets] no span, log line, refusal, project or key holds the private key, a signature or a signed text, in any form, whether a change is signed, the signer fails, a change is taken or a change is refused",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const fixture = finalFixture(scene);
      const { ctx } = fixture;
      const pairs = [...Object.values(N)].map((n) => ctx.world(n));
      const probes = probeMoves().map((move) => signedMove(ctx, move));
      const everySigned = [...fixture.signed, ...probes];

      const secretNeedles = pairs.flatMap((pair) => byteForms(pair.secret));
      const signatureNeedles = everySigned.flatMap((signed) => byteForms(signed.signature));
      const bodyNeedles = everySigned.flatMap((signed) => textForms(signed.body));

      // Everything the flows print: spans and log lines, refusals, projects and keys. A `Signed` holds the body and the signature on purpose, so it is read only for the private key.
      const printed: Array<string> = [];
      const signedPrinted: Array<string> = [];

      // The sign flow: every change signed by a stand-in signer that holds its private key as a plain property, and a signer that fails with its own error.
      for (const change of changesFor(scene)) {
        const pair = ctx.world(N.D);
        const signing = yield* watched(Signed.make(change, pair));

        const refusing = yield* watched(
          Signed.make(change, { key: pair.key, sign: () => Effect.fail(new Refused({ reason: "locked" })) }),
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
        const { exit, spans, logs } = yield* watched(Effect.sync(() => fixture.project.apply(signed)));

        printed.push(...spans.map(spanText), ...logs);

        if (Exit.isSuccess(exit) && Result.isFailure(exit.value)) {
          const error = exit.value.failure;
          refusals += 1;
          printed.push(...displays(error), error.message, Cause.pretty(Cause.fail(error)), error.reason);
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
      printed.push(...displays(fixture.project), ...fixture.project.keys.flatMap((key) => displays(key)));

      expect(GRANT_KINDS.length, "the five kinds a grant takes").toBe(5);
      expect(refusals, "the generator reaches the refusals").toBeGreaterThanOrEqual(12);
      expect(taken, "and the changes that are taken").toBeGreaterThanOrEqual(3);
      expect(printed.length > 100, "a flow printed what the law looks through").toBe(true);

      expect(showsAny([...printed, ...signedPrinted], secretNeedles), "no private key, anywhere").toEqual([]);
      expect(showsAny(printed, signatureNeedles), "no signature, outside a Signed").toEqual([]);
      expect(showsAny(printed, bodyNeedles), "no signed text, outside a Signed").toEqual([]);
    }),
  { arbitrary: { runs: 20, seed: SEED } },
);
