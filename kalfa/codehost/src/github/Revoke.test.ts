// P6: a token nobody holds is revoked on GitHub. A grant the core refuses, and each failure of `give` after the token step, sends
// `DELETE /installation/token` with that very token, once; so does a token answer whose other fields do not read; a failure before the
// token step, or a token that is not text, sends none; and a revoke that fails leaves the refusal and the error as they were. It runs in memory on every pull request, on the test clock, over the fake GitHub of
// Grants.test-support.ts.
//
// P7: an interrupt during a grant on GitHub leaves no token live. It stops the installation step at once, waits for the token request's
// reply, and stops the bot step at once; every token GitHub handed out is revoked with itself.
import { expect, it } from "@effect/vitest";
import type * as GitHub from "@kalfa/github";
import { Cause, DateTime, Duration, Effect, Exit, Option, Redacted, Result } from "effect";

import {
  askOf,
  GRANT_REACHED,
  grantWorld,
  legacyActions,
  legacyGrantScene,
  reachedGrants,
} from "../AccessGrant.test-support.ts";
import { SEED } from "../CodeHost.test-support.ts";
import {
  causeOf,
  grantInterrupted,
  grantWith,
  leastOpened,
  permissionsOf,
  reasonOf,
  REVOKE_ROUTE,
  seen,
  stepFailures,
  STEPS,
  TOKEN_ROUTE,
  type TokenJson,
  USER_ROUTE,
  without,
} from "./Grants.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

/** The revoke attributes of the grant's span: `revoked`, and the error's tag when the revoke failed. */
const revokeSaid = (
  spans: ReadonlyArray<{
    readonly name: string;
    readonly attributes: ReadonlyMap<string, unknown>;
  }>,
) => {
  const attributes =
    spans.find((span) => span.name === "codehost.grant")?.attributes ?? new Map<string, unknown>();

  return Object.fromEntries(
    ["kalfa.codehost.grant.revoked", "kalfa.codehost.grant.revoke.error"].flatMap((key) =>
      attributes.has(key) ? [[key, String(attributes.get(key))] as const] : [],
    ),
  );
};

/** The token a request was sent with, or the kind of login it went as. */
const sentWith = (request: GitHub.Request | undefined) =>
  request?.auth._tag === "Token" ? Redacted.value(request.auth.token) : request?.auth._tag;

// Plant: revoke with `Auth.Login` (the shape line red); skip `onError` in `give` ((pt) red); revoke before the bot step (N1 red: the user step
// gets 401); map 401 to a failure ((rt) 401 red); map a 5xx on the revoke to `HostRefused` ((rt) 500 red); let a failed revoke replace
// `letter_case` ((pt) (k9) with (rt) red); read the token answer's details before `end` ((ud) red: nothing revoked); revoke whatever `token`
// field a failed call held ((ut) red: a revoke is sent).
it.effect.prop(
  "P6 test: a refused grant, (w) wider false, sends a fourth request, DELETE /installation/token, with the very token GitHub gave and no params or body, and GitHub takes the token no more; each failure after the token step, (pt), revokes that token once and fails with the same error as before; a token answer whose other fields do not read, (ud), revokes its token; one whose token is not text, (ut), revokes nothing; a failure at the installation or token step revokes nothing; a revoke GitHub answers 401 counts as revoked, and each other failure of it, (rt), leaves the refusal and the error as they are and marks the span revoked false with the error the plan's table names",
  { drawn: legacyGrantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn, legacyActions);
      expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

      const until = DateTime.addDuration(world.start, Duration.minutes(5));
      const reached = new Set<string>();

      // (w): the ask of (a) and one action GitHub's least answer for it does not open, refused when wider is false.
      const one = askOf(world, world.asks.a);
      const outside = legacyActions.filter((action) => !leastOpened(one.actions).includes(action));
      const extra = outside[drawn.add % outside.length];

      if (extra === undefined) {
        return yield* Effect.die("GitHub's least answer for one action leaves some action out");
      }

      const wide = { seed: { opens: Option.some([...one.actions, extra]) } };
      const refused = yield* grantWith(world, one, false, wide);
      const fourth = refused.now.sent[3];
      const handed = refused.now.handed.map(Redacted.value);

      expect(seen(refused.answer), "(w) wider false: refused as before").toBe("GrantRefused wider");
      expect(
        refused.now.sent.map((request) => request.route),
        "(w): the three steps, then the revoke",
      ).toEqual([...STEPS, REVOKE_ROUTE]);
      expect(
        [sentWith(fourth), fourth?.params, fourth?.body],
        "(w): the revoke goes with the very token GitHub gave, no params, no body",
      ).toEqual([handed[0], {}, undefined]);
      expect(handed.length, "(w): one token handed out").toBe(1);
      expect(
        refused.now.revoked.map(Redacted.value),
        "(w): GitHub takes that token no more",
      ).toEqual(handed);
      expect(revokeSaid(refused.spans), "(w): the span says revoked").toEqual({
        "kalfa.codehost.grant.revoked": "true",
      });

      // (pt): every failure after the token step. Each is run with the revoke answered, and those of the token answer and the bot user with the
      // revoke broken too, by one drawn failure of it.
      const ask = askOf(world, world.asks.b);
      const unnamed =
        ["members", "secrets", "workflows", "a_new_permission"][drawn.add % 4] ?? "secrets";
      const revokeFailures = stepFailures(REVOKE_ROUTE, until);
      const breaking = revokeFailures[drawn.drop % revokeFailures.length];

      if (breaking === undefined) {
        return yield* Effect.die("the revoke route has failures");
      }

      const after: ReadonlyArray<
        readonly [
          label: string,
          how: Parameters<typeof grantWith>[3],
          expected: string,
          cause: string | undefined,
        ]
      > = [
        [
          "(k4) a permission no action names",
          {
            token: (written) => ({
              ...written,
              permissions: { ...permissionsOf(written), [unnamed]: "read" },
            }),
          },
          "HostUnreadable",
          undefined,
        ],
        [
          "(k5) a level none",
          {
            token: (written) => ({
              ...written,
              permissions: Object.fromEntries(
                Object.keys(permissionsOf(written)).map((name) => [name, "none"]),
              ),
            }),
          },
          "HostUnreadable",
          undefined,
        ],
        [
          "(k6) no permissions",
          { token: (written) => without(written, ["permissions"]) },
          "HostUnreadable",
          undefined,
        ],
        [
          "(k9) the path in another letter case",
          {
            token: (written) => ({
              ...written,
              repositories: [{ id: 1, name: "x", full_name: world.folded }],
            }),
          },
          "HostRefused letter_case",
          undefined,
        ],
        [
          "(ac0) a bot user with id 0",
          { seed: { account: { id: 0, name: world.account.name } } },
          "HostUnreadable",
          undefined,
        ],
        // (ud): the token reads and one other field of the answer does not.
        [
          "(ud1) expires_at soon",
          { token: (written) => ({ ...written, expires_at: "soon" }) },
          "HostUnreadable",
          "Undecodable",
        ],
        [
          "(ud2) expires_at empty",
          { token: (written) => ({ ...written, expires_at: "" }) },
          "HostUnreadable",
          "Undecodable",
        ],
        [
          "(ud3) expires_at absent",
          { token: (written) => without(written, ["expires_at"]) },
          "HostUnreadable",
          "Undecodable",
        ],
        [
          "(ud4) expires_at a number",
          { token: (written) => ({ ...written, expires_at: 5 }) },
          "HostUnreadable",
          "Undecodable",
        ],
        [
          "(ud5) repository_selection some",
          { token: (written) => ({ ...written, repository_selection: "some" }) },
          "HostUnreadable",
          "Undecodable",
        ],
        [
          "(ud6) repositories a text",
          { token: (written) => ({ ...written, repositories: world.folded }) },
          "HostUnreadable",
          "Undecodable",
        ],
        [
          "(ud7) a repository whose id is text",
          {
            token: (written) => ({
              ...written,
              repositories: [{ id: "1", name: "x", full_name: world.folded }],
            }),
          },
          "HostUnreadable",
          "Undecodable",
        ],
        [
          "(ud8) single_file a number",
          { token: (written) => ({ ...written, single_file: 7 }) },
          "HostUnreadable",
          "Undecodable",
        ],
      ];
      const atUser = stepFailures(USER_ROUTE, until).map(
        (failure) =>
          [
            `user step ${failure.label}`,
            { broken: [USER_ROUTE, failure.broken] as const },
            failure.expected,
            failure.cause,
          ] as const,
      );

      for (const [label, how, expected, cause] of [...after, ...atUser]) {
        reached.add(label.slice(0, label.indexOf(")") + 1));
        const run = yield* grantWith(world, ask, true, how);
        const tokens = run.now.handed.map(Redacted.value);

        expect(seen(run.answer), `${label}: the error as before`).toBe(expected);

        if (cause !== undefined) {
          expect(
            reasonOf(Result.isFailure(run.answer) ? causeOf(run.answer.failure) : undefined),
            `${label}: the client's failure is still its hidden cause`,
          ).toBe(cause);
        }

        expect(tokens.length, `${label}: one token handed out`).toBe(1);
        expect(run.now.revoked.map(Redacted.value), `${label}: that token revoked`).toEqual(tokens);
        expect(
          run.now.sent.filter((request) => request.route === REVOKE_ROUTE).map(sentWith),
          `${label}: one revoke, with that token`,
        ).toEqual(tokens);
        expect(
          revokeSaid(run.spans),
          `${label}: the adapter's own revoke is on no grant span`,
        ).toEqual({});

        if (how?.broken === undefined) {
          const broken = yield* grantWith(world, ask, true, {
            ...how,
            broken: [REVOKE_ROUTE, breaking.broken],
          });

          expect(
            seen(broken.answer),
            `${label} with the revoke ${breaking.label}: the error as before`,
          ).toBe(expected);
          expect(
            broken.now.sent.map((request) => request.route).at(-1),
            `${label} with the revoke ${breaking.label}: the revoke was sent`,
          ).toBe(REVOKE_ROUTE);
        }
      }

      // A failure at the installation or the token step: no token was handed out, so nothing is revoked.
      for (const route of STEPS.slice(0, 2)) {
        for (const failure of stepFailures(route, until)) {
          const run = yield* grantWith(world, ask, true, { broken: [route, failure.broken] });
          const label = `${route} ${failure.label}`;

          expect(seen(run.answer), `${label}: the error as before`).toBe(failure.expected);
          expect(
            run.now.sent.filter((request) => request.route === REVOKE_ROUTE).length,
            `${label}: no revoke is sent`,
          ).toBe(0);
          expect(run.now.revoked, `${label}: nothing revoked`).toEqual([]);
        }
      }

      // (ut): a token that is not text. The call fails before any token is read, so there is none to send.
      const textless: ReadonlyArray<
        readonly [label: string, token: (written: TokenJson) => unknown]
      > = [
        ["(ut1) token absent", (written) => without(written, ["token"])],
        ["(ut2) token a number", (written) => ({ ...written, token: 7 })],
        ["(ut3) token null", (written) => ({ ...written, token: null })],
        [
          "(ut4) token an object holding the token",
          (written) => ({ ...written, token: { held: written.token } }),
        ],
      ];

      for (const [label, token] of textless) {
        reached.add(label.slice(0, label.indexOf(")") + 1));
        const run = yield* grantWith(world, ask, true, { token });

        expect(seen(run.answer), `${label}: HostUnreadable as before`).toBe("HostUnreadable");
        expect(
          run.now.sent.filter((request) => request.route === REVOKE_ROUTE).length,
          `${label}: no revoke is sent`,
        ).toBe(0);
        expect(run.now.revoked, `${label}: nothing revoked`).toEqual([]);
      }

      // (rt): the revoke itself broken. GitHub's 401 says it takes the token no more, and a 2xx with a body is still a 2xx: both are revoked.
      for (const failure of revokeFailures) {
        reached.add("(rt)");
        const label = `(rt) ${failure.label}`;
        const run = yield* grantWith(world, one, false, {
          ...wide,
          broken: [REVOKE_ROUTE, failure.broken],
        });
        const done = failure.label === "(f3) 401" || failure.label === "(f9) an unreadable answer";

        expect(seen(run.answer), `${label}: the refusal as before`).toBe("GrantRefused wider");
        expect(
          run.now.sent.map((request) => request.route),
          `${label}: the revoke was sent once`,
        ).toEqual([...STEPS, REVOKE_ROUTE]);
        expect(revokeSaid(run.spans), `${label}: what the span says`).toEqual(
          done
            ? { "kalfa.codehost.grant.revoked": "true" }
            : {
                "kalfa.codehost.grant.revoked": "false",
                "kalfa.codehost.grant.revoke.error": failure.expected.split(" ")[0],
              },
        );
      }

      expect([...reached].toSorted(), "every class is reached").toEqual(
        [
          "(k4)",
          "(k5)",
          "(k6)",
          "(k9)",
          "(ac0)",
          "(ud1)",
          "(ud2)",
          "(ud3)",
          "(ud4)",
          "(ud5)",
          "(ud6)",
          "(ud7)",
          "(ud8)",
          "(ut1)",
          "(ut2)",
          "(ut3)",
          "(ut4)",
          "user step (f1)",
          "user step (f2)",
          "user step (f3)",
          "user step (f6)",
          "user step (f4)",
          "user step (f5)",
          "user step (f7)",
          "user step (f8)",
          "user step (f9)",
          "(rt)",
        ].toSorted(),
      );
    }),
  RUNS,
);

/** How long the slow route of P7 waits before it replies; the test interrupts at half of it. */
const SLOW = Duration.seconds(2);

// P7. Plant: today's core ((s2) red: handed, never revoked); no `restore` on the installation lookup ((s1) red: ends late, a token is sent and
// revoked); `restore` around the token request ((s2) red: handed, never revoked); `onError` inside `restore` in place of outside it ((s2) red);
// no `restore` on the steps after the token ((s3) red: ends at the bot reply, not at the interrupt).
it.effect.prop(
  "P7 test: an interrupt during the installation step, (s1), stops it at once, sends no token request and revokes nothing; one during the token request, (s2), waits for GitHub's reply, sends no bot step, and revokes that very token once with DELETE /installation/token; one during the bot step, (s3), stops it at once and revokes the token once; under an exact answer and (w), wider false and true, every token GitHub handed out is revoked and the grant ends interrupted",
  { drawn: legacyGrantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn, legacyActions);
      expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

      const reached = new Set<string>();
      const ask = askOf(world, world.asks.b);
      const outside = legacyActions.filter((action) => !leastOpened(ask.actions).includes(action));
      const extra = outside[drawn.add % Math.max(outside.length, 1)];
      const seeds: ReadonlyArray<
        readonly [label: string, seed: Parameters<typeof grantInterrupted>[4]]
      > = [
        ["exact", {}],
        ...(extra === undefined
          ? []
          : [["(w)", { opens: Option.some([...ask.actions, extra]) }] as const]),
      ];
      const half = Duration.toMillis(Duration.divideUnsafe(SLOW, 2));
      const routes: ReadonlyArray<
        readonly [
          label: string,
          route: string,
          sent: ReadonlyArray<string>,
          tokens: number,
          ended: number,
        ]
      > = [
        ["(s1) the installation step slow", STEPS[0], [STEPS[0]], 0, half],
        [
          "(s2) the token request slow",
          TOKEN_ROUTE,
          [STEPS[0], TOKEN_ROUTE, REVOKE_ROUTE],
          1,
          Duration.toMillis(SLOW),
        ],
        ["(s3) the bot step slow", USER_ROUTE, [...STEPS, REVOKE_ROUTE], 1, half],
      ];

      for (const [kind, route, sent, tokens, ended] of routes) {
        for (const [answer, seed] of seeds) {
          for (const wider of [false, true]) {
            reached.add(kind.slice(0, 4));
            reached.add(answer);
            const label = `${kind} ${answer} wider ${wider}`;
            const run = yield* grantInterrupted(world, ask, wider, [route, SLOW], seed);
            const handed = run.now.handed.map(Redacted.value);

            expect(
              Exit.isFailure(run.exit) && Cause.hasInterruptsOnly(run.exit.cause),
              `${label}: the grant ends interrupted, no error, no defect`,
            ).toBe(true);
            expect(
              run.now.sent.map((request) => request.route),
              `${label}: the requests sent, in order`,
            ).toEqual(sent);
            expect(handed.length, `${label}: the tokens GitHub handed out`).toBe(tokens);
            expect(run.now.revoked.map(Redacted.value), `${label}: each of them revoked`).toEqual(
              handed,
            );
            expect(
              run.now.sent.filter((request) => request.route === REVOKE_ROUTE).map(sentWith),
              `${label}: one revoke for each, sent with that very token`,
            ).toEqual(handed);
            expect(run.ended, `${label}: when the grant ended`).toBe(ended);
          }
        }
      }

      expect([...reached].toSorted(), "every class is reached").toEqual(
        ["(s1)", "(s2)", "(s3)", "exact", ...(extra === undefined ? [] : ["(w)"])].toSorted(),
      );
    }),
  RUNS,
);
