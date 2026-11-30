// G5 to G7 and V9: the access grant's core, on a stand-in `give`, and its values. Whatever adapter fills `give`, `make` checks the proof's object
// before the host is asked (G5), checks the answer in the rule's order (G6), hands `give` each ask once and counts the expiry from before the host
// is asked (G7). V9 holds the words: the actions, the ask, the object and the Schemas. They run in memory on every pull request, on the test clock.
import { expect, it } from "@effect/vitest";
import { Cause, DateTime, Duration, Effect, Equal, Exit, Predicate, Result, Schema } from "effect";
import { TestClock } from "effect/testing";
import {
  answerOf,
  askOf,
  type AskCase,
  countingGive,
  type GiveCalls,
  GRANT_REACHED,
  grantScene,
  grantSettings,
  grantTroubles,
  type GrantWorld,
  grantWorld,
  opened,
  proven,
  reachedGrants,
  type StandInProof,
  wrongObjects,
} from "./AccessGrant.test-support.ts";
import * as AccessGrant from "./AccessGrant.ts";
import { SEED } from "./CodeHost.test-support.ts";
import * as Errors from "./Errors.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

/** A day after the start: a host time no law's `lasts` reaches. */
const later = (world: GrantWorld) => DateTime.addDuration(world.start, Duration.days(10));

/** A grant on a stand-in, proven for an object, with the clock at the world's start: its exit and what `give` was handed. */
const grantOnStandIn = (
  world: GrantWorld,
  ask: AccessGrant.Ask<StandInProof>,
  options: {
    readonly object?: string;
    readonly wider?: boolean;
    readonly answer: AccessGrant.Give;
  },
) =>
  Effect.gen(function* () {
    const calls: GiveCalls = { asked: [] };
    const service = AccessGrant.make(countingGive(calls, options.answer), grantSettings(world, options.wider ?? false));

    yield* TestClock.setTime(DateTime.toEpochMillis(world.start));
    const exit = yield* Effect.exit(service.grant(ask).pipe(proven(options.object ?? ask.object)));

    return { exit, calls };
  });

const failureOf = (exit: Exit.Exit<AccessGrant.AccessGrant, Errors.GrantError>) =>
  Exit.isFailure(exit) ? Result.getOrUndefined(Cause.findError(exit.cause)) : undefined;

const reasonOf = (exit: Exit.Exit<AccessGrant.AccessGrant, Errors.GrantError>) => {
  const failure = failureOf(exit);

  return failure !== undefined && failure._tag === "GrantRefused" ? failure.reason : (failure?._tag ?? "a grant");
};

/** An answer as plain data, all of it but the secret. */
const plainAnswer = (answer: Omit<AccessGrant.Answer, "secret">) => ({
  account: [answer.account.id, answer.account.name],
  repositories: answer.repositories,
  actions: answer.actions,
  expires: DateTime.toEpochMillis(answer.expires),
});

/** What a refusal kept of the host's answer, as plain data, or none for anything but a refusal. */
const answeredOf = (exit: Exit.Exit<AccessGrant.AccessGrant, Errors.GrantError>) => {
  const failure = failureOf(exit);

  return failure !== undefined && failure._tag === "GrantRefused" ? plainAnswer(failure.answered) : undefined;
};

const exactly = (world: GrantWorld, each: AskCase) => () => Effect.succeed(answerOf(world, each.actions, later(world)));

// G5. Plant: compare with `startsWith` ((p5) red); compare lowercased ((p3) red); compare only after the colon ((p4) red); call `give` before the check.
it.effect.prop(
  "G5 the proof's object: a proof for the ask's object hands give the very repository and actions once, and a proof for any other object dies naming both objects, with no typed error, and give is never called",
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

        for (const [label, object] of wrongObjects(world)) {
          const wrong = yield* grantOnStandIn(world, ask, { object, answer: exactly(world, each) });

          expect(Exit.isFailure(wrong.exit), `${each.label} ${label}: no grant`).toBe(true);

          if (Exit.isFailure(wrong.exit)) {
            expect(Cause.hasDies(wrong.exit.cause), `${each.label} ${label}: a defect`).toBe(true);
            expect(Cause.hasFails(wrong.exit.cause), `${each.label} ${label}: no typed error`).toBe(false);

            const message = String(Cause.squash(wrong.exit.cause));

            expect(
              [message.includes(object), message.includes(ask.object)],
              `${each.label} ${label}: the defect names both objects`,
            ).toEqual([true, true]);
          }

          expect(wrong.calls.asked, `${each.label} ${label}: give is never called`).toEqual([]);
        }
      }
    }),
  RUNS,
);

// G6. Plant: let `wider: true` pass another repository; check wider before narrower ((nw) red); keep only the answer's repositories, not its
// account, actions or expiry, in the refusal.
it.effect.prop(
  "G6 the rule's order: an answer for another repository, the path in another case, the path and another, or all fails GrantRefused repositories under both settings, an answer wrong in two ways fails with the first in the rule's order, and each refusal keeps the whole answer but its secret",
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
        ["(r1) another repository", [world.sibling]],
        ["(r2) another letter case", [world.folded]],
        ["(r3) the path and another", [world.repository, world.sibling]],
        ["(r4) all", "all"],
      ];

      for (const [label, these] of repositories) {
        for (const wider of [false, true]) {
          const answer = answerOf(world, each.actions, later(world), these);
          const seen = yield* grantOnStandIn(world, ask, { wider, answer: () => Effect.succeed(answer) });

          expect(reasonOf(seen.exit), `${label} wider ${wider}`).toBe("repositories");
          expect(
            answeredOf(seen.exit),
            `${label} wider ${wider}: the refusal keeps the whole answer but its secret`,
          ).toEqual(plainAnswer(answer));
        }
      }

      const twice: ReadonlyArray<readonly [string, AccessGrant.Answer, string]> = [
        [
          "(r1) with (w), the actions as the host wrote them",
          answerOf(world, [...answers.w].toReversed().concat(answers.w), later(world), [world.sibling]),
          "repositories",
        ],
        ["(nw) narrower and wider", answerOf(world, answers.nw, later(world)), "narrower"],
        ["(w) with (t0)", answerOf(world, answers.w, world.start), "wider"],
      ];

      for (const [label, answer, reason] of twice) {
        const seen = yield* grantOnStandIn(world, ask, { answer: () => Effect.succeed(answer) });

        expect(reasonOf(seen.exit), label).toBe(reason);
        expect(answeredOf(seen.exit), `${label}: the refusal keeps the whole answer but its secret`).toEqual(
          plainAnswer(answer),
        );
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
        answer: () => Effect.as(TestClock.adjust(slow), answerOf(world, each.actions, later(world))),
      });

      const expires = DateTime.addDuration(world.start, world.lasts);

      if (Duration.isLessThan(slow, world.lasts)) {
        expect(
          Exit.isSuccess(seen.exit) ? DateTime.toEpochMillis(seen.exit.value.given.expires) : reasonOf(seen.exit),
          "a slow answer: the expiry counts from before give",
        ).toBe(DateTime.toEpochMillis(expires));
      } else {
        expect(reasonOf(seen.exit), "an answer slower than lasts: already out of time").toBe("expired");
      }
    }),
  RUNS,
);

// V9. Plant: lowercase in `object`; sort `ordered` by name (red: postCheck before push); let `Actions` take a repeat; leave `answered` out of
// `GrantRefused`.
it.prop(
  "V9 the words: ACTIONS is the glossary's eight in order, Actions refuses empty, repeats and another order, ask orders and drops repeats, object is repository: and the path byte for byte, and Asked, Given and GrantRefused round trip through JSON and are equal by fields",
  { drawn: grantScene },
  ({ drawn }) => {
    const world = grantWorld(drawn);
    expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

    expect(AccessGrant.ACTIONS, "the glossary's eight, in its order").toEqual([
      "read",
      "push",
      "open",
      "close",
      "postCheck",
      "comment",
      "putRefRule",
      "putHostSettings",
    ]);

    const decodes = (value: unknown) => Result.isSuccess(Schema.decodeUnknownResult(AccessGrant.Actions)(value));

    for (const each of [world.asks.a, world.asks.b, world.asks.c]) {
      const ask = askOf(world, each);

      expect(ask.actions, `${each.label}: ask orders and drops repeats`).toEqual(
        AccessGrant.ACTIONS.filter((action) => each.drawn.includes(action)),
      );
      expect(decodes(ask.actions), `${each.label}: Actions takes the ordered list`).toBe(true);
      expect(ask.object, `${each.label}: the ask's object`).toBe(`repository:${world.repository}`);
      expect(ask.attributes, `${each.label}: the ask's attributes, with no proof`).toEqual({
        "kalfa.codehost.repository": world.repository,
        "kalfa.codehost.grant.asked": each.actions,
      });

      const [first, ...rest] = each.actions;

      if (first !== undefined) {
        expect(decodes([first, ...each.actions]), `${each.label}: Actions refuses a repeat`).toBe(false);
      }

      if (rest.length > 0) {
        expect(decodes([...each.actions].toReversed()), `${each.label}: Actions refuses another order`).toBe(false);
      }
    }

    expect(decodes([]), "Actions refuses an empty list").toBe(false);
    expect(decodes(["push", "postCheck"]), "push comes before postCheck").toBe(true);
    expect(AccessGrant.object(world.repository), "the object, byte for byte").toBe(`repository:${world.repository}`);
    expect(AccessGrant.object(world.folded), "and in the other case, as written").toBe(`repository:${world.folded}`);

    const actions = Schema.decodeSync(AccessGrant.Actions)(world.asks.b.actions);

    /** A value written as JSON and read back, and whether it and a second one made alike are equal to it by fields. */
    const roundTrip = <S extends Schema.Codec<unknown, unknown>>(label: string, schema: S, make: () => S["Type"]) => {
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

    roundTrip("Asked", AccessGrant.Asked, () => new AccessGrant.Asked({ repository: world.repository, actions }));
    roundTrip(
      "GrantRefused",
      Errors.GrantRefused,
      () =>
        new Errors.GrantRefused({
          reason: "repositories",
          asked: actions,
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
          opened: actions,
          answered: new AccessGrant.Answered({
            account: world.account,
            repositories: [world.repository, world.sibling],
            actions,
            expires: world.start,
          }),
        }),
    );

    expect(refused, "GrantRefused: the answer as JSON, every field but a secret").toMatchObject({
      answered: {
        account: { id: world.account.id, name: world.account.name },
        repositories: [world.repository, world.sibling],
        actions,
        expires: DateTime.formatIso(world.start),
      },
    });
    expect(
      Object.keys(
        Predicate.isObject(refused) && Predicate.isObject(refused["answered"]) ? refused["answered"] : {},
      ).toSorted(),
      "and no other field",
    ).toEqual(["account", "actions", "expires", "repositories"]);

    const given = roundTrip(
      "Given",
      AccessGrant.Given,
      () =>
        new AccessGrant.Given({ account: world.account, repository: world.repository, actions, expires: world.start }),
    );

    expect(given, "Given: expires as ISO text").toMatchObject({ expires: DateTime.formatIso(world.start) });
  },
  RUNS,
);
