import { afterAll, expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import * as fc from "fast-check";
import { check, named, run, SCHEMA } from "./ci-config.mjs";
import { TODAY } from "./ci-config.test-support.ts";

// Today's CI, serving both versions. Covers ci-config.mjs, the check every workflow runs before it reads a key of the
// CI_CONFIG repository variable: it passes a value exactly when each key ci-config.json lists fits its type and each
// relation holds, ignores a key it does not list, and otherwise fails naming the first key that is missing or bad, or
// the relation the values break. The laws draw configs for the real schema, with extra keys of every type beside its
// own, so a type no key has today (a switch) is reached too.
//
// What ci-config.mjs exports, as these laws read it:
//   check(schema, text)   { ok: true } or { ok: false, reason }
//   run(env, schema)      the step: { code, line }, the line a GitHub error annotation when it fails
//   named(relation)       a relation as the error names it: `a + b < c`
//   SCHEMA                ci-config.json, parsed

type Schema = typeof SCHEMA;

type Key = Schema["keys"][string];

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

/** A key of each type the schema knows, to stand beside the real ones: count with and without a range, switch, text. */
const EXTRA_KEYS = fc.record({
  probe_count: fc.constant<Key>({ type: "count" }),
  probe_range: fc
    .tuple(fc.integer({ min: 1, max: 30 }), fc.integer({ min: 0, max: 30 }), fc.boolean())
    .map(([least, span, optional]): Key => ({ type: "count", minimum: least, maximum: least + span, optional })),
  probe_switch: fc.boolean().map((optional): Key => ({ type: "switch", optional })),
  probe_url: fc.boolean().map((optional): Key => ({ type: "text", format: "url", optional })),
  probe_slug: fc.boolean().map((optional): Key => ({ type: "text", format: "slug", optional })),
});

const SLUG = fc.stringMatching(/^[a-z0-9-]{1,20}$/);

const URL_TEXT = fc
  .tuple(
    SLUG.filter((part) => !part.startsWith("-") && !part.endsWith("-")),
    fc.stringMatching(/^[a-z0-9/]{0,12}$/),
  )
  .map(([host, path]) => `https://${host}.workers.dev/${path}`);

/** A value that fits `key`, inside its range. */
const fitting = (key: Key): fc.Arbitrary<unknown> => {
  switch (key.type) {
    case "switch":
      return fc.boolean();
    case "text":
      return key.format === "url" ? URL_TEXT : SLUG;
    case "count": {
      const least = Math.max(1, key.minimum ?? 1);

      return fc.integer({ min: least, max: key.maximum ?? least + 200 });
    }
  }
};

/** A value that does not fit `key`: of another type, a fraction, below its least or past its most, or text out of format. */
const misfit = (key: Key): fc.Arbitrary<unknown> => {
  switch (key.type) {
    case "switch":
      return fc.constantFrom("true", 1, 0, null, "false");
    case "text":
      return key.format === "url"
        ? fc.constantFrom(
            "http://cache.example.dev",
            "ftp://cache.example.dev",
            "cache.example.dev",
            "https://a:b@cache.example.dev",
            5,
            "",
          )
        : fc.constantFrom("Has-Caps", "under_score", "a/b", "", "with space", 7);
    case "count": {
      const least = Math.max(1, key.minimum ?? 1);

      return fc.oneof(
        fc.integer({ min: -5, max: least - 1 }),
        fc.integer({ min: least, max: least + 50 }).map((value) => value + 0.5),
        fc.integer({ min: least, max: least + 50 }).map(String),
        ...(key.maximum === undefined ? [] : [fc.integer({ min: key.maximum + 1, max: key.maximum + 50 })]),
      );
    }
  }
};

/** The keys a relation's bound sits on, which a config sets after the parts it adds up. */
const bounds = (schema: Schema) => new Set(schema.relations.map((relation) => relation.bound));

/**
 * A config that passes `schema`: each key a fitting value (an optional one present or not), then each relation's bound
 * at its parts' sum plus a gap, 1 or more when strict.
 */
const valid = (schema: Schema): fc.Arbitrary<Record<string, unknown>> => {
  const bound = bounds(schema);
  const free = Object.entries(schema.keys).filter(([name]) => !bound.has(name));

  return fc
    .tuple(
      fc.tuple(
        ...free.map(([, key]) => (key.optional === true ? fc.option(fitting(key), { nil: undefined }) : fitting(key))),
      ),
      fc.array(fc.integer({ min: 0, max: 20 }), {
        minLength: schema.relations.length,
        maxLength: schema.relations.length,
      }),
    )
    .map(([values, gaps]) => {
      const config: Record<string, unknown> = {};

      free.forEach(([name], index) => {
        if (values[index] !== undefined) {
          config[name] = values[index];
        }
      });

      schema.relations.forEach((relation, index) => {
        const sum = relation.parts.reduce((total, part) => total + Number(config[part]), 0);
        const type = schema.keys[relation.bound];
        const least = type?.type === "count" ? Math.max(1, type.minimum ?? 1) : 1;

        config[relation.bound] = Math.max(least, sum + (relation.strict ? 1 : 0) + (gaps[index] ?? 0));
      });

      return config;
    });
};

/** The real schema with the drawn extra keys after its own. */
const withExtras = (extras: Record<string, Key>): Schema => ({
  keys: { ...SCHEMA.keys, ...extras },
  relations: SCHEMA.relations,
});

type Fault =
  | { readonly _tag: "none" }
  | { readonly _tag: "unlisted"; readonly name: string; readonly value: unknown }
  | { readonly _tag: "missing"; readonly at: number }
  | { readonly _tag: "misfit"; readonly type: Key["type"]; readonly at: number };

const FAULT = fc.oneof(
  fc.constant<Fault>({ _tag: "none" }),
  fc
    .tuple(fc.stringMatching(/^[a-z][a-z0-9_]{0,15}$/), fc.jsonValue())
    .map(([name, value]): Fault => ({ _tag: "unlisted", name: `unlisted_${name}`, value })),
  fc.nat().map((at): Fault => ({ _tag: "missing", at })),
  // The type first, then a key of it, so each type is drawn as often, however few keys have it.
  fc
    .tuple(fc.constantFrom<Key["type"]>("count", "switch", "text"), fc.nat())
    .map(([type, at]): Fault => ({ _tag: "misfit", type, at })),
);

/** A drawn case: a schema, a config, the fault laid on it, and the key the check must name (none when it passes). */
interface Case {
  readonly schema: Schema;
  readonly config: Record<string, unknown>;
  readonly fault: Fault;
  readonly name: string | undefined;
}

const CASE: fc.Arbitrary<Case> = EXTRA_KEYS.chain((extras) => {
  const schema = withExtras(extras);

  return fc.tuple(valid(schema), FAULT).chain(([base, fault]): fc.Arbitrary<Case> => {
    const config: Record<string, unknown> = { ...base };
    const names = Object.keys(schema.keys);

    if (fault._tag === "unlisted") {
      config[fault.name] = fault.value;
    }

    if (fault._tag === "missing") {
      const required = names.filter((name) => schema.keys[name]?.optional !== true);
      const name = required[fault.at % required.length]!;
      delete config[name];

      return fc.constant({ schema, config, fault, name });
    }

    if (fault._tag === "misfit") {
      const typed = names.filter((name) => schema.keys[name]?.type === fault.type);
      const name = typed[fault.at % typed.length]!;

      return misfit(schema.keys[name]!).map((bad) => ({ schema, config: { ...config, [name]: bad }, fault, name }));
    }

    return fc.constant({ schema, config, fault, name: undefined });
  });
});

const C1_RUNS = runsFor({ fast: 200, full: 400 });

const c1 = { cases: 0, reached: new Set<string>() };

// Plants, each run once on ci-config.mjs and restored: `fits` always true (red: every misfit passes); the missing branch
// passing every key (red: missing passes); an optional key's skip dropped (red: an absent optional key fails); a pass
// over the config's own keys that refuses one the schema does not list (red: unlisted fails); the key's name left out
// of the reason (red: the named key is not in the line); the url check's protocol test dropped (red: misfit text).
it("C1: the check passes a config exactly when each listed key fits its type, ignores a key it does not list, and fails a missing or misfit key naming that key, in a GitHub error line", () => {
  fc.assert(
    fc.property(CASE, ({ schema, config, fault, name }) => {
      c1.cases++;
      c1.reached.add(fault._tag === "misfit" ? `misfit ${fault.type}` : fault._tag);

      const text = JSON.stringify(config);
      const checked = check(schema, text);
      const step = run({ CI_CONFIG: text }, schema);

      if (name === undefined) {
        expect(checked).toEqual({ ok: true });
        expect(step.code).toBe(0);

        return;
      }

      expect(checked.ok).toBe(false);
      expect(checked.ok ? "" : checked.reason).toContain(`"${name}"`);
      expect(step.code).toBe(1);
      expect(step.line).toMatch(/^::error title=CI_CONFIG::CI_CONFIG repository variable /);
      expect(step.line).toContain(`"${name}"`);
    }),
    { seed: 119120, numRuns: C1_RUNS },
  );
});

const C2_RUNS = runsFor({ fast: 200, full: 400 });

const c2 = { cases: 0, reached: new Set<string>() };

// Plants: one relation's check dropped (red: that relation broken, the check passes); `<` loosened to `<=` (red: a
// strict relation at a gap of 0); the sum of the parts read as its first part (red: a relation of two parts); the
// broken relation's name left out of the reason (red: the name).
it("C2: the check fails a config whose values break one relation, naming that relation, and passes it once its bound is back past the parts", () => {
  fc.assert(
    fc.property(
      valid(SCHEMA),
      fc.nat({ max: SCHEMA.relations.length - 1 }),
      fc.integer({ min: 0, max: 3 }),
      (base, at, short) => {
        c2.cases++;

        const relation = SCHEMA.relations[at]!;
        const sum = relation.parts.reduce((total, part) => total + Number(base[part]), 0);
        // The bound just at or under the line: equal to the sum breaks a strict relation, one under it any relation.
        const broken = Math.max(1, sum - (relation.strict ? 0 : 1) - short);
        const config = { ...base, [relation.bound]: broken };

        const first = SCHEMA.relations.find((other) => {
          const total = other.parts.reduce((all, part) => all + Number(config[part]), 0);
          const top = Number(config[other.bound]);

          return !(other.strict ? total < top : total <= top);
        });

        c2.reached.add(named(relation));

        // A bound that a part also reads may break another relation first; the reason names the first one broken.
        expect(first).toBeDefined();
        expect(check(SCHEMA, JSON.stringify(config))).toEqual({ ok: false, reason: `breaks ${named(first!)}` });
        expect(check(SCHEMA, JSON.stringify(base))).toEqual({ ok: true });
      },
    ),
    { seed: 119120, numRuns: C2_RUNS },
  );
});

const C3_RUNS = runsFor({ fast: 100, full: 200 });

const c3 = { cases: 0, reached: new Set<string>() };

// Plants: the object test dropped, so `null` and an array read as a config (red: null passes the shape and throws, an
// array passes no key and fails for the wrong reason, not the variable's); JSON's error let through (red: the check throws).
it("C3: the check fails a variable that is unset, empty, not JSON, or JSON that is not an object, saying so", () => {
  fc.assert(
    fc.property(
      fc.oneof(
        fc.constant(undefined).map((value) => ["unset", value] as const),
        fc.constant("").map((value) => ["empty", value] as const),
        fc
          .string()
          .filter((text) => {
            try {
              JSON.parse(text);

              return false;
            } catch {
              return true;
            }
          })
          .map((value) => ["text", value] as const),
        fc
          .oneof(fc.constant(null), fc.array(fc.jsonValue()), fc.integer(), fc.string(), fc.boolean())
          .map((value) => ["not an object", JSON.stringify(value)] as const),
      ),
      ([kind, value]) => {
        c3.cases++;
        c3.reached.add(kind);

        const checked = check(SCHEMA, value);

        expect(checked.ok).toBe(false);
        expect(checked.ok ? "" : checked.reason).toMatch(/^is unset or not a JSON object/);
        expect(run(value === undefined ? {} : { CI_CONFIG: value }).code).toBe(1);
      },
    ),
    { seed: 119120, numRuns: C3_RUNS },
  );
});

// The value the PR body asks the owner to set: every key at today's number, so no run changes behavior.
it("vector: today's CI_CONFIG, with the two turbo placeholders, passes the check and holds exactly the keys ci-config.json lists", () => {
  expect(check(SCHEMA, JSON.stringify(TODAY))).toEqual({ ok: true });
  expect(Object.keys(TODAY).toSorted()).toEqual(Object.keys(SCHEMA.keys).toSorted());
});

// PR 2362's nine keys, which the owner set on 2026-11-28, keep their names: a value set before this change still
// carries them, and the check names only the new keys it lacks.
it("vector: the value set before this change fails only for a key this change added, never one of PR 2362's nine", () => {
  const before = {
    most_integration: 5,
    most_tooling: 6,
    limit_integration: 17,
    limit_tooling: 30,
    max_parallel: 11,
    select_timeout_minutes: 10,
    select_set_timeout_minutes: 5,
    related_integration_timeout_minutes: 20,
    related_tooling_timeout_minutes: 33,
  };

  const checked = check(SCHEMA, JSON.stringify(before));

  expect(checked.ok).toBe(false);

  for (const key of Object.keys(before)) {
    expect(checked.ok ? "" : checked.reason).not.toContain(`"${key}"`);
  }

  expect(check(SCHEMA, JSON.stringify({ ...TODAY, ...before }))).toEqual({ ok: true });
});

afterAll(() => {
  // Each property drew its full count, or the box's cap; only a full count is long enough to reach every class.
  expect(c1.cases).toBe(capped(C1_RUNS));
  expect(c2.cases).toBe(capped(C2_RUNS));
  expect(c3.cases).toBe(capped(C3_RUNS));

  const unreached = (all: readonly string[], reached: ReadonlySet<string>) => all.filter((name) => !reached.has(name));

  expect(
    c1.cases === C1_RUNS
      ? unreached(["none", "unlisted", "missing", "misfit count", "misfit switch", "misfit text"], c1.reached)
      : [],
  ).toEqual([]);
  expect(c2.cases === C2_RUNS ? unreached(SCHEMA.relations.map(named), c2.reached) : []).toEqual([]);
  expect(c3.cases === C3_RUNS ? unreached(["unset", "empty", "text", "not an object"], c3.reached) : []).toEqual([]);
});
