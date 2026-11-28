// S1 and S2: the memory store gives back what it was handed, and refuses a seed no real store could hold. They run in memory on every pull request. A draw's
// model and seed are plain data (`Permissions.test-support.ts`); a seed past the types reaches the layer through a loose call, with no cast.
import { expect, it } from "@effect/vitest";
import { Array as Arr, Effect, Exit, type Layer } from "effect";
import type { RelationshipStore } from "./index.ts";
import * as PermissionsMemory from "./MemoryStore.ts";
import {
  badReferences,
  type CheckCase,
  checkCase,
  checkTextures,
  classFor,
  defectMessage,
  type Fact,
  type Loose,
  MESSAGES,
  ref,
  SEED,
  typeName,
} from "./Permissions.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** The memory store over a loosely typed seed, as a value past the types reaches it. */
const memory = (model: Loose, facts: ReadonlyArray<Fact>): Layer.Layer<RelationshipStore> =>
  Reflect.apply(PermissionsMemory.layer, undefined, [model, facts]);

const key = (fact: Fact): string => `${fact.subject}|${fact.relation}|${fact.object}`;

/**
 * What a layer says about each of the seed's facts and about its neighbors: the same relation held by another id, by the same id of another type, and
 * on another object. A neighbor is held exactly when the seed holds it as a fact too. Each answer is read from a permission that holds the one relation.
 */
const answers = (made: CheckCase, facts: ReadonlyArray<Fact>) =>
  Effect.gen(function* () {
    const kept = new Set(facts.map(key));
    const classes = new Map<string, ReturnType<typeof classFor>>();
    const wrong: Array<string> = [];
    let asked = 0;

    for (const fact of facts) {
      const type = typeName(fact.object);
      const name = made.mirror(type, fact.relation);

      const klass = classes.get(`${type}|${name}`) ?? classFor(made.model, type, name);
      classes.set(`${type}|${name}`, klass);

      const other = made.typeNames.find((each) => each !== typeName(fact.subject)) ?? typeName(fact.subject);

      const neighbors: ReadonlyArray<Fact> = [
        fact,
        { ...fact, subject: `${fact.subject}z` },
        { ...fact, subject: ref(other, fact.subject.slice(fact.subject.indexOf(":") + 1)) },
        { ...fact, object: `${fact.object}z` },
      ];

      for (const asking of neighbors) {
        const exit = yield* klass.check(asking.subject, asking.object).pipe(Effect.exit);

        asked += 1;

        if (Exit.isSuccess(exit) !== kept.has(key(asking))) {
          wrong.push(key(asking));
        }
      }
    }

    return { asked, wrong };
  });

/** A seed's ids, each one of them ending in `q`, so a second seed shares no reference with the first. */
const renamed = (facts: ReadonlyArray<Fact>): ReadonlyArray<Fact> =>
  facts.map((fact) => ({ subject: `${fact.subject}q`, relation: fact.relation, object: `${fact.object}q` }));

// S1. Plant: drop the seed's last fact: its own check is red; share one index across builds: the second build's facts answer on the first layer, red; index a
// fact by its object alone: the neighbors on another subject are red.
it.effect.prop(
  "S1 seed: the memory store holds exactly the facts it was handed, each once, and two layers built from one seed share nothing",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);
      const second = renamed(made.facts);

      const first = memory(made.model, made.facts);
      const next = memory(made.model, second);

      // The second layer is built between two reads of the first, so a build that shared anything with another would show in the second read.
      const onFirst = yield* answers(made, made.facts).pipe(Effect.provide(first));
      const onSecond = yield* answers(made, second).pipe(Effect.provide(next));
      const kept = new Set(made.facts.map(key));
      const klass = classFor(made.model, made.names.host, made.mirror(made.names.host, made.names.crew));

      const own = made.facts.filter(
        (fact) => fact.relation === made.names.crew && typeName(fact.object) === made.names.host,
      );

      expect(own.length, "every draw holds a fact of the crew relation").toBeGreaterThan(0);

      // The second seed's facts are no facts of the first layer.
      for (const fact of renamed(own)) {
        const exit = yield* klass.check(fact.subject, fact.object).pipe(Effect.provide(first), Effect.exit);

        expect(Exit.isSuccess(exit), `${key(fact)} belongs to the other layer`).toBe(kept.has(key(fact)));
      }

      expect(onFirst.wrong, "the first layer answers its own seed and nothing else").toEqual([]);
      expect(onSecond.wrong, "the second layer answers its own seed and nothing else").toEqual([]);
      expect(onFirst.asked, "the law asked something").toBeGreaterThan(0);
    }),
  check(300),
);

/** The classes of seed past the types, in order: the plan's (s) to (v). */
const SEED_IDS = [
  "s: a relation the object's type does not declare",
  "t: a subject of a type the relation does not list",
  "u: two holders of a one-relation",
  "v: a malformed reference in a fact",
] as const;

interface BadSeed {
  readonly id: (typeof SEED_IDS)[number];
  readonly label: string;
  /** The facts that make the seed bad, in the order they are seeded. */
  readonly bad: ReadonlyArray<Fact>;
  readonly message: string;
}

/** Every seed past the types a draw holds: valid facts, and these put among them. */
const badSeeds = (made: CheckCase): ReadonlyArray<BadSeed> => {
  const { subject, other, host, ghost, solo, pair, crew, leaf } = made.names;
  const [s, t, u, v] = SEED_IDS;
  const as = (id: string) => ref(subject, `_${id}`);
  const bs = (id: string) => ref(other, `_${id}`);
  const hs = (id: string) => ref(host, `_${id}`);

  const relation = (label: string, object: string, name: string): BadSeed => ({
    id: s,
    label,
    bad: [{ subject: as("x"), relation: name, object }],
    message: MESSAGES.noRelation(typeName(object), name),
  });

  const listed = (label: string, holder: string, name: string): BadSeed => ({
    id: t,
    label,
    bad: [{ subject: holder, relation: name, object: hs("bt") }],
    message: MESSAGES.noSubject(host, name, typeName(holder)),
  });

  const holders = (label: string, name: string, first: string, second: string): BadSeed => ({
    id: u,
    label,
    bad: [
      { subject: first, relation: name, object: hs("ou") },
      { subject: second, relation: name, object: hs("ou") },
    ],
    message: MESSAGES.twoHolders(hs("ou"), name, first, second),
  });

  const malformed = (label: string, text: string, slot: "subject" | "object"): BadSeed => ({
    id: v,
    label,
    bad: [
      {
        subject: slot === "subject" ? text : as("x"),
        relation: solo,
        object: slot === "object" ? text : hs("bv"),
      },
    ],
    message: MESSAGES.badReference(made.name, text),
  });

  return [
    relation("a relation no type declares", hs("bs"), ghost),
    relation("a permission of the type", hs("bs"), leaf),
    relation("a relation of another type", as("bs"), solo),
    listed("a declared type the relation does not list", bs("x"), solo),
    listed("the host as a subject", hs("x"), crew),
    holders("two subjects of one type", solo, as("u1"), as("u2")),
    holders("one id of two types", pair, as("u3"), bs("u3")),
    ...badReferences(made)
      .filter((each) => each.id[0] !== "j")
      .map((each) => malformed(`${each.id}, ${each.slot}`, each.text, each.slot)),
  ];
};

// S2. Plant: skip the declared-relation check: (s) is red; skip the subject-type check: (t) is red; skip the one-holder check: (u) is red, and compare holders by
// id alone, so one id of two types is no second holder: the second (u) line is red; skip the reference check of a fact: (v) is red.
it.effect.prop(
  "S2 bad seed: a seed no real store could hold fails the layer's build with its exact message",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);
      const seeds = badSeeds(made);

      expect(Arr.dedupe(seeds.map((each) => each.id)).toSorted(), "the generator reaches every class").toEqual(
        [...SEED_IDS].toSorted(),
      );

      // Each seed is the draw's valid facts with the bad ones put among them: the first at a drawn place, the rest after every valid fact.
      const place = draw.texture.pick % (made.facts.length + 1);

      for (const each of seeds) {
        const [first = undefined, ...rest] = each.bad;

        const facts =
          first === undefined
            ? made.facts
            : [...made.facts.slice(0, place), first, ...made.facts.slice(place), ...rest];

        const exit = yield* Effect.suspend(() => Effect.provide(Effect.void, memory(made.model, facts))).pipe(
          Effect.exit,
        );

        expect(defectMessage(exit), `${each.id}: ${each.label}`).toBe(each.message);
      }

      // The draw's own valid facts, alone, build.
      const built = yield* Effect.provide(Effect.void, memory(made.model, made.facts)).pipe(Effect.exit);

      expect(Exit.isSuccess(built), "the valid seed builds").toBe(true);
    }),
  check(200),
);
