// G5 to G10 and V9 to V11: the access grant's core, on a stand-in `give`, and its values. Whatever adapter fills `give` and `gives`, `make` checks the
// proof's object and actions before the host is asked or the span names the ask (G5), checks the answer in the rule's order (G6), hands `give` each ask once and counts the
// expiry from before the host is asked (G7), dies on a `gives` that is no host's (G8), and judges wider against what the host gives (G9); G11,
// a refused answer's revoke, is in `Revoke.test.ts`. G10 holds why a grant does not open an action. V9 holds
// the words: the actions, the ask, the object and the Schemas. V10 holds that no reflection on an ask finds its proof key. V11 holds that Actions,
// Asked and Given draw their own valid values; V13, that an ask is frozen, is in `Frozen.test.ts`. They run in memory on every pull request, on
// the test clock.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  DateTime,
  Duration,
  Effect,
  Equal,
  Exit,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
  type Tracer,
} from "effect";
import { TestClock } from "effect/testing";

import {
  answerOf,
  askOf,
  type AskCase,
  countingGive,
  failureOf,
  type GiveCalls,
  GRANT_REACHED,
  grantScene,
  grantSettings,
  grantTroubles,
  type GrantWorld,
  grantWorld,
  later,
  opened,
  pairedGives,
  listed,
  plainAnswer,
  proven,
  reachedGrants,
  StandInProof,
  wrongObjects,
} from "./AccessGrant.test-support.ts";
import * as AccessGrant from "./AccessGrant.ts";
import { between, SEED, traced } from "./CodeHost.test-support.ts";
import * as Errors from "./Errors.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

/** A grant on a stand-in, proven for an object, with the clock at the world's start: its exit, what `give` was handed, and its `codehost.grant` span. */
const grantOnStandIn = (
  world: GrantWorld,
  ask: AccessGrant.Ask<StandInProof>,
  options: {
    readonly object?: string;
    readonly actions?: ReadonlyArray<AccessGrant.Action>;
    readonly wider?: boolean;
    readonly gives?: AccessGrant.Gives;
    readonly answer: AccessGrant.Give;
  },
) =>
  Effect.gen(function* () {
    const calls: GiveCalls = { asked: [] };
    const gives = options.gives ?? AccessGrant.exactly;
    const service = AccessGrant.make(
      { give: countingGive(calls, options.answer), gives },
      grantSettings(world, options.wider ?? false),
    );

    yield* TestClock.setTime(DateTime.toEpochMillis(world.start));
    const { answer: exit, spans } = yield* traced(
      Effect.exit(
        service
          .grant(ask)
          .pipe(proven(options.object ?? ask.object, options.actions ?? gives(ask.actions))),
      ),
    );
    const grants = spans.filter((span) => span.name === "codehost.grant");

    expect(grants.length, "one codehost.grant span").toBe(1);

    return { exit, calls, keys: codehostKeys(grants[0]) };
  });

/** The keys of a span's attributes that are codehost's, in order. */
const codehostKeys = (span: Tracer.NativeSpan | undefined): ReadonlyArray<string> =>
  [...(span?.attributes.keys() ?? [])]
    .filter((key) => key.startsWith("kalfa.codehost."))
    .toSorted();

/** The keys every grant past the proof names: the repository, the asked actions and what the host gives. */
const BASE_KEYS = [
  "kalfa.codehost.grant.asked",
  "kalfa.codehost.grant.gives",
  "kalfa.codehost.repository",
];

/**
 * (x) A look-alike of this ask: a plain object made with `Ask`'s prototype that names the sibling, so it passes `instanceof` but has no proof key.
 * Not a real ask, on purpose: the fault the law plants.
 */
const lookAlike = (
  world: GrantWorld,
  ask: AccessGrant.Ask<StandInProof>,
): AccessGrant.Ask<StandInProof> =>
  Object.assign(Object.create(AccessGrant.Ask.prototype), {
    repository: world.sibling,
    actions: ask.actions,
    object: AccessGrant.object(world.sibling),
    attributes: {
      "kalfa.codehost.repository": world.sibling,
      "kalfa.codehost.grant.asked": ask.actions,
    },
  });

const reasonOf = (exit: Exit.Exit<AccessGrant.AccessGrant, Errors.GrantError>) => {
  const failure = failureOf(exit);

  return failure !== undefined && failure._tag === "GrantRefused"
    ? failure.reason
    : (failure?._tag ?? "a grant");
};

/** What a refusal kept of the host's answer, as plain data, or none for anything but a refusal. */
const answeredOf = (exit: Exit.Exit<AccessGrant.AccessGrant, Errors.GrantError>) => {
  const failure = failureOf(exit);

  return failure !== undefined && failure._tag === "GrantRefused"
    ? plainAnswer(failure.answered)
    : undefined;
};

const exactly = (world: GrantWorld, each: AskCase) => () =>
  Effect.succeed(answerOf(world, each.actions, later(world)));

// G5. Plant: compare with `startsWith` ((p5) red); compare lowercased ((p3) red); compare only after the colon ((p4) red); call `give` before the check;
// check the proof's actions against the ask, not against what the host gives ((p6) coarse red); skip the actions check ((p6) red); annotate the span
// before the proof is read ((p2) to (p6) and (x) red); annotate between the object and the actions checks ((p6) red); annotate after `give` or only
// in `check`'s success path ((f) red); annotate the ask before the proof is read and only `gives` after ((p2) and (x) red).
it.effect.prop(
  "G5 the proof: a proof for the ask's object and every action the host gives hands give the very repository and actions once; a proof for any other object dies naming both objects, and one whose actions leave out any action the host gives dies naming it and the object, with no typed error, and give is never called; the span names the repository, the asked actions and what the host gives only once the proof passes: a grant that dies on its proof's object, its proof's actions, or because its ask is a look-alike, (x), ends codehost.grant with no kalfa.codehost attribute, while (p1) and a give that fails, (f), end it with all three",
  { drawn: grantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn);
      expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

      for (const each of [world.asks.a, world.asks.b]) {
        const ask = askOf(world, each);
        const right = yield* grantOnStandIn(world, ask, { answer: exactly(world, each) });

        expect(Exit.isSuccess(right.exit), `${each.label} (p1): a grant`).toBe(true);
        expect(
          right.calls.asked.map((asked) => [asked.repository, asked.actions]),
          `${each.label} (p1): give is handed the very repository and actions, once`,
        ).toEqual([[world.repository, each.actions]]);
        expect(
          right.calls.asked.every((asked) => Schema.is(AccessGrant.Asked)(asked)),
          `${each.label} (p1): as an Asked, with no proof or key`,
        ).toBe(true);
        expect(
          BASE_KEYS.filter((key) => !right.keys.includes(key)),
          `${each.label} (p1): the span names the ask and what the host gives`,
        ).toEqual([]);

        for (const trouble of grantTroubles()) {
          const failed = yield* grantOnStandIn(world, ask, { answer: () => Effect.fail(trouble) });

          expect(
            failureOf(failed.exit),
            `${each.label} (f) ${trouble._tag}: the host's error`,
          ).toBe(trouble);
          expect(
            failed.keys,
            `${each.label} (f) ${trouble._tag}: the span names the ask and what the host gives`,
          ).toEqual(BASE_KEYS);
        }

        // (x): proven for the look-alike's own object and what the host gives, so only the proof key stops it.
        const alike = lookAlike(world, ask);
        const fake = yield* grantOnStandIn(world, alike, { answer: exactly(world, each) });

        expect(Exit.isFailure(fake.exit), `${each.label} (x): no grant`).toBe(true);

        if (Exit.isFailure(fake.exit)) {
          expect(Cause.hasDies(fake.exit.cause), `${each.label} (x): a defect`).toBe(true);
          expect(Cause.hasFails(fake.exit.cause), `${each.label} (x): no typed error`).toBe(false);
        }

        expect(fake.calls.asked, `${each.label} (x): give is never called`).toEqual([]);
        expect(fake.keys, `${each.label} (x): the span names nothing of the ask`).toEqual([]);

        for (const [label, object] of wrongObjects(world)) {
          const wrong = yield* grantOnStandIn(world, ask, { object, answer: exactly(world, each) });

          expect(Exit.isFailure(wrong.exit), `${each.label} ${label}: no grant`).toBe(true);

          if (Exit.isFailure(wrong.exit)) {
            expect(Cause.hasDies(wrong.exit.cause), `${each.label} ${label}: a defect`).toBe(true);
            expect(Cause.hasFails(wrong.exit.cause), `${each.label} ${label}: no typed error`).toBe(
              false,
            );

            const message = String(Cause.squash(wrong.exit.cause));

            expect(
              [message.includes(object), message.includes(ask.object)],
              `${each.label} ${label}: the defect names both objects`,
            ).toEqual([true, true]);
          }

          expect(wrong.calls.asked, `${each.label} ${label}: give is never called`).toEqual([]);
          expect(wrong.keys, `${each.label} ${label}: the span names nothing of the ask`).toEqual(
            [],
          );
        }

        // (p6): the right object, and actions that leave out one of what the host gives: on an exact host one asked action, on a coarse
        // host the action it gives beside the ask.
        const coarse = AccessGrant.ask(world.repository, ["open"], { proof: StandInProof });
        const short: ReadonlyArray<
          readonly [string, AccessGrant.Ask<StandInProof>, AccessGrant.Gives, AccessGrant.Action]
        > = [
          [
            `${each.label} (p6) an asked action left out`,
            ask,
            AccessGrant.exactly,
            each.actions[drawn.drop % each.actions.length] ?? "read",
          ],
          ["(p6) the action a coarse host gives beside the ask", coarse, pairedGives, "close"],
        ];

        for (const [label, asked, gives, missing] of short) {
          const actions = gives(asked.actions).filter((action) => action !== missing);
          const seen = yield* grantOnStandIn(world, asked, {
            gives,
            actions,
            answer: exactly(world, each),
          });

          expect(Exit.isFailure(seen.exit), `${label}: no grant`).toBe(true);

          if (Exit.isFailure(seen.exit)) {
            expect(Cause.hasDies(seen.exit.cause), `${label}: a defect`).toBe(true);
            expect(Cause.hasFails(seen.exit.cause), `${label}: no typed error`).toBe(false);

            const message = String(Cause.squash(seen.exit.cause));

            expect(
              [message.includes(missing), message.includes(asked.object)],
              `${label}: the defect names the action and the object`,
            ).toEqual([true, true]);
          }

          expect(seen.calls.asked, `${label}: give is never called`).toEqual([]);
          expect(seen.keys, `${label}: the span names nothing of the ask`).toEqual([]);
        }
      }
    }),
  RUNS,
);

// G6. Plant: let `wider: true` pass another repository; check wider before narrower ((nw) red); keep only the answer's repositories, not its
// account, actions or expiry, in the refusal; keep each listed path but not its id in the refusal.
it.effect.prop(
  "G6 the rule's order: an answer for another repository, the path in another case, the path and another, or all fails GrantRefused repositories under both settings, an answer wrong in two ways fails with the first in the rule's order, and each refusal keeps the whole answer but its secret, each listed path with the host's own number",
  { drawn: grantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn);
      expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

      const each = world.asks.b;
      const ask = askOf(world, each);
      const answers = opened(world, each);

      if (answers.w === undefined || answers.nw === undefined) {
        return yield* Effect.die("the world has a wider answer and a swapped one");
      }

      const repositories: ReadonlyArray<readonly [string, AccessGrant.Answer["repositories"]]> = [
        ["(r1) another repository", [listed(world).sibling]],
        ["(r2) another letter case", [listed(world).folded]],
        ["(r3) the path and another", [listed(world).repository, listed(world).sibling]],
        ["(r4) all", "all"],
      ];

      for (const [label, these] of repositories) {
        for (const wider of [false, true]) {
          const answer = answerOf(world, each.actions, later(world), these);
          const seen = yield* grantOnStandIn(world, ask, {
            wider,
            answer: () => Effect.succeed(answer),
          });

          const failure = failureOf(seen.exit);

          expect(reasonOf(seen.exit), `${label} wider ${wider}`).toBe("repositories");
          expect(
            failure?._tag === "GrantRefused" ? failure.answered.repositories : undefined,
            `${label} wider ${wider}: each listed path with its number`,
          ).toEqual(these);
          expect(
            answeredOf(seen.exit),
            `${label} wider ${wider}: the refusal keeps the whole answer but its secret`,
          ).toEqual(plainAnswer(answer));
        }
      }

      const twice: ReadonlyArray<readonly [string, AccessGrant.Answer, string]> = [
        [
          "(r1) with (w), the actions as the host wrote them",
          answerOf(world, [...answers.w].toReversed().concat(answers.w), later(world), [
            listed(world).sibling,
          ]),
          "repositories",
        ],
        ["(nw) narrower and wider", answerOf(world, answers.nw, later(world)), "narrower"],
        ["(w) with (t0)", answerOf(world, answers.w, world.start), "wider"],
      ];

      for (const [label, answer, reason] of twice) {
        const seen = yield* grantOnStandIn(world, ask, { answer: () => Effect.succeed(answer) });

        expect(reasonOf(seen.exit), label).toBe(reason);
        expect(
          answeredOf(seen.exit),
          `${label}: the refusal keeps the whole answer but its secret`,
        ).toEqual(plainAnswer(answer));
      }
    }),
  RUNS,
);

// G7. Plant: wrap `give` in `Effect.retry`; read the clock after the answer for the base.
it.effect.prop(
  "G7 once, and from before: make hands give each ask once and never retries a failure, passing it on as the very error, and a grant's expiry counts from before give, however long the host takes to answer",
  { drawn: grantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn);
      expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

      const each = world.asks.a;
      const ask = askOf(world, each);

      for (const trouble of grantTroubles()) {
        const seen = yield* grantOnStandIn(world, ask, { answer: () => Effect.fail(trouble) });

        expect(seen.calls.asked.length, `(f) ${trouble._tag}: give is called once`).toBe(1);
        expect(failureOf(seen.exit), `(f) ${trouble._tag}: the very error`).toBe(trouble);
      }

      const slow = Duration.millis(drawn.slow);
      const seen = yield* grantOnStandIn(world, ask, {
        answer: () =>
          Effect.as(TestClock.adjust(slow), answerOf(world, each.actions, later(world))),
      });

      const expires = DateTime.addDuration(world.start, world.lasts);

      if (Duration.isLessThan(slow, world.lasts)) {
        expect(
          Exit.isSuccess(seen.exit)
            ? DateTime.toEpochMillis(seen.exit.value.given.expires)
            : reasonOf(seen.exit),
          "a slow answer: the expiry counts from before give",
        ).toBe(DateTime.toEpochMillis(expires));
      } else {
        expect(reasonOf(seen.exit), "an answer slower than lasts: already out of time").toBe(
          "expired",
        );
      }
    }),
  RUNS,
);

// G8. Plant: trust `gives` (a dropped action reaches the proof check, and the defect names no gives); check only that it holds the ask (a repeat red);
// annotate the span before the gives check.
it.effect.prop(
  "G8 a host's gives: a gives that drops an asked action, repeats one or breaks ACTIONS order makes the grant die naming the asked actions before the proof is read, with no typed error, no kalfa.codehost attribute on the span, and give is never called",
  { drawn: grantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn);
      expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

      const each = world.asks.b;
      const ask = askOf(world, each);
      const [first, second] = each.actions;

      if (first === undefined || second === undefined) {
        return yield* Effect.die("an ask of (b) has two actions or more");
      }

      // Each is a host's wrong answer on purpose: the fault the law plants.
      const wrong =
        (actions: ReadonlyArray<AccessGrant.Action>): AccessGrant.Gives =>
        () =>
          actions;
      const bad: ReadonlyArray<readonly [string, AccessGrant.Gives]> = [
        ["drops an asked action", wrong(each.actions.slice(1))],
        ["repeats one", wrong([first, ...each.actions])],
        ["breaks ACTIONS order", wrong([second, first, ...each.actions.slice(2)])],
      ];

      for (const [label, gives] of bad) {
        // A proof for another object: the gives check comes first, so the defect is about gives, not the proof.
        const seen = yield* grantOnStandIn(world, ask, {
          gives,
          object: AccessGrant.object(world.sibling),
          actions: AccessGrant.ACTIONS,
          answer: exactly(world, each),
        });

        expect(Exit.isFailure(seen.exit), `${label}: no grant`).toBe(true);

        if (Exit.isFailure(seen.exit)) {
          expect(Cause.hasDies(seen.exit.cause), `${label}: a defect`).toBe(true);
          expect(Cause.hasFails(seen.exit.cause), `${label}: no typed error`).toBe(false);

          const message = String(Cause.squash(seen.exit.cause));

          expect(
            message.includes("gives"),
            `${label}: the defect is about what the host gives`,
          ).toBe(true);
          expect(message.includes(world.sibling), `${label}: before the proof is read`).toBe(false);
        }

        expect(seen.calls.asked, `${label}: give is never called`).toEqual([]);
        expect(seen.keys, `${label}: the span names nothing of the ask`).toEqual([]);
      }
    }),
  RUNS,
);

// G9. Plant: judge wider against the ask ((g) red: a coarse host's whole answer is refused); judge narrower against what the host gives ((l)
// red); give `given.gives` as the ask.
it.effect.prop(
  "G9 what the host gives: on a coarse host, an answer of all it gives, (g), or of every asked action and less than it gives, (l), is a grant of what was opened whose gives is the host's, under both settings; one more action outside it, (w), fails GrantRefused wider with gives when wider is false; and one asked action less, (n), fails narrower",
  { drawn: grantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn);
      expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

      const coarse = AccessGrant.ask(world.repository, ["open", world.scene.one], {
        proof: StandInProof,
      });
      const asks = [
        ...[world.asks.a, world.asks.b, world.asks.c].map((each) => askOf(world, each)),
        coarse,
      ];
      const reached = new Set<string>();

      for (const ask of asks) {
        const gives = pairedGives(ask.actions);
        const outside = AccessGrant.ACTIONS.filter((action) => !gives.includes(action));
        const extra = outside[drawn.add % Math.max(outside.length, 1)];
        const dropped = ask.actions[drawn.drop % ask.actions.length];
        const label = `[${ask.actions.join(", ")}]`;
        const cases: ReadonlyArray<
          readonly [string, ReadonlyArray<AccessGrant.Action>, boolean, string]
        > = [
          ...[false, true].map(
            (wider) => ["(g)", gives, wider, `a grant of [${gives.join(", ")}]`] as const,
          ),
          ...(gives.length === ask.actions.length
            ? []
            : [false, true].map(
                (wider) =>
                  ["(l)", ask.actions, wider, `a grant of [${ask.actions.join(", ")}]`] as const,
              )),
          ...(extra === undefined
            ? []
            : [
                [
                  "(w)",
                  AccessGrant.ACTIONS.filter(
                    (action) => gives.includes(action) || action === extra,
                  ),
                  false,
                  "wider",
                ] as const,
              ]),
          ["(n)", gives.filter((action) => action !== dropped), true, "narrower"],
        ];

        for (const [kind, actions, wider, expected] of cases) {
          reached.add(kind);
          const answer = answerOf(world, actions, later(world));
          const seen = yield* grantOnStandIn(world, ask, {
            gives: pairedGives,
            wider,
            answer: () => Effect.succeed(answer),
          });
          const got = Exit.isSuccess(seen.exit)
            ? `a grant of [${seen.exit.value.given.actions.join(", ")}]`
            : reasonOf(seen.exit);

          expect(got, `${label} ${kind} wider ${wider}`).toBe(expected);

          if (Exit.isSuccess(seen.exit)) {
            expect(
              seen.exit.value.given.gives,
              `${label} ${kind}: given.gives is what the host gives`,
            ).toEqual(gives);
          }

          const failure = failureOf(seen.exit);

          if (failure !== undefined && failure._tag === "GrantRefused") {
            expect(
              failure.gives,
              `${label} ${kind}: the refusal holds what the host gives`,
            ).toEqual(gives);
          }
        }
      }

      expect([...reached].toSorted(), "every class is reached").toEqual([
        "(g)",
        "(l)",
        "(n)",
        "(w)",
      ]);
    }),
  RUNS,
);

// G10. Plant: check the repository and the action before the time ((q3) red); `<=` for `<` at `expires` (at expires red); give `grant`
// for every refusal ((q2) red).
it.prop(
  "G10 a grant's refusal: refusal is none exactly when opens is true; at and after expires it is expired for any repository and action ((q2), (q3)); before it, an action the grant does not open or a repository that is not the grant's by exact text is grant ((q1))",
  { drawn: grantScene, offset: between(1, 3_600_000) },
  ({ drawn, offset }) => {
    const world = grantWorld(drawn);
    expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

    const expires = DateTime.addDuration(world.start, Duration.hours(1));
    const reached = new Set<string>();

    for (const each of [world.asks.a, world.asks.b, world.asks.c]) {
      const held = askOf(world, each).actions;
      const grant = new AccessGrant.AccessGrant({
        given: new AccessGrant.Fresh({
          account: world.account,
          repository: world.repository,
          repositoryId: world.id,
          gives: held,
          actions: held,
          expires,
        }),
        secret: Redacted.make("a grant's secret"),
      });

      for (const repository of [world.repository, world.sibling, world.folded]) {
        for (const action of AccessGrant.ACTIONS) {
          for (const [when, at] of [
            ["before", DateTime.addDuration(expires, Duration.millis(-offset))],
            ["at expires", expires],
            ["after", DateTime.addDuration(expires, Duration.millis(offset))],
          ] as const) {
            const opensIt = repository === world.repository && held.includes(action);
            const expected = when !== "before" ? "expired" : opensIt ? "none" : "grant";
            const refusal = grant.refusal(repository, action, at);
            const label = `${each.label}, ${repository}, ${action}, ${when}`;

            reached.add(
              expected === "grant"
                ? "(q1)"
                : expected === "expired"
                  ? opensIt
                    ? "(q2)"
                    : "(q3)"
                  : "opens",
            );
            expect(
              Option.getOrElse(refusal, () => "none"),
              `${label}: the reason`,
            ).toBe(expected);
            expect(
              grant.opens(repository, action, at),
              `${label}: opens exactly when no refusal`,
            ).toBe(Option.isNone(refusal));
          }
        }
      }
    }

    expect([...reached].toSorted(), "every class was reached").toEqual([
      "(q1)",
      "(q2)",
      "(q3)",
      "opens",
    ]);
  },
  RUNS,
);

// V9. Plant: lowercase in `object`; make `Given`'s id required ((o) red); give `Fresh` its own encoded keys ((f) red); sort `ordered` by name (red: postCheck before push); let `Actions` take a repeat; leave `answered` out of
// `GrantRefused`; drop the list check from `Actions`' guard (null dies); drop its `toCodecJson` link (its JSON Schema is `{}`); decode
// that link through `ordered` (a JSON repeat is read as one).
it.prop(
  "V9 the words: ACTIONS is the glossary's nine in order, Actions refuses empty, repeats and another order, and anything that is no list of actions with a typed refusal, never a defect, and its JSON Schema is a non-empty array of the nine, ask orders and drops repeats, object is repository: and the path byte for byte, exactly gives the ask back, and Asked, Given and GrantRefused, each with what the host gives, round trip through JSON and are equal by fields, a refusal's listed paths with their ids, a Given with no repository id too, and a Fresh writes through Given's codec with its id and reads back a Given with the same fields",
  { drawn: grantScene },
  ({ drawn }) => {
    const world = grantWorld(drawn);
    expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

    expect(AccessGrant.ACTIONS, "the glossary's nine, in its order").toEqual([
      "read",
      "push",
      "open",
      "close",
      "postCheck",
      "comment",
      "putRefRule",
      "putHostSettings",
      "putRepositoryVariable",
    ]);

    const decodes = (value: unknown) =>
      Result.isSuccess(Schema.decodeUnknownResult(AccessGrant.Actions)(value));

    for (const each of [world.asks.a, world.asks.b, world.asks.c]) {
      const ask = askOf(world, each);

      expect(ask.actions, `${each.label}: ask orders and drops repeats`).toEqual(
        AccessGrant.ACTIONS.filter((action) => each.drawn.includes(action)),
      );
      expect(decodes(ask.actions), `${each.label}: Actions takes the ordered list`).toBe(true);
      expect(AccessGrant.exactly(ask.actions), `${each.label}: exactly gives the ask back`).toEqual(
        ask.actions,
      );
      expect(ask.object, `${each.label}: the ask's object`).toBe(`repository:${world.repository}`);
      expect(ask.attributes, `${each.label}: the ask's attributes, with no proof`).toEqual({
        "kalfa.codehost.repository": world.repository,
        "kalfa.codehost.grant.asked": each.actions,
      });

      const [first, ...rest] = each.actions;

      if (first !== undefined) {
        expect(decodes([first, ...each.actions]), `${each.label}: Actions refuses a repeat`).toBe(
          false,
        );
      }

      if (rest.length > 0) {
        expect(
          decodes([...each.actions].toReversed()),
          `${each.label}: Actions refuses another order`,
        ).toBe(false);
      }

      // Read as JSON, a list with a repeat or in another order is refused too, never put right.
      const readsJson = (value: unknown) =>
        Exit.isSuccess(Schema.decodeUnknownExit(Schema.toCodecJson(AccessGrant.Actions))(value));

      expect(readsJson(each.actions), `${each.label}: JSON takes the ordered list`).toBe(true);

      if (first !== undefined) {
        expect(readsJson([first, ...each.actions]), `${each.label}: JSON refuses a repeat`).toBe(
          false,
        );
      }

      if (rest.length > 0) {
        expect(
          readsJson([...each.actions].toReversed()),
          `${each.label}: JSON refuses another order`,
        ).toBe(false);
      }
    }

    expect(decodes([]), "Actions refuses an empty list").toBe(false);

    // What is no list of actions at all is a typed refusal, never a defect.
    const refusesTyped = (label: string, value: unknown) => {
      const exit = Schema.decodeUnknownExit(AccessGrant.Actions)(value);

      expect(
        Exit.isFailure(exit) && !Cause.hasDies(exit.cause),
        `${label}: a typed refusal, never a defect`,
      ).toBe(true);
    };
    const drawnList = world.asks.b.actions;

    for (const [label, value] of [
      ["null", null],
      ["a number", 1],
      ["a string", "read"],
      ["an unknown action", ["nope"]],
      ["an action and a number", ["read", 1]],
      ["an array-like object", { length: 1, 0: "read" }],
      ["the drawn list and an unknown action", [...drawnList, "nope"]],
      ["the drawn list and a number", [...drawnList, 1]],
      ["the drawn list as an array-like object", { ...drawnList, length: drawnList.length }],
    ] as const) {
      refusesTyped(label, value);
    }

    expect(
      Schema.toJsonSchemaDocument(AccessGrant.Actions),
      "Actions' JSON Schema: a non-empty array of the nine actions, as before it was a declaration",
    ).toEqual(
      Schema.toJsonSchemaDocument(
        Schema.Array(Schema.Literals(AccessGrant.ACTIONS)).check(Schema.isMinLength(1)),
      ),
    );
    expect(decodes(["push", "postCheck"]), "push comes before postCheck").toBe(true);
    expect(AccessGrant.object(world.repository), "the object, byte for byte").toBe(
      `repository:${world.repository}`,
    );
    expect(AccessGrant.object(world.folded), "and in the other case, as written").toBe(
      `repository:${world.folded}`,
    );

    const actions = Schema.decodeSync(AccessGrant.Actions)(world.asks.b.actions);

    /** A value written as JSON and read back, and whether it and a second one made alike are equal to it by fields. */
    const roundTrip = <S extends Schema.Codec<unknown, unknown>>(
      label: string,
      schema: S,
      make: () => S["Type"],
    ) => {
      const codec = Schema.toCodecJson(schema);
      const value = make();
      const json: unknown = JSON.parse(JSON.stringify(Schema.encodeUnknownSync(codec)(value)));

      expect(
        Equal.equals(Schema.decodeUnknownSync(codec)(json), value),
        `${label}: round trips through JSON, equal by fields`,
      ).toBe(true);
      expect(Equal.equals(make(), value), `${label}: two made alike are equal`).toBe(true);

      return json;
    };

    roundTrip(
      "Asked",
      AccessGrant.Asked,
      () => new AccessGrant.Asked({ repository: world.repository, actions }),
    );
    roundTrip(
      "GrantRefused",
      Errors.GrantRefused,
      () =>
        new Errors.GrantRefused({
          reason: "repositories",
          asked: actions,
          gives: actions,
          opened: AccessGrant.ACTIONS,
          answered: new AccessGrant.Answered({
            account: world.account,
            repositories: "all",
            actions: [...AccessGrant.ACTIONS, "read"],
            expires: later(world),
          }),
        }),
    );

    const refused = roundTrip(
      "GrantRefused of another repository",
      Errors.GrantRefused,
      () =>
        new Errors.GrantRefused({
          reason: "repositories",
          asked: actions,
          gives: AccessGrant.ACTIONS,
          opened: actions,
          answered: new AccessGrant.Answered({
            account: world.account,
            repositories: [listed(world).repository, listed(world).sibling],
            actions,
            expires: world.start,
          }),
        }),
    );

    expect(refused, "GrantRefused: the answer as JSON, every field but a secret").toMatchObject({
      answered: {
        account: { id: world.account.id, name: world.account.name },
        repositories: [
          { path: world.repository, id: world.id },
          { path: world.sibling, id: world.siblingId },
        ],
        actions,
        expires: DateTime.formatIso(world.start),
      },
    });
    expect(
      Object.keys(
        Predicate.isObject(refused) && Predicate.isObject(refused["answered"])
          ? refused["answered"]
          : {},
      ).toSorted(),
      "and no other field",
    ).toEqual(["account", "actions", "expires", "repositories"]);

    // (o) a record made before the id was kept: a Given with none still round trips.
    const given = roundTrip(
      "Given with no repository id (o)",
      AccessGrant.Given,
      () =>
        new AccessGrant.Given({
          account: world.account,
          repository: world.repository,
          gives: AccessGrant.ACTIONS,
          actions,
          expires: world.start,
        }),
    );

    expect(given, "Given: expires as ISO text, and what the host gives").toMatchObject({
      expires: DateTime.formatIso(world.start),
      gives: AccessGrant.ACTIONS,
    });
    expect(Predicate.isObject(given) && "repositoryId" in given, "(o) and no id").toBe(false);

    // (f) a fresh grant's given: written through Given's codec, as a record keeps it, with its id, and read back a Given with the same fields.
    const givenJson = Schema.toCodecJson(AccessGrant.Given);
    const fresh = new AccessGrant.Fresh({
      account: world.account,
      repository: world.repository,
      repositoryId: world.id,
      gives: AccessGrant.ACTIONS,
      actions,
      expires: world.start,
    });
    const written: unknown = JSON.parse(JSON.stringify(Schema.encodeUnknownSync(givenJson)(fresh)));
    const read = Schema.decodeUnknownSync(givenJson)(written);

    expect(written, "(f) a Fresh written as a Given: every field, its id too").toEqual({
      account: { id: world.account.id, name: world.account.name },
      repository: world.repository,
      repositoryId: world.id,
      gives: AccessGrant.ACTIONS,
      actions,
      expires: DateTime.formatIso(world.start),
    });
    expect(read instanceof AccessGrant.Given, "(f) read back a Given").toBe(true);
    expect(
      [read.repository, read.repositoryId, read.gives, read.actions, read.account.id],
      "(f) with the same fields",
    ).toEqual([world.repository, world.id, AccessGrant.ACTIONS, actions, world.account.id]);
    expect(
      Schema.encodeUnknownSync(Schema.toCodecJson(AccessGrant.Fresh))(fresh),
      "(f) a Fresh's own codec writes what Given's does",
    ).toEqual(Schema.encodeUnknownSync(givenJson)(fresh));
  },
  RUNS,
);

// V10. Plant: in the constructor, `Object.defineProperty(this, "proof", { value: proof })`; or add `get [Symbol.for("kalfa.proof")]()` that
// returns `#proof`. Both are invisible to T14's types.
it.prop(
  "V10 an ask's proof key stays inside it: over asks of one action, of comment and drawn picks with repeats, and of every action reversed, the ask's own keys are its four public fields, its prototype's are only constructor, and no own value is the key",
  { drawn: grantScene },
  ({ drawn }) => {
    const world = grantWorld(drawn);
    expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

    for (const each of [world.asks.a, world.asks.b, world.asks.c]) {
      const ask = askOf(world, each);

      expect(
        Reflect.ownKeys(ask).map(String).toSorted(),
        `${each.label}: the ask's own keys`,
      ).toEqual(["actions", "attributes", "object", "repository"]);
      expect(
        Reflect.ownKeys(Object.getPrototypeOf(ask)),
        `${each.label}: its prototype's keys`,
      ).toEqual(["constructor"]);
      expect(Object.values(ask), `${each.label}: no own value is the proof key`).not.toContain(
        StandInProof,
      );
    }
  },
  RUNS,
);

// V11. Plant: `Actions` back to the filter (lengths 5 to 8 red, and Asked and Given a SampleError while the path has no pattern); the link with no
// `ordered` transform (unordered draws refused, lengths 5 to 8 red); drop the pattern from `RepositoryPath` (Asked and Given a SampleError).
it.effect(
  "V11 drawn actions and records: Actions draws its own values, each one it accepts, reaching every length 1 to 8 and every action, and Asked and Given each draw values their own Schema accepts",
  () =>
    Effect.gen(function* () {
      const drawn = yield* Arbitrary.sampleEffect(Arbitrary.schema(AccessGrant.Actions), {
        count: 500,
        seed: SEED,
      });
      const isActions = Schema.is(AccessGrant.Actions);

      for (const actions of drawn) {
        expect(
          isActions(actions),
          `${JSON.stringify(actions)}: Actions accepts what it draws`,
        ).toBe(true);
      }

      expect(new Set(drawn.map((actions) => actions.length)), "every length 1 to 8").toEqual(
        new Set([1, 2, 3, 4, 5, 6, 7, 8]),
      );
      expect(new Set(drawn.flat()), "every action").toEqual(new Set(AccessGrant.ACTIONS));

      const asked = yield* Arbitrary.sampleEffect(Arbitrary.schema(AccessGrant.Asked), {
        count: 200,
        seed: SEED,
      });
      const given = yield* Arbitrary.sampleEffect(Arbitrary.schema(AccessGrant.Given), {
        count: 200,
        seed: SEED,
      });

      expect(asked.length, "Asked: every draw").toBe(200);
      expect(given.length, "Given: every draw").toBe(200);
      expect(asked.every(Schema.is(AccessGrant.Asked)), "Asked accepts what it draws").toBe(true);
      expect(given.every(Schema.is(AccessGrant.Given)), "Given accepts what it draws").toBe(true);
    }),
);
