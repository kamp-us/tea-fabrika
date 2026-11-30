// G11: a refused answer's revoke, on a stand-in `give`. Whatever adapter fills `give`, `make` runs the revoke a refused answer carries once,
// after `give`, and never on a grant; the refusal is the same however the revoke ends, and the span says how it ended. It runs in memory on every
// pull request, on the test clock.
import { expect, it } from "@effect/vitest";
import { Cause, DateTime, Effect, Exit } from "effect";
import { TestClock } from "effect/testing";
import {
  answerOf,
  askOf,
  countingRevoke,
  failureOf,
  GRANT_REACHED,
  grantScene,
  grantSettings,
  grantTroubles,
  type GrantWorld,
  grantWorld,
  later,
  opened,
  pairedGives,
  plainAnswer,
  proven,
  reachedGrants,
  StandInProof,
} from "./AccessGrant.test-support.ts";
import * as AccessGrant from "./AccessGrant.ts";
import { SEED, traced } from "./CodeHost.test-support.ts";
import * as Errors from "./Errors.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

/** How a stand-in revoke ends, (rv0) to (rv3), and what the grant's span then says: `revoked`, and the error's tag when it failed. */
const REVOKE_ENDS: ReadonlyArray<
  readonly [label: string, ends: AccessGrant.Answer["revoke"], said: Readonly<Record<string, string>>]
> = [
  ["(rv0) it succeeds", Effect.void, { "kalfa.codehost.grant.revoked": "true" }],
  [
    "(rv1) HostUnavailable",
    Effect.fail(new Errors.HostUnavailable({})),
    { "kalfa.codehost.grant.revoked": "false", "kalfa.codehost.grant.revoke.error": "HostUnavailable" },
  ],
  [
    "(rv2) HostRefused denied",
    Effect.fail(new Errors.HostRefused({ reason: "denied" })),
    { "kalfa.codehost.grant.revoked": "false", "kalfa.codehost.grant.revoke.error": "HostRefused" },
  ],
  [
    "(rv3) HostUnreadable",
    Effect.fail(new Errors.HostUnreadable({})),
    { "kalfa.codehost.grant.revoked": "false", "kalfa.codehost.grant.revoke.error": "HostUnreadable" },
  ],
];

const REVOKE_KEYS = ["kalfa.codehost.grant.revoked", "kalfa.codehost.grant.revoke.error"] as const;

/**
 * A grant on a stand-in whose answer is built over a log, traced, with the clock at the world's start: its exit, the log of `give` and the
 * revoke in the order they ran, how many `codehost.grant` spans ended, and the revoke attributes the span holds.
 */
const grantRevoking = (
  world: GrantWorld,
  ask: AccessGrant.Ask<StandInProof>,
  options: {
    readonly wider: boolean;
    readonly gives?: AccessGrant.Gives;
    readonly answer: (
      log: Array<string>,
    ) => Effect.Effect<AccessGrant.Answer, Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable>;
  },
) =>
  traced(
    Effect.gen(function* () {
      const log: Array<string> = [];
      const gives = options.gives ?? AccessGrant.exactly;
      const service = AccessGrant.make(
        {
          give: () =>
            Effect.suspend(() => {
              log.push("give");

              return options.answer(log);
            }),
          gives,
        },
        grantSettings(world, options.wider),
      );

      yield* TestClock.setTime(DateTime.toEpochMillis(world.start));
      const exit = yield* Effect.exit(service.grant(ask).pipe(proven(ask.object, gives(ask.actions))));

      return { exit, log };
    }),
  ).pipe(
    Effect.map(({ answer, spans }) => {
      const named = spans.filter((span) => span.name === "codehost.grant");
      const attributes = named[0]?.attributes ?? new Map<string, unknown>();

      return {
        ...answer,
        spans: named.length,
        said: Object.fromEntries(
          REVOKE_KEYS.flatMap((key) => (attributes.has(key) ? [[key, String(attributes.get(key))] as const] : [])),
        ),
      };
    }),
  );

/** A refusal as plain data: its reason, the actions, what the host gives and the answer but its secret. None for anything else. */
const refusedOf = (exit: Exit.Exit<AccessGrant.AccessGrant, Errors.GrantError>) => {
  const failure = failureOf(exit);

  return failure !== undefined && failure._tag === "GrantRefused"
    ? {
        reason: failure.reason,
        asked: failure.asked,
        gives: failure.gives,
        opened: failure.opened,
        answered: plainAnswer(failure.answered),
      }
    : undefined;
};

const inOrder = (actions: ReadonlyArray<AccessGrant.Action>) =>
  AccessGrant.ACTIONS.filter((action) => actions.includes(action));

// G11. Plant: map the revoke's failure into the grant's error ((rv1) red); let it die with `Effect.orDie` ((rv1) red: a defect); run the revoke
// before `check`, on every answer ((e) red); annotate `revoke.error` on (rv0) (red); run it twice (red: two in the log).
it.effect.prop(
  "G11 a refused answer's revoke: under each refusal, (r), (n), (w) and (t0), make runs the answer's revoke exactly once, after give, and fails with the very GrantRefused it fails with when the revoke succeeds, however the revoke ends, (rv0) to (rv3); the span says revoked true, or false with the revoke's error tag; a grant, (e), (g), (l) and (w) wider true, never runs it and its span has neither key; a give that fails, (f), has no answer to revoke",
  { drawn: grantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn);
      expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

      const reached = new Set<string>();

      for (const each of [world.asks.a, world.asks.b]) {
        const ask = askOf(world, each);
        const answers = opened(world, each);
        const refusals: ReadonlyArray<
          readonly [
            label: string,
            actions: ReadonlyArray<AccessGrant.Action> | undefined,
            expires: DateTime.Utc,
            repositories: AccessGrant.Answer["repositories"],
            wider: boolean,
            reason: Errors.GrantRefused["reason"],
          ]
        > = [
          ["(r)", each.actions, later(world), [world.sibling], true, "repositories"],
          ["(n)", answers.n, later(world), [world.repository], true, "narrower"],
          ["(w)", answers.w, later(world), [world.repository], false, "wider"],
          ["(t0)", each.actions, world.start, [world.repository], false, "expired"],
        ];

        for (const [kind, actions, expires, repositories, wider, reason] of refusals) {
          // (a) has one action: no answer of one less.
          if (actions === undefined) {
            continue;
          }

          reached.add(kind);

          for (const [ending, ends, said] of REVOKE_ENDS) {
            reached.add(ending.slice(0, 5));
            const label = `${each.label} ${kind} ${ending}`;
            const seen = yield* grantRevoking(world, ask, {
              wider,
              answer: (log) =>
                Effect.succeed(answerOf(world, actions, expires, repositories, countingRevoke(log, ends))),
            });

            expect(seen.log, `${label}: give, then the answer's revoke, once`).toEqual(["give", "revoke"]);
            expect(
              Exit.isFailure(seen.exit) && !Cause.hasDies(seen.exit.cause),
              `${label}: a typed failure, no defect`,
            ).toBe(true);
            expect(refusedOf(seen.exit), `${label}: the very refusal a revoke that succeeds gives`).toEqual({
              reason,
              asked: each.actions,
              gives: each.actions,
              opened: inOrder(actions),
              answered: plainAnswer(answerOf(world, actions, expires, repositories)),
            });
            expect(seen.spans, `${label}: one span`).toBe(1);
            expect(seen.said, `${label}: the span says how the revoke ended`).toEqual(said);
          }
        }

        const grants: ReadonlyArray<readonly [string, ReadonlyArray<AccessGrant.Action> | undefined, boolean]> = [
          ["(e)", each.actions, false],
          ["(w) wider true", answers.w, true],
        ];

        for (const [kind, actions, wider] of grants) {
          if (actions === undefined) {
            continue;
          }

          reached.add(kind);
          const label = `${each.label} ${kind}`;
          const seen = yield* grantRevoking(world, ask, {
            wider,
            answer: (log) =>
              Effect.succeed(answerOf(world, actions, later(world), [world.repository], countingRevoke(log))),
          });

          expect(Exit.isSuccess(seen.exit), `${label}: a grant`).toBe(true);
          expect(seen.log, `${label}: the revoke never runs`).toEqual(["give"]);
          expect(seen.said, `${label}: the span has neither key`).toEqual({});
        }

        for (const trouble of grantTroubles()) {
          reached.add("(f)");
          const label = `${each.label} (f) ${trouble._tag}`;
          const seen = yield* grantRevoking(world, ask, { wider: false, answer: () => Effect.fail(trouble) });

          expect(failureOf(seen.exit), `${label}: the very error`).toBe(trouble);
          expect(seen.log, `${label}: no answer, nothing to revoke`).toEqual(["give"]);
          expect(seen.said, `${label}: the span has neither key`).toEqual({});
        }
      }

      // A coarse host: an answer of all it gives, (g), or of the ask alone when it gives more, (l), is a grant and is never revoked.
      for (const actions of [["open"], ["open", world.scene.one]] as const) {
        const ask = AccessGrant.ask(world.repository, actions, { proof: StandInProof });
        const gives = pairedGives(ask.actions);
        const cases: ReadonlyArray<readonly [string, ReadonlyArray<AccessGrant.Action>]> = [
          ["(g)", gives],
          ...(gives.length === ask.actions.length ? [] : [["(l)", ask.actions] as const]),
        ];

        for (const [kind, opens] of cases) {
          for (const wider of [false, true]) {
            reached.add(kind);
            const label = `[${ask.actions.join(", ")}] ${kind} wider ${wider}`;
            const seen = yield* grantRevoking(world, ask, {
              wider,
              gives: pairedGives,
              answer: (log) =>
                Effect.succeed(answerOf(world, opens, later(world), [world.repository], countingRevoke(log))),
            });

            expect(Exit.isSuccess(seen.exit), `${label}: a grant`).toBe(true);
            expect(seen.log, `${label}: the revoke never runs`).toEqual(["give"]);
            expect(seen.said, `${label}: the span has neither key`).toEqual({});
          }
        }
      }

      expect([...reached].toSorted(), "every class is reached").toEqual(
        [
          "(r)",
          "(n)",
          "(w)",
          "(t0)",
          "(rv0)",
          "(rv1)",
          "(rv2)",
          "(rv3)",
          "(e)",
          "(w) wider true",
          "(f)",
          "(g)",
          "(l)",
        ].toSorted(),
      );
    }),
  RUNS,
);
