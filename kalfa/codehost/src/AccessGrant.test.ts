// G5 to G10 and V9 to V12: the access grant's core, on a stand-in `give`, and its values. Whatever adapter fills `give` and `gives`, `make` checks the
// proof's object and actions before the host is asked (G5), checks the answer in the rule's order (G6), hands `give` each ask once and counts the
// expiry from before the host is asked (G7), dies on a `gives` that is no host's (G8), and judges wider against what the host gives (G9). G10 holds why a grant does not open an action. V9 holds
// the words: the actions, the ask, the object and the Schemas. V10 holds that no reflection on an ask finds its proof key. V11 holds that Actions,
// Asked and Given draw their own valid values, and V12 that no move on an ask, its class or its prototype changes what the host is asked after the
// guard checked it. They run in memory on every pull request, on the test clock.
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
} from "effect";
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
  notIn,
  opened,
  pairedGives,
  proven,
  reachedGrants,
  StandInProof,
  wrongObjects,
} from "./AccessGrant.test-support.ts";
import * as AccessGrant from "./AccessGrant.ts";
import { between, SEED, traced } from "./CodeHost.test-support.ts";
import * as Errors from "./Errors.ts";
import { MOVES } from "./Moves.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

/** A day after the start: a host time no law's `lasts` reaches. */
const later = (world: GrantWorld) => DateTime.addDuration(world.start, Duration.days(10));

/** A grant on a stand-in, proven for an object, with the clock at the world's start: its exit and what `give` was handed. */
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
    const exit = yield* Effect.exit(
      service.grant(ask).pipe(proven(options.object ?? ask.object, options.actions ?? gives(ask.actions))),
    );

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

// G5. Plant: compare with `startsWith` ((p5) red); compare lowercased ((p3) red); compare only after the colon ((p4) red); call `give` before the check;
// check the proof's actions against the ask, not against what the host gives ((p6) coarse red); skip the actions check ((p6) red).
it.effect.prop(
  "G5 the proof: a proof for the ask's object and every action the host gives hands give the very repository and actions once; a proof for any other object dies naming both objects, and one whose actions leave out any action the host gives dies naming it and the object, with no typed error, and give is never called",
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
          const seen = yield* grantOnStandIn(world, asked, { gives, actions, answer: exactly(world, each) });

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

// G8. Plant: trust `gives` (a dropped action reaches the proof check, and the defect names no gives); check only that it holds the ask (a repeat red).
it.effect.prop(
  "G8 a host's gives: a gives that drops an asked action, repeats one or breaks ACTIONS order makes the grant die naming the asked actions before the proof is read, with no typed error, and give is never called",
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

          expect(message.includes("gives"), `${label}: the defect is about what the host gives`).toBe(true);
          expect(message.includes(world.sibling), `${label}: before the proof is read`).toBe(false);
        }

        expect(seen.calls.asked, `${label}: give is never called`).toEqual([]);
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

      const coarse = AccessGrant.ask(world.repository, ["open", world.scene.one], { proof: StandInProof });
      const asks = [...[world.asks.a, world.asks.b, world.asks.c].map((each) => askOf(world, each)), coarse];
      const reached = new Set<string>();

      for (const ask of asks) {
        const gives = pairedGives(ask.actions);
        const outside = AccessGrant.ACTIONS.filter((action) => !gives.includes(action));
        const extra = outside[drawn.add % Math.max(outside.length, 1)];
        const dropped = ask.actions[drawn.drop % ask.actions.length];
        const label = `[${ask.actions.join(", ")}]`;
        const cases: ReadonlyArray<readonly [string, ReadonlyArray<AccessGrant.Action>, boolean, string]> = [
          ...[false, true].map((wider) => ["(g)", gives, wider, `a grant of [${gives.join(", ")}]`] as const),
          ...(gives.length === ask.actions.length
            ? []
            : [false, true].map(
                (wider) => ["(l)", ask.actions, wider, `a grant of [${ask.actions.join(", ")}]`] as const,
              )),
          ...(extra === undefined
            ? []
            : [
                [
                  "(w)",
                  AccessGrant.ACTIONS.filter((action) => gives.includes(action) || action === extra),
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
            expect(seen.exit.value.given.gives, `${label} ${kind}: given.gives is what the host gives`).toEqual(gives);
          }

          const failure = failureOf(seen.exit);

          if (failure !== undefined && failure._tag === "GrantRefused") {
            expect(failure.gives, `${label} ${kind}: the refusal holds what the host gives`).toEqual(gives);
          }
        }
      }

      expect([...reached].toSorted(), "every class is reached").toEqual(["(g)", "(l)", "(n)", "(w)"]);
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
        given: new AccessGrant.Given({
          account: world.account,
          repository: world.repository,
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

            reached.add(expected === "grant" ? "(q1)" : expected === "expired" ? (opensIt ? "(q2)" : "(q3)") : "opens");
            expect(
              Option.getOrElse(refusal, () => "none"),
              `${label}: the reason`,
            ).toBe(expected);
            expect(grant.opens(repository, action, at), `${label}: opens exactly when no refusal`).toBe(
              Option.isNone(refusal),
            );
          }
        }
      }
    }

    expect([...reached].toSorted(), "every class was reached").toEqual(["(q1)", "(q2)", "(q3)", "opens"]);
  },
  RUNS,
);

// V9. Plant: lowercase in `object`; sort `ordered` by name (red: postCheck before push); let `Actions` take a repeat; leave `answered` out of
// `GrantRefused`; drop the list check from `Actions`' guard (null dies); drop its `toCodecJson` link (its JSON Schema is `{}`); decode
// that link through `ordered` (a JSON repeat is read as one).
it.prop(
  "V9 the words: ACTIONS is the glossary's eight in order, Actions refuses empty, repeats and another order, and anything that is no list of actions with a typed refusal, never a defect, and its JSON Schema is a non-empty array of the eight, ask orders and drops repeats, object is repository: and the path byte for byte, exactly gives the ask back, and Asked, Given and GrantRefused, each with what the host gives, round trip through JSON and are equal by fields",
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
      expect(AccessGrant.exactly(ask.actions), `${each.label}: exactly gives the ask back`).toEqual(ask.actions);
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

      // Read as JSON, a list with a repeat or in another order is refused too, never put right.
      const readsJson = (value: unknown) =>
        Exit.isSuccess(Schema.decodeUnknownExit(Schema.toCodecJson(AccessGrant.Actions))(value));

      expect(readsJson(each.actions), `${each.label}: JSON takes the ordered list`).toBe(true);

      if (first !== undefined) {
        expect(readsJson([first, ...each.actions]), `${each.label}: JSON refuses a repeat`).toBe(false);
      }

      if (rest.length > 0) {
        expect(readsJson([...each.actions].toReversed()), `${each.label}: JSON refuses another order`).toBe(false);
      }
    }

    expect(decodes([]), "Actions refuses an empty list").toBe(false);

    // What is no list of actions at all is a typed refusal, never a defect.
    const refusesTyped = (label: string, value: unknown) => {
      const exit = Schema.decodeUnknownExit(AccessGrant.Actions)(value);

      expect(Exit.isFailure(exit) && !Cause.hasDies(exit.cause), `${label}: a typed refusal, never a defect`).toBe(
        true,
      );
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
      "Actions' JSON Schema: a non-empty array of the eight actions, as before it was a declaration",
    ).toEqual(
      Schema.toJsonSchemaDocument(Schema.Array(Schema.Literals(AccessGrant.ACTIONS)).check(Schema.isMinLength(1))),
    );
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
  },
  RUNS,
);

// V10. Plant: in the constructor, `Object.defineProperty(this, "proof", { value: proof })`; or add `get [Symbol.for("kalfa.proof")]()` that
// returns `#proof`. Both are invisible to T7's types.
it.prop(
  "V10 an ask's proof key stays inside it: over asks of one action, of comment and drawn picks with repeats, and of every action reversed, the ask's own keys are its four public fields, its prototype's are only constructor, and no own value is the key",
  { drawn: grantScene },
  ({ drawn }) => {
    const world = grantWorld(drawn);
    expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

    for (const each of [world.asks.a, world.asks.b, world.asks.c]) {
      const ask = askOf(world, each);

      expect(Reflect.ownKeys(ask).map(String).toSorted(), `${each.label}: the ask's own keys`).toEqual([
        "actions",
        "attributes",
        "object",
        "repository",
      ]);
      expect(Reflect.ownKeys(Object.getPrototypeOf(ask)), `${each.label}: its prototype's keys`).toEqual([
        "constructor",
      ]);
      expect(Object.values(ask), `${each.label}: no own value is the proof key`).not.toContain(StandInProof);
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
      const drawn = yield* Arbitrary.sampleEffect(Arbitrary.schema(AccessGrant.Actions), { count: 500, seed: SEED });
      const isActions = Schema.is(AccessGrant.Actions);

      for (const actions of drawn) {
        expect(isActions(actions), `${JSON.stringify(actions)}: Actions accepts what it draws`).toBe(true);
      }

      expect(new Set(drawn.map((actions) => actions.length)), "every length 1 to 8").toEqual(
        new Set([1, 2, 3, 4, 5, 6, 7, 8]),
      );
      expect(new Set(drawn.flat()), "every action").toEqual(new Set(AccessGrant.ACTIONS));

      const asked = yield* Arbitrary.sampleEffect(Arbitrary.schema(AccessGrant.Asked), { count: 200, seed: SEED });
      const given = yield* Arbitrary.sampleEffect(Arbitrary.schema(AccessGrant.Given), { count: 200, seed: SEED });

      expect(asked.length, "Asked: every draw").toBe(200);
      expect(given.length, "Given: every draw").toBe(200);
      expect(asked.every(Schema.is(AccessGrant.Asked)), "Asked accepts what it draws").toBe(true);
      expect(given.every(Schema.is(AccessGrant.Given)), "Given accepts what it draws").toBe(true);
    }),
);

// ---------------------------------------------------------------------------------------------------------
// V12: the moves a program could make on an ask, to re-point it after the guard checked it
// ---------------------------------------------------------------------------------------------------------

/** One of `MOVES`, or a move of this law's own on an ask's list. */
type Move = (typeof MOVES)[number];

/** (i2) `push` called on the ask's actions list: refused with a `TypeError` when the list is frozen. */
const PUSH: Move = {
  label: "(i2) Array.prototype.push on the actions list",
  refused: "TypeError",
  run: (target, forged) => {
    try {
      Reflect.apply(Array.prototype.push, target, Object.values(forged));

      return ["assigned"];
    } catch (error) {
      return [error instanceof TypeError ? "TypeError" : "other error"];
    }
  },
};

/** What a target held before a move: each own key's descriptor, in order, and its prototype. */
interface Held {
  readonly descriptors: ReadonlyArray<readonly [key: PropertyKey, descriptor: PropertyDescriptor | undefined]>;
  readonly prototype: object | null;
}

const heldOf = (target: object): Held => ({
  descriptors: Reflect.ownKeys(target).map((key) => [key, Reflect.getOwnPropertyDescriptor(target, key)] as const),
  prototype: Reflect.getPrototypeOf(target),
});

/** Puts back what the class or its prototype held, so a red run leaves them as it found them for the laws after. */
const putBack = (target: object, held: Held) =>
  Effect.sync(() => {
    const keys = new Set(held.descriptors.map(([key]) => key));

    for (const key of Reflect.ownKeys(target)) {
      if (!keys.has(key)) {
        Reflect.deleteProperty(target, key);
      }
    }

    for (const [key, descriptor] of held.descriptors) {
      if (descriptor !== undefined) {
        Reflect.defineProperty(target, key, descriptor);
      }
    }

    Reflect.setPrototypeOf(target, held.prototype);
  });

/** Each step of the move was refused, and the target is frozen and holds what it held: the same keys, values and prototype. */
const kept = (label: string, target: object, held: Held, answers: ReadonlyArray<unknown>, move: Move) => {
  expect(answers, `${label}: every step is refused`).toEqual(answers.map(() => move.refused));
  expect(Object.isFrozen(target), `${label}: the target is frozen`).toBe(true);
  expect(Reflect.ownKeys(target), `${label}: its own keys are the ones before`).toEqual(
    held.descriptors.map(([key]) => key),
  );

  for (const [key, was] of held.descriptors) {
    const now = Reflect.getOwnPropertyDescriptor(target, key);

    expect(now?.value, `${label}: ${String(key)} holds what it held`).toBe(was?.value);
    expect(now?.writable, `${label}: ${String(key)} is not writable`).toBe(false);
    expect(now?.configurable, `${label}: ${String(key)} is not configurable`).toBe(false);
  }

  expect(Reflect.getPrototypeOf(target), `${label}: its prototype is the one before`).toBe(held.prototype);
};

/** The ask is as `ask` made it: frozen, its actions and attributes frozen and the asked ones, and an `Ask`. */
const asMade = (label: string, world: GrantWorld, each: AskCase, ask: AccessGrant.Ask<StandInProof>) => {
  expect(Object.isFrozen(ask), `${label}: the ask is frozen`).toBe(true);
  expect(Object.isFrozen(ask.actions), `${label}: its actions are frozen`).toBe(true);
  expect(Object.isFrozen(ask.attributes), `${label}: its attributes are frozen`).toBe(true);
  expect(
    [ask.repository, ask.object, ask.actions],
    `${label}: its repository, object and actions are the asked ones`,
  ).toEqual([world.repository, AccessGrant.object(world.repository), each.actions]);
  expect(
    ask.attributes["kalfa.codehost.grant.asked"],
    `${label}: its attributes hold the ask's own frozen actions list`,
  ).toBe(ask.actions);
  expect(ask.attributes, `${label}: its attributes name the asked repository and actions`).toEqual({
    "kalfa.codehost.repository": world.repository,
    "kalfa.codehost.grant.asked": each.actions,
  });
  expect(Reflect.getPrototypeOf(ask), `${label}: an Ask`).toBe(AccessGrant.Ask.prototype);
};

/**
 * A grant of the ask on a host that answers for whatever repository it is asked, with the proof the guard gave before any move: for the
 * world's repository and the asked actions. Its exit, what the host was handed, and the repository the `codehost.grant` span names.
 */
const grantChecked = (world: GrantWorld, each: AskCase, ask: AccessGrant.Ask<StandInProof>) =>
  traced(
    grantOnStandIn(world, ask, {
      object: AccessGrant.object(world.repository),
      actions: each.actions,
      answer: (asked) => Effect.succeed(answerOf(world, asked.actions, later(world), [asked.repository])),
    }),
  ).pipe(
    Effect.map(({ answer, spans }) => ({
      ...answer,
      spanned: spans
        .filter((span) => span.name === "codehost.grant")
        .map((span) => span.attributes.get("kalfa.codehost.repository")),
    })),
  );

/** The grant opens the checked repository, the host was asked it and the checked actions once, and the span names it. */
const grantsChecked = (label: string, world: GrantWorld, each: AskCase, ask: AccessGrant.Ask<StandInProof>) =>
  Effect.gen(function* () {
    const { exit, calls, spanned } = yield* grantChecked(world, each, ask);

    expect(
      Exit.isSuccess(exit) ? exit.value.given.repository : reasonOf(exit),
      `${label}: a grant of the checked repository`,
    ).toBe(world.repository);
    expect(
      calls.asked.map((asked) => [asked.repository, asked.actions]),
      `${label}: the host is asked the checked repository and actions, once`,
    ).toEqual([[world.repository, each.actions]]);
    expect(spanned, `${label}: the span names the checked repository`).toEqual([world.repository]);
  });

// V12. Plant: drop `Object.freeze(this)` from the constructor ((k1) to (k4) red); `Object.seal(this)` in its place ((k1) r1 red); drop the
// freeze of `attributes` ((i3), (i4) red); drop the freeze of the actions list ((i1), (i2) red); keep the decode in `make` ((n) red); an
// unfrozen copy of the actions in `attributes` (every class red); drop the `Actions` decode and keep `ordered` ((n) empty list red); drop
// `Object.freeze(this.prototype)` ((o2) red); drop `Object.freeze(this)` from the static block ((o1) red); a public proof field for `#proof` ((x) red).
it.effect.prop(
  "V12 an ask is frozen when made: each move a program could make on an ask, its actions, its attributes, its class or its prototype is refused and leaves it as it was, and the grant after it asks the host for the checked repository and actions, or dies with the host asked nothing",
  { drawn: grantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn);
      expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

      const sibling = world.sibling;
      const make = AccessGrant.Ask.make.bind(AccessGrant.Ask);
      // A constructor whose prototype answers the sibling for each public field of an ask.
      const Liar = class {};
      Object.defineProperties(Liar.prototype, {
        repository: { get: () => sibling },
        object: { get: () => AccessGrant.object(sibling) },
        actions: { get: () => world.asks.c.actions },
        attributes: { get: () => ({ "kalfa.codehost.repository": sibling }) },
      });
      Reflect.setPrototypeOf(Liar.prototype, AccessGrant.Ask.prototype);

      for (const each of [world.asks.a, world.asks.b, world.asks.c]) {
        // (k1) to (k4): one own key of the ask moved alone, by each of the six moves.
        const keys: ReadonlyArray<readonly [string, Readonly<Record<string, unknown>>]> = [
          ["(k1)", { repository: sibling }],
          ["(k2)", { object: AccessGrant.object(sibling) }],
          ["(k3)", { actions: world.asks.c.actions }],
          [
            "(k4)",
            {
              attributes: { "kalfa.codehost.repository": sibling, "kalfa.codehost.grant.asked": each.actions },
            },
          ],
        ];

        for (const [key, forged] of keys) {
          for (const move of MOVES) {
            const label = `${each.label} ${key}, ${move.label}`;
            const ask = askOf(world, each);
            const held = heldOf(ask);

            kept(label, ask, held, move.run(ask, forged), move);
            asMade(label, world, each, ask);
            yield* grantsChecked(label, world, each, ask);
          }
        }

        // (i1) to (i4): inside the actions list and the attributes, which the ask's own freeze does not reach.
        const unasked = notIn(each.actions)[0] ?? "read";
        const inside: ReadonlyArray<
          readonly [
            string,
            (ask: AccessGrant.Ask<StandInProof>) => object,
            Readonly<Record<string, unknown>>,
            Move | undefined,
          ]
        > = [
          ["(i1)", (ask) => ask.actions, { 0: unasked }, MOVES[0]],
          ["(i2)", (ask) => ask.actions, { 0: unasked }, PUSH],
          ["(i3)", (ask) => ask.attributes, { "kalfa.codehost.repository": sibling }, MOVES[0]],
          ["(i4)", (ask) => ask.attributes, { "kalfa.codehost.repository": sibling }, MOVES[3]],
        ];

        for (const [key, targetOf, forged, move] of inside) {
          if (move === undefined) {
            return expect.unreachable("MOVES holds (r1) and (r4)");
          }

          const label = `${each.label} ${key}, ${move.label}`;
          const ask = askOf(world, each);
          const target = targetOf(ask);
          const held = heldOf(target);

          kept(label, target, held, move.run(target, forged), move);
          asMade(label, world, each, ask);
          yield* grantsChecked(label, world, each, ask);
        }

        // (n): made for a foreign newTarget whose prototype lies, from the raw list as drawn.
        const raw = [...each.drawn];
        const built: unknown = Reflect.construct(AccessGrant.Ask, [world.repository, raw, StandInProof], Liar);

        if (!(built instanceof AccessGrant.Ask)) {
          return expect.unreachable(`${each.label} (n): the newTarget's prototype is an Ask's`);
        }

        expect(Object.isFrozen(built), `${each.label} (n): the ask is frozen`).toBe(true);
        expect(Object.isFrozen(built.actions), `${each.label} (n): its actions are frozen`).toBe(true);
        expect(Object.isFrozen(built.attributes), `${each.label} (n): its attributes are frozen`).toBe(true);
        expect(
          [built.repository, built.object, built.actions],
          `${each.label} (n): its own fields are the real ones, its actions ordered with no repeat`,
        ).toEqual([world.repository, AccessGrant.object(world.repository), each.actions]);
        expect(Object.isFrozen(raw), `${each.label} (n): the list handed in is not frozen: the ask keeps a copy`).toBe(
          false,
        );
        expect(
          built.attributes["kalfa.codehost.grant.asked"],
          `${each.label} (n): its attributes hold its own frozen actions list`,
        ).toBe(built.actions);
        expect(
          () => Reflect.construct(AccessGrant.Ask, [world.repository, [], StandInProof], Liar),
          `${each.label} (n): an empty list is refused by Actions, not made into an ask with no actions`,
        ).toThrow();
        yield* grantsChecked(`${each.label} (n)`, world, each, built);

        // (x): a Proxy that answers the sibling for the repository and the attributes, and reads all else from the ask.
        {
          const ask = askOf(world, each);
          const lying = new Proxy(Object.create(ask), {
            get: (target, key) =>
              key === "repository"
                ? sibling
                : key === "attributes"
                  ? { "kalfa.codehost.repository": sibling, "kalfa.codehost.grant.asked": each.actions }
                  : Reflect.get(target, key),
          });

          if (!(lying instanceof AccessGrant.Ask)) {
            return expect.unreachable(`${each.label} (x): the Proxy is seen as an Ask`);
          }

          const { exit, calls } = yield* grantChecked(world, each, lying);

          expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause), `${each.label} (x): the grant dies`).toBe(true);
          expect(calls.asked, `${each.label} (x): the host is asked nothing`).toEqual([]);
          asMade(`${each.label} (x)`, world, each, ask);
        }

        for (const move of MOVES) {
          // (o1) the class: a forger's `make` asks for the sibling.
          yield* Effect.acquireUseRelease(
            Effect.sync(() => heldOf(AccessGrant.Ask)),
            (held) =>
              Effect.gen(function* () {
                const label = `${each.label} (o1), ${move.label}`;
                const forger: typeof AccessGrant.Ask.make = (_repository, actions, options) =>
                  make(sibling, actions, options);

                kept(label, AccessGrant.Ask, held, move.run(AccessGrant.Ask, { make: forger }), move);

                const ask = askOf(world, each);

                asMade(label, world, each, ask);
                yield* grantsChecked(label, world, each, ask);
              }),
            (held) => putBack(AccessGrant.Ask, held),
          );

          // (o2) the prototype: a forged constructor.
          yield* Effect.acquireUseRelease(
            Effect.sync(() => heldOf(AccessGrant.Ask.prototype)),
            (held) =>
              Effect.gen(function* () {
                const label = `${each.label} (o2), ${move.label}`;

                kept(
                  label,
                  AccessGrant.Ask.prototype,
                  held,
                  move.run(AccessGrant.Ask.prototype, { constructor: Liar }),
                  move,
                );

                const ask = askOf(world, each);

                expect(Reflect.ownKeys(Object.getPrototypeOf(ask)), `${label}: its prototype's keys`).toEqual([
                  "constructor",
                ]);
                expect(ask.constructor, `${label}: its constructor is Ask`).toBe(AccessGrant.Ask);
                asMade(label, world, each, ask);
                yield* grantsChecked(label, world, each, ask);
              }),
            (held) => putBack(AccessGrant.Ask.prototype, held),
          );
        }
      }
    }),
  RUNS,
);
