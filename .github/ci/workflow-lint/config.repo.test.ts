import { readFileSync } from "node:fs";
import { it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Schema } from "effect";
import { afterAll, expect } from "vitest";
import { parse } from "yaml";
import { defaults, resolve } from "../config.mjs";
import { lintWorkflow as lint } from "../workflow-lint.ts";
import { type Parsed, reads, step } from "./wiring.test-support.ts";

// Today's CI, serving both versions. Covers config.ts and config.mjs: check.yaml writes no number (R4), its config job
// resolves every CI_CONFIG key against the default config.mjs lists beside it and outputs it, and the turbo job reads
// only those outputs (R3), since monorepo M8. Each lint law reads the checked-in check.yaml and plants one change into
// it; the resolver's laws call config.mjs's own `resolve`. Plants are in the commit body.

const RUNS = runsFor({ fast: 100, full: 200 });

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

const real = (): Parsed => parse(readFileSync(new URL("../../workflows/check.yaml", import.meta.url), "utf8"));

const checked = (w: Parsed) => lint(JSON.stringify(w));

const KEYS = [
  "turbo_timeout_minutes",
  "turbo_run_timeout_minutes",
  "turbo_times_timeout_minutes",
  "turbo_tables_timeout_minutes",
  "turbo_test_concurrency",
  "turbo_test_max_workers",
  "fast_times_retention_days",
] as const;

// R4. A number written out: in a job's or a step's timeout, an env value, an action input, a command's count flag, or as
// a `||` fallback, in each form a number can take there.
const Place = Schema.Literals([
  "job timeout",
  "step timeout",
  "step env",
  "action input",
  "ci-required timeout",
  "count flag",
  "fallback",
]);

const Form = Schema.Literals(["number", "string", "expression"]);

const r4 = { cases: 0, reached: new Set<string>() };

it.prop(
  "R4: a number written out anywhere in check.yaml's jobs, or as a || fallback, is named, whatever its form, and the checked-in check.yaml has none",
  { place: Place, form: Form, value: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 999 })) },
  ({ place, form, value }) => {
    r4.cases++;
    r4.reached.add(`${place}/${form}`);
    expect(checked(real())).toEqual([]);

    const w = real();

    const forms: Record<typeof form, unknown> = {
      number: value,
      string: String(value),
      expression: `\${{ ${value} }}`,
    };

    const written = forms[form];
    const turbo = step(w, "turbo", "turbo");

    const plants: Record<typeof place, () => void> = {
      "job timeout": () => void (w.jobs["turbo"]!["timeout-minutes"] = written),
      "step timeout": () => void (step(w, "turbo", "fast times")["timeout-minutes"] = written),
      "step env": () => void (turbo.env = { ...turbo.env, CONCURRENCY: String(written) }),
      "action input": () => void (step(w, "turbo", "upload the fast times").with!["retention-days"] = written),
      "ci-required timeout": () => void (w.jobs["ci-required"]!["timeout-minutes"] = written),
      "count flag": () =>
        void (turbo["run"] = String(turbo["run"]).replace('--concurrency="$CONCURRENCY"', `--concurrency=${value}`)),
      // In a field no other R4 check reads, so only the fallback check can name it.
      fallback: () =>
        void (w.jobs["turbo"]!["name"] =
          `\${{ needs.config.outputs.turbo_test_max_workers || ${form === "string" ? `'${value}'` : value} }}`),
    };

    plants[place]();
    // Plant: drop R4's loop; or let a `||` fall back to a number.
    expect(
      checked(w).some((error) => error.includes("R4:")),
      `${place} ${form}`,
    ).toBe(true);
  },
  { arbitrary: { seed: 119120, runs: RUNS } },
);

it("scenario: R4 allows 0 and 1, where they are a switch, and a || fallback to no number", () => {
  const w = real();
  const turbo = step(w, "turbo", "turbo");
  turbo.env = { ...turbo.env, FORCE_COLOR: "1", QUIET: "0", NAME: `\${{ github.head_ref || 'main' }}` };
  expect(checked(w)).toEqual([]);
});

// R3. The config job resolves the variable, alone, and outputs exactly config.mjs's keys; nothing else reads the
// variable, and every read of a config output names a key it resolves.
const R3_FAULTS: Record<string, (w: Parsed) => void> = {
  "the config job is gone": (w) => void Reflect.deleteProperty(w.jobs, "config"),
  "the config job waits on another job": (w) => void (w.jobs["config"]!.needs = ["turbo"]),
  "the resolve step runs another script": (w) =>
    void (step(w, "config", "resolve CI_CONFIG")["run"] = "node other.mjs"),
  "the resolve step ignores its failure": (w) =>
    void Object.assign(step(w, "config", "resolve CI_CONFIG"), { "continue-on-error": true }),
  "the config job drops an output": (w) => {
    const outputs = { ...w.jobs["config"]!.outputs };
    delete outputs["turbo_test_max_workers"];
    w.jobs["config"]!.outputs = outputs;
  },
  "the config job outputs a key config.mjs does not resolve": (w) =>
    void (w.jobs["config"]!.outputs = { ...w.jobs["config"]!.outputs, extra: `\${{ steps.resolve.outputs.extra }}` }),
  "the turbo job reads an output config.mjs does not resolve": (w) =>
    void (step(w, "turbo", "turbo").env = { ...step(w, "turbo", "turbo").env, EXTRA: reads("turbo_extra", false) }),
  "the config job's checkout reads CI_CONFIG too": (w) =>
    void (w.jobs["config"]!.steps[0]!.env = { SEEN: `\${{ vars.CI_CONFIG }}` }),
  "the turbo job reads the outputs by a bracket": (w) =>
    void (w.jobs["turbo"]!["timeout-minutes"] = `\${{ fromJSON(needs.config.outputs['turbo_timeout_minutes']) }}`),
  "a resolved key no job reads": (w) =>
    void (step(w, "turbo", "fast times")["timeout-minutes"] = reads("turbo_run_timeout_minutes")),
};

it.each(Object.entries(R3_FAULTS))("scenario: R3 refuses %s", (_name, apply) => {
  const w = real();
  apply(w);
  expect(checked(w).some((error) => error.includes("R3:") || error.includes("TB1:"))).toBe(true);
});

// config.mjs's resolver: each key optional, a whole number from 1 when set, and the values with each missing key at its
// default holding every relation the job needs.
const Value = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }));

const rel = { cases: 0, reached: new Set<string>() };

it.prop(
  "RS1: config.mjs resolves a CI_CONFIG exactly when its set keys are whole numbers from 1 and the values, missing keys at their defaults, keep every relation, and names the relation it breaks",
  {
    set: Schema.Array(Schema.Literals(KEYS)).check(Schema.isMaxLength(7)),
    values: Schema.Array(Value).check(Schema.isMinLength(7), Schema.isMaxLength(7)),
    small: Schema.Boolean,
  },
  ({ set, values, small }) => {
    rel.cases++;

    // `small` keeps the test counts near the cores, so both sides of the product relation are drawn.
    const pick = (key: (typeof KEYS)[number]) => {
      const drawn = values[KEYS.indexOf(key)] ?? 1;

      return small && key.startsWith("turbo_test_") ? (drawn % 3) + 1 : drawn;
    };

    const given = Object.fromEntries(set.map((key) => [key, pick(key)]));
    const value = { ...defaults, ...given };

    const holds = {
      run: value.turbo_run_timeout_minutes < value.turbo_timeout_minutes,
      times: value.turbo_times_timeout_minutes < value.turbo_timeout_minutes,
      cores: value.turbo_test_concurrency * value.turbo_test_max_workers <= 4,
    };

    const pass = holds.run && holds.times && holds.cores;
    const result = resolve(JSON.stringify(given));
    rel.reached.add(pass ? "pass" : !holds.cores ? "cores" : !holds.run ? "run" : "times");
    // Plant: drop the cores relation from config.mjs.
    expect(result._tag, JSON.stringify(given)).toBe(pass ? "resolved" : "refused");

    if (result._tag === "resolved") {
      // Every key is resolved, the set ones as given and the rest at their defaults.
      expect(result.values).toEqual(value);
    } else if (!holds.cores && holds.run && holds.times) {
      expect(result.error).toContain("turbo_test_concurrency * turbo_test_max_workers <= 4");
    }
  },
  { arbitrary: { seed: 119120, runs: RUNS } },
);

it("scenario: config.mjs resolves an unset or empty variable to every default, and refuses one that is no JSON object, or a key that is no whole number from 1, naming it", () => {
  for (const text of [undefined, "", " ", "{}"]) {
    expect(resolve(text)).toEqual({ _tag: "resolved", values: defaults });
  }

  for (const text of ["[]", "not json", "null", "5"]) {
    expect(resolve(text)._tag, text).toBe("refused");
  }

  for (const key of KEYS) {
    for (const wrong of [0, 1.5, "2", -3]) {
      const result = resolve(JSON.stringify({ [key]: wrong }));
      expect(result._tag, `${key} ${wrong}`).toBe("refused");
      expect(result._tag === "refused" && result.error).toContain(`"${key}"`);
    }
  }
});

it("scenario: the optional turbo_api and turbo_team pass when missing or in their format, and fail naming the key, never printing the value", () => {
  expect(
    resolve(JSON.stringify({ turbo_api: "https://turbo-cache.example.workers.dev", turbo_team: "a-team-1" }))._tag,
  ).toBe("resolved");

  for (const [key, bad] of [
    ["turbo_api", "http://cache.example.dev"],
    ["turbo_api", "https://user:hunter2@cache.example.dev"],
    ["turbo_team", "A_Team"],
  ] as const) {
    const result = resolve(JSON.stringify({ [key]: bad }));
    expect(result._tag).toBe("refused");
    expect(result._tag === "refused" && result.error).toContain(`"${key}"`);
    expect(JSON.stringify(result)).not.toContain("hunter2");
  }
});

afterAll(() => {
  expect(r4.cases).toBe(capped(RUNS));
  expect(rel.cases).toBe(capped(RUNS));

  // Every place and form, and every side of each relation, was drawn, on a full count.
  if (r4.cases === RUNS) {
    expect(r4.reached.size).toBe(Place.literals.length * Form.literals.length);
  }

  if (rel.cases === RUNS) {
    expect([...rel.reached].toSorted()).toEqual(["cores", "pass", "run", "times"]);
  }
});
