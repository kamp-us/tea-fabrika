// The start check of `Secrets.layer` (R1 to R3): what an app lists, what its routes say and what its stores can do are compared before the first use, so
// a wrong route stops the start with the name, the store and the reason, and never reaches a store. Everything runs in memory, on stores that
// write down what they are asked, so it runs on every pull request.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Layer, Option, Redacted, Schema } from "effect";

import {
  declare,
  environment,
  fetchAs,
  memoryDeps,
  nameAt,
  proofFor,
  routing,
  routingDrawn,
  spyStore,
  startDrawn,
  starts,
  summary,
} from "./Fetch.test-support.ts";
import { declareGenerated, generateEnvironment, memoryWorld } from "./Generate.test-support.ts";
import * as MemoryStore from "./MemoryStore.ts";
import { between, nameTexture, pick, SEED, watched } from "./Secrets.test-support.ts";
import {
  declareKeyIn,
  keyStartDrawn,
  keyStarts,
  keySummary,
  signDeps,
  signEnvironment,
  spySigning,
} from "./Sign.test-support.ts";
import * as Signature from "./Signature.ts";
import * as Store from "./Store.ts";

/** The first typed failure of an exit, or nothing. */
const firstFailure = <A, E>(exit: Exit.Exit<A, E>): Option.Option<E> =>
  Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();

/** Whether an exit is a defect and no failure, and the text it shows. */
const defect = <A, E>(exit: Exit.Exit<A, E>): { readonly died: boolean; readonly text: string } =>
  Exit.isFailure(exit)
    ? {
        died: Cause.hasDies(exit.cause) && !Cause.hasFails(exit.cause),
        text: Cause.pretty(exit.cause),
      }
    : { died: false, text: "" };

// R1. Plant: look a route up by a prefix of the name (g builds); skip the store check, so the first store answers (h builds); skip the item decode (i
// builds); skip the port check (j builds); check `declared` from the end (the first-problem start gives the last); answer with the last problem in
// the list; leave out the span `secrets.layer`; fail with the right tag and the wrong name.
it.effect.prop(
  "R1 start check: Secrets.layer fails RouteMissing for a declared name with no route, and RouteRefused for a route to a store that is not listed, for an item the store refuses and for a store with no holds port, always the first problem in declared order, and builds in a span secrets.layer when every route is right",
  { drawn: startDrawn },
  ({ drawn }) =>
    Effect.gen(function* () {
      const all = starts(drawn);

      expect(
        all.map((each) => each.id),
        "the generator reaches every class, the right start and the mixed one",
      ).toEqual(["g", "h", "i", "j", "right", "first"]);

      for (const start of all) {
        const { exit, spans } = yield* watched(
          Effect.scoped(
            Layer.build(environment(start.stores, start.declared, start.routes, memoryDeps())),
          ),
        );

        if (start.expected === undefined) {
          expect(
            Exit.isSuccess(exit),
            `${start.id}: every route is right, so the layer builds`,
          ).toBe(true);
          expect(
            spans.map((span) => span.name),
            `${start.id}: the start is in a span`,
          ).toContain("secrets.layer");
        } else {
          const failure = firstFailure(exit);

          expect(Option.isSome(failure), `${start.id}: the start fails with an error`).toBe(true);
          expect(Option.map(failure, summary), `${start.id}: the first problem`).toEqual(
            Option.some(start.expected),
          );
        }
      }

      const mixed = all.find((each) => each.id === "first");

      expect(
        mixed?.declared.length,
        "the mixed start lists the four bad classes and a good one on each side",
      ).toBe(6);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// R2. Plant: pass the name in place of the item; ask every store until one answers; ask the first store whatever the route says; read the item as
// text for a store whose items are numbers; read the item of the declaration before it.
it.effect.prop(
  "R2 routed item: after a start that passed, a fetch of each declared name asks its routed store's read with exactly its routed item, decoded as that store reads it, and asks no other store",
  { drawn: routingDrawn },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { strings, numbers, routed, routes } = routing(drawn);

      expect(
        [...new Set(routed.map((each) => each.store))].sort(),
        "the generator routes to both stores",
      ).toEqual(["numbers", "strings"]);

      yield* Effect.gen(function* () {
        for (const each of routed) {
          const before = { strings: strings.asked.length, numbers: numbers.asked.length };

          const value = yield* fetchAs(each.secret, proofFor(each.secret.name));

          expect(
            {
              strings: strings.asked.slice(before.strings),
              numbers: numbers.asked.slice(before.numbers),
            },
            `${each.secret.name}: only the routed store is asked, for the routed item`,
          ).toEqual(
            each.store === "strings"
              ? { strings: [each.item], numbers: [] }
              : { strings: [], numbers: [each.item] },
          );
          expect(Redacted.value(value), `${each.secret.name}: the answer of the routed item`).toBe(
            `value-of-${each.item}`,
          );
        }
      }).pipe(
        Effect.provide(
          environment(
            [strings.store, numbers.store],
            routed.map((each) => each.secret),
            routes,
            memoryDeps(),
          ),
        ),
      );
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// R3. Plant: keep the last of two declarations with one name; keep the first; dedupe stores by id; refuse a declaration listed twice; check the faults
// only for the first declaration; fail with a typed error where the fault is a defect.
it.effect.prop(
  "R3 faults in code: two declarations with one name, or two stores with one id, make the layer die with a defect naming them, and one declaration listed twice builds",
  { texture: nameTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const store = spyStore(`${texture.word}-s`);
      const name = nameAt(texture, 0);
      const other = nameAt(texture, 1);
      const route = (each: string) => ({
        name: each,
        store: store.store.id,
        item: `${texture.word}-${each.length}`,
      });

      const build = (...args: Parameters<typeof environment>) =>
        watched(Effect.scoped(Layer.build(environment(...args))));

      const once = declare(name);
      const aside = declare(other);

      const twoNames = yield* build(
        [store.store],
        [once, aside, declare(name)],
        [route(name), route(other)],
        memoryDeps(),
      );

      const twoNamesApart = yield* build(
        [store.store],
        [once, declare(name)],
        [route(name)],
        memoryDeps(),
      );

      const twoStores = yield* build(
        [store.store, spyStore(store.store.id).store],
        [once],
        [route(name)],
        memoryDeps(),
      );

      const twice = yield* build(
        [store.store],
        [once, aside, once],
        [route(name), route(other)],
        memoryDeps(),
      );
      const sameStore = yield* build([store.store], [once], [route(name)], memoryDeps());

      expect(defect(twoNames.exit).died, "two declarations with one name, a third between").toBe(
        true,
      );
      expect(defect(twoNames.exit).text, "the defect names the name").toContain(name);
      expect(
        defect(twoNamesApart.exit).died,
        "two declarations with one name, next to each other",
      ).toBe(true);
      expect(defect(twoStores.exit).died, "two stores with one id").toBe(true);
      expect(defect(twoStores.exit).text, "the defect names the id").toContain(store.store.id);
      expect(Exit.isSuccess(twice.exit), "one declaration listed twice is one").toBe(true);
      expect(Exit.isSuccess(sameStore.exit), "the same start with nothing doubled builds").toBe(
        true,
      );

      // A fetch after a twice-listed declaration still goes to its one route.
      yield* Effect.gen(function* () {
        const value = yield* fetchAs(once, proofFor(name));

        expect(Redacted.value(value), "the twice-listed declaration fetches").toBe(
          `value-of-${texture.word}-${name.length}`,
        );
      }).pipe(
        Effect.provide(
          environment(
            [store.store],
            [once, aside, once],
            [route(name), route(other)],
            memoryDeps(),
          ),
        ),
      );
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// R4. Plant: compare the places as text (the pairs where the alphabet and the order differ build); take `holds` as enough to sign (z builds); take `signs` as
// enough to fetch (a secret routed to a store that only signs builds); check the place before the port (z is refused for its place); skip the place check
// (k builds); check `declared` from the end (the first-problem start gives the last); name the key's place in the error in place of the store's.
it.effect.prop(
  "R4 place and port: Secrets.layer fails RouteRefused place, naming the store's place, for a signing key whose store sits looser than the key accepts, RouteRefused port signs for a key routed to a store that only holds, and RouteRefused port holds for a secret routed to a store that only signs, always the first problem in declared order, and builds when every key's store is no looser than it accepts",
  { drawn: keyStartDrawn },
  ({ drawn }) =>
    Effect.gen(function* () {
      const all = keyStarts(drawn);

      expect(
        all.map((each) => each.id),
        "the generator reaches every class, the right start and the mixed one",
      ).toEqual(["k", "z", "holds", "right", "first"]);

      for (const start of all) {
        const { exit } = yield* watched(
          Effect.scoped(
            Layer.build(signEnvironment(start.stores, start.declared, start.routes, signDeps())),
          ),
        );

        if (start.expected === undefined) {
          expect(
            Exit.isSuccess(exit),
            `${start.id}: every route is right, so the layer builds`,
          ).toBe(true);
        } else {
          const failure = firstFailure(exit);

          expect(Option.isSome(failure), `${start.id}: the start fails with an error`).toBe(true);
          expect(Option.map(failure, keySummary), `${start.id}: the first problem`).toEqual(
            Option.some(start.expected),
          );
        }
      }

      const mixed = all.find((each) => each.id === "first");

      expect(
        mixed?.declared.length,
        "the mixed start lists the three bad classes and a good key on each side",
      ).toBe(5);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

/** A store in `place` with the `signs` of a spy and a `generates` that makes nothing: a store with both ports a generated key needs. */
const generating = (id: string, place: Store.Place) => {
  const { signs } = spySigning(id, place).store;
  const absent = Effect.succeed(new Store.Missing({ reason: "absent" }));

  return Store.make({
    id,
    item: Schema.NonEmptyString,
    place,
    ...(signs === undefined ? {} : { signs }),
    generates: {
      generate: (_item: string) => Effect.succeed(new Store.Taken()),
      rotate: (_item: string) => absent,
    },
  });
};

/** A store that only holds, in the place `memory`. */
const holding = (id: string) =>
  Store.make({
    id,
    item: Schema.NonEmptyString,
    place: "memory",
    holds: { read: (_item: string) => Effect.succeed(new Store.Missing({ reason: "absent" })) },
  });

const generatedStarts = Arbitrary.all({
  texture: nameTexture,
  algorithm: pick(Signature.all),
  weights: Arbitrary.array(between(0, 1000), { minLength: 3, maxLength: 3 }),
});

// R7. Plant: skip the `generates` check (s2 builds); ask `generates` of a given key too (the right start is refused); check `generates` before `signs` (s3
// gives port generates); check the place before the ports (s3 gives place). The Cloudflare store, which has neither port, is C8's, in
// `CloudflareStore.test.ts`: this file may not import it.
it.effect.prop(
  "R7 start, generated: a generated key routed to a store with signs and no generates is RouteRefused port generates, to a store with neither port signs, and to a store with both that sits looser than it accepts, place; a generated key to memory and a given key to a store with signs only build; always the first problem in declared order",
  { drawn: generatedStarts },
  ({ drawn }) =>
    Effect.gen(function* () {
      const word = drawn.texture.word;
      const name = (index: number) => `${drawn.texture.segments.join("/")}/g${index}`;
      const signsOnly = spySigning(`${word}-signs`, "store").store;
      const holdsOnly = holding(`${word}-holds`);
      const looser = generating(`${word}-loose`, "memory");
      const stores: ReadonlyArray<Store.Any> = [signsOnly, holdsOnly, looser, MemoryStore.store];

      const bad = {
        s2: {
          key: declareGenerated(name(2), drawn.algorithm),
          route: { name: name(2), store: signsOnly.id, item: "x" },
          expected: {
            tag: "RouteRefused",
            secret: name(2),
            store: signsOnly.id,
            reason: "port",
            port: "generates",
          },
        },
        s3: {
          // It accepts no looser than runtime, and the store sits in memory: the port is the first problem, not the place.
          key: declareGenerated(name(3), drawn.algorithm, "runtime"),
          route: { name: name(3), store: holdsOnly.id, item: "x" },
          expected: {
            tag: "RouteRefused",
            secret: name(3),
            store: holdsOnly.id,
            reason: "port",
            port: "signs",
          },
        },
        s5: {
          key: declareGenerated(name(5), drawn.algorithm, "runtime"),
          route: { name: name(5), store: looser.id, item: "x" },
          expected: {
            tag: "RouteRefused",
            secret: name(5),
            store: looser.id,
            reason: "place",
            place: "memory",
          },
        },
      } as const;

      const good = [
        {
          key: declareGenerated(name(0), drawn.algorithm),
          route: { name: name(0), store: "memory", item: "made" },
        },
        {
          key: declareKeyIn(name(1), "store"),
          route: { name: name(1), store: signsOnly.id, item: "given" },
        },
      ];

      const start = (chosen: ReadonlyArray<keyof typeof bad>) =>
        watched(
          Effect.scoped(
            Layer.build(
              generateEnvironment(
                stores,
                [good[0]?.key, ...chosen.map((each) => bad[each].key), good[1]?.key].filter(
                  (each) => each !== undefined,
                ),
                [...good.map((each) => each.route), ...chosen.map((each) => bad[each].route)],
                memoryWorld().deps,
              ),
            ),
          ),
        );

      const right = yield* start([]);

      expect(
        Exit.isSuccess(right.exit),
        "a generated key to memory and a given key to a store that only signs build",
      ).toBe(true);

      for (const id of ["s2", "s3", "s5"] as const) {
        const { exit } = yield* start([id]);

        expect(Option.map(firstFailure(exit), keySummary), `${id}: its problem`).toEqual(
          Option.some(bad[id].expected),
        );
      }

      const order = (["s2", "s3", "s5"] as const)
        .map((each, index) => ({ each, weight: drawn.weights[index] ?? 0, index }))
        .sort((left, right) =>
          left.weight === right.weight ? left.index - right.index : left.weight - right.weight,
        )
        .map((each) => each.each);

      const mixed = yield* start(order);

      expect(
        Option.map(firstFailure(mixed.exit), keySummary),
        "the first problem in declared order",
      ).toEqual(Option.some(bad[order[0] ?? "s2"].expected));
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);
