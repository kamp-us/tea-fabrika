// G11: a refused answer's revoke, on a stand-in `give`. Whatever adapter fills `give`, `make` runs the revoke a refused answer carries once,
// after `give`, and never on a grant; the refusal is the same however the revoke ends, and the span says how it ended. It runs in memory on every
// pull request, on the test clock.
//
// G12: an interrupt that lands while `give` runs waits for its answer, and the answer is revoked, since the caller never gets it; a `give`
// that restores its wait is stopped at the interrupt, unless the caller holds interrupts itself: `restore` gives back the caller's state.
import { expect, it } from "@effect/vitest";
import { Cause, DateTime, Duration, Effect, Exit } from "effect";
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
  interruptGrant,
  later,
  listed,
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
  readonly [
    label: string,
    ends: AccessGrant.Answer["revoke"],
    said: Readonly<Record<string, string>>,
  ]
> = [
  ["(rv0) it succeeds", Effect.void, { "kalfa.codehost.grant.revoked": "true" }],
  [
    "(rv1) HostUnavailable",
    Effect.fail(new Errors.HostUnavailable({})),
    {
      "kalfa.codehost.grant.revoked": "false",
      "kalfa.codehost.grant.revoke.error": "HostUnavailable",
    },
  ],
  [
    "(rv2) HostRefused denied",
    Effect.fail(new Errors.HostRefused({ reason: "denied" })),
    { "kalfa.codehost.grant.revoked": "false", "kalfa.codehost.grant.revoke.error": "HostRefused" },
  ],
  [
    "(rv3) HostUnreadable",
    Effect.fail(new Errors.HostUnreadable({})),
    {
      "kalfa.codehost.grant.revoked": "false",
      "kalfa.codehost.grant.revoke.error": "HostUnreadable",
    },
  ],
];

/** The `restore` the core hands `give`. */
type Restore = Parameters<AccessGrant.Give>[1];

/** How long each stand-in `give` of G12 waits before it answers; the test interrupts at half of it. */
const WAIT = Duration.seconds(1);

const REVOKE_KEYS = ["kalfa.codehost.grant.revoked", "kalfa.codehost.grant.revoke.error"] as const;

/**
 * A grant on a stand-in whose answer is built over a log, traced, with the clock at the world's start: its exit, the log of `give` and the
 * revoke in the order they ran, how many `codehost.grant` spans ended, and the revoke attributes the span holds. With `interruptAt`, also how
 * long after its start the grant ended.
 */
const grantRevoking = (
  world: GrantWorld,
  ask: AccessGrant.Ask<StandInProof>,
  options: {
    readonly wider: boolean;
    readonly gives?: AccessGrant.Gives;
    readonly answer: (
      log: Array<string>,
      restore: Restore,
    ) => Effect.Effect<
      AccessGrant.Answer,
      Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable
    >;
    /** When set, the grant runs on its own fiber and is interrupted this long after it starts. */
    readonly interruptAt?: Duration.Duration;
    /** When true, the caller runs the grant with interrupts held, and the exit is the grant's own, inside that held region. */
    readonly callerHolds?: boolean;
  },
) =>
  traced(
    Effect.gen(function* () {
      const log: Array<string> = [];
      const gives = options.gives ?? AccessGrant.exactly;
      const service = AccessGrant.make(
        {
          give: (_asked, restore) =>
            Effect.suspend(() => {
              log.push("give");

              return options.answer(log, restore);
            }),
          gives,
        },
        grantSettings(world, options.wider),
      );
      const start = DateTime.toEpochMillis(world.start);
      const grant = service.grant(ask).pipe(proven(ask.object, gives(ask.actions)));

      yield* TestClock.setTime(start);

      if (options.interruptAt === undefined) {
        return { exit: yield* Effect.exit(grant), log, ended: undefined };
      }

      let ended: number | undefined;
      let own: Exit.Exit<AccessGrant.AccessGrant, Errors.GrantError> | undefined;
      const timed = grant.pipe(
        Effect.onExit((exit) =>
          Effect.map(DateTime.now, (now) => {
            ended = DateTime.toEpochMillis(now) - start;
            own = exit;
          }),
        ),
      );
      const exit = yield* interruptGrant(
        options.callerHolds === true ? Effect.uninterruptible(timed) : timed,
        options.interruptAt,
        WAIT,
      );

      return { exit: own ?? exit, log, ended };
    }),
  ).pipe(
    Effect.map(({ answer, spans }) => {
      const named = spans.filter((span) => span.name === "codehost.grant");
      const attributes = named[0]?.attributes ?? new Map<string, unknown>();

      return {
        ...answer,
        spans: named.length,
        said: Object.fromEntries(
          REVOKE_KEYS.flatMap((key) =>
            attributes.has(key) ? [[key, String(attributes.get(key))] as const] : [],
          ),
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
          ["(r)", each.actions, later(world), [listed(world).sibling], true, "repositories"],
          ["(n)", answers.n, later(world), [listed(world).repository], true, "narrower"],
          ["(w)", answers.w, later(world), [listed(world).repository], false, "wider"],
          ["(t0)", each.actions, world.start, [listed(world).repository], false, "expired"],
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
                Effect.succeed(
                  answerOf(world, actions, expires, repositories, countingRevoke(log, ends)),
                ),
            });

            expect(seen.log, `${label}: give, then the answer's revoke, once`).toEqual([
              "give",
              "revoke",
            ]);
            expect(
              Exit.isFailure(seen.exit) && !Cause.hasDies(seen.exit.cause),
              `${label}: a typed failure, no defect`,
            ).toBe(true);
            expect(
              refusedOf(seen.exit),
              `${label}: the very refusal a revoke that succeeds gives`,
            ).toEqual({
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

        const grants: ReadonlyArray<
          readonly [string, ReadonlyArray<AccessGrant.Action> | undefined, boolean]
        > = [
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
              Effect.succeed(
                answerOf(
                  world,
                  actions,
                  later(world),
                  [listed(world).repository],
                  countingRevoke(log),
                ),
              ),
          });

          expect(Exit.isSuccess(seen.exit), `${label}: a grant`).toBe(true);
          expect(seen.log, `${label}: the revoke never runs`).toEqual(["give"]);
          expect(seen.said, `${label}: the span has neither key`).toEqual({});
        }

        for (const trouble of grantTroubles()) {
          reached.add("(f)");
          const label = `${each.label} (f) ${trouble._tag}`;
          const seen = yield* grantRevoking(world, ask, {
            wider: false,
            answer: () => Effect.fail(trouble),
          });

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
                Effect.succeed(
                  answerOf(
                    world,
                    opens,
                    later(world),
                    [listed(world).repository],
                    countingRevoke(log),
                  ),
                ),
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

/**
 * The stand-in `give`s of G12, (i1) to (i4): each hands out its secret, logged as `handed`, and answers `answer` after `WAIT`. (i1) waits
 * plainly, (i2) holds interrupts through its wait itself, and (i3) waits under the `restore` it is handed and hands out its secret after.
 * (i4) is (i3)'s give under a caller that holds interrupts itself.
 */
/** A `give` that waits under the `restore` it is handed, then hands out its secret and answers. */
const restoredWait = (
  log: Array<string>,
  restore: Restore,
  answer: AccessGrant.Answer,
): Effect.Effect<AccessGrant.Answer> =>
  restore(Effect.sleep(WAIT)).pipe(
    Effect.andThen(Effect.sync(() => log.push("handed"))),
    Effect.as(answer),
  );

const INTERRUPTED_GIVES: ReadonlyArray<
  readonly [
    label: string,
    give: (
      log: Array<string>,
      restore: Restore,
      answer: AccessGrant.Answer,
    ) => Effect.Effect<
      AccessGrant.Answer,
      Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable
    >,
  ]
> = [
  [
    "(i1) a plain give",
    (log, _restore, answer) =>
      Effect.sync(() => log.push("handed")).pipe(
        Effect.andThen(Effect.sleep(WAIT)),
        Effect.as(answer),
      ),
  ],
  [
    "(i2) a give that holds interrupts itself",
    (log, _restore, answer) =>
      Effect.sync(() => log.push("handed")).pipe(
        Effect.andThen(Effect.uninterruptible(Effect.sleep(WAIT))),
        Effect.as(answer),
      ),
  ],
  ["(i3) a give that restores its wait", restoredWait],
  ["(i4) a caller that holds interrupts, around a give that restores its wait", restoredWait],
];

/** True when an exit ended interrupted, with no typed error and no defect. */
const interruptedOnly = (exit: Exit.Exit<AccessGrant.AccessGrant, Errors.GrantError>) =>
  Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause);

// G12. Plant: today's code, `onError` on `check` only ((i1) red: handed, no revoke); `acquireUseRelease` that hands `give` no real `restore`
// ((i3) red: ends at 1 s and hands its secret); `restore(host.give(...))` under the mask ((i2) red); revoke only on a `GrantRefused` ((e) red);
// revoke in `onError` and again in an `onExit` on failure ((i1) red: two revokes); `Effect.interruptible` in place of `restore` ((i4) red: it
// forces interrupts on inside the caller's held region).
it.effect.prop(
  "G12 an interrupted grant: an interrupt that lands while give runs waits for its answer and then revokes it exactly once, whether the check would grant it, (e), or refuse it, (w), and however the revoke ends, (rv0) to (rv3), for a plain give, (i1), and one that holds interrupts itself, (i2); the grant ends interrupted, after give answers, with no grant and no GrantRefused; a give that restores its wait, (i3), is stopped at the interrupt and hands and revokes nothing; under a caller that holds interrupts, (i4), the same give is not stopped: restore gives back the caller's state, so the grant ends after give answers as it would with no interrupt, a grant for (e) with no revoke, a GrantRefused for (w) with its revoke once",
  { drawn: grantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn);
      expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

      const reached = new Set<string>();
      const half = Duration.divideUnsafe(WAIT, 2);

      for (const each of [world.asks.a, world.asks.b]) {
        const ask = askOf(world, each);
        const answers = opened(world, each);
        const cases: ReadonlyArray<
          readonly [
            label: string,
            actions: ReadonlyArray<AccessGrant.Action> | undefined,
            ends: AccessGrant.Answer["revoke"],
            said: Readonly<Record<string, string>>,
          ]
        > = [
          ["(e)", each.actions, Effect.void, { "kalfa.codehost.grant.revoked": "true" }],
          ...REVOKE_ENDS.map(
            ([ending, ends, said]) => [`(w) ${ending}`, answers.w, ends, said] as const,
          ),
        ];

        for (const [kind, give] of INTERRUPTED_GIVES) {
          const restores = kind.startsWith("(i3)");
          const callerHolds = kind.startsWith("(i4)");

          for (const [answerKind, actions, ends, said] of cases) {
            // (a) may have no action outside it: no (w).
            if (actions === undefined) {
              continue;
            }

            reached.add(kind.slice(0, 4));
            reached.add(answerKind.slice(0, 3));

            if (answerKind.startsWith("(w)")) {
              reached.add(answerKind.slice(4, 9));
            }

            const label = `${each.label} ${kind} ${answerKind}`;
            const seen = yield* grantRevoking(world, ask, {
              wider: false,
              interruptAt: half,
              callerHolds,
              answer: (log, restore) =>
                give(
                  log,
                  restore,
                  answerOf(
                    world,
                    actions,
                    later(world),
                    [listed(world).repository],
                    countingRevoke(log, ends),
                  ),
                ),
            });

            expect(seen.spans, `${label}: one span`).toBe(1);

            if (callerHolds) {
              const refused = answerKind.startsWith("(w)");

              expect(
                refused ? failureOf(seen.exit)?._tag : Exit.isSuccess(seen.exit),
                `${label}: the grant's own ending, as with no interrupt`,
              ).toEqual(refused ? "GrantRefused" : true);
              expect(seen.log, `${label}: give was not stopped; a refusal's revoke, once`).toEqual(
                refused ? ["give", "handed", "revoke"] : ["give", "handed"],
              );
              expect(seen.ended, `${label}: ends after give answers`).toBe(Duration.toMillis(WAIT));
              expect(seen.said, `${label}: the span's revoke keys`).toEqual(refused ? said : {});
              continue;
            }

            expect(
              interruptedOnly(seen.exit),
              `${label}: interrupted, no grant, no typed error, no defect`,
            ).toBe(true);

            if (restores) {
              expect(
                seen.log,
                `${label}: stopped at the interrupt, nothing handed or revoked`,
              ).toEqual(["give"]);
              expect(seen.ended, `${label}: ends at the interrupt`).toBe(Duration.toMillis(half));
              expect(seen.said, `${label}: the span has neither key`).toEqual({});
            } else {
              expect(
                seen.log,
                `${label}: give, its secret handed, then the answer's revoke, once`,
              ).toEqual(["give", "handed", "revoke"]);
              expect(seen.ended, `${label}: ends after give answers`).toBe(Duration.toMillis(WAIT));
              expect(seen.said, `${label}: the span says how the revoke ended`).toEqual(said);
            }
          }
        }
      }

      expect([...reached].toSorted(), "every class is reached").toEqual(
        [
          "(i1)",
          "(i2)",
          "(i3)",
          "(i4)",
          "(e)",
          "(w)",
          "(rv0)",
          "(rv1)",
          "(rv2)",
          "(rv3)",
        ].toSorted(),
      );
    }),
  RUNS,
);
