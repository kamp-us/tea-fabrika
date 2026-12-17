import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { DEPTH_VARIABLE, runsFor } from "@kalfa/quality/vitest";
import { Schema } from "effect";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { parse, stringify } from "yaml";

// Today's CI, serving both versions. The test depth has two names while two readers exist (ticket 2743):
// `@kalfa/quality/vitest` reads `DEPTH_VARIABLE`, and `@kampus/vitest` (fabrika/) reads the old name. D1 holds the reader
// of a workflow's steps over drawn workflows; D2 holds that every step of every real workflow and composite action
// runs with the two names equal (both unset counts), and that the schedule's full run sets them to `full`; D3 asks
// turbo's own dry run whether the task gets the kalfa name and hashes it with the old one's value. Each plant was run
// once and undone, and is named in the commit body.

const repo = join(import.meta.dirname, "..", "..");

// The old name: @kampus/vitest (fabrika/) reads it and exports no constant for it.
const OLD = "FABRIKA_TEST_DEPTH";

/** A name's value as a step reads it: unset is `undefined`, a YAML scalar is read as its text. */
type Setting = string | undefined;

type Level = "workflow" | "job" | "step";

/** What one step runs with, as GitHub merges `env`: the workflow's, then the job's, then the step's. */
type StepRead =
  | { readonly _tag: "agree"; readonly job: string; readonly step: string; readonly depth: Setting }
  | {
      readonly _tag: "differ";
      readonly job: string;
      readonly step: string;
      readonly old: Setting;
      readonly kalfa: Setting;
    }
  | {
      readonly _tag: "unreadable";
      readonly job: string;
      readonly step: string;
      readonly level: Level;
    };

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** One level's `env`: none is an empty map, a map is read, anything else (an expression) cannot be read. */
const envOf = (holder: unknown): Fields | "unreadable" => {
  const env = isFields(holder) ? holder["env"] : undefined;

  if (env === undefined || env === null) {
    return {};
  }

  return isFields(env) ? env : "unreadable";
};

/** A value as GitHub hands it to the step: `true` and `"true"` are the same text. */
const text = (value: unknown): string => (value === null ? "" : String(value));

/** A name's value after the merge: the most specific level that sets it wins. */
const merged = (name: string, levels: readonly Fields[]): Setting => {
  const setter = levels.findLast((level) => Object.hasOwn(level, name));

  return setter === undefined ? undefined : text(setter[name]);
};

/** A step's label: its `name`, else its `id`, else what it `uses`, else its place. */
const labelOf = (step: unknown, index: number): string => {
  const fields = isFields(step) ? step : {};
  const label = fields["name"] ?? fields["id"] ?? fields["uses"];

  return label === undefined ? `#${index}` : text(label);
};

/** Each step of one parsed workflow, or of one composite action (one job of `runs.steps`, no outer `env`), read. */
const readSteps = (workflow: unknown): readonly StepRead[] => {
  const document = isFields(workflow) ? workflow : {};
  const runs = isFields(document["runs"]) ? document["runs"] : undefined;
  const jobs: Fields =
    runs === undefined ? (isFields(document["jobs"]) ? document["jobs"] : {}) : { action: runs };
  const top = runs === undefined ? envOf(document) : {};

  return Object.entries(jobs).flatMap(([job, body]) => {
    const steps = isFields(body) && Array.isArray(body["steps"]) ? body["steps"] : [];
    const middle = runs === undefined ? envOf(body) : {};

    return steps.map((stepBody, index): StepRead => {
      const step = labelOf(stepBody, index);
      const own = envOf(stepBody);
      const levels = [
        ["workflow", top],
        ["job", middle],
        ["step", own],
      ] as const;
      const blind = levels.find(([, env]) => env === "unreadable");

      if (blind !== undefined) {
        return { _tag: "unreadable", job, step, level: blind[0] };
      }

      const maps = levels.flatMap(([, env]) => (env === "unreadable" ? [] : [env]));
      const old = merged(OLD, maps);
      const kalfa = merged(DEPTH_VARIABLE, maps);

      return old === kalfa
        ? { _tag: "agree", job, step, depth: old }
        : { _tag: "differ", job, step, old, kalfa };
    });
  });
};

// D1's draws. Each is one workflow with one job, `j`, and one or two steps, `s1` and `s2`, built from a class whose
// answer is known, then written as YAML and parsed again, as a real file is read.

type Class = "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i";

type Value = string | boolean;

/** A depth value as a workflow may spell it: the two words, an expression, and a YAML boolean. */
const Value: fc.Arbitrary<Value> = fc.constantFrom<Value>(
  "fast",
  "full",
  "${{ matrix.depth }}",
  true,
);

const LEVELS: readonly Level[] = ["workflow", "job", "step"];

const AnyLevel = fc.constantFrom(...LEVELS);

/** Other env keys, which the law must not read as either name. */
const Noise = fc.dictionary(
  fc.stringMatching(/^[A-Z][A-Z_]{0,8}$/).filter((name) => name !== OLD && name !== DEPTH_VARIABLE),
  fc.constantFrom<Value>("1", "x", true),
  { maxKeys: 2 },
);

type Draw = {
  readonly kind: Class;
  readonly workflow: Fields;
  readonly expected: readonly StepRead[];
  /** Set on a pinned example only, so the count of classes drawn reads the generated draws alone. */
  readonly pinned?: true;
};

/** One level's settings: name to value, or an expression in place of the map. */
type Env = Record<string, Value> | string;

type Placement = { readonly workflow: Env; readonly job: Env; readonly steps: readonly Env[] };

const STEP_NAMES = ["s1", "s2"] as const;

/** A workflow from what each level sets, with the noise spread over the levels that are maps. */
const build = (placement: Placement, noise: Record<string, Value>): Fields => {
  const withNoise = (env: Env): Env => (typeof env === "string" ? env : { ...noise, ...env });

  return {
    env: withNoise(placement.workflow),
    jobs: {
      j: {
        env: withNoise(placement.job),
        steps: placement.steps.map((env, index) => ({
          name: STEP_NAMES[index],
          env: withNoise(env),
          run: "true",
        })),
      },
    },
  };
};

/** Each level of a workflow of `count` steps, empty. */
const empty = (count: number): Placement => ({
  workflow: {},
  job: {},
  steps: Array.from({ length: count }, () => ({})),
});

/** `placement` with `name` set to `value` at `level` (on every step, for the step level). */
const put = (placement: Placement, level: Level, name: string, value: Value): Placement => {
  const add = (env: Env): Env => (typeof env === "string" ? env : { ...env, [name]: value });

  return level === "workflow"
    ? { ...placement, workflow: add(placement.workflow) }
    : level === "job"
      ? { ...placement, job: add(placement.job) }
      : { ...placement, steps: placement.steps.map(add) };
};

const norm = (value: Value): string => String(value);

const agreeAll = (count: number, depth: Setting): StepRead[] =>
  STEP_NAMES.slice(0, count).map((step) => ({ _tag: "agree", job: "j", step, depth }));

const differAll = (count: number, old: Setting, kalfa: Setting): StepRead[] =>
  STEP_NAMES.slice(0, count).map((step) => ({ _tag: "differ", job: "j", step, old, kalfa }));

const Count = fc.constantFrom(1, 2);

const Draws: fc.Arbitrary<Draw> = fc.oneof(
  // (a) both names, the same value, at the same level
  fc
    .record({ count: Count, level: AnyLevel, value: Value, noise: Noise })
    .map(({ count, level, value, noise }) => ({
      kind: "a" as const,
      workflow: build(
        put(put(empty(count), level, OLD, value), level, DEPTH_VARIABLE, value),
        noise,
      ),
      expected: agreeAll(count, norm(value)),
    })),
  // (b) both names, the same value, at different levels: reaches the merge across levels
  fc
    .record({
      count: Count,
      levels: fc.uniqueArray(AnyLevel, { minLength: 2, maxLength: 2 }),
      value: Value,
      noise: Noise,
    })
    .map(({ count, levels: [oldAt = "workflow", kalfaAt = "step"], value, noise }) => ({
      kind: "b" as const,
      workflow: build(
        put(put(empty(count), oldAt, OLD, value), kalfaAt, DEPTH_VARIABLE, value),
        noise,
      ),
      expected: agreeAll(count, norm(value)),
    })),
  // (c) the old name set, the kalfa name nowhere: reaches the presence check
  fc
    .record({ count: Count, level: AnyLevel, value: Value, noise: Noise })
    .map(({ count, level, value, noise }) => ({
      kind: "c" as const,
      workflow: build(put(empty(count), level, OLD, value), noise),
      expected: differAll(count, norm(value), undefined),
    })),
  // (d) both set, different values: passes presence, reaches the equality
  fc
    .record({
      count: Count,
      oldAt: AnyLevel,
      kalfaAt: AnyLevel,
      values: fc.uniqueArray(Value, { minLength: 2, maxLength: 2, selector: norm }),
      noise: Noise,
    })
    .map(({ count, oldAt, kalfaAt, values: [old = "fast", kalfa = "full"], noise }) => ({
      kind: "d" as const,
      workflow: build(
        put(put(empty(count), oldAt, OLD, old), kalfaAt, DEPTH_VARIABLE, kalfa),
        noise,
      ),
      expected: differAll(count, norm(old), norm(kalfa)),
    })),
  // (e) both set equal at the job; one step sets one name again to another value: reaches precedence
  fc
    .record({
      values: fc.uniqueArray(Value, { minLength: 2, maxLength: 2, selector: norm }),
      which: fc.constantFrom(OLD, DEPTH_VARIABLE),
      at: fc.constantFrom(0, 1),
      noise: Noise,
    })
    .map(({ values: [value = "fast", other = "full"], which, at, noise }) => {
      const base = put(put(empty(2), "job", OLD, value), "job", DEPTH_VARIABLE, value);
      const steps = base.steps.map((env, index) => (index === at ? { [which]: other } : env));

      return {
        kind: "e" as const,
        workflow: build({ ...base, steps }, noise),
        expected: STEP_NAMES.map((step, index): StepRead => {
          if (index !== at) {
            return { _tag: "agree", job: "j", step, depth: norm(value) };
          }

          return which === OLD
            ? { _tag: "differ", job: "j", step, old: norm(other), kalfa: norm(value) }
            : { _tag: "differ", job: "j", step, old: norm(value), kalfa: norm(other) };
        }),
      };
    }),
  // (f) the kalfa name set, the old one nowhere: the two-way rule
  fc
    .record({ count: Count, level: AnyLevel, value: Value, noise: Noise })
    .map(({ count, level, value, noise }) => ({
      kind: "f" as const,
      workflow: build(put(empty(count), level, DEPTH_VARIABLE, value), noise),
      expected: differAll(count, undefined, norm(value)),
    })),
  // (g) one level's env is an expression, the others draw like (a): reaches the shape check
  fc
    .record({
      count: Count,
      levels: fc.uniqueArray(AnyLevel, { minLength: 2, maxLength: 2 }),
      value: Value,
      noise: Noise,
    })
    .map(({ count, levels: [blind = "job", setAt = "step"], value, noise }) => {
      const set = put(put(empty(count), setAt, OLD, value), setAt, DEPTH_VARIABLE, value);
      const expression = "${{ fromJSON(inputs.env) }}";
      const placement: Placement =
        blind === "workflow"
          ? { ...set, workflow: expression }
          : blind === "job"
            ? { ...set, job: expression }
            : { ...set, steps: set.steps.map(() => expression) };

      return {
        kind: "g" as const,
        workflow: build(placement, noise),
        expected: STEP_NAMES.slice(0, count).map((step): StepRead => ({
          _tag: "unreadable",
          job: "j",
          step,
          level: blind,
        })),
      };
    }),
  // (h) neither name anywhere, other keys present
  fc.record({ count: Count, noise: Noise }).map(({ count, noise }) => ({
    kind: "h" as const,
    workflow: build(empty(count), noise),
    expected: agreeAll(count, undefined),
  })),
  // (i) the same value spelled two ways GitHub reads alike, a YAML boolean and its quoted text: reaches the normalizing
  fc
    .record({
      count: Count,
      oldAt: AnyLevel,
      kalfaAt: AnyLevel,
      quotedOld: fc.boolean(),
      noise: Noise,
    })
    .map(({ count, oldAt, kalfaAt, quotedOld, noise }) => ({
      kind: "i" as const,
      workflow: build(
        put(
          put(empty(count), oldAt, OLD, quotedOld ? "true" : true),
          kalfaAt,
          DEPTH_VARIABLE,
          quotedOld ? true : "true",
        ),
        noise,
      ),
      expected: agreeAll(count, "true"),
    })),
);

it("D1: property: readSteps answers each drawn workflow as its class says, and every class is drawn by the generator", () => {
  const kinds = new Set<Class>();
  const pinned = (kind: Class, placement: Placement, expected: readonly StepRead[]): [Draw] => [
    { kind, workflow: build(placement, {}), expected, pinned: true },
  ];

  fc.assert(
    fc.property(Draws, ({ kind, workflow, expected, pinned: example }) => {
      if (example === undefined) {
        kinds.add(kind);
      }

      expect({ kind, read: readSteps(parse(stringify(workflow))) }).toEqual({
        kind,
        read: expected,
      });
    }),
    {
      seed: 2743,
      numRuns: runsFor({ fast: 50, full: 500 }),
      examples: [
        // pinned: one per class
        pinned(
          "a",
          put(put(empty(1), "job", OLD, "full"), "job", DEPTH_VARIABLE, "full"),
          agreeAll(1, "full"),
        ),
        pinned(
          "b",
          put(put(empty(1), "workflow", OLD, "full"), "step", DEPTH_VARIABLE, "full"),
          agreeAll(1, "full"),
        ),
        pinned("c", put(empty(1), "job", OLD, "full"), differAll(1, "full", undefined)),
        pinned(
          "d",
          put(put(empty(1), "job", OLD, "full"), "step", DEPTH_VARIABLE, "fast"),
          differAll(1, "full", "fast"),
        ),
        pinned(
          "e",
          {
            ...put(put(empty(2), "job", OLD, "full"), "job", DEPTH_VARIABLE, "full"),
            steps: [{ [DEPTH_VARIABLE]: "fast" }, {}],
          },
          [
            { _tag: "differ", job: "j", step: "s1", old: "full", kalfa: "fast" },
            { _tag: "agree", job: "j", step: "s2", depth: "full" },
          ],
        ),
        pinned("f", put(empty(1), "step", DEPTH_VARIABLE, "full"), differAll(1, undefined, "full")),
        pinned(
          "g",
          {
            ...put(put(empty(1), "step", OLD, "full"), "step", DEPTH_VARIABLE, "full"),
            job: "${{ x }}",
          },
          [{ _tag: "unreadable", job: "j", step: "s1", level: "job" }],
        ),
        pinned("h", empty(2), agreeAll(2, undefined)),
        pinned(
          "i",
          put(put(empty(1), "workflow", OLD, true), "job", DEPTH_VARIABLE, "true"),
          agreeAll(1, "true"),
        ),
      ],
    },
  );

  expect([...kinds].toSorted()).toEqual(["a", "b", "c", "d", "e", "f", "g", "h", "i"]);
});

it("format: a quoted and a bare `full` read alike, and a step is labeled by name, id, uses, then place", () => {
  const read = readSteps(
    parse(
      [
        "runs:",
        "  using: composite",
        "  steps:",
        "    - id: one",
        "      env: { FABRIKA_TEST_DEPTH: full, " + DEPTH_VARIABLE + ': "full" }',
        "    - uses: ./x",
        "    - run: echo",
      ].join("\n"),
    ),
  );

  expect(read).toEqual([
    { _tag: "agree", job: "action", step: "one", depth: "full" },
    { _tag: "agree", job: "action", step: "./x", depth: undefined },
    { _tag: "agree", job: "action", step: "#2", depth: undefined },
  ]);
});

/** Every workflow and composite action of this repo, by path from the root. */
const ciFiles = (): string[] =>
  globSync([".github/workflows/*.{yaml,yml}", ".github/actions/*/action.{yaml,yml}"], {
    cwd: repo,
  }).toSorted();

it("D2: every step of every workflow and composite action runs with the two depth names equal, and the schedule's tests job runs at full", () => {
  const files = ciFiles();
  const reads = files.flatMap((file) =>
    readSteps(parse(readFileSync(join(repo, file), "utf8"))).map((read) => ({ file, ...read })),
  );

  expect(files, "the law reads the real workflows").toContain(".github/workflows/scheduled.yaml");
  expect(
    reads.filter((read) => read._tag !== "agree"),
    "each step that runs with the two names apart, or with an env the law cannot read",
  ).toEqual([]);
  expect(
    reads.some(
      (read) =>
        read.file === ".github/workflows/scheduled.yaml" &&
        read.job === "tests" &&
        read._tag === "agree" &&
        read.depth === "full",
    ),
    "a step of scheduled.yaml's tests job runs at full depth",
  ).toBe(true);
});

/** The part of turbo's dry run the law reads: each name it hands the task and hashes, as `NAME=<sha256 of value>`. */
const DryRun = Schema.Struct({
  globalCacheInputs: Schema.Struct({
    environmentVariables: Schema.Struct({ configured: Schema.Array(Schema.String) }),
  }),
});

it("D3: turbo hands @kalfa/quality's test task the kalfa depth name and hashes it with the old name's value", () => {
  const quality = Schema.decodeUnknownSync(Schema.Struct({ name: Schema.String }))(
    createRequire(import.meta.url)("@kalfa/quality/package.json"),
  );
  const dry = spawnSync(
    process.execPath,
    [
      join(repo, "node_modules/turbo/bin/turbo"),
      "run",
      "test",
      `--filter=${quality.name}`,
      "--dry=json",
    ],
    {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...process.env,
        [OLD]: "full",
        [DEPTH_VARIABLE]: "full",
        TURBO_TELEMETRY_DISABLED: "1",
      },
    },
  );

  expect(dry.status, dry.stderr).toBe(0);
  const configured = Schema.decodeUnknownSync(Schema.fromJsonString(DryRun))(dry.stdout)
    .globalCacheInputs.environmentVariables.configured;
  const hashOf = (name: string) =>
    configured.find((entry) => entry.startsWith(`${name}=`))?.slice(name.length + 1);

  expect(hashOf(OLD), `turbo hashes ${OLD}`).toBeDefined();
  expect(hashOf(DEPTH_VARIABLE), `turbo hashes ${DEPTH_VARIABLE} as it does ${OLD}`).toBe(
    hashOf(OLD),
  );
});
