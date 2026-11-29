import { readFileSync } from "node:fs";
import { it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Schema } from "effect";
import { afterAll, expect } from "vitest";
import { parse } from "yaml";
import { lintWorkflow as lint } from "../workflow-lint.ts";
import { runCheck } from "./config.ts";
import { defaults, type Parsed, reads, step } from "./wiring.test-support.ts";

// Today's CI, serving both versions. Covers config.ts: the turbo job's numbers are optional CI_CONFIG keys, each read
// with the default its check step lists (R3), and none is written out (R4), since monorepo M8 moved them off the select
// and related jobs it deleted. Each law reads the checked-in check.yaml and plants one change into it. Plants on
// config.ts and the check step are in the commit body.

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
] as const;

// R4. A number written out where the job's tunables live: the job's and a step's timeout, a step's env value, and a
// count flag in a command. Each form: a YAML number, a string Number() reads, an expression with the number alone, a
// read whose default is not the check step's, and a count flag written into the command.
const Place = Schema.Literals(["job timeout", "turbo step timeout", "turbo step env", "tables timeout", "turbo run"]);

const Form = Schema.Literals(["number", "string", "expression", "other default"]);

const r4 = { cases: 0, reached: new Set<string>() };

it.prop(
  "R4: a number written out in the turbo job's timeouts, env values or a command's count flag is named, whatever its form, and the checked-in job has none",
  { place: Place, form: Form, value: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 999 })) },
  ({ place, form, value }) => {
    r4.cases++;
    r4.reached.add(`${place}/${form}`);
    expect(checked(real())).toEqual([]);

    const w = real();
    const key = place === "tables timeout" ? "turbo_tables_timeout_minutes" : "turbo_run_timeout_minutes";

    const forms: Record<typeof form, unknown> = {
      number: value,
      string: String(value),
      expression: `\${{ ${value} }}`,
      "other default": reads(key, defaults[key] + value),
    };

    const written = forms[form];

    const turbo = w.jobs["turbo"]!;

    if (place === "job timeout") {
      turbo["timeout-minutes"] = written;
    } else if (place === "turbo step timeout") {
      step(w, "turbo", "turbo")["timeout-minutes"] = written;
    } else if (place === "turbo step env") {
      step(w, "turbo", "turbo").env = { ...step(w, "turbo", "turbo").env, CONCURRENCY: String(written) };
    } else if (place === "tables timeout") {
      step(w, "turbo", "fast times")["timeout-minutes"] = written;
    } else {
      // A count flag in the command, whatever the form: it is the run's own text.
      step(w, "turbo", "turbo")["run"] = String(step(w, "turbo", "turbo")["run"]).replace(
        '--concurrency="$CONCURRENCY"',
        `--concurrency=${value}`,
      );
    }

    // Plant: drop R4's loop, or let a read keep any default.
    expect(
      checked(w).some((error) => error.includes("R4:") || error.includes("R3:")),
      `${place} ${form}`,
    ).toBe(true);
  },
  { arbitrary: { seed: 119120, runs: RUNS } },
);

it("scenario: R4 allows 0 and 1, where they are a switch, and a read with the check step's own default", () => {
  const w = real();
  step(w, "turbo", "turbo").env = { ...step(w, "turbo", "turbo").env, FORCE_COLOR: "1", CI_QUIET: "0" };
  expect(checked(w)).toEqual([]);
});

// R3. The check step comes first, reads the whole variable, lists exactly the keys the job reads, and each read falls
// back to that step's default.
const R3_FAULTS: Record<string, (w: Parsed) => void> = {
  "the check step is not first": (w) => {
    const steps = w.jobs["turbo"]!.steps;
    steps.push(steps.shift()!);
  },
  "a read with no default": (w) => {
    w.jobs["turbo"]!["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).turbo_timeout_minutes }}`;
  },
  "a read of a key the check step does not list": (w) => {
    step(w, "turbo", "turbo").env = { ...step(w, "turbo", "turbo").env, EXTRA: reads("turbo_extra", 3) };
  },
  "a listed key no step reads": (w) => {
    w.jobs["turbo"]!["timeout-minutes"] = reads("turbo_run_timeout_minutes", defaults.turbo_run_timeout_minutes);
  },
  "the variable read by a bracket": (w) => {
    step(w, "turbo", "turbo").env = { ...step(w, "turbo", "turbo").env, ODD: `\${{ vars['CI_CONFIG'] }}` };
  },
  "the check step exits 0 on every value": (w) => {
    const found = step(w, "turbo", "check CI_CONFIG");
    found["run"] = String(found["run"]).replaceAll("process.exit(1)", "process.exit(0)");
  },
  "the check step refuses an unset variable": (w) => {
    const found = step(w, "turbo", "check CI_CONFIG");
    found["run"] = String(found["run"]).replace('process.env.CI_CONFIG || "{}"', 'process.env.CI_CONFIG ?? ""');
  },
  "the check step drops the cores relation": (w) => {
    const found = step(w, "turbo", "check CI_CONFIG");
    found["run"] = String(found["run"]).replace(
      "value.turbo_test_concurrency * value.turbo_test_max_workers <= 4]",
      "true]",
    );
  },
  "the check step takes a fraction": (w) => {
    const found = step(w, "turbo", "check CI_CONFIG");
    found["run"] = String(found["run"]).replace("Number.isInteger(value) && value >= 1", "value >= 1");
  },
};

it.each(Object.entries(R3_FAULTS))("scenario: R3 refuses %s", (_name, apply) => {
  const w = real();
  apply(w);
  expect(checked(w).some((error) => error.includes("R3:"))).toBe(true);
});

// The check step itself, run as the runner's Node runs it: each key optional, a whole number from 1 when set, and the
// values with each missing key at its default holding every relation the job needs.
const script = () => String(step(real(), "turbo", "check CI_CONFIG")["run"]);

const Value = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }));

const rel = { cases: 0, reached: new Set<string>() };

it.prop(
  "R3: the check step passes a CI_CONFIG exactly when its set keys are whole numbers from 1 and the values, missing keys at their defaults, keep every relation, and names the relation it breaks",
  {
    set: Schema.Array(Schema.Literals(KEYS)).check(Schema.isMaxLength(6)),
    values: Schema.Array(Value).check(Schema.isMinLength(6), Schema.isMaxLength(6)),
    small: Schema.Boolean,
  },
  ({ set, values, small }) => {
    rel.cases++;

    // `small` keeps the test counts near the cores, so both sides of the product relation are drawn.
    const given = Object.fromEntries(
      set.map((key) => [
        key,
        small && key.startsWith("turbo_test_")
          ? ((values[KEYS.indexOf(key)] ?? 1) % 3) + 1
          : (values[KEYS.indexOf(key)] ?? 1),
      ]),
    );

    const value = { ...defaults, ...given };

    const holds = {
      run: value.turbo_run_timeout_minutes < value.turbo_timeout_minutes,
      times: value.turbo_times_timeout_minutes < value.turbo_timeout_minutes,
      cores: value.turbo_test_concurrency * value.turbo_test_max_workers <= 4,
    };

    const result = runCheck(script(), JSON.stringify(given));
    const pass = holds.run && holds.times && holds.cores;
    rel.reached.add(pass ? "pass" : !holds.cores ? "cores" : !holds.run ? "run" : "times");
    // Plant: drop the cores relation from the check step.
    expect(result.code === 0, JSON.stringify(given)).toBe(pass);

    if (!holds.cores && holds.run && holds.times) {
      expect(result.errors.join("\n")).toContain("turbo_test_concurrency * turbo_test_max_workers <= 4");
    }
  },
  { arbitrary: { seed: 119120, runs: RUNS } },
);

it("scenario: the check step passes an unset or empty variable and refuses one that is no JSON object, or a key that is no whole number from 1, naming it", () => {
  expect(runCheck(script(), undefined).code).toBe(0);
  expect(runCheck(script(), "").code).toBe(0);
  expect(runCheck(script(), "{}").code).toBe(0);
  expect(runCheck(script(), "[]").code).toBe(1);
  expect(runCheck(script(), "not json").code).toBe(1);

  for (const key of KEYS) {
    for (const wrong of [0, 1.5, "2", -3]) {
      const result = runCheck(script(), JSON.stringify({ [key]: wrong }));
      expect(result.code, `${key} ${wrong}`).toBe(1);
      expect(result.errors.join("\n")).toContain(`"${key}"`);
    }
  }
});

it("scenario: the optional turbo_api and turbo_team pass when missing or in their format, and fail naming the key, never printing the value", () => {
  expect(
    runCheck(script(), JSON.stringify({ turbo_api: "https://turbo-cache.example.workers.dev", turbo_team: "a-team-1" }))
      .code,
  ).toBe(0);

  for (const [key, bad] of [
    ["turbo_api", "http://cache.example.dev"],
    ["turbo_api", "https://user:hunter2@cache.example.dev"],
    ["turbo_team", "A_Team"],
  ] as const) {
    const result = runCheck(script(), JSON.stringify({ [key]: bad }));
    const said = result.errors.join("\n");
    expect(result.code).toBe(1);
    expect(said).toContain(`"${key}"`);
    expect(said).not.toContain("hunter2");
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
