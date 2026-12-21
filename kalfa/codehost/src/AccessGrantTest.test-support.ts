// The access grant laws every code host adapter passes, N0 to N7 and N9, run through `CodeHostTest.test-support.ts`'s `accessGrants`. A runner gives a
// `GrantSubject`: how to make a host from a plain seed and the grant settings, and how the next grants fail. Each law draws a scene, makes the world it
// describes (every class of the plan's Generators section), puts it in a new host for each case and asks the service, on the test clock. The suite
// gives each ask a proof of its own stand-in key, so a runner needs no Permissions.
import { inspect } from "node:util";

import { describe, expect, it } from "@effect/vitest";
import {
  DateTime,
  Duration,
  Effect,
  type Layer,
  Logger,
  Option,
  Predicate,
  Redacted,
  References,
  Result,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import {
  askOf,
  GRANT_REACHED,
  grantScene,
  grantSettings,
  grantTroubles,
  type GivesOf,
  type GrantWorld,
  grantWorld,
  legacyActions,
  legacyGrantScene,
  granted,
  hostTimes,
  notIn,
  opened,
  reachedGrants,
  secretNeedles,
  StandInProof,
  SUBSETS,
} from "./AccessGrant.test-support.ts";
import * as AccessGrant from "./AccessGrant.ts";
import { SEED, shown, traced } from "./CodeHost.test-support.ts";
import * as Errors from "./Errors.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";

/** What a new host is made of, as plain data: the repositories it gives grants for, as whom, what it opens (none: exactly what is asked), and its own time. */
export interface GrantSeed {
  readonly installed: ReadonlyArray<RepositoryPath>;
  readonly account: { readonly id: number; readonly name: string };
  readonly opens: Option.Option<ReadonlyArray<AccessGrant.Action>>;
  readonly lasts: Duration.Duration;
}

/** How the next grants fail: the host is down, it says no, or its answer cannot be read. */
export type GrantTrouble = Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable;

/** A kind of code host adapter, as the access grant laws reach it. */
export interface GrantSubject<R> {
  /** A new host from this seed, with these settings: one for each case of each run. */
  readonly host: (
    seed: GrantSeed,
    settings: Settings.GrantValues,
  ) => Layer.Layer<AccessGrant.AccessGrants | R>;
  /** The next grants fail with this trouble, or answer again with none. */
  readonly fail: (trouble: Option.Option<GrantTrouble>) => Effect.Effect<void, never, R>;
  /** Every secret this host has handed out so far, in order, read as a test reads the host: a grant the core refused counts too. */
  readonly secrets: Effect.Effect<ReadonlyArray<Redacted.Redacted<string>>, never, R>;
  /** Every secret this host has revoked so far, in order, read as a test reads the host: a secret revoked twice shows twice. */
  readonly revoked: Effect.Effect<ReadonlyArray<Redacted.Redacted<string>>, never, R>;
}

/** The ids of the access grant laws every suite holds. */
export const GRANT_LAWS: ReadonlyArray<string> = [
  "N0",
  "N1",
  "N2",
  "N3",
  "N4",
  "N5",
  "N6",
  "N7",
  "N9",
];

export interface GrantSuiteOptions {
  readonly runs: number;
  readonly timeout: number;
  readonly legacyActionsOnly?: boolean;
}

type Outcome = Result.Result<AccessGrant.AccessGrant, Errors.GrantError>;

/** What a host answered, as plain data: the account, the repositories' paths, the actions and its own expiry. Each host numbers its own repositories. */
const plainAnswered = (answered: Errors.GrantRefused["answered"]) => ({
  account: [answered.account.id, answered.account.name],
  repositories:
    answered.repositories === "all" ? "all" : answered.repositories.map((each) => each.path),
  actions: answered.actions,
  expires: DateTime.toEpochMillis(answered.expires),
});

/** A failure as plain data, its tag and the fields a refusal holds, a host's refusal its reason too, or the word for a grant. */
const outcome = (answer: Outcome): unknown =>
  Result.isSuccess(answer)
    ? "a grant"
    : Predicate.isTagged(answer.failure, "GrantRefused")
      ? {
          _tag: "GrantRefused",
          reason: answer.failure.reason,
          asked: answer.failure.asked,
          gives: answer.failure.gives,
          opened: answer.failure.opened,
          answered: plainAnswered(answer.failure.answered),
        }
      : Predicate.isTagged(answer.failure, "HostRefused")
        ? { _tag: "HostRefused", reason: answer.failure.reason }
        : { _tag: answer.failure._tag };

/** A refusal as `outcome` shows it, of a host of this seed that gives `gives` for the ask and opened these actions on the asked repository. */
const refusal = (
  world: GrantWorld,
  seed: GrantSeed,
  reason: Errors.GrantRefused["reason"],
  asked: ReadonlyArray<AccessGrant.Action>,
  gives: ReadonlyArray<AccessGrant.Action>,
  opened: ReadonlyArray<AccessGrant.Action>,
) => ({
  _tag: "GrantRefused",
  reason,
  asked,
  gives,
  opened,
  answered: {
    account: [seed.account.id, seed.account.name],
    repositories: [world.repository],
    actions: opened,
    expires: DateTime.toEpochMillis(DateTime.addDuration(world.start, seed.lasts)),
  },
});

/** The span attributes every grant has, and the ones only a success has. */
const BASE_KEYS = [
  "kalfa.codehost.repository",
  "kalfa.codehost.grant.asked",
  "kalfa.codehost.grant.gives",
] as const;

const SUCCESS_KEYS = [
  "kalfa.codehost.grant.opened",
  "kalfa.codehost.grant.expires",
  "kalfa.codehost.grant.wider",
] as const;

const encodeGiven = Schema.encodeSync(Schema.toCodecJson(AccessGrant.Given));

const encodeError = (error: Errors.GrantError): unknown =>
  Predicate.isTagged(error, "GrantRefused")
    ? Schema.encodeSync(Schema.toCodecJson(Errors.GrantRefused))(error)
    : { _tag: error._tag };

export const grantSuite = <R>(
  name: string,
  subject: GrantSubject<R>,
  options: GrantSuiteOptions,
  done: (id: string) => Effect.Effect<void>,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const actions: ReadonlyArray<AccessGrant.Action> =
    options.legacyActionsOnly === true ? legacyActions : AccessGrant.ACTIONS;
  const scene = options.legacyActionsOnly === true ? legacyGrantScene : grantScene;

  /** The seed of a world: installed on the asked repository, as the world's account, with these choices. */
  const seedOf = (world: GrantWorld, how: Partial<GrantSeed> = {}): GrantSeed => ({
    installed: [world.repository],
    account: { id: world.account.id, name: world.account.name },
    opens: Option.none(),
    lasts: Duration.times(world.lasts, 2),
    ...how,
  });

  /** Each case runs on a new host, with the clock at the world's start. */
  const onHost = <A, E>(
    world: GrantWorld,
    seed: GrantSeed,
    settings: Settings.GrantValues,
    effect: Effect.Effect<A, E, AccessGrant.AccessGrants | R>,
  ) =>
    Effect.andThen(TestClock.setTime(DateTime.toEpochMillis(world.start)), effect).pipe(
      Effect.provide(subject.host(seed, settings)),
    );

  const grantOn = (
    world: GrantWorld,
    seed: GrantSeed,
    settings: Settings.GrantValues,
    ask: AccessGrant.Ask<StandInProof>,
  ) => onHost(world, seed, settings, granted(ask));

  const expiresOf = (world: GrantWorld, host: Duration.Duration) =>
    DateTime.addDuration(world.start, Duration.min(world.lasts, host));

  const plus = (at: DateTime.Utc, millis: number) =>
    DateTime.makeUnsafe(DateTime.toEpochMillis(at) + millis);

  /** What the subject's host gives for an ask, read from its `AccessGrants` service. */
  const givesOn = (world: GrantWorld) =>
    onHost(
      world,
      seedOf(world),
      grantSettings(world, false),
      AccessGrant.AccessGrants.use((grants) =>
        // No ask holds no action, so nothing is given for none.
        Effect.succeed<GivesOf>((asked) =>
          asked.length === 0 ? [] : grants.gives(Schema.decodeSync(AccessGrant.Actions)(asked)),
        ),
      ),
    );

  describe(`${name}: the access grant laws of a code host adapter`, () => {
    // Plant: give `/memory` a `gives` that drops an asked action, or one that sorts by name (red on (s)).
    it.effect.prop(
      "N0 gives: for every set of actions an ask can hold, and each ask of (a) to (c), what the host gives holds the set, is in ACTIONS order with no repeat, is the same when asked again, and gives itself back",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = grantWorld(drawn, actions);
          expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

          const g = yield* givesOn(world);
          const sets = [
            ...SUBSETS.filter(
              (each) => each.length > 0 && each.every((action) => actions.includes(action)),
            ),
            world.asks.a.actions,
            world.asks.b.actions,
            world.asks.c.actions,
          ];

          expect(sets.length, "(s) every set an ask can hold, and the three asks").toBe(
            2 ** actions.length + 2,
          );

          for (const set of sets) {
            const label = `[${set.join(", ")}]`;
            const once = g(set);

            expect(
              set.filter((action) => !once.includes(action)),
              `${label}: it holds every asked action`,
            ).toEqual([]);
            expect(once, `${label}: in ACTIONS order, no repeat`).toEqual(
              AccessGrant.ACTIONS.filter((action) => once.includes(action)),
            );
            expect(g(set), `${label}: the same when asked again`).toEqual(once);
            expect(g(once), `${label}: it gives itself back`).toEqual(once);
          }

          yield* done("N0");
        }),
      run,
    );

    // Plant: answer every action in `/memory`; `opens` ignores the repository; `ask` keeps repeats ((b) red); give `given.gives` as the ask;
    // `/memory` gives every repository id 1 ((k) red); the core takes the id from a constant ((k) red).
    it.effect.prop(
      "N1 a grant: each ask of (a) to (c) answered with exactly what the host gives for it gives the seed's account, the asked repository, those actions in ACTIONS order as both what it opens and what the host gives, and a secret, under both settings, and opens each of them on that repository before it expires and nothing else; its given is a Fresh, whose repository id is the same for every ask of one repository and differs between two installed repositories",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = grantWorld(drawn, actions);
          expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

          const g = yield* givesOn(world);
          // (k) installed on the asked repository and another, so their numbers can be told apart.
          const both = seedOf(world, { installed: [world.repository, world.sibling] });
          const ids: Array<AccessGrant.RepositoryId> = [];

          for (const each of [world.asks.a, world.asks.b, world.asks.c]) {
            for (const wider of [false, true]) {
              const label = `${each.label} wider ${wider}`;
              const ask = askOf(world, each);

              expect(
                ask.actions,
                `${label}: the ask keeps each action once, in ACTIONS order`,
              ).toEqual(each.actions);

              const answer = yield* grantOn(world, both, grantSettings(world, wider), ask);

              expect(outcome(answer), `${label}: a grant`).toBe("a grant");

              if (Result.isFailure(answer)) {
                continue;
              }

              const grant = answer.success;
              const { given } = grant;

              expect(Schema.is(AccessGrant.Fresh)(given), `${label}: a Fresh`).toBe(true);
              ids.push(given.repositoryId);

              expect(
                [given.account.id, given.account.name],
                `${label}: the seed's account`,
              ).toEqual([world.account.id, world.account.name]);
              expect(given.repository, `${label}: the asked repository`).toBe(world.repository);
              expect(
                given.actions,
                `${label}: exactly what the host gives, in ACTIONS order`,
              ).toEqual(g(each.actions));
              expect(given.gives, `${label}: what the host gives for the ask`).toEqual(
                g(each.actions),
              );
              expect(Redacted.value(grant.secret).length, `${label}: a secret`).toBeGreaterThan(0);

              const last = plus(given.expires, -1);

              for (const action of AccessGrant.ACTIONS) {
                const asked = g(each.actions).includes(action);

                expect(
                  grant.opens(world.repository, action, world.start),
                  `${label}: ${action} at the start`,
                ).toBe(asked);
                expect(
                  grant.opens(world.repository, action, last),
                  `${label}: ${action} just before it expires`,
                ).toBe(asked);
                expect(
                  grant.opens(world.sibling, action, world.start),
                  `${label}: ${action} on another repository (r1)`,
                ).toBe(false);
                expect(
                  grant.opens(world.folded, action, world.start),
                  `${label}: ${action} in another letter case (r2)`,
                ).toBe(false);
              }
            }
          }

          const [first] = ids;

          expect(ids, "every ask of one repository: the same number").toEqual(ids.map(() => first));

          const other = yield* grantOn(
            world,
            both,
            grantSettings(world, false),
            AccessGrant.ask(world.sibling, world.asks.a.drawn, { proof: StandInProof }),
          );

          expect(outcome(other), "(k) another installed repository: a grant").toBe("a grant");
          expect(
            Result.isSuccess(other) ? other.success.given.repositoryId : undefined,
            "(k) another installed repository: another number",
          ).not.toBe(first);
          expect(
            Result.isSuccess(other) ? other.success.given.repositoryId : undefined,
            "(k) and a number",
          ).toBeGreaterThan(0);

          yield* done("N1");
        }),
      run,
    );

    // Plant: read `wider` inverted; give the asked actions when wider is allowed.
    it.effect.prop(
      "N2 wider: an answer that opens one action outside what the host gives for the ask fails GrantRefused wider with the asked, given and opened actions when wider is false, and gives a grant of the opened actions, with wider true on its span, when wider is true",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = grantWorld(drawn, actions);
          expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

          const g = yield* givesOn(world);

          for (const each of [world.asks.a, world.asks.b]) {
            const more = opened(world, each, g).w;

            // The host gives all eight for this ask: no action is outside it.
            if (more === undefined) {
              continue;
            }

            const seed = seedOf(world, { opens: Option.some(more) });
            const ask = askOf(world, each);

            const refused = yield* grantOn(world, seed, grantSettings(world, false), ask);

            expect(outcome(refused), `${each.label} (w) wider false: refused`).toEqual(
              refusal(world, seed, "wider", each.actions, g(each.actions), more),
            );

            const allowed = yield* onHost(
              world,
              seed,
              grantSettings(world, true),
              traced(granted(ask)),
            );

            expect(outcome(allowed.answer), `${each.label} (w) wider true: a grant`).toBe(
              "a grant",
            );
            expect(
              Result.getOrUndefined(allowed.answer)?.given.actions,
              `${each.label} (w) wider true: of the opened actions`,
            ).toEqual(more);

            const span = allowed.spans.find((each) => each.name === "codehost.grant");

            expect(
              span?.attributes.get("kalfa.codehost.grant.wider"),
              `${each.label} (w) wider true: wider on the span`,
            ).toBe(true);
          }

          yield* done("N2");
        }),
      run,
    );

    // Plant: let `wider: true` pass a narrower answer; skip the narrower check.
    it.effect.prop(
      "N3 narrower: an answer that opens one asked action less, or no action at all, fails GrantRefused narrower with the asked and opened actions under both settings",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = grantWorld(drawn, actions);
          expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

          const g = yield* givesOn(world);

          for (const each of [world.asks.b, world.asks.c]) {
            const answers = opened(world, each, g);

            for (const [label, less] of [
              ["(n)", answers.n],
              ["(n0)", answers.n0],
            ] as const) {
              // No asked action can be left out of what the host gives: it cannot answer one less.
              if (less === undefined) {
                continue;
              }

              for (const wider of [false, true]) {
                const seed = seedOf(world, { opens: Option.some(less) });
                const answer = yield* grantOn(
                  world,
                  seed,
                  grantSettings(world, wider),
                  askOf(world, each),
                );

                expect(outcome(answer), `${each.label} ${label} wider ${wider}: refused`).toEqual(
                  refusal(world, seed, "narrower", each.actions, g(each.actions), less),
                );
              }
            }
          }

          yield* done("N3");
        }),
      run,
    );

    // Plant: take the later time; `opens` with `<=`; skip the expired check ((t0) red).
    it.effect.prop(
      "N4 expiry: a grant expires at the sooner of the start plus lasts and the host's own time, opens until just before then and nothing from then on, and a host time of zero fails GrantRefused expired",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = grantWorld(drawn, actions);
          expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

          const each = world.asks.a;
          const g = yield* givesOn(world);
          const gives = g(each.actions);

          for (const [label, host] of hostTimes(world)) {
            const answer = yield* grantOn(
              world,
              seedOf(world, { lasts: host }),
              grantSettings(world, false),
              askOf(world, each),
            );

            if (Duration.isZero(host)) {
              expect(outcome(answer), `${label}: already out of time`).toEqual(
                refusal(
                  world,
                  seedOf(world, { lasts: host }),
                  "expired",
                  each.actions,
                  gives,
                  gives,
                ),
              );
              continue;
            }

            expect(outcome(answer), `${label}: a grant`).toBe("a grant");

            if (Result.isFailure(answer)) {
              continue;
            }

            const grant = answer.success;
            const expires = expiresOf(world, host);

            expect(DateTime.toEpochMillis(grant.given.expires), `${label}: the sooner time`).toBe(
              DateTime.toEpochMillis(expires),
            );

            for (const action of AccessGrant.ACTIONS) {
              expect(
                grant.opens(world.repository, action, plus(expires, -1)),
                `${label}: ${action} just before`,
              ).toBe(gives.includes(action));
              expect(
                grant.opens(world.repository, action, expires),
                `${label}: ${action} at expires`,
              ).toBe(false);
              expect(
                grant.opens(world.repository, action, plus(expires, 1)),
                `${label}: ${action} after`,
              ).toBe(false);
            }
          }

          yield* done("N4");
        }),
      run,
    );

    // Plant: `/memory` checks installed case-insensitively ((x2) red); the core maps `HostUnreadable` to `HostRefused`; `/memory` gives
    // `missing` for (x2); `/github`'s token answer in another case gives `missing`.
    it.effect.prop(
      "N5 host failures: an ask of a repository the host is not installed on fails HostRefused missing, and of the installed path in another letter case HostRefused letter_case, each trouble fails the grant with that very error and reason, and after none the same ask is granted",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = grantWorld(drawn, actions);
          expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

          const each = world.asks.a;

          for (const [label, repository, reason] of [
            ["(x) not installed", world.sibling, "missing"],
            ["(x2) another letter case", world.folded, "letter_case"],
          ] as const) {
            const ask = AccessGrant.ask(repository, each.drawn, { proof: StandInProof });
            const answer = yield* grantOn(world, seedOf(world), grantSettings(world, true), ask);

            expect(outcome(answer), `${label}: refused by the host`).toEqual({
              _tag: "HostRefused",
              reason,
            });
          }

          for (const trouble of grantTroubles()) {
            const seen = yield* onHost(
              world,
              seedOf(world),
              grantSettings(world, false),
              Effect.gen(function* () {
                yield* subject.fail(Option.some(trouble));
                const failing = yield* granted(askOf(world, each));
                yield* subject.fail(Option.none());
                const again = yield* granted(askOf(world, each));

                return { failing, again };
              }),
            );

            expect(outcome(seen.failing), `(f) ${trouble._tag}: the grant fails with it`).toEqual(
              outcome(Result.fail(trouble)),
            );
            expect(
              outcome(seen.again),
              `(f) ${trouble._tag}: after none, the same ask is granted`,
            ).toBe("a grant");
          }

          yield* done("N5");
        }),
      run,
    );

    // Plant: annotate the secret; hold it as a plain string; put it in `Given`; log it base64-encoded; log a refused answer's secret; give every
    // build of `/memory` the same first secret.
    it.effect.prop(
      "N6 the secret: every secret the host hands out, refused grants included, is its own and shows in no span, log line or error, nor in the grant as text, JSON or Node's inspect, nor in what was given, as plain text, JSON, base64, base64url, hex or percent-encoded",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = grantWorld(drawn, actions);
          expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

          const each = world.asks.b;
          const g = yield* givesOn(world);
          const more = opened(world, each, g).w;
          const [, shorter] = hostTimes(world)[1] ?? [];

          if (shorter === undefined) {
            return yield* Effect.die("the world has a shorter host time");
          }

          const cases = [
            { label: "(e) wider false", seed: seedOf(world), wider: false },
            {
              label: "(t1) a shorter host time",
              seed: seedOf(world, { lasts: shorter }),
              wider: false,
            },
            ...(more === undefined
              ? []
              : [
                  {
                    label: "(w) wider true",
                    seed: seedOf(world, { opens: Option.some(more) }),
                    wider: true,
                  },
                  {
                    label: "(w) wider false, refused",
                    seed: seedOf(world, { opens: Option.some(more) }),
                    wider: false,
                  },
                ]),
          ];

          const secrets: Array<string> = [];

          for (const { label, seed, wider } of cases) {
            const lines: Array<string> = [];
            const logger = Logger.make((entry) => {
              lines.push(
                inspect(
                  [
                    entry.message,
                    entry.cause,
                    entry.fiber.getRef(References.CurrentLogAnnotations),
                  ],
                  {
                    depth: null,
                  },
                ),
              );
            });

            const { answer, spans, handed } = yield* onHost(
              world,
              seed,
              grantSettings(world, wider),
              Effect.gen(function* () {
                const seen = yield* traced(granted(askOf(world, each)));

                return { ...seen, handed: yield* subject.secrets };
              }).pipe(
                Effect.provide(Logger.layer([logger])),
                Effect.provideService(References.MinimumLogLevel, "All"),
              ),
            );

            expect(handed.length, `${label}: the host handed out one secret, refused or not`).toBe(
              1,
            );
            secrets.push(...handed.map(Redacted.value));

            const texts = [
              ...spans.flatMap(shown),
              ...spans.map((span) => inspect(span.status, { depth: null })),
              ...lines,
            ];

            if (Result.isSuccess(answer)) {
              const grant = answer.success;

              expect(
                handed.map(Redacted.value),
                `${label}: the grant holds the secret the host handed out`,
              ).toEqual([Redacted.value(grant.secret)]);
              texts.push(
                String(grant),
                JSON.stringify(grant),
                inspect(grant, { depth: null }),
                JSON.stringify(encodeGiven(grant.given)),
              );
            } else {
              const error = answer.failure;
              const json = encodeError(error);

              texts.push(
                String(error),
                error.message,
                JSON.stringify(error),
                JSON.stringify(json),
                inspect(error, { depth: null }),
              );

              expect(
                Object.keys(Predicate.isObject(json) ? json : {}).toSorted(),
                `${label}: the refusal holds its reason, the actions, what the host gives and the answer`,
              ).toEqual(["_tag", "answered", "asked", "gives", "opened", "reason"]);
              expect(outcome(answer), `${label}: refused as wider`).toEqual(
                refusal(world, seed, "wider", each.actions, g(each.actions), more ?? []),
              );
            }

            for (const secret of secrets) {
              expect(
                secretNeedles(secret).filter((needle) =>
                  texts.some((text) => text.includes(needle)),
                ),
                `${label}: no secret the host handed out is in any text, in any form`,
              ).toEqual([]);
            }
          }

          expect(new Set(secrets).size, "each grant had its own secret").toBe(cases.length);

          yield* done("N6");
        }),
      run,
    );

    // Plant: annotate `opened` before the checks (red on refusals); annotate the account; annotate `revoked` on a grant ((e) red) or on a host's
    // own refusal ((x) red); leave it out ((w) refused red).
    it.effect.prop(
      "N7 the span: each grant ends one span codehost.grant with its repository and asked actions, on success the opened actions, expires as ISO text and wider, on a refusal its reason and no success attribute, and on a refusal whether its secret was revoked, and no attribute holds the account",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = grantWorld(drawn, actions);
          expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

          const each = world.asks.b;
          const g = yield* givesOn(world);
          const answers = opened(world, each, g);
          const wider = answers.w;
          const narrower = answers.n;

          const cases: ReadonlyArray<{
            readonly label: string;
            readonly seed: GrantSeed;
            readonly wider: boolean;
            readonly trouble: Option.Option<GrantTrouble>;
            readonly ask: AccessGrant.Ask<StandInProof>;
          }> = [
            {
              label: "(e)",
              seed: seedOf(world),
              wider: false,
              trouble: Option.none(),
              ask: askOf(world, each),
            },
            ...(wider === undefined
              ? []
              : [
                  {
                    label: "(w) allowed",
                    seed: seedOf(world, { opens: Option.some(wider) }),
                    wider: true,
                    trouble: Option.none(),
                    ask: askOf(world, each),
                  },
                  {
                    label: "(w) refused",
                    seed: seedOf(world, { opens: Option.some(wider) }),
                    wider: false,
                    trouble: Option.none(),
                    ask: askOf(world, each),
                  },
                ]),
            ...(narrower === undefined
              ? []
              : [
                  {
                    label: "(n)",
                    seed: seedOf(world, { opens: Option.some(narrower) }),
                    wider: true,
                    trouble: Option.none(),
                    ask: askOf(world, each),
                  },
                ]),
            {
              label: "(n0)",
              seed: seedOf(world, { opens: Option.some(answers.n0) }),
              wider: false,
              trouble: Option.none(),
              ask: askOf(world, each),
            },
            {
              label: "(t0)",
              seed: seedOf(world, { lasts: Duration.zero }),
              wider: false,
              trouble: Option.none(),
              ask: askOf(world, each),
            },
            {
              label: "(x)",
              seed: seedOf(world),
              wider: false,
              trouble: Option.none(),
              ask: AccessGrant.ask(world.sibling, each.drawn, { proof: StandInProof }),
            },
            ...grantTroubles().map((trouble) => ({
              label: `(f) ${trouble._tag}`,
              seed: seedOf(world),
              wider: false,
              trouble: Option.some(trouble),
              ask: askOf(world, each),
            })),
          ];

          for (const { label, seed, wider, trouble, ask } of cases) {
            const { answer, spans } = yield* onHost(
              world,
              seed,
              grantSettings(world, wider),
              Effect.andThen(subject.fail(trouble), traced(granted(ask))),
            );

            const named = spans.filter((span) => span.name === "codehost.grant");

            expect(named.length, `${label}: one span codehost.grant`).toBe(1);
            expect(named[0]?.status._tag, `${label}: the span ended`).toBe("Ended");

            const attributes = new Map(
              [...(named[0]?.attributes ?? [])].map(([key, value]) => [key, String(value)]),
            );

            expect(attributes.get("kalfa.codehost.repository"), `${label}: the repository`).toBe(
              ask.repository,
            );
            expect(
              attributes.get("kalfa.codehost.grant.asked"),
              `${label}: the asked actions`,
            ).toBe(String(ask.actions));
            expect(
              attributes.get("kalfa.codehost.grant.gives"),
              `${label}: what the host gives, on every grant`,
            ).toBe(String(g(ask.actions)));

            const refused =
              Result.isFailure(answer) && Predicate.isTagged(answer.failure, "GrantRefused")
                ? answer.failure.reason
                : undefined;

            const keys = [
              ...BASE_KEYS,
              ...(Result.isSuccess(answer) ? SUCCESS_KEYS : []),
              ...(refused === undefined
                ? []
                : ["kalfa.codehost.grant.refused", "kalfa.codehost.grant.revoked"]),
            ];

            expect(
              [...attributes.keys()].toSorted(),
              `${label}: exactly the attributes the rule names`,
            ).toEqual(keys.toSorted());

            if (Result.isSuccess(answer)) {
              const { given } = answer.success;

              expect(
                attributes.get("kalfa.codehost.grant.opened"),
                `${label}: the opened actions`,
              ).toBe(String(given.actions));
              expect(
                attributes.get("kalfa.codehost.grant.expires"),
                `${label}: expires, as ISO text`,
              ).toBe(DateTime.formatIso(given.expires));
              expect(
                attributes.get("kalfa.codehost.grant.wider"),
                `${label}: wider, outside what the host gives`,
              ).toBe(
                String(notIn(g(ask.actions)).some((action) => given.actions.includes(action))),
              );
            } else {
              expect(
                attributes.get("kalfa.codehost.grant.refused"),
                `${label}: the reason, only on a refusal`,
              ).toBe(refused);
              expect(
                refused === undefined ? undefined : attributes.get("kalfa.codehost.grant.revoked"),
                `${label}: a refused answer's secret was revoked`,
              ).toBe(refused === undefined ? undefined : "true");
            }

            for (const span of spans) {
              expect(
                shown(span).filter(
                  (text) => text.includes(world.account.name) || text === String(world.account.id),
                ),
                `${label}: no account in a span: ${span.name}`,
              ).toEqual([]);
            }
          }

          yield* done("N7");
        }),
      run,
    );
    // Plant: the core never runs `revoke` (every refused case red); `Effect.ensuring` in place of `onError` ((e) red); the core runs it twice ((w)
    // red: two entries); `/memory`'s revoke keeps a new secret, not the one handed ((w) red); `/github` revokes with the App's login, not the token
    // (red: the fake keeps none); `/github` answers `revoke: Effect.void` (red).
    it.effect.prop(
      "N9 revoke: for each ask of (a) to (c), each answer the core refuses, (w) wider false, (n), (n0) and (t0), is revoked once, with the very secret the host handed out, and fails with the same GrantRefused; a grant, (e), (t1) and (w) wider true, revokes nothing; a host trouble (f) hands out and revokes nothing",
      { drawn: scene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = grantWorld(drawn, actions);
          expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

          const g = yield* givesOn(world);
          const [, shorter] = hostTimes(world)[1] ?? [];

          if (shorter === undefined) {
            return yield* Effect.die("the world has a shorter host time");
          }

          const reached = new Set<string>();

          for (const each of [world.asks.a, world.asks.b, world.asks.c]) {
            const answers = opened(world, each, g);
            const gives = g(each.actions);
            const cases: ReadonlyArray<{
              readonly label: string;
              readonly seed: GrantSeed;
              readonly wider: boolean;
              readonly trouble: Option.Option<GrantTrouble>;
              readonly expected: unknown;
            }> = [
              ...(answers.w === undefined
                ? []
                : [
                    {
                      label: "(w) wider false",
                      seed: seedOf(world, { opens: Option.some(answers.w) }),
                      wider: false,
                      trouble: Option.none(),
                      expected: refusal(
                        world,
                        seedOf(world, { opens: Option.some(answers.w) }),
                        "wider",
                        each.actions,
                        gives,
                        answers.w,
                      ),
                    },
                    {
                      label: "(w) wider true",
                      seed: seedOf(world, { opens: Option.some(answers.w) }),
                      wider: true,
                      trouble: Option.none(),
                      expected: "a grant",
                    },
                  ]),
              ...(answers.n === undefined
                ? []
                : [
                    {
                      label: "(n)",
                      seed: seedOf(world, { opens: Option.some(answers.n) }),
                      wider: true,
                      trouble: Option.none(),
                      expected: refusal(
                        world,
                        seedOf(world, { opens: Option.some(answers.n) }),
                        "narrower",
                        each.actions,
                        gives,
                        answers.n,
                      ),
                    },
                  ]),
              {
                label: "(n0)",
                seed: seedOf(world, { opens: Option.some(answers.n0) }),
                wider: false,
                trouble: Option.none(),
                expected: refusal(
                  world,
                  seedOf(world, { opens: Option.some(answers.n0) }),
                  "narrower",
                  each.actions,
                  gives,
                  answers.n0,
                ),
              },
              {
                label: "(t0)",
                seed: seedOf(world, { lasts: Duration.zero }),
                wider: false,
                trouble: Option.none(),
                expected: refusal(
                  world,
                  seedOf(world, { lasts: Duration.zero }),
                  "expired",
                  each.actions,
                  gives,
                  gives,
                ),
              },
              {
                label: "(e)",
                seed: seedOf(world),
                wider: false,
                trouble: Option.none(),
                expected: "a grant",
              },
              {
                label: "(t1)",
                seed: seedOf(world, { lasts: shorter }),
                wider: false,
                trouble: Option.none(),
                expected: "a grant",
              },
              ...grantTroubles().map((trouble) => ({
                label: `(f) ${trouble._tag}`,
                seed: seedOf(world),
                wider: false,
                trouble: Option.some(trouble),
                expected: outcome(Result.fail(trouble)),
              })),
            ];

            for (const { label: kind, seed, wider, trouble, expected } of cases) {
              reached.add(kind);
              const label = `${each.label} ${kind}`;
              const seen = yield* onHost(
                world,
                seed,
                grantSettings(world, wider),
                Effect.gen(function* () {
                  yield* subject.fail(trouble);
                  const answer = yield* granted(askOf(world, each));

                  return {
                    answer,
                    handed: yield* subject.secrets,
                    revoked: yield* subject.revoked,
                  };
                }),
              );
              const handed = seen.handed.map(Redacted.value);
              const revoked = seen.revoked.map(Redacted.value);

              expect(outcome(seen.answer), `${label}: the outcome it has with no revoke`).toEqual(
                expected,
              );

              if (Option.isSome(trouble)) {
                expect([handed, revoked], `${label}: nothing handed out, nothing revoked`).toEqual([
                  [],
                  [],
                ]);
              } else if (Result.isSuccess(seen.answer)) {
                expect(handed.length, `${label}: one secret handed out`).toBe(1);
                expect(revoked, `${label}: a grant revokes nothing`).toEqual([]);
              } else {
                expect(handed.length, `${label}: one secret handed out`).toBe(1);
                expect(revoked, `${label}: revoked once, the very secret handed out`).toEqual(
                  handed,
                );
              }
            }
          }

          // (a) reaches (w) on every host. (n) needs an asked action the host does not bring back, which a coarse host may not have, so it is
          // reached where there is one, as in N3.
          expect(
            [...reached].filter((kind) => kind !== "(n)").toSorted(),
            "every class is reached",
          ).toEqual(
            [
              "(w) wider false",
              "(w) wider true",
              "(n0)",
              "(t0)",
              "(e)",
              "(t1)",
              ...grantTroubles().map((trouble) => `(f) ${trouble._tag}`),
            ].toSorted(),
          );

          yield* done("N9");
        }),
      run,
    );
  });
};
