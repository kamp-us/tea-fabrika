// The laws of the values (V1 to V6): a repository path, the two numbers, a host account, a change request and its classes, a filter, and the one name
// no field may have. They run in memory on every pull request. Every class a generator must reach is applied to each run's drawn value, and the law
// names the classes it needs, so a class dropped from a generator fails here loudly.
import { expect, it } from "@effect/vitest";
import { Equal, Hash, HashMap, Option, Predicate, Result, Schema } from "effect";
import * as ChangeRequest from "./ChangeRequest.ts";
import {
  accountId,
  between,
  filtersFor,
  changeId,
  passes,
  path,
  PATH_ACCEPT_CLASSES,
  PATH_REFUSE_CLASSES,
  pathAccepted,
  pathRefused,
  plain,
  REACHED,
  reached,
  scene,
  SEED,
  wordPart,
  worldFrom,
} from "./CodeHost.test-support.ts";
import * as HostAccount from "./HostAccount.ts";
import * as Codehost from "./index.ts";
import * as RepositoryPath from "./RepositoryPath.ts";

const RUNS = { arbitrary: { runs: 200, seed: SEED } };

const decodesPath = Schema.decodeUnknownResult(RepositoryPath.RepositoryPath);

// V1. Plant: allow an empty part, so `a//b` is accepted; trim the text before checking, so a space at an end is accepted; lower-case the text, so the
// mixed-case class is not read back as written.
it.prop(
  "V1 repository paths: RepositoryPath accepts each accepted class and refuses each refused class, and never trims or folds case",
  { part: wordPart },
  ({ part }) => {
    expect(
      pathAccepted(part).map(([label]) => label),
      "the generator reaches every accepted class",
    ).toEqual(PATH_ACCEPT_CLASSES);
    expect(
      pathRefused(part).map(([label]) => label),
      "and every refused class",
    ).toEqual(PATH_REFUSE_CLASSES);

    for (const [label, text] of pathAccepted(part)) {
      const result = decodesPath(text);

      expect(Result.isSuccess(result), `${label} is accepted: ${JSON.stringify(text)}`).toBe(true);
      expect(Result.getOrUndefined(result), `${label}: kept as written, letter case and all`).toBe(text);
    }

    for (const [label, text] of pathRefused(part)) {
      expect(Result.isFailure(decodesPath(text)), `${label} is refused: ${JSON.stringify(text)}`).toBe(true);
    }
  },
  RUNS,
);

const numbers = { value: between(1, 2_147_483_647) };

// V2. Plant: drop `isGreaterThan(0)` from the numbers, so 0 and a negative one are accepted; compare the number only in a change request id, so two
// ids of two repositories are one (f).
it.prop(
  "V2 ids: ChangeNumber and AccountId take whole numbers above 0 and refuse 0, negatives and fractions, and two ChangeRequestIds with the same fields are equal and one HashMap key, and differ when either field does",
  { drawn: scene, ...numbers },
  ({ drawn, value }) => {
    const world = worldFrom(drawn);
    expect(reached(world), "the generator reaches every class").toBe(REACHED);

    for (const [place, schema] of [
      ["ChangeNumber", ChangeRequest.ChangeNumber],
      ["AccountId", HostAccount.AccountId],
    ] as const) {
      const decode = Schema.decodeUnknownResult(schema);

      expect(Result.isSuccess(decode(value)), `${place} takes ${value}`).toBe(true);

      for (const bad of [0, -value, value + 0.5, String(value), Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(Result.isFailure(decode(bad)), `${place} refuses ${String(bad)}`).toBe(true);
      }
    }

    const one = changeId(world.repository, value);
    const same = changeId(path(world.repository), value);
    const elsewhere = changeId(world.other, value);
    const another = changeId(world.repository, value === 1 ? 2 : value - 1);

    expect(Equal.equals(one, same), "the same fields are equal").toBe(true);
    expect(Hash.hash(one), "with one hash").toBe(Hash.hash(same));
    expect(Equal.equals(one, elsewhere), "another repository is another id").toBe(false);
    expect(Equal.equals(one, another), "another number is another id").toBe(false);

    const keyed = HashMap.make([one, "held"]);

    expect(Option.getOrUndefined(HashMap.get(keyed, same)), "an equal id finds the key").toBe("held");
    expect(Option.isNone(HashMap.get(keyed, elsewhere)), "another repository does not").toBe(true);
    expect(Option.isNone(HashMap.get(keyed, another)), "another number does not").toBe(true);
  },
  RUNS,
);

const hostAccount = (id: HostAccount.HostAccount["id"], name: string) =>
  new HostAccount.HostAccount({ id: accountId(id), name });

// V3. Plant: delete the `Equal.symbol` method, so two accounts of one id are two (l); hash by name, so equal accounts have two hashes (l); compare by
// name, so two of one name and two ids are one (l).
it.prop(
  "V3 host accounts: two accounts with one id are equal with one hash, whatever their names, and two with different ids are not, even with one name",
  { drawn: scene },
  ({ drawn }) => {
    const world = worldFrom(drawn);
    expect(reached(world), "the generator reaches every class").toBe(REACHED);

    const [a, b] = world.accounts.sameId;
    const [c, d] = world.accounts.sameName;

    expect(a.name, "two names").not.toBe(b.name);
    expect(Equal.equals(a, b), "one id is one account").toBe(true);
    expect(Hash.hash(a), "with one hash").toBe(Hash.hash(b));
    expect(Equal.equals(b, a), "both ways").toBe(true);
    expect(c.name, "one name").toBe(d.name);
    expect(Equal.equals(c, d), "two ids are two accounts, though the name is one").toBe(false);
    expect(Equal.equals(a, hostAccount(a.id, a.name)), "and an account is equal to its own copy").toBe(true);
    expect(HashMap.has(HashMap.make([a, 1]), b), "an equal account is the same key").toBe(true);
    expect(HashMap.has(HashMap.make([c, 1]), d), "and another id is another key").toBe(false);
  },
  RUNS,
);

// V4. Plant: tag `Closed` as `Merged` (d); give `ref` the bare name (s); fill the source's repository from the id's (e); drop `mergedAs` from the encoding (c).
it.prop(
  "V4 change requests: every class decodes what it encodes and keeps its tag, source.ref is refs/heads/ then the name, and a fork's source keeps its own repository",
  { drawn: scene },
  ({ drawn }) => {
    const world = worldFrom(drawn);
    expect(reached(world), "the generator reaches every class").toBe(REACHED);

    const tags = new Set<string>();

    for (const held of world.held) {
      const encoded = Schema.encodeSync(ChangeRequest.ChangeRequest)(held);
      const decoded = Schema.decodeUnknownSync(ChangeRequest.ChangeRequest)(encoded);

      tags.add(held._tag);
      expect(decoded._tag, "its tag is kept").toBe(held._tag);
      expect(plain(decoded), "its fields are kept, whole").toEqual(plain(held));
      expect(Equal.equals(decoded, held), "and it is equal to the original").toBe(true);
      expect(held.source.ref, "the full ref of the source branch").toBe(`refs/heads/${held.source.name}`);
      expect(decoded.source.repository, "the source's own repository is kept").toBe(held.source.repository);

      if (Predicate.isTagged(held, "Merged") && Predicate.isTagged(decoded, "Merged")) {
        expect(Object.keys(encoded), "the commit it was merged as is in the encoding").toContain("mergedAs");
        expect(decoded.mergedAs, "the commit it was merged as is kept").toBe(held.mergedAs);
        expect(decoded.mergedAs, "and it is the one the host gave").toBe(`b${drawn.hexes[1]}`);
        expect(decoded.mergedAs, "and it is not the newest commit").not.toBe(decoded.newest);
      } else {
        expect(Object.keys(encoded), `a ${held._tag} has no mergedAs`).not.toContain("mergedAs");
      }
    }

    expect([...tags].toSorted(), "every class was held").toEqual(["Closed", "Draft", "Merged", "Open"]);

    const fork = world.held.find((each) => each.source.repository !== each.id.repository);

    expect(fork?.source.repository, "a fork's source is in another repository than its target").toBe(world.other);
    expect(fork?.id.repository, "whose id is in the repository").toBe(world.repository);
  },
  RUNS,
);

const masks = { mask: between(1, 15) };

// V5. Plant: ignore `states` in `matches`, so a state filter passes every class (p); compare the source branch's name only, so another repository's branch of
// the same name passes (q).
it.prop(
  "V5 filters: Filter.matches passes a change request exactly when its tag is listed or no list is given and its source equals the filter's or none is given",
  { drawn: scene, ...masks },
  ({ drawn, mask }) => {
    const world = worldFrom(drawn);
    expect(reached(world), "the generator reaches every class").toBe(REACHED);

    const tags = (["Draft", "Open", "Merged", "Closed"] as const).filter((_, index) => (mask & (1 << index)) !== 0);
    const [first, ...rest] = tags;

    const drawnStates = first === undefined ? [] : [new ChangeRequest.Filter({ states: [first, ...rest] })];
    const sources = [...new Set(world.held.map((each) => each.source))];

    const filters = [
      ...filtersFor(world).map(([, filter]) => filter),
      ...drawnStates,
      ...sources.flatMap((source) => [
        new ChangeRequest.Filter({ source }),
        ...drawnStates.map((each) =>
          each.states === undefined ? each : new ChangeRequest.Filter({ states: each.states, source }),
        ),
      ]),
    ];

    let passed = 0;
    let refused = 0;

    for (const filter of filters) {
      for (const held of world.held) {
        const matched = filter.matches(held);

        expect(
          matched,
          `${JSON.stringify(Schema.encodeSync(ChangeRequest.Filter)(filter))} on ${held._tag} ${held.id.number}`,
        ).toBe(passes(filter, held));

        if (matched) {
          passed += 1;
        } else {
          refused += 1;
        }
      }
    }

    expect(passed, "some pass").toBeGreaterThan(0);
    expect(refused, "and some do not").toBeGreaterThan(0);
  },
  RUNS,
);

const readJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/** Every key that is a property of an object type in a JSON Schema document, at any depth. */
const isList = Schema.is(Schema.Array(Schema.Json));

const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Json));

const propertyNames = (json: Schema.Json): ReadonlyArray<string> => {
  if (isList(json)) {
    return json.flatMap(propertyNames);
  }

  if (!isRecord(json)) {
    return [];
  }

  return Object.entries(json).flatMap(([key, value]) => [
    ...(key === "properties" && isRecord(value) ? Object.keys(value) : []),
    ...propertyNames(value),
  ]);
};

// V6. Plant: rename `author` to `by` in the fields every class has.
it("V6 scenario: no field of any exported schema of the core, at any depth, is named by", () => {
  // scenario: the core's exported schemas at head, walked field by field; no generated input says what a module exports.
  const schemas = Object.entries(Codehost).flatMap(([module, exported]) =>
    Object.entries(exported).flatMap(([name, value]) =>
      Schema.isSchema(value) ? [{ place: `${module}.${name}`, value }] : [],
    ),
  );

  expect(schemas.length, "the walk finds the schemas").toBeGreaterThan(10);

  const fields = schemas.flatMap(({ place, value }) =>
    propertyNames(readJson(JSON.stringify(Schema.toJsonSchemaDocument(value)))).map((field) => ({ place, field })),
  );

  const names = new Set(fields.map((each) => each.field));

  for (const field of ["author", "repository", "number", "mergedAs", "most"]) {
    expect(names.has(field), `the walk reaches ${field}`).toBe(true);
  }

  expect(
    fields.filter((each) => each.field === "by"),
    "no field is named by",
  ).toEqual([]);
});
