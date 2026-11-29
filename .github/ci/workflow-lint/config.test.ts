import { readFileSync } from "node:fs";
import { afterAll, expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Result, Schema } from "effect";
import { parse } from "yaml";
import { lintWorkflow } from "../workflow-lint.ts";
import { literals, runCheck } from "./config.ts";

const text = readFileSync(new URL("../../workflows/check.yaml", import.meta.url), "utf8");

type Edit = (workflow: any) => void;

const stepOf = (workflow: any, job: string, name: string) => {
  const found = workflow.jobs[job].steps.filter(
    (step: Record<string, unknown>) => step["name"] === name || step["id"] === name,
  );

  expect(found, `${job} needs exactly one step named "${name}"`).toHaveLength(1);

  return found[0];
};

const refused = (apply: Edit, guard: string) => {
  expect(lintWorkflow(text), "the real workflow is accepted before the fault").toEqual([]);

  const workflow = parse(text);

  apply(workflow);

  return lintWorkflow(JSON.stringify(workflow)).filter((error) => error.startsWith(`check.yaml: ${guard}:`));
};

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

/** The keys the check step lists, which are the keys the two jobs read. */
const KEYS = [
  "most_integration",
  "most_tooling",
  "limit_integration",
  "limit_tooling",
  "max_parallel",
  "select_timeout_minutes",
  "select_set_timeout_minutes",
  "related_integration_timeout_minutes",
  "related_tooling_timeout_minutes",
] as const;

// R4. Each fault writes a number out where the real workflow reads CI_CONFIG, and the law must refuse it, naming the place.
// Plants, each run once on config.ts and restored, are in the commit bodies: `literal` always false, 0 and 1 not exempt,
// strings read as digits only, expressions not read, steps not read.
const R4_FAULTS: Record<string, [Edit, string]> = {
  select_job: [(w) => (w.jobs.select["timeout-minutes"] = 10), "select.timeout-minutes"],
  select_step_timeout: [
    (w) => (stepOf(w, "select", "set")["timeout-minutes"] = 5),
    "select.steps[set].timeout-minutes",
  ],
  select_env: [(w) => (stepOf(w, "select", "set").env.MOST_TOOLING = 6), "select.steps[set].env.MOST_TOOLING"],
  select_env_text: [
    (w) => (stepOf(w, "select", "set").env.LIMIT_TOOLING = "30"),
    "select.steps[set].env.LIMIT_TOOLING",
  ],
  select_new_env: [(w) => (stepOf(w, "select", "set").env.EXTRA = 7), "select.steps[set].env.EXTRA"],
  related_parallel: [(w) => (w.jobs.related.strategy["max-parallel"] = 11), "related.strategy.max-parallel"],
  related_job: [(w) => (w.jobs.related["timeout-minutes"] = 33), "related.timeout-minutes"],
  related_step: [
    (w) => (stepOf(w, "related", "tooling")["timeout-minutes"] = 30),
    "related.steps[tooling].timeout-minutes",
  ],
  related_env: [(w) => (stepOf(w, "related", "integration").env.WIDTH = 4), "related.steps[integration].env.WIDTH"],
};

it.each(Object.entries(R4_FAULTS))("scenario: R4 refuses a number written out, %s", (_name, [apply, place]) => {
  const errors = refused(apply, "R4");

  expect(errors).toHaveLength(1);
  expect(errors[0]).toContain(place);
});

it("scenario: R4 allows 0 and 1, where they are a switch, and an expression with no number, anywhere", () => {
  const edits: Edit[] = [
    (w) => (stepOf(w, "select", "set").env.SWITCH = 1),
    (w) => (stepOf(w, "select", "set").env.SWITCH = 0),
    (w) => (stepOf(w, "select", "set").env.SWITCH = `\${{ 1 }}`),
    (w) => (stepOf(w, "select", "set").env.SWITCH = "'0'"),
    (w) => (stepOf(w, "related", "results")["timeout-minutes"] = 1),
    (w) => (stepOf(w, "select", "set").env.OTHER = `\${{ github.run_attempt }}`),
    (w) => (stepOf(w, "select", "set").env.OTHER = `\${{ matrix.leg-2 || 'tooling' }}`),
    (w) => (stepOf(w, "select", "set").env.OTHER = "tooling 2"),
  ];

  for (const apply of edits) {
    expect(refused(apply, "R4")).toEqual([]);
  }
});

/** How a number is written: as YAML, as a string `Number()` reads, or inside an expression. */
const NumberForm = Schema.Literals([
  "yaml",
  "digits",
  "signed",
  "padded",
  "decimal",
  "exponent",
  "hex",
  "expression",
  "negative",
  "quoted",
  "fallback",
]);

const written = (form: typeof NumberForm.Type, number: number): unknown => {
  switch (form) {
    case "yaml":
      return number;
    case "digits":
      return String(number);
    case "signed":
      return `+${number}`;
    case "padded":
      return ` ${number} `;
    case "decimal":
      return `${number}.0`;
    case "exponent":
      return `${number}e0`;
    case "hex":
      return `0x${number.toString(16)}`;
    case "expression":
      return `\${{ ${number} }}`;
    case "negative":
      return `\${{ -${number} }}`;
    case "quoted":
      return `\${{ '${number}' }}`;
    case "fallback":
      return `\${{ github.run_attempt || ${number} }}`;
  }
};

/** Where R4 reads a number: each place, the path the error names, and how a value goes there. */
const NUMBER_PLACES: Record<string, [string, (w: any, value: unknown) => void]> = {
  "select job": ["select.timeout-minutes", (w, value) => (w.jobs.select["timeout-minutes"] = value)],
  "select step": [
    "select.steps[set].timeout-minutes",
    (w, value) => (stepOf(w, "select", "set")["timeout-minutes"] = value),
  ],
  "select env": [
    "select.steps[set].env.MAX_PARALLEL",
    (w, value) => (stepOf(w, "select", "set").env.MAX_PARALLEL = value),
  ],
  "related job": ["related.timeout-minutes", (w, value) => (w.jobs.related["timeout-minutes"] = value)],
  "related step": [
    "related.steps[integration].timeout-minutes",
    (w, value) => (stepOf(w, "related", "integration")["timeout-minutes"] = value),
  ],
  "related env": [
    "related.steps[tooling].env.EXTRA",
    (w, value) => (stepOf(w, "related", "tooling").env.EXTRA = value),
  ],
  "related parallel": [
    "related.strategy.max-parallel",
    (w, value) => (w.jobs.related.strategy["max-parallel"] = value),
  ],
};

const NumberPlace = Schema.Literals([
  "select job",
  "select step",
  "select env",
  "related job",
  "related step",
  "related env",
  "related parallel",
]);

const R4_RUNS = runsFor({ fast: 100, full: 200 });

const r4 = { cases: 0, forms: new Set<string>(), places: new Set<string>() };

// Plants: `literal` reads strings as digits only (red: signed, decimal, exponent, hex), expressions not read (red:
// expression, negative, quoted, fallback), steps not read (red: select step, related step, related env).
it.prop(
  "R4 refuses any number past 1, written as YAML, as a string Number() reads or inside an expression, in an env value, a timeout or a leg limit of the select and related jobs",
  {
    number: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 500 })),
    form: NumberForm,
    place: NumberPlace,
  },
  ({ number, form, place }) => {
    r4.cases++;
    r4.forms.add(form);
    r4.places.add(place);

    const [path, put] = NUMBER_PLACES[place]!;

    const errors = refused((w) => put(w, written(form, number)), "R4");

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(path);
  },
  { arbitrary: { seed: 119120, runs: R4_RUNS, size: 100 } },
);

// R3. The variable's one check step: first, reading `vars.CI_CONFIG`, failing with its name, listing exactly the keys
// read, holding the relations between them, and nothing else on the step.
const script = (w: any, find: string, put: string) => {
  expect(w.jobs.select.steps[0].run, `the check step's script holds ${find}`).toContain(find);

  w.jobs.select.steps[0].run = w.jobs.select.steps[0].run.replace(find, put);
};

const R3_FAULTS: Record<string, Edit> = {
  check_missing: (w) => w.jobs.select.steps.shift(),
  check_not_first: (w) => w.jobs.select.steps.splice(1, 0, w.jobs.select.steps.shift()),
  check_other_variable: (w) => (w.jobs.select.steps[0].env = { CI_CONFIG: `\${{ vars.OTHER }}` }),
  check_extra_key: (w) => (w.jobs.select.steps[0]["continue-on-error"] = true),
  check_no_exit: (w) => (w.jobs.select.steps[0].run = w.jobs.select.steps[0].run.replaceAll("process.exit(1)", "")),
  check_missing_open: (w) => script(w, "if (missing !== undefined) {", "if (false) {"),
  check_no_name: (w) =>
    (w.jobs.select.steps[0].run = w.jobs.select.steps[0].run.replace(
      "repository variable is missing or lacks",
      "is wrong",
    )),
  key_unlisted: (w) => (stepOf(w, "select", "set").env.MOST_TOOLING = `\${{ fromJSON(vars.CI_CONFIG).most_extra }}`),
  key_listed_unread: (w) =>
    (w.jobs.select.steps[0].run = w.jobs.select.steps[0].run.replace(
      "max_parallel: 11,",
      "max_parallel: 11,\n  idle: 3,",
    )),
  key_dropped_from_list: (w) =>
    (w.jobs.select.steps[0].run = w.jobs.select.steps[0].run.replace("limit_tooling: 30,\n", "")),
  relation_dropped: (w) => script(w, "config.limit_tooling < config.related_tooling_timeout_minutes", "true"),
  relation_loosened: (w) =>
    script(
      w,
      "config.select_set_timeout_minutes < config.select_timeout_minutes",
      "config.select_set_timeout_minutes <= config.select_timeout_minutes",
    ),
  relation_sum_dropped: (w) =>
    script(
      w,
      "config.most_integration + config.most_tooling <= config.max_parallel",
      "config.most_tooling <= config.max_parallel",
    ),
  relation_unnamed: (w) => script(w, `"limit_integration < related_integration_timeout_minutes"`, `"a relation"`),
  relation_fails_open: (w) => script(w, "if (broken !== undefined) {", "if (false) {"),
  relation_names_all: (w) => script(w, `breaks \${broken[0]}`, `breaks \${JSON.stringify(keys)}`),
  check_unset_passes: (w) => script(w, "config = undefined;", "config = keys;"),
  check_fails_always: (w) => script(w, "if (broken !== undefined) {", "if (true) {"),
  // The optional keys: each listed with its format, its check in the script, and none read as required.
  optional_dropped: (w) => script(w, `  turbo_team: "slug",\n`, ""),
  optional_check_dropped: (w) => script(w, "if (bad !== undefined) {", "if (false) {"),
  optional_unnamed: (w) => script(w, `holds "\${bad}"`, "holds an optional key"),
  optional_required: (w) => script(w, "config[key] !== undefined && !fits(", "!fits("),
  optional_format_swapped: (w) => script(w, `turbo_api: "url",`, `turbo_api: "slug",`),
  // A key in a format R3 cannot read, which the step's `fits` would refuse for every value (issue 2511's switch).
  optional_unknown_format: (w) =>
    script(w, `  turbo_team: "slug",\n`, `  turbo_team: "slug",\n  next_enabled: "boolean",\n`),
  // A line of the optional list R3 cannot read, though it is a third key the script would check: a quoted name.
  optional_odd_line: (w) => script(w, `  turbo_team: "slug",\n`, `  turbo_team: "slug",\n  "turbo_token": "url",\n`),
  // The refused value printed back into the run log.
  optional_echoed: (w) => script(w, `holds "\${bad}"`, `holds "\${bad}" as \${JSON.stringify(config[bad])}`),
  optional_listed_required: (w) =>
    script(w, "  related_tooling_timeout_minutes: 33,", "  related_tooling_timeout_minutes: 33,\n  turbo_api: 1,"),
};

it.each(Object.entries(R3_FAULTS))("scenario: R3 refuses the check step fault %s", (_name, apply) => {
  expect(refused(apply, "R3").length).toBeGreaterThan(0);
});

/** The check step's script as check.yaml has it. */
const check = () => stepOf(parse(text), "select", "check CI_CONFIG").run;

// The two turbo keys a later step will read (PR 2525): optional, so a value without them passes, and each checked
// when present, so a bad one fails the run's first step naming it.
const OPTIONAL = { turbo_api: "url", turbo_team: "slug" } as const;

/** How a value for an optional key is drawn: missing, fitting its format, or not. */
const Drawn = Schema.Literals(["missing", "good", "bad"]);

const GOOD = {
  url: ["https://turbo-cache.example.workers.dev", "https://cache.example.dev/v8", "https://a.b"],
  slug: ["placeholder-team", "kamp", "a-1", "0"],
} as const;

const BAD = {
  url: [
    "http://cache.example.dev",
    "ftp://cache.example.dev",
    "cache.example.dev",
    "https://a:b@cache.example.dev",
    "https://user:hunter2@cache.example.dev",
    "https://:tok@cache.example.dev",
    // What the WHATWG parser takes and the raw string is not: spaces around, a tab or newline inside, no `//`,
    // capitals; and a port, a query and a host with no dot, which the one pattern leaves out.
    " https://cache.example.dev ",
    "https://cache.exa\tmple.dev\n",
    "https:cache.example.dev",
    "HTTPS://Cache.Example.DEV",
    "https://cache.example.dev:8443",
    "https://cache.example.dev/?team=a",
    "https://localhost",
    "",
    5,
    true,
  ],
  slug: ["Has-Caps", "under_score", "a/b", "", "with space", 7, null],
} as const;

const OPTIONAL_RUNS = runsFor({ fast: 300, full: 600 });

const optional = { cases: 0, reached: new Set<string>() };

// Plants, each run once on check.yaml's check step and restored: the optional keys' check dropped (red: a bad value
// passes); a missing optional key failed (red: a value without the turbo keys); the bad key's name left out of the error
// (red: the name); the https test dropped (red: http and ftp pass); the slug test made to take capitals (red: Has-Caps).
it.prop(
  "the check step passes a config whose turbo_api and turbo_team are each missing or in their format, and fails one in no format, naming that key",
  {
    api: Drawn,
    team: Drawn,
    pick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  },
  ({ api, team, pick }) => {
    optional.cases++;
    optional.reached.add(`turbo_api ${api}`);
    optional.reached.add(`turbo_team ${team}`);

    // Today's nine values, which keep every relation; only the optional keys vary.
    const base: Record<string, unknown> = {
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

    const value = (drawn: typeof Drawn.Type, format: "url" | "slug") =>
      drawn === "good" ? GOOD[format][pick % GOOD[format].length] : BAD[format][pick % BAD[format].length];

    // Each value out of format is a class of its own: a check that takes one of them is red only when it is drawn.
    for (const [key, drawn] of [
      ["turbo_api", api],
      ["turbo_team", team],
    ] as const) {
      if (drawn === "bad") {
        optional.reached.add(`${key} bad ${pick % BAD[OPTIONAL[key]].length}`);
      }
    }

    if (api !== "missing") {
      base["turbo_api"] = value(api, OPTIONAL.turbo_api);
    }

    if (team !== "missing") {
      base["turbo_team"] = value(team, OPTIONAL.turbo_team);
    }

    const result = runCheck(check(), JSON.stringify(base));
    const said = result.errors.join("\n");

    const bad = [api === "bad" ? "turbo_api" : undefined, team === "bad" ? "turbo_team" : undefined].filter(
      (key) => key !== undefined,
    );

    expect(result.code === 0, said).toBe(bad.length === 0);
    expect(bad.length === 0 || bad.some((key) => said.includes(`"${key}"`)), said).toBe(true);
  },
  { arbitrary: { seed: 119120, runs: OPTIONAL_RUNS, size: 100 } },
);

it("vector: the CI_CONFIG value set on the repository passes the check step", () => {
  const set = {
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

  expect(runCheck(check(), JSON.stringify(set)).code).toBe(0);
  // The value the owner sets once the turbo keys land, with placeholders for them, passes too.
  expect(
    runCheck(
      check(),
      JSON.stringify({
        ...set,
        turbo_api: "https://turbo-cache.placeholder.workers.dev",
        turbo_team: "placeholder-team",
      }),
    ).code,
  ).toBe(0);
});

it("scenario: the check step fails when the variable is unset, not JSON, or a key is missing or not a whole number from 1", () => {
  const good = Object.fromEntries(KEYS.map((key) => [key, 50]));

  for (const value of [
    undefined,
    "",
    "not json",
    "null",
    "{}",
    JSON.stringify({ ...good, max_parallel: 0 }),
    JSON.stringify({ ...good, limit_tooling: 2.5 }),
  ]) {
    expect(runCheck(check(), value).code, String(value)).not.toBe(0);
  }
});

/** The relations the old fixed numbers kept: each sum of `parts` is under `bound`, or at most it when not `strict`. */
const RELATIONS = [
  { parts: ["limit_integration"], bound: "related_integration_timeout_minutes", strict: true },
  { parts: ["limit_tooling"], bound: "related_tooling_timeout_minutes", strict: true },
  { parts: ["most_integration", "most_tooling"], bound: "max_parallel", strict: false },
  { parts: ["select_set_timeout_minutes"], bound: "select_timeout_minutes", strict: true },
] as const;

const Part = Schema.Int.check(Schema.isBetween({ minimum: 4, maximum: 40 }));

const Gap = Schema.Int.check(Schema.isBetween({ minimum: -3, maximum: 20 }));

const RELATION_RUNS = runsFor({ fast: 100, full: 200 });

const relations = { cases: 0, reached: new Set<string>() };

// Plants: each relation's check dropped from the script (red: that relation broken, the step passes), `<` loosened to
// `<=` (red: a gap of 0), the broken relation's name left out of the error (red: the names).
it.prop(
  "the check step passes a config exactly when its four relations hold, and its error names a broken relation and no held one",
  {
    most_integration: Part,
    most_tooling: Part,
    limit_integration: Part,
    limit_tooling: Part,
    select_set_timeout_minutes: Part,
    gaps: Schema.Tuple([Gap, Gap, Gap, Gap]),
  },
  ({ gaps, ...parts }) => {
    relations.cases++;

    const config: Record<string, number> = { ...parts };

    RELATIONS.forEach((relation, index) => {
      config[relation.bound] = relation.parts.reduce((sum, part) => sum + config[part]!, 0) + gaps[index]!;
    });

    const holds = RELATIONS.map((relation, index) => (relation.strict ? gaps[index]! > 0 : gaps[index]! >= 0));

    const result = runCheck(check(), JSON.stringify(config));
    const said = result.errors.join("\n");

    const broken = RELATIONS.filter((_, index) => !holds[index]);

    for (const relation of broken) {
      relations.reached.add(relation.bound);
    }

    if (broken.length === 0) {
      relations.reached.add("none");
      expect(result).toEqual({ code: 0, errors: [] });

      return;
    }

    expect(result.code).not.toBe(0);
    expect(broken.some((relation) => [...relation.parts, relation.bound].every((key) => said.includes(key)))).toBe(
      true,
    );

    for (const relation of RELATIONS.filter((_, index) => holds[index])) {
      for (const key of [...relation.parts, relation.bound]) {
        expect(said).not.toContain(key);
      }
    }
  },
  { arbitrary: { seed: 119120, runs: RELATION_RUNS, size: 100 } },
);

/** How a read of CI_CONFIG is written: the one exact form, or spaced, bracketed or in another letter case. */
const ReadForm = Schema.Literals(["exact", "spaced", "bracket", "case"]);

const Space = Schema.Literals(["", " ", "  ", "\t"]);

const ReadPlace = Schema.Literals(["select job env", "select step env", "related job env", "related step env"]);

const READ_PLACES: Record<typeof ReadPlace.Type, [string, (w: any, value: string) => void]> = {
  "select job env": ["select.env.EXTRA", (w, value) => (w.jobs.select.env = { EXTRA: value })],
  "select step env": ["select.steps[set].env.EXTRA", (w, value) => (stepOf(w, "select", "set").env.EXTRA = value)],
  "related job env": ["related.env.EXTRA", (w, value) => (w.jobs.related.env = { EXTRA: value })],
  "related step env": [
    "related.steps[integration].env.EXTRA",
    (w, value) => (stepOf(w, "related", "integration").env.EXTRA = value),
  ],
};

const Wrap = Schema.Literals(["whole", "format", "text"]);

/** How a read sits in its value: the whole expression, an argument of a call, or after text. */
const WRAPS: Record<typeof Wrap.Type, (read: string) => string> = {
  whole: (read) => `\${{ ${read} }}`,
  format: (read) => `\${{ format('{0}', ${read}) }}`,
  text: (read) => `x-\${{ ${read} }}`,
};

const swap = (letter: string) => (letter === letter.toUpperCase() ? letter.toLowerCase() : letter.toUpperCase());

/** `words` with the letters `flips` names swapped in case; when that changes nothing, the first letter is swapped. */
const cased = (words: readonly string[], flips: readonly boolean[]): string[] => {
  let at = 0;

  const out = words.map((word) =>
    [...word].map((letter) => (flips[at++ % flips.length] ? swap(letter) : letter)).join(""),
  );

  return out.join() === words.join() ? [swap(words[0]![0]!) + words[0]!.slice(1), ...words.slice(1)] : out;
};

const readOf = (
  form: typeof ReadForm.Type,
  key: string,
  spaces: readonly string[],
  flips: readonly boolean[],
): string => {
  switch (form) {
    case "exact":
      return `fromJSON(vars.CI_CONFIG).${key}`;
    case "bracket":
      return `fromJSON(vars.CI_CONFIG)[${spaces[0]}'${key}'${spaces[1]}]`;
    case "case": {
      const [call, context, name] = cased(["fromJSON", "vars", "CI_CONFIG"], flips);

      return `${call}(${context}.${name}).${key}`;
    }

    case "spaced": {
      const gaps = spaces.every((space) => space === "") ? [" ", ...spaces.slice(1)] : spaces;

      return `fromJSON${gaps[0]}(${gaps[1]}vars.CI_CONFIG${gaps[2]})${gaps[3]}.${key}`;
    }
  }
};

const R3_RUNS = runsFor({ fast: 100, full: 200 });

const r3 = { cases: 0, reached: new Set<string>() };

// Plants: the exact-form check dropped, so only the key list judges (red: spaced, bracket and case reads of a listed key),
// mentions read with letter case kept (red: case reads), spaces after `vars` not read as a mention (red: none, kept by
// the spaced form's other gaps), the check step's own value not exempt (red: the real workflow).
it.prop(
  "R3 refuses every read of CI_CONFIG in the select and related jobs but the exact form of a listed key, and names its place",
  {
    form: ReadForm,
    key: Schema.Literals(KEYS),
    listed: Schema.Boolean,
    spaces: Schema.Tuple([Space, Space, Space, Space]),
    flips: Schema.Tuple([Schema.Boolean, Schema.Boolean, Schema.Boolean, Schema.Boolean, Schema.Boolean]),
    wrap: Wrap,
    place: ReadPlace,
  },
  ({ form, key, listed, spaces, flips, wrap, place }) => {
    r3.cases++;
    r3.reached.add(`${form} ${listed ? "listed" : "unlisted"}`);
    r3.reached.add(wrap);
    r3.reached.add(place);

    const read = readOf(form, listed ? key : `${key}_more`, spaces, flips);

    const value = WRAPS[wrap](read);

    const [path, put] = READ_PLACES[place];

    const errors = refused((w) => put(w, value), "R3");

    // Only the exact form of a listed key is accepted; any other form is refused at its own place.
    expect(errors.length === 0).toBe(form === "exact" && listed);
    expect(form === "exact" || errors.some((error) => error.includes(path))).toBe(true);
  },
  { arbitrary: { seed: 119120, runs: R3_RUNS, size: 100 } },
);

/** The classes of `all` a property never drew: empty when it reached every one. */
const unreached = (all: readonly string[], reached: ReadonlySet<string>) => all.filter((name) => !reached.has(name));

// [secrets] A refused value is the owner's, and a URL can carry a user and a password: the step's output never holds
// any part of it, in the plain or the encoded form. Made-up words, drawn so no other text of the step holds them.
const Word = Schema.String.check(Schema.isPattern(/^[a-z0-9]{6,14}$/));

const Leak = Schema.Literals(["user and password", "password alone", "user alone", "encoded password", "team"]);

const SECRET_RUNS = runsFor({ fast: 200, full: 400 });

const secrets = { cases: 0, reached: new Set<string>() };

// Plants, each run once on check.yaml's check step and restored: the refused value printed back with
// `JSON.stringify(config[bad])` (red: the user and password in the line); the value printed with its user and password
// cleared by `new URL` (red: the encoded password, the team, the user alone in another form).
it.prop(
  "[secrets] the check step's output, when it refuses turbo_api or turbo_team, holds no part of the refused value, a user, a password or a team token, in plain or encoded form",
  { leak: Leak, user: Word, pass: Word, host: Word },
  ({ leak, user, pass, host }) => {
    secrets.cases++;
    secrets.reached.add(leak);

    const secret = `s${pass}`;
    const name = `u${user}`;

    const value = {
      "user and password": `https://${name}:${secret}@${host}.example.dev`,
      "password alone": `https://:${secret}@${host}.example.dev`,
      "user alone": `https://${name}@${host}.example.dev/cache`,
      "encoded password": `https://${name}:${encodeURIComponent(`${secret}@/#`)}@${host}.example.dev`,
      team: `Team_${secret}`,
    }[leak];

    const key = leak === "team" ? "turbo_team" : "turbo_api";

    const config = {
      most_integration: 5,
      most_tooling: 6,
      limit_integration: 17,
      limit_tooling: 30,
      max_parallel: 11,
      select_timeout_minutes: 10,
      select_set_timeout_minutes: 5,
      related_integration_timeout_minutes: 20,
      related_tooling_timeout_minutes: 33,
      [key]: value,
    };

    const result = runCheck(check(), JSON.stringify(config));
    const said = result.errors.join("\n");

    expect(result.code).not.toBe(0);
    expect(said).toContain(`"${key}"`);

    for (const word of [secret, name, host, encodeURIComponent(secret), encodeURIComponent(`${secret}@/#`)]) {
      expect(said.includes(word), `${leak}: ${word} in ${said}`).toBe(false);
    }
  },
  { arbitrary: { seed: 119120, runs: SECRET_RUNS, size: 100 } },
);

// runCheck keeps its answers, since one lint runs the same check step many times. Four made-up steps share the same
// values, and each answers with its own exit code and its own line, so an answer kept for the wrong step or value shows.
const STEPS = [0, 1, 2, 3].map((code) => ({
  code,
  run: `node <<'JS'\nconsole.error("step ${code}", process.env.CI_CONFIG ?? "unset");\nprocess.exit(${code});\nJS\n`,
}));

const VALUES = ["unset", "{}", "a", "[1]"] as const;

const Call = Schema.Struct({
  step: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: STEPS.length - 1 })),
  value: Schema.Literals(VALUES),
});

const REPEAT_RUNS = runsFor({ fast: 100, full: 200 });

const repeats = { cases: 0, reached: new Set<string>() };

// Plants, each run once on config.ts and restored: the kept answer keyed by the value alone (red: another step's
// answer); the answer kept as the same object, not frozen (red: a caller's change shows in the next answer).
it.prop(
  "runCheck gives each step and value the same answer on a first and a repeat call, whatever ran in between",
  { calls: Schema.Array(Call).check(Schema.isMinLength(2)) },
  ({ calls }) => {
    repeats.cases++;

    const seen = new Map<string, number>();

    calls.forEach(({ step, value }, index) => {
      const key = `${step} ${value}`;
      const last = seen.get(key);

      if (last !== undefined) {
        repeats.reached.add(last === index - 1 ? "repeat at once" : "repeat after another call");
      }

      if (calls.slice(0, index).some((call) => call.value === value && call.step !== step)) {
        repeats.reached.add("same value, another step before");
      }

      seen.set(key, index);

      const result = runCheck(STEPS[step]!.run, value === "unset" ? undefined : value);

      expect(result, key).toEqual({ code: STEPS[step]!.code, errors: [`step ${step} ${value}`] });

      // A caller that changes an answer must not change the next one; a frozen answer refuses the change.
      Result.try(() => Reflect.apply(Array.prototype.push, result.errors, ["changed"]));
    });
  },
  { arbitrary: { seed: 119120, runs: REPEAT_RUNS, size: 30 } },
);

afterAll(() => {
  expect(repeats.cases).toBe(capped(REPEAT_RUNS));
  expect(
    repeats.cases === REPEAT_RUNS
      ? unreached(["repeat at once", "repeat after another call", "same value, another step before"], repeats.reached)
      : [],
  ).toEqual([]);
  expect(secrets.cases).toBe(capped(SECRET_RUNS));
  expect(secrets.cases === SECRET_RUNS ? unreached(Leak.literals, secrets.reached) : []).toEqual([]);
  expect(optional.cases).toBe(capped(OPTIONAL_RUNS));
  expect(
    optional.cases === OPTIONAL_RUNS
      ? unreached(
          (Object.keys(OPTIONAL) as (keyof typeof OPTIONAL)[]).flatMap((key) => [
            ...Drawn.literals.map((drawn) => `${key} ${drawn}`),
            ...BAD[OPTIONAL[key]].map((_, index) => `${key} bad ${index}`),
          ]),
          optional.reached,
        )
      : [],
  ).toEqual([]);
  // Each property drew its full count, or the box's cap; only a full count is long enough to reach every class.
  expect(r4.cases).toBe(capped(R4_RUNS));
  expect(r3.cases).toBe(capped(R3_RUNS));
  expect(relations.cases).toBe(capped(RELATION_RUNS));

  expect(r4.cases === R4_RUNS ? unreached(NumberForm.literals, r4.forms) : []).toEqual([]);
  expect(r4.cases === R4_RUNS ? unreached(NumberPlace.literals, r4.places) : []).toEqual([]);
  expect(
    r3.cases === R3_RUNS
      ? unreached(
          [
            ...ReadForm.literals.flatMap((form) => [`${form} listed`, `${form} unlisted`]),
            ...Wrap.literals,
            ...ReadPlace.literals,
          ],
          r3.reached,
        )
      : [],
  ).toEqual([]);
  expect(
    relations.cases === RELATION_RUNS
      ? unreached(["none", ...RELATIONS.map((relation) => relation.bound)], relations.reached)
      : [],
  ).toEqual([]);
});

// R1, the shape of each read: every slot reads its own key, so a swap of two keys is red where the old law's swap of two numbers was.
const R1_SLOTS: Record<string, Edit> = {
  select_job_key: (w) =>
    (w.jobs.select["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).select_set_timeout_minutes }}`),
  select_job_unguarded: (w) =>
    (w.jobs.select["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).select_timeout_minutes }}`),
  step_key: (w) =>
    (stepOf(w, "select", "set")["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).select_timeout_minutes }}`),
  env_most_integration: (w) =>
    (stepOf(w, "select", "set").env.MOST_INTEGRATION = `\${{ fromJSON(vars.CI_CONFIG).most_tooling }}`),
  env_most_tooling: (w) =>
    (stepOf(w, "select", "set").env.MOST_TOOLING = `\${{ fromJSON(vars.CI_CONFIG).most_integration }}`),
  env_limit_integration: (w) =>
    (stepOf(w, "select", "set").env.LIMIT_INTEGRATION = `\${{ fromJSON(vars.CI_CONFIG).limit_tooling }}`),
  env_limit_tooling: (w) =>
    (stepOf(w, "select", "set").env.LIMIT_TOOLING = `\${{ fromJSON(vars.CI_CONFIG).limit_integration }}`),
  env_parallel_missing: (w) => delete stepOf(w, "select", "set").env.MAX_PARALLEL,
  env_parallel_key: (w) =>
    (stepOf(w, "select", "set").env.MAX_PARALLEL = `\${{ fromJSON(vars.CI_CONFIG).most_tooling }}`),
  related_parallel_key: (w) =>
    (w.jobs.related.strategy["max-parallel"] = `\${{ fromJSON(vars.CI_CONFIG).most_tooling }}`),
  related_integration_step: (w) =>
    (stepOf(w, "related", "integration")["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).limit_tooling }}`),
  related_tooling_step: (w) =>
    (stepOf(w, "related", "tooling")["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).limit_integration }}`),
  related_fault_step: (w) =>
    (stepOf(w, "related", "consumer fault")["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).limit_integration }}`),
  related_job_swapped: (w) =>
    (w.jobs.related["timeout-minutes"] =
      `\${{ fromJSON(needs.select.outputs.projects)[matrix.shard] == 'tooling' && fromJSON(vars.CI_CONFIG).related_integration_timeout_minutes || fromJSON(vars.CI_CONFIG).related_tooling_timeout_minutes }}`),
};

it.each(Object.entries(R1_SLOTS))(
  "scenario: R1 or the job-limit law refuses a slot that reads another key, %s",
  (_name, apply) => {
    expect(lintWorkflow(text)).toEqual([]);

    const workflow = parse(text);

    apply(workflow);

    expect(lintWorkflow(JSON.stringify(workflow)).length).toBeGreaterThan(0);
  },
);

// What `literals` reads: the jobs it is given, their env values, `max-parallel` and `timeout-minutes`, steps included, and nothing else.
it("scenario: literals reads only the named jobs, and reports the place of each number", () => {
  const workflow = {
    jobs: {
      held: {
        "timeout-minutes": 20,
        env: { A: 2, B: "x", C: 1, D: 0 },
        strategy: { "max-parallel": 3 },
        steps: [
          { name: "go", env: { E: "4" }, "timeout-minutes": 5 },
          { id: "stop", "timeout-minutes": 1 },
        ],
      },
      other: { "timeout-minutes": 20, env: { A: 2 } },
    },
  };

  expect(literals(workflow, ["held"]).toSorted()).toEqual(
    [
      "held.timeout-minutes",
      "held.env.A",
      "held.strategy.max-parallel",
      "held.steps[go].env.E",
      "held.steps[go].timeout-minutes",
    ].toSorted(),
  );
  expect(literals(workflow, ["other"]).toSorted()).toEqual(["other.env.A", "other.timeout-minutes"]);
  expect(literals(workflow, [])).toEqual([]);
});
