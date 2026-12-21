// Draw a model, its facts and checks as plain data. Each draw has a probe of every class.
import { Arbitrary, Array as Arr } from "effect";

import { at, between, word } from "./Generators.test-support.ts";
import {
  type Declaration,
  declareAll,
  type Loose,
  modelFrom,
  spare,
  start,
  type Texture,
  textures,
} from "./Model.test-support.ts";
import { ref } from "./Reference.test-support.ts";
import type { Fact } from "./Store.test-support.ts";

/** One check asked of a draw, as plain text, and what the draw says it gives when it was built to know. */
interface Probe {
  readonly id: string;
  readonly subject: string;
  readonly permission: string;
  readonly object: string;
  readonly objectType: string;
  /** What the check gives, when the draw builds the probe so that the answer is known by its construction. */
  readonly expect: boolean | undefined;
}

/** The classes of probe every draw holds one of at least, in order: the plan's (a) to (f) for checks. */
export const CHECK_IDS: ReadonlyArray<string> = [
  "a: a permission reached only through another",
  "b: a loop of permissions with a relation that holds",
  "b: a loop of permissions with none",
  "c: the relation held on another object of the type",
  "d: the same id of another type",
  "e: a relation the union does not name",
  "f: the same fact seeded twice",
];

interface FactDraw {
  readonly type: number;
  readonly relation: number;
  readonly holder: number;
  readonly subject: number;
  readonly object: number;
}

interface ProbeDraw {
  readonly type: number;
  readonly permission: number;
  readonly subjectType: number;
  readonly subject: number;
  readonly object: number;
}

const factDraw: Arbitrary.Arbitrary<FactDraw> = Arbitrary.all({
  type: between(0, 50),
  relation: between(0, 50),
  holder: between(0, 50),
  subject: between(0, 50),
  object: between(0, 50),
});

const probeDraw: Arbitrary.Arbitrary<ProbeDraw> = Arbitrary.all({
  type: between(0, 50),
  permission: between(0, 50),
  subjectType: between(0, 50),
  subject: between(0, 50),
  object: between(0, 50),
});

/** One drawn value, from which a model, a seed for it and the checks asked of it are made. */
interface CheckTexture {
  readonly texture: Texture;
  /** The ids the random relationships and checks draw from, few so that they meet. */
  readonly ids: ReadonlyArray<string>;
  readonly facts: ReadonlyArray<FactDraw>;
  readonly probes: ReadonlyArray<ProbeDraw>;
}

export const checkTextures: Arbitrary.Arbitrary<CheckTexture> = Arbitrary.all({
  texture: textures,
  ids: Arbitrary.array(word, { minLength: 2, maxLength: 4 }),
  facts: Arbitrary.array(factDraw, { maxLength: 24 }),
  probes: Arbitrary.array(probeDraw, { minLength: 4, maxLength: 10 }),
});

/** What a draw makes. */
export interface CheckCase {
  readonly name: string;
  readonly model: Loose;
  readonly types: ReadonlyArray<Declaration>;
  readonly facts: ReadonlyArray<Fact>;
  readonly probes: ReadonlyArray<Probe>;
  /** The names the draw's own types, relations and permissions take, so a law can aim at them. */
  readonly names: {
    readonly subject: string;
    readonly other: string;
    readonly host: string;
    readonly ghost: string;
    readonly solo: string;
    readonly pair: string;
    readonly crew: string;
    readonly aside: string;
    readonly leaf: string;
  };
  /** The permission that holds exactly one relation, by the type and the relation's name. */
  readonly mirror: (type: string, relation: string) => string;
  /** Every declared type's name. */
  readonly typeNames: ReadonlyArray<string>;
  /**
   * A second model of the same types and permissions in which every relation lists only its first subject type. A store seeded under the draw's own
   * model keeps facts this one does not let a relation have.
   */
  readonly narrowed: { readonly model: Loose; readonly types: ReadonlyArray<Declaration> };
}

/** The types with a permission added for each relation, named for it and holding it alone, so a check can ask whether one relation is held. */
const withMirrors = (types: ReadonlyArray<Declaration>) => {
  const names = new Map<string, string>();

  const mirrored = types.map((type) => {
    const taken = new Set([
      type.name,
      ...type.relations.map((r) => r.name),
      ...type.permissions.map((p) => p.name),
    ]);

    return {
      ...type,
      permissions: [
        ...type.permissions,
        ...type.relations.map((relation) => {
          let name = `see_${relation.name}`;

          while (taken.has(name)) {
            name = `${name}_`;
          }

          taken.add(name);
          names.set(`${type.name}|${relation.name}`, name);

          return { name, names: [relation.name] };
        }),
      ],
    };
  });

  return {
    types: mirrored,
    mirror: (type: string, relation: string): string => names.get(`${type}|${relation}`) ?? "",
  };
};

/** The model, the seed and the checks of a draw. */
export const checkCase = (draw: CheckTexture): CheckCase => {
  const spec = modelFrom(draw.texture);
  const [subject, other, host, ghost] = [
    spare(spec, 0),
    spare(spec, 1),
    spare(spec, 2),
    spare(spec, 12),
  ];
  const [solo, crew, aside, pair] = [
    spare(spec, 3),
    spare(spec, 4),
    spare(spec, 5),
    spare(spec, 6),
  ];

  const [leaf, chain, ping, pong, spin] = [
    spare(spec, 7),
    spare(spec, 8),
    spare(spec, 9),
    spare(spec, 10),
    spare(spec, 11),
  ];

  const typeA: Declaration = { name: subject, relations: [], permissions: [] };
  const typeB: Declaration = { name: other, relations: [], permissions: [] };

  const typeH: Declaration = {
    name: host,
    relations: [
      { name: solo, holds: "one", subjects: [subject], change: undefined },
      { name: pair, holds: "one", subjects: [subject, other], change: undefined },
      { name: crew, holds: "many", subjects: [subject, other], change: undefined },
      { name: aside, holds: "many", subjects: [subject, other], change: undefined },
    ],
    permissions: [
      { name: leaf, names: [solo, crew] },
      { name: chain, names: [leaf] },
      { name: ping, names: [pong] },
      { name: pong, names: [ping, solo] },
      { name: spin, names: [spin] },
    ],
  };

  const { types, mirror } = withMirrors([...spec.types, typeA, typeB, typeH]);

  const narrowed = types.map((each) => ({
    ...each,
    relations: each.relations.map((relation) => ({
      ...relation,
      subjects: relation.subjects.slice(0, 1),
    })),
  }));

  // The ids the draw's own facts use hold a `_`, which no drawn id does, so they never meet a random relationship.
  const [A, B, H] = [
    (id: string) => ref(subject, `_${id}`),
    (id: string) => ref(other, `_${id}`),
    (id: string) => ref(host, `_${id}`),
  ];

  const own: ReadonlyArray<Fact> = [
    { subject: A("s1"), relation: solo, object: H("o1") },
    { subject: A("s2"), relation: solo, object: H("o2") },
    { subject: A("s4"), relation: crew, object: H("o3") },
    { subject: A("s5"), relation: crew, object: H("o6") },
    { subject: B("s6"), relation: crew, object: H("o7") },
    { subject: A("s7"), relation: aside, object: H("o8") },
    { subject: A("s8"), relation: solo, object: H("o9") },
    { subject: A("s8"), relation: solo, object: H("o9") },
    { subject: A("s8"), relation: crew, object: H("o9") },
    { subject: A("s8"), relation: crew, object: H("o9") },
  ];

  const tail: Fact = { subject: B("tail"), relation: crew, object: H("tail") };

  const probe = (
    id: string,
    subjectText: string,
    permission: string,
    object: string,
    expectation: boolean,
  ): Probe => ({
    id,
    subject: subjectText,
    permission,
    object,
    objectType: host,
    expect: expectation,
  });

  const [a = "", looped = "", unlooped = "", c = "", d = "", e = "", f = ""] = CHECK_IDS;

  const fixed: ReadonlyArray<Probe> = [
    probe(a, A("s1"), chain, H("o1"), true),
    probe(a, A("s1"), leaf, H("o1"), true),
    probe(looped, A("s2"), ping, H("o2"), true),
    probe(looped, A("s2"), pong, H("o2"), true),
    probe(unlooped, A("s3"), ping, H("o2"), false),
    probe(unlooped, A("s2"), spin, H("o2"), false),
    probe(unlooped, A("s3"), pong, H("o1"), false),
    probe(c, A("s4"), leaf, H("o3"), true),
    probe(c, A("s4"), leaf, H("o2"), false),
    probe(d, A("s5"), leaf, H("o6"), true),
    probe(d, B("s5"), leaf, H("o6"), false),
    probe(d, B("s6"), leaf, H("o7"), true),
    probe(d, A("s6"), leaf, H("o7"), false),
    probe(e, A("s7"), leaf, H("o8"), false),
    probe(e, A("s7"), mirror(host, aside), H("o8"), true),
    probe(f, A("s8"), leaf, H("o9"), true),
    probe(f, A("s8"), chain, H("o9"), true),
    probe(a, B("tail"), leaf, H("tail"), true),
  ];

  const pool = Arr.dedupe([...draw.ids, "i1", "i2", "i3"]);
  const related = spec.types.filter((each) => each.relations.length > 0);
  const permitted = spec.types.filter((each) => each.permissions.length > 0);
  const every = types.map((each) => each.name);

  // The random relationships: the type's own relation, a subject of a type the relation lists, and never a second holder of a one-relation.
  const holders = new Map<string, string>();
  const random: Array<Fact> = [];

  for (const each of related.length === 0 ? [] : draw.facts) {
    const type = at(related, each.type);
    const relation = at(type.relations, each.relation);
    const object = ref(type.name, at(pool, each.object));
    const holder = ref(at(relation.subjects, each.subject), at(pool, each.holder));
    const key = `${object}|${relation.name}`;

    if (relation.holds === "one" && holders.get(key) !== undefined && holders.get(key) !== holder) {
      continue;
    }

    holders.set(key, holder);
    random.push({ subject: holder, relation: relation.name, object });
  }

  const drawn: ReadonlyArray<Probe> = (permitted.length === 0 ? [] : draw.probes).map((each) => {
    const type = at(permitted, each.type);
    const permission = at(type.permissions, each.permission).name;

    return {
      id: "random",
      subject: ref(at(every, each.subjectType), at(pool, each.subject)),
      permission,
      object: ref(type.name, at(pool, each.object)),
      objectType: type.name,
      expect: undefined,
    };
  });

  return {
    name: spec.name,
    model: declareAll(start(spec.name), types),
    types,
    facts: [...random, ...own, tail],
    probes: [...fixed, ...drawn],
    names: { subject, other, host, ghost, solo, pair, crew, aside, leaf },
    mirror,
    typeNames: every,
    narrowed: { model: declareAll(start(spec.name), narrowed), types: narrowed },
  };
};
