// V13, an ask is frozen when made: each move a program could make on an ask (each own key alone, inside its actions and attributes, a
// foreign newTarget, a Proxy, its class, its prototype) is refused and leaves it as made, and the grant after it asks the host for the
// repository and actions the guard checked. The six moves are `Moves.test-support.ts`'s; the writers' freeze laws are F9 (`Write.test.ts`)
// and F10 (`github/Frozen.test.ts`). Split from `AccessGrant.test.ts`, whose other V laws hold the ask's words. It runs in memory on every
// pull request, on the test clock.
import { expect, it } from "@effect/vitest";
import { Cause, DateTime, Duration, Effect, Exit } from "effect";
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
  type GrantWorld,
  grantWorld,
  notIn,
  proven,
  reachedGrants,
  StandInProof,
} from "./AccessGrant.test-support.ts";
import * as AccessGrant from "./AccessGrant.ts";
import { SEED, traced } from "./CodeHost.test-support.ts";
import { MOVES } from "./Moves.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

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
 * world's repository and the asked actions. The clock is at the world's start. Its exit, what the host was handed, and the repository the
 * `codehost.grant` span names.
 */
const grantChecked = (world: GrantWorld, each: AskCase, ask: AccessGrant.Ask<StandInProof>) =>
  traced(
    Effect.gen(function* () {
      const calls: GiveCalls = { asked: [] };
      const later = DateTime.addDuration(world.start, Duration.days(10));
      const service = AccessGrant.make(
        {
          give: countingGive(calls, (asked) =>
            Effect.succeed(answerOf(world, asked.actions, later, [asked.repository])),
          ),
          gives: AccessGrant.exactly,
        },
        grantSettings(world, false),
      );

      yield* TestClock.setTime(DateTime.toEpochMillis(world.start));
      const exit = yield* Effect.exit(
        service.grant(ask).pipe(proven(AccessGrant.object(world.repository), each.actions)),
      );

      return { exit, calls };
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
      Exit.isSuccess(exit) ? exit.value.given.repository : "no grant",
      `${label}: a grant of the checked repository`,
    ).toBe(world.repository);
    expect(
      calls.asked.map((asked) => [asked.repository, asked.actions]),
      `${label}: the host is asked the checked repository and actions, once`,
    ).toEqual([[world.repository, each.actions]]);
    expect(spanned, `${label}: the span names the checked repository`).toEqual([world.repository]);
  });

// V13. Plant: drop `Object.freeze(this)` from the constructor ((k1) to (k4) red); `Object.seal(this)` in its place ((k1) r1 red); drop the
// freeze of `attributes` ((i3), (i4) red); drop the freeze of the actions list ((i1), (i2) red); keep the decode in `make` ((n) red); an
// unfrozen copy of the actions in `attributes` (every class red); drop the `Actions` decode and keep `ordered` ((n) empty list red); drop
// `Object.freeze(this.prototype)` ((o2) red); drop `Object.freeze(this)` from the static block ((o1) red); a public proof field for `#proof` ((x) red).
it.effect.prop(
  "V13 an ask is frozen when made: each move a program could make on an ask, its actions, its attributes, its class or its prototype is refused and leaves it as it was, and the grant after it asks the host for the checked repository and actions, or dies with the host asked nothing",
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
