import { runInNewContext } from "node:vm";
import { expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";
import { SEED } from "./CodeHost.test-support.ts";
import { RefRule } from "./index.ts";
import { rawPair, rawRule, ruleDraw } from "./RefRuleTest.ts";

const run = { arbitrary: { seed: SEED, runs: 100 } };
const decode = (raw: unknown) => Schema.decodeUnknownSync(RefRule.RefRule)(raw);
const encode = (rule: RefRule.RefRule) => Schema.encodeSync(RefRule.RefRule)(rule);

it.effect.prop(
  "RR1 decodes whole current and older rows and rejects each malformed field",
  ruleDraw,
  ({ word, count, opaque }) =>
    Effect.sync(() => {
      const [current, older] = rawPair(word, count, opaque);
      const empty = { matches: { include: [], exclude: [] }, mayPush: [], requiredChecks: [] };
      const raw = [
        current,
        older,
        { ...older, _tag: "Current" },
        { ...current, _tag: "Older" },
        { ...current, ...empty },
        { ...older, ...empty },
      ] as const;
      const readOnly = raw.map((row) => row._tag === "Older");
      const decoded = Schema.decodeUnknownSync(RefRule.RefRuleList)({
        rules: raw.map((row, i) => ({ ...row, readOnly: !readOnly[i] })),
      });
      expect(decoded.rules.map((row) => row.readOnly)).toEqual(readOnly);
      expect(decoded.rules.map(encode)).toEqual(raw);
      expect(decoded.rules.map((row) => row.mayPush.map(({ id, name }) => ({ id, name })))).toEqual(
        raw.map((row) => row.mayPush),
      );

      const wrong = {
        _tag: false,
        name: 0,
        matches: [],
        mayPush: [current.mayPush[0]?.name],
        forcePush: "false",
        requiredChecks: [count],
        approvals: "0",
        unrecognizedLimits: {},
      } satisfies Record<keyof typeof current, unknown>;
      const malformed = [
        ["unknown kind", { ...current, _tag: `Future-${word}` }],
        ["empty name", { ...current, name: "" }],
        ["bad account id", { ...current, mayPush: [{ id: 0, name: word }] }],
        ["negative approvals", { ...current, approvals: -count }],
        ["fractional approvals", { ...current, approvals: count + 0.5 }],
        ...(["include", "exclude"] as const).flatMap(
          (key) =>
            [
              [`wrong ${key}`, { ...current, matches: { ...current.matches, [key]: count } }],
              [
                `missing ${key}`,
                { ...current, matches: Object.fromEntries(Object.entries(current.matches).filter(([k]) => k !== key)) },
              ],
              [`empty ${key} text`, { ...current, matches: { ...current.matches, [key]: [""] } }],
            ] as const,
        ),
        ...Object.entries(wrong).flatMap(
          ([key, replacement]) =>
            [
              [`missing ${key}`, Object.fromEntries(Object.entries(current).filter(([k]) => k !== key))],
              [`wrong ${key}`, { ...current, [key]: replacement }],
            ] as const,
        ),
      ] as const;
      for (const [label, row] of malformed) {
        expect(Schema.decodeUnknownOption(RefRule.RefRule)(row), label).toEqual(Option.none());
        expect(Schema.decodeUnknownOption(RefRule.RefRuleList)({ rules: [older, row] }), label).toEqual(Option.none());
      }
    }),
  run,
);

it.effect.prop(
  "RR2 encoding and decoding keep every JSON value and reject a non-JSON leaf",
  ruleDraw,
  ({ word, count, opaque }) =>
    Effect.sync(() => {
      const raw = rawRule(word, count, opaque);
      const rule = decode(raw);
      expect(rule.unrecognizedLimits).toEqual(raw.unrecognizedLimits);
      expect(encode(rule)).toEqual(raw);
      const json = Schema.fromJsonString(RefRule.RefRule);
      expect(Schema.decodeSync(Schema.fromJsonString(Schema.Json))(Schema.encodeSync(json)(rule))).toEqual(raw);
      expect(Schema.decodeSync(json)(JSON.stringify(raw)).unrecognizedLimits).toEqual(raw.unrecognizedLimits);
      for (const leaf of [undefined, Symbol(word), BigInt(count), Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(
          Schema.decodeUnknownOption(RefRule.RefRule)({
            ...raw,
            unrecognizedLimits: [...raw.unrecognizedLimits, { nested: [null, { leaf }] }],
          }),
        ).toEqual(Option.none());
      }
    }),
  run,
);

it.effect.prop(
  "RR3 reports just the changed fields in order, symmetrically and without mutation",
  ruleDraw,
  ({ word, count, opaque }) =>
    Effect.sync(() => {
      const [raw, older] = rawPair(word, count, opaque);
      const original = structuredClone(raw);
      const row = decode(raw);
      const { include, exclude } = raw.matches;
      const [limit, absent, entry, repeated] = raw.unrecognizedLimits;
      const changes = [
        ["name", { name: `${raw.name}new` }],
        ["matches", { matches: older.matches }],
        ["mayPush", { mayPush: raw.mayPush.map((account) => ({ ...account, id: account.id + 1 })) }],
        ["forcePush", { forcePush: true }],
        ["requiredChecks", { requiredChecks: [`other-${word}`] }],
        ["approvals", { approvals: count }],
        [
          "unrecognizedLimits",
          { unrecognizedLimits: [{ ...limit, detail: { ...limit.detail, deep: [[word]] } }, absent, entry, repeated] },
        ],
        ["readOnly", { _tag: "Older" }],
      ] as const;
      const cases = [
        ...changes.map(([field, patch]) => [patch, [field]] as const),
        [Object.assign({}, ...changes.map(([, patch]) => patch)), changes.map(([field]) => field)],
        [{}, []],
        [{ name: raw.name.toLowerCase() }, ["name"]],
        [{ name: raw.name.trim() }, ["name"]],
        [{ matches: { include: include.map((text) => text.toLowerCase()), exclude } }, ["matches"]],
        [{ matches: { include, exclude: exclude.map((text) => `${text} `) } }, ["matches"]],
        [{ matches: { include: [], exclude: [...exclude, ...include] } }, ["matches"]],
        [{ matches: { include: exclude, exclude: include } }, ["matches"]],
        [{ mayPush: raw.mayPush.map((account) => ({ ...account, name: `${account.name}-renamed` })) }, []],
        [{ requiredChecks: raw.requiredChecks.map((name) => name.toLowerCase()) }, ["requiredChecks"]],
        [{ requiredChecks: raw.requiredChecks.map((name) => name.trim()) }, ["requiredChecks"]],
        [{ unrecognizedLimits: [{ detail: limit.detail, kind: limit.kind }, absent, entry, repeated] }, []],
        [{ unrecognizedLimits: [limit, absent, entry] }, ["unrecognizedLimits"]],
        [{ unrecognizedLimits: [limit, entry, absent, repeated] }, ["unrecognizedLimits"]],
        [
          {
            unrecognizedLimits: [
              { ...limit, detail: { [`novel-«limit-${word}»`]: [null, false, 0, "changed", {}, [], opaque] } },
              absent,
              entry,
              repeated,
            ],
          },
          ["unrecognizedLimits"],
        ],
      ] as const;
      for (const [patch, expected] of cases) {
        const changed = structuredClone({ ...raw, ...patch });
        const expectedOther = structuredClone(changed);
        const other = decode(changed);
        expect(row.differences(other)).toEqual(expected);
        expect(other.differences(row)).toEqual(expected);
        expect(encode(row)).toEqual(original);
        expect(encode(other)).toEqual(expectedOther);
      }
      const reordered = (members: ReadonlyArray<string>) => [...members.toReversed(), ...members];
      const reorderedOlder = decode({
        ...older,
        matches: { include: reordered(older.matches.include), exclude: reordered(older.matches.exclude) },
        mayPush: [...older.mayPush.toReversed(), ...older.mayPush],
        requiredChecks: reordered(older.requiredChecks),
      });
      expect(decode(older).differences(reorderedOlder)).toEqual([]);
      expect(reorderedOlder.differences(decode(older))).toEqual([]);
    }),
  run,
);

it.effect.prop(
  "RR3 compares opaque JSON from another realm by its own keys and values",
  ruleDraw,
  ({ word, count, opaque }) =>
    Effect.sync(() => {
      const raw = rawRule(word, count, opaque);
      const limit = { first: opaque, second: [word, count] };
      const local = decode({ ...raw, unrecognizedLimits: [limit] });
      const foreign = (payload: Schema.Json) => {
        const body: unknown = runInNewContext("JSON.parse(json)", { json: JSON.stringify([payload]) });
        return decode({ ...raw, unrecognizedLimits: body });
      };
      const same = foreign(limit);
      expect(JSON.stringify(encode(same))).toBe(JSON.stringify(encode(local)));
      expect(Object.getPrototypeOf(same.unrecognizedLimits[0])).not.toBe(Object.prototype);
      const cases = [
        [same, []],
        [foreign({ second: [word, count], first: opaque }), []],
        [foreign({ first: opaque, second: [count, word] }), ["unrecognizedLimits"]],
        [foreign({ first: opaque, another: [word, count] }), ["unrecognizedLimits"]],
      ] as const;
      for (const [other, expected] of cases) {
        expect(local.differences(other)).toEqual(expected);
        expect(other.differences(local)).toEqual(expected);
      }
    }),
  run,
);

it("RR3 pinned: ten thousand nested arrays compare without exhausting the call stack", () => {
  const ruleAtDepth = (leaf: Schema.Json) => {
    let nested = leaf;
    for (let depth = 0; depth < 10_000; depth++) nested = [nested];
    return decode({ ...rawRule("deep", 1, null), unrecognizedLimits: [nested] });
  };
  const local = ruleAtDepth("leaf");
  const copy = ruleAtDepth("leaf");
  const changed = ruleAtDepth("changed");
  expect(local.differences(copy)).toEqual([]);
  expect(copy.differences(local)).toEqual([]);
  expect(local.differences(changed)).toEqual(["unrecognizedLimits"]);
  expect(changed.differences(local)).toEqual(["unrecognizedLimits"]);
});

it("RR3 pinned: shared opaque subtrees are compared as pairs without treating sharing as data", () => {
  let visits = 0;
  const shared = () => {
    let value: Schema.Json = {
      get leaf() {
        visits++;
        return "kept";
      },
    };
    for (let depth = 0; depth < 8; depth++) value = [value, value];
    return value;
  };
  const rule = (value: Schema.Json) => decode({ ...rawRule("shared", 1, null), unrecognizedLimits: [value] });
  const left = rule(shared());
  const right = rule(shared());
  visits = 0;
  expect(left.differences(right)).toEqual([]);
  expect(visits).toBeLessThanOrEqual(2);

  const leaf = { value: "kept" };
  const repeated = rule([leaf, leaf]);
  const copied = rule([{ value: "kept" }, { value: "kept" }]);
  expect(repeated.differences(copied)).toEqual([]);
  expect(copied.differences(repeated)).toEqual([]);
  for (const values of [
    ["changed", "kept"],
    ["kept", "changed"],
  ]) {
    const changed = rule(values.map((value) => ({ value })));
    expect(repeated.differences(changed)).toEqual(["unrecognizedLimits"]);
    expect(changed.differences(repeated)).toEqual(["unrecognizedLimits"]);
  }
});
