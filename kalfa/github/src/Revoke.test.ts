// L11, an installation login ends a token it cannot hand on (ticket 3000): when the token answer's token reads and the rest does
// not, the login sends `DELETE /installation/token` with that token before it fails, and fails as L5 says. It runs the real `logIn`
// over the fake GitHub of Login.test-support.ts, with throwaway keys and the fake's drawn `ghs_` tokens. Nothing reaches the network.
//
// Plant: no revoke ((ud) red: the fake sees the ask alone); the revoke sent as the login, not with the token ((ud) red: not sent
// with the token); `Effect.ensuring` in place of `onError` ((ok) red: a revoke after a good ask); the revoke's error not ignored
// ((rt1) to (rt4) red: the login fails with the revoke's error); the revoke in `onError` with no `Effect.ignore` ((rt1) to (rt4)
// red: the cause holds the revoke's failure too); the guard around the ask too ((ut) red: a revoke is sent).
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Predicate } from "effect";

import { failure, SEED } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import {
  causeOf,
  changed,
  drawn,
  type FakeOptions,
  GetRepo,
  installation,
  json,
  keyAt,
  loginFailed,
  markerOf,
  observe,
  refusedWith,
  REPO,
  REVOKE_ROUTE,
  secretsOf,
  shown,
  textless,
  TOKEN_ROUTE,
  tokenBody,
  tokenOf,
  unreadDetails,
} from "./Login.test-support.ts";

/** (rt0) to (rt4): how the login's revoke ends, as the fake answers `DELETE /installation/token`. */
const revokeEnds: ReadonlyArray<{ readonly name: string; readonly options: Partial<FakeOptions> }> =
  [
    { name: "(rt0) 204", options: {} },
    ...[
      { name: "(rt1) 401", reply: refusedWith("Bad credentials", 401) },
      { name: "(rt2) 404", reply: refusedWith("Not Found", 404) },
      { name: "(rt3) 500", reply: json({ message: "Server Error" }, 500) },
    ].map(({ name, reply }) => ({
      name,
      options: { routeReply: (route: string) => (route === REVOKE_ROUTE ? reply : undefined) },
    })),
    { name: "(rt4) no answer", options: { unanswered: (route: string) => route === REVOKE_ROUTE } },
  ];

describe("L11, an installation login ends a token it cannot hand on", () => {
  it.effect.prop(
    "L11 test: an installation login whose token answer has a token but a detail that does not read, (ud1) to (ud8), sends DELETE /installation/token once, right after the ask, with that very token as its own and no body, and fails as L5 says, LoginFailed { login: installation, cause: Undecodable } with no failure under it; however that revoke ends, (rt1) to (rt4), the failure is the same and the only one in the cause; an answer whose token is not text, (ut1) to (ut4), and a readable one, (ok), send no revoke; no form of the key or the token shows in an error, a span or a log line",
    { draw: drawn },
    ({ draw }) =>
      Effect.gen(function* () {
        const pair = keyAt(draw.key);
        const token = `ghs_${markerOf(draw.marker, draw.length)}`;
        const base = tokenBody(token);
        const login = installation(draw, pair.privatePem);
        const known = { appId: draw.appId, publicPem: pair.publicPem };

        /** Logs in with the token route answering `answer`, then calls a `login` route. */
        const run = (answer: object, options: Partial<FakeOptions>) =>
          observe(
            login,
            { ...known, ...options, tokenReply: () => changed(answer) },
            GitHub.call(GetRepo, { params: REPO }),
          );

        /** The login failed as L5 says for an Undecodable token answer, with that one failure alone, and nothing secret shows. */
        const failsAsL5 = (label: string, done: Effect.Success<ReturnType<typeof run>>) => {
          const failed = loginFailed(failure(done.exit));

          expect(
            [
              failed?.operation,
              failed?.reason.login,
              failed === undefined ? undefined : causeOf(failed.reason),
            ],
            `${label}: LoginFailed of the token route, cause Undecodable`,
          ).toEqual([TOKEN_ROUTE, "installation", { tag: "Undecodable", status: undefined }]);
          expect(
            Predicate.hasProperty(failed?.reason.cause, "cause"),
            `${label}: no failure under it`,
          ).toBe(false);
          // The revoke's own outcome is not in the login's cause: one failure, and no defect.
          expect(
            Exit.isFailure(done.exit) ? done.exit.cause.reasons.map((reason) => reason._tag) : [],
            `${label}: the cause holds one failure and nothing else`,
          ).toEqual(["Fail"]);

          const secrets = secretsOf(pair.privatePem, done.seen.map(tokenOf), [token]);
          const texts = shown(done);

          expect(
            secrets.filter((secret) => texts.some((text) => text.includes(secret))),
            `${label}: nothing shows`,
          ).toEqual([]);
        };

        // (ud) by (rt): the token is held and the rest does not read; the revoke ends however GitHub answers it.
        for (const [detail, change] of unreadDetails) {
          for (const ends of revokeEnds) {
            const label = `${detail}, ${ends.name}`;
            const done = yield* run(change(base), ends.options);

            expect(
              done.seen.map((request) => request.route),
              `${label}: the ask, then the revoke`,
            ).toEqual([TOKEN_ROUTE, REVOKE_ROUTE]);

            const revoke = done.seen[1];

            expect(
              [revoke?.auth._tag, tokenOf(revoke), revoke?.body],
              `${label}: sent with the token as its own, no body`,
            ).toEqual(["Token", token, undefined]);
            failsAsL5(label, done);
          }
        }

        // (ut) No token is held, so none is revoked.
        for (const [label, change] of textless) {
          const done = yield* run(change(base), {});

          expect(
            done.seen.map((request) => request.route),
            `${label}: the ask alone`,
          ).toEqual([TOKEN_ROUTE]);
          failsAsL5(label, done);
        }

        // (ok) The token is handed on, so it is not revoked.
        const ok = yield* run(base, {});

        expect(Exit.isSuccess(ok.exit), "(ok): the login and the call succeed").toBe(true);
        expect(
          ok.seen.map((request) => request.route),
          "(ok): the ask, then the call",
        ).toEqual([TOKEN_ROUTE, GetRepo.route]);
      }),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});
