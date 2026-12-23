import { expect, it } from "@effect/vitest";
import { Effect, Exit, Schema, Stream } from "effect";

import { Agents, type HarnessFailed, type SignedOut, TurnId } from "./index.ts";
import { memory, service } from "./Ledger.test-support.ts";
import { draw, handshake, layer, options, peer, type Wire } from "./Peer.test-support.ts";

const SIGNED_OUT = -32000;
const input = { ...draw, code: Schema.Int, word: Schema.String };
const drawn = Schema.Union([
  Schema.Null,
  Schema.Boolean,
  Schema.Int,
  Schema.String,
  Schema.Array(Schema.Int),
]);
const resume = { sessionCapabilities: { resume: {} } };
const init = (auth?: unknown) => ({
  protocolVersion: 1,
  agentCapabilities: { ...resume, ...(auth === undefined ? {} : { auth }) },
});
const plain = (error: SignedOut | HarnessFailed | { readonly _tag: string }) => ({ ...error });
const lost = { _tag: "HarnessFailed", operation: "prompt" };

it.effect.prop(
  "A1 a harness that offers its sign-in state is asked first, and only unauthenticated is signed out",
  { ...input, odd: drawn, rest: Schema.Record(Schema.String, drawn) },
  ({ n, code, word, odd, rest }) =>
    Effect.gen(function* () {
      const saved = yield* Agents.use((a) => a.open(options(n))).pipe(
        Effect.provide(layer({ first: peer(n, handshake(n)).row })),
      );
      const offered = { status: {} };
      const cases = [
        [offered, { state: "unauthenticated" }, true],
        [offered, { state: "unauthenticated", accounts: [{ label: word }] }, true],
        ...["authenticated", "not_required", "unknown", "un" + word, "Unauthenticated"].map(
          (state) => [offered, { state }, false] as const,
        ),
        [offered, {}, false],
        [offered, (wire: Wire) => wire.reject(SIGNED_OUT), false],
        [offered, (wire: Wire) => wire.reject(code), false],
        [{ ...rest, status: rest }, { state: "unauthenticated" }, true],
        // Any other shape is no offer, and the session opens.
        ...[undefined, null, {}, { logout: {} }, odd, { ...rest, status: odd }].map(
          (auth) => [auth, undefined, false] as const,
        ),
      ] as const;
      for (const [auth, answer, signedOut] of cases) {
        for (const how of ["open", "reopen"] as const) {
          const p = peer(n, [
            init(auth),
            ...(answer === undefined ? [] : [answer]),
            how === "open" ? { sessionId: saved.remote } : {},
          ]);
          const outcome = yield* Agents.use((a) =>
            Effect.gen(function* () {
              if (how === "open") yield* a.open(options(n));
              else yield* a.reopen(saved, options(n));
            }),
          ).pipe(Effect.result, Effect.provide(layer({ first: p.row })));
          const session = how === "open" ? "session/new" : "session/resume";
          expect(p.calls.map(({ method }) => method)).toStrictEqual([
            "initialize",
            ...(answer === undefined ? [] : ["auth/status"]),
            ...(signedOut ? [] : [session]),
          ]);
          if (signedOut)
            expect(outcome).toMatchObject({ _tag: "Failure", failure: { _tag: "SignedOut" } });
          else expect(outcome._tag).toBe("Success");
          expect(p.released).toHaveLength(1);
        }
      }
    }),
);

it.effect.prop(
  "A2 a turn the harness refuses for want of a sign-in is signed out, and any other failure is the harness's",
  input,
  ({ n, code, text }) =>
    Effect.gen(function* () {
      const other = code === SIGNED_OUT ? code - 1 : code;
      const refusals = [SIGNED_OUT, other, -32603, SIGNED_OUT];
      const p = peer(n, [
        ...handshake(n),
        // Each code once for `prompt` and once for `turn`, in one session: every one still reaches the harness.
        ...refusals.flatMap((code) => [1, 2].map(() => (wire: Wire) => wire.reject(code))),
        { stopReason: "end_turn" },
        "eof",
      ]);
      const told = (code: number) => (code === SIGNED_OUT ? { _tag: "SignedOut" } : lost);
      yield* Effect.gen(function* () {
        const agents = yield* Agents;
        const { id } = yield* agents.open(options(n));
        for (const code of refusals) {
          expect(plain(yield* Effect.flip(agents.prompt(id, { text })))).toStrictEqual(told(code));
          const streamed = agents.turn(id, { text }).pipe(Stream.runDrain, Effect.flip);
          expect(plain(yield* streamed)).toStrictEqual(told(code));
        }
        // It may be signed in again.
        expect((yield* agents.prompt(id, { text })).reason).toBe("end_turn");
        expect(plain(yield* Effect.flip(agents.prompt(id, { text })))).toStrictEqual(lost);
      }).pipe(Effect.provide(layer({ first: p.row })));
      expect(p.calls.filter(({ method }) => method === "session/prompt")).toHaveLength(10);
    }),
);

it.effect.prop(
  "A2 the ledger's turn tells a sign-out and any other failure apart as the core does",
  input,
  ({ n, code, text }) =>
    Effect.gen(function* () {
      for (const answer of [SIGNED_OUT, code, "eof"] as const) {
        for (const how of ["prompt", "turn"] as const) {
          const p = peer(n, [
            ...handshake(n),
            answer === "eof" ? answer : (wire: Wire) => wire.reject(answer),
          ]);
          const outcome = yield* Effect.scoped(
            Effect.gen(function* () {
              const history = yield* service(yield* memory(), p.row);
              const { id } = yield* history.open(options(n));
              const request = { id: TurnId.make("turn"), text };
              return yield* how === "prompt"
                ? history.prompt(id, request).pipe(Effect.asVoid, Effect.exit)
                : history.turn(id, request).pipe(Stream.runDrain, Effect.exit);
            }),
          );
          const expected = answer === SIGNED_OUT ? { _tag: "SignedOut" } : lost;
          expect(Exit.isFailure(outcome)).toBe(true);
          const error = yield* Effect.flip(outcome);
          expect(plain(error)).toStrictEqual(expected);
        }
      }
    }),
);
