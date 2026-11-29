import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Match, Schema } from "effect";
import { parse } from "yaml";
import { lintConfig, literals, SCHEMA_TEXT } from "./config.ts";

// Today's CI, serving both versions. Covers config.ts's laws R3 to R6 over every file in .github/workflows/: every
// tunable is a key of CI_CONFIG, read in the one exact form, of a key ci-config.json lists, after the check has run, and
// never written out as a number. Each fault is laid on the real workflows and the real schema, so a law that passes
// the real tree and refuses the fault is the one that holds it.

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const PATHS = globSync(".github/workflows/*.yaml", { cwd: ROOT }).toSorted();

type Files = Record<string, any>;

/** The real workflows, parsed with every YAML alias copied out, so an edit to one step changes that step alone. */
const files = (): Files =>
  Object.fromEntries(
    PATHS.map((path) => [path, JSON.parse(JSON.stringify(parse(readFileSync(`${ROOT}${path}`, "utf8"))))]),
  );

const schema = (): any => JSON.parse(SCHEMA_TEXT);

const lint = (w: Files, s: unknown = schema()) =>
  lintConfig(
    Object.entries(w).map(([path, value]) => [path, JSON.stringify(value)] as const),
    JSON.stringify(s),
  );

/** Every error a fault draws, the real tree checked clean first. */
const lintFault = (edit: (w: Files, s: any) => void): string[] => {
  expect(lint(files()), "the real workflows and schema pass before the fault").toEqual([]);

  const w = files();
  const s = schema();
  edit(w, s);

  return lint(w, s);
};

/** The errors one fault draws from one law, `law` as `R3`. */
const refused = (edit: (w: Files, s: any) => void, law: string): string[] =>
  lintFault(edit).filter((error) => error.includes(`: ${law}: `));

const name = (path: string) => path.split("/").at(-1)!;

const key = (k: string) => `\${{ fromJSON(vars.CI_CONFIG).${k} }}`;

const keyOrNone = (k: string) => `\${{ fromJSON(vars.CI_CONFIG || '{}').${k} }}`;

const isCheck = (step: any) => step?.name === "check CI_CONFIG" && step?.run === "node .github/ci/ci-config.mjs";

/** Each job of the real tree: its workflow, its name, and where its check step sits (-1 for none). */
const JOBS = Object.entries(files()).flatMap(([path, w]) =>
  Object.entries(w.jobs as Record<string, any>).map(([job, body]) => ({
    path,
    job,
    check: (body.steps as any[]).findIndex(isCheck),
  })),
);

/** A job drawn by its file first, so a file of one job is drawn as often as a file of many. */
const jobAt = (file: number, job: number) => {
  const path = PATHS[file % PATHS.length]!;
  const here = JOBS.filter((found) => found.path === path);

  return here[job % here.length]!;
};

const CHECKING = JOBS.filter((found) => found.check >= 0);

/** The checking jobs that need no other job, so no earlier job's check stands before their own. */
const FIRST = CHECKING.filter(({ path, job }) => files()[path].jobs[job].needs === undefined);

const BEHIND = JOBS.filter((found) => found.check < 0);

const listed = Object.keys(schema().keys);

const required = listed.filter((k) => schema().keys[k].optional !== true);

const optional = listed.filter((k) => schema().keys[k].optional === true);

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

const unreached = (all: readonly string[], reached: ReadonlySet<string>) => all.filter((item) => !reached.has(item));

const Index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }));

it("vector: the real workflows and ci-config.json pass R3 to R6, every workflow has a job that runs the check, and the schema lists optional keys no workflow reads yet", () => {
  expect(lint(files())).toEqual([]);
  expect(FIRST.length).toBeGreaterThan(0);
  expect(
    FIRST.every((found) => found.check > 0),
    "each first checking job checks out before its check",
  ).toBe(true);
  expect(ASKED.length).toBeGreaterThan(0);
  expect(new Set(CHECKING.map((found) => found.path))).toEqual(new Set(PATHS));
  expect(optional.length).toBeGreaterThan(0);
  expect(BEHIND.length).toBeGreaterThan(0);
});

// ---------------------------------------------------------------- R3, the form of a read and its key

/** How a read of CI_CONFIG is written: the one exact form, or spaced, bracketed or in another letter case. */
const ReadForm = Schema.Literals(["exact", "spaced", "bracket", "case"]);

const Space = Schema.Literals(["", " ", "  ", "\t"]);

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

const readOf = (form: typeof ReadForm.Type, k: string, spaces: readonly string[], flips: readonly boolean[]) => {
  switch (form) {
    case "exact":
      return `fromJSON(vars.CI_CONFIG).${k}`;
    case "bracket":
      return `fromJSON(vars.CI_CONFIG)[${spaces[0]}'${k}'${spaces[1]}]`;
    case "case": {
      const [call, context, variable] = cased(["fromJSON", "vars", "CI_CONFIG"], flips);

      return `${call}(${context}.${variable}).${k}`;
    }

    case "spaced": {
      const gaps = spaces.every((space) => space === "") ? [" ", ...spaces.slice(1)] : spaces;

      return `fromJSON${gaps[0]}(${gaps[1]}vars.CI_CONFIG${gaps[2]})${gaps[3]}.${k}`;
    }
  }
};

const R3_RUNS = runsFor({ fast: 100, full: 200 });

const r3 = { cases: 0, reached: new Set<string>() };

// Plants, each run once on config.ts and restored: the odd-mention check dropped, so only the key list judges (red:
// spaced, bracket and case reads of a listed key); mentions read with letter case kept (red: case reads); the unlisted
// key's check dropped (red: an exact read of an unlisted key); workflows past the first not read (red: every place in
// another file).
it.prop(
  "R3 refuses every read of CI_CONFIG in any workflow but the exact form of a listed key, and names its file and place",
  {
    at: Index,
    form: ReadForm,
    pick: Index,
    listed: Schema.Boolean,
    spaces: Schema.Tuple([Space, Space, Space, Space]),
    flips: Schema.Tuple([Schema.Boolean, Schema.Boolean, Schema.Boolean, Schema.Boolean, Schema.Boolean]),
    wrap: Wrap,
  },
  ({ at, form, pick, listed: isListed, spaces, flips, wrap }) => {
    r3.cases++;

    const { path, job } = jobAt(at, Math.floor(at / PATHS.length));
    const k = isListed ? required[pick % required.length]! : `${required[pick % required.length]}_more`;

    r3.reached.add(`${form} ${isListed ? "listed" : "unlisted"}`);
    r3.reached.add(wrap);
    r3.reached.add(name(path));

    const errors = refused((w) => {
      const step = w[path].jobs[job].steps.at(-1);
      step.env = { ...step.env, EXTRA: WRAPS[wrap](readOf(form, k, spaces, flips)) };
    }, "R3");

    expect(errors.length === 0).toBe(form === "exact" && isListed);
    expect(errors.every((error) => error.startsWith(`${name(path)}: R3: ${job}.steps[`))).toBe(true);
  },
  { arbitrary: { seed: 119120, runs: R3_RUNS, size: 100 } },
);

const KEYS_RUNS = runsFor({ fast: 60, full: 120 });

const keys = { cases: 0, reached: new Set<string>() };

const KeyFault = Schema.Literals([
  "unlist a read key",
  "add a required key",
  "add an optional key",
  "drop an optional key",
]);

const KeyType = Schema.Literals(["count", "switch", "text"]);

// Plants, each run once on config.ts and restored: the unread-key check dropped (red: an added required key passes);
// optional keys held to a read too (red: the real tree, whose turbo keys no workflow reads, and each added optional
// key); the unlisted check dropped (red: unlisting a read key passes).
it.prop(
  "R3 holds the keys read across every workflow to exactly the required keys ci-config.json lists, and lets an optional key wait unread",
  { fault: KeyFault, type: KeyType, pick: Index },
  ({ fault, type, pick }) => {
    keys.cases++;
    keys.reached.add(fault === "add a required key" || fault === "add an optional key" ? `${fault} ${type}` : fault);

    const read = required[pick % required.length]!;

    const added = { count: { type: "count" }, switch: { type: "switch" }, text: { type: "text", format: "slug" } }[
      type
    ];

    const errors = refused((_w, s) => {
      if (fault === "unlist a read key") {
        delete s.keys[read];
        s.relations = s.relations.filter((relation: any) => ![...relation.parts, relation.bound].includes(read));
      } else if (fault === "add a required key") {
        s.keys["probe_unread"] = added;
      } else if (fault === "add an optional key") {
        s.keys["probe_unread"] = { ...added, optional: true };
      } else {
        delete s.keys[optional[pick % optional.length]!];
      }
    }, "R3");

    // An unlisted key is named at each of its reads; an added required key unread, once; an optional one, never.
    const named = (error: string) =>
      Match.value(fault).pipe(
        Match.when("unlist a read key", () => error.includes(`reads ${read}, a key ci-config.json does not list`)),
        Match.when("add a required key", () => error.startsWith("ci-config.json: R3: no workflow reads probe_unread")),
        Match.orElse(() => false),
      );

    const many = fault === "unlist a read key";
    const one = fault === "add a required key";

    expect(errors.every(named), JSON.stringify(errors)).toBe(true);
    expect(many ? errors.length > 0 : errors.length === (one ? 1 : 0), JSON.stringify(errors)).toBe(true);
  },
  { arbitrary: { seed: 119120, runs: KEYS_RUNS, size: 100 } },
);

// ---------------------------------------------------------------- R3 and R5, where a read may sit

/** Where a read is laid, and whether a required key may be read there plain or with `|| '{}'`. */
const PLACES = {
  // A checking job's own limit: only `|| '{}'` runs before its check.
  "checking job limit": { plain: false, orNone: true },
  // A step up to and including the check, by its limit: only `|| '{}'`.
  "step limit before the check": { plain: false, orNone: true },
  // A step before the check, by its env: neither, since only a limit may run unchecked.
  "step env before the check": { plain: false, orNone: false },
  // A step after the check: the plain form only.
  "step after the check": { plain: true, orNone: false },
  // A job that needs a checking job: the plain form only.
  "job behind a check": { plain: true, orNone: false },
  // The workflow's own env, read before any job: neither.
  "workflow env": { plain: false, orNone: false },
} as const;

const Place = Schema.Literals(Object.keys(PLACES) as (keyof typeof PLACES)[]);

const PLACE_RUNS = runsFor({ fast: 120, full: 240 });

const places = { cases: 0, reached: new Set<string>() };

// Plants, each run once on config.ts and restored: R5's `needs` walk made to reach nothing (red: a job behind a check,
// plain); every step of a checking job counted as after the check (red: a step before the check, read plain); the
// `|| '{}'` limit allowed at any place (red: an `|| '{}'` read after the check); the workflow's own fields not read
// (red: the workflow env); the optional key's `|| '{}'` refused (red: an optional key read so after the check).
it.prop(
  "R3 and R5 take a required key's read only where the check has run, plain, or as `|| '{}'` at a checking job's limit or a step's limit up to its check; an optional key takes `|| '{}'` anywhere",
  { place: Place, orNone: Schema.Boolean, optionalKey: Schema.Boolean, at: Index, pick: Index },
  ({ place, orNone, optionalKey, at, pick }) => {
    places.cases++;
    places.reached.add(`${place} ${orNone ? "orNone" : "plain"}`);

    if (optionalKey && orNone) {
      places.reached.add("optional orNone");
    }

    const k = optionalKey ? optional[pick % optional.length]! : required[pick % required.length]!;
    const value = orNone ? keyOrNone(k) : key(k);
    const pool = place === "job behind a check" ? BEHIND : FIRST;
    const { path, job, check } = pool[at % pool.length]!;

    const errors = lintFault((w) => {
      const body = w[path].jobs[job];
      const steps = body.steps as any[];
      // A limit may sit on any step up to the check, the check's own included; an env on a step before it.
      const before = steps[at % (check + 1)];
      const earlier = steps[at % check];

      switch (place) {
        case "checking job limit":
          body["timeout-minutes"] = value;
          break;
        case "step limit before the check":
          before["timeout-minutes"] = value;
          break;
        case "step env before the check":
          earlier.env = { ...earlier.env, EXTRA: value };
          break;
        case "step after the check":
          steps.at(-1).env = { ...steps.at(-1).env, EXTRA: value };
          break;
        case "job behind a check":
          body.env = { ...body.env, EXTRA: value };
          break;
        case "workflow env":
          w[path].env = { ...w[path].env, EXTRA: value };
          break;
      }
    });

    const allowed = optionalKey && orNone ? true : PLACES[place][orNone ? "orNone" : "plain"];

    // A laid limit can replace a key's one read, and R6 reads a job's step limits: only the workflow's own R3 and R5 are
    // judged here, the reads where they sit.
    const judged = errors.filter(
      (error) => error.startsWith(`${name(path)}: R3: `) || error.startsWith(`${name(path)}: R5: `),
    );

    expect(judged.length === 0, `${place} ${value} at ${name(path)} ${job}: ${judged.join("; ")}`).toBe(allowed);
  },
  { arbitrary: { seed: 119120, runs: PLACE_RUNS, size: 100 } },
);

const Misshape = Schema.Literals(["gone", "if", "continue-on-error", "other variable", "other script", "renamed"]);

const SHAPE_RUNS = runsFor({ fast: 60, full: 120 });

const shapes = { cases: 0, reached: new Set<string>() };

// Plants, each run once on config.ts and restored: `isCheck` true for any step named "check CI_CONFIG" (red: if,
// continue-on-error, other variable, other script). The R5 error dropped stays green here, since the job's own
// `|| '{}'` limit then draws R3's error, and is red on the law of where a read may sit.
it.prop(
  "R5 refuses the reads a check step guarded once it is gone or not its one shape, and R3 names a step like it",
  { shape: Misshape, at: Index },
  ({ shape, at }) => {
    shapes.cases++;
    shapes.reached.add(shape);

    const { path, job, check } = CHECKING[at % CHECKING.length]!;

    const errors = lintFault((w) => {
      const steps = w[path].jobs[job].steps as any[];
      const step = steps[check];

      switch (shape) {
        case "gone":
          steps.splice(check, 1);
          break;
        case "if":
          step.if = "github.event_name == 'push'";
          break;
        case "continue-on-error":
          step["continue-on-error"] = true;
          break;
        case "other variable":
          step.env = { CI_CONFIG: `\${{ vars.OTHER }}` };
          break;
        case "other script":
          step.run = "node .github/ci/ci-config.mjs || true";
          break;
        case "renamed":
          step.name = "check the config";
          break;
      }
    }).filter((error) => error.startsWith(`${name(path)}: `));

    // Its job's `|| '{}'` limit is no longer a checking job's, and every read after it waits for no check.
    expect(errors.some((error) => / R[35]: /.test(error) && error.includes(` ${job}`))).toBe(true);
    expect(errors.some((error) => error.includes(`: R3: ${job}'s step`))).toBe(shape !== "gone");
  },
  { arbitrary: { seed: 119120, runs: SHAPE_RUNS, size: 100 } },
);

// ---------------------------------------------------------------- R4, no number written out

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

type Lay = (body: any, value: unknown) => void;

/** Where R4 reads a number in a job, the start of the place its error names, and how a value goes there. */
const NUMBER_PLACES: Record<string, (job: string) => readonly [string, Lay]> = {
  "job limit": (job) => [`${job}.timeout-minutes`, (body, value) => (body["timeout-minutes"] = value)],
  "step limit": (job) => [
    `${job}.steps[probe].timeout-minutes`,
    (body, value) => body.steps.push({ name: "probe", run: "true", "timeout-minutes": value }),
  ],
  "job env": (job) => [`${job}.env.EXTRA`, (body, value) => (body.env = { ...body.env, EXTRA: value })],
  "step env": (job) => [
    `${job}.steps[probe].env.EXTRA`,
    (body, value) => body.steps.push({ name: "probe", run: "true", env: { EXTRA: value } }),
  ],
  "max-parallel": (job) => [
    `${job}.strategy.max-parallel`,
    (body, value) => (body.strategy = { ...body.strategy, "max-parallel": value }),
  ],
  retention: (job) => [
    `${job}.steps[probe].with.retention-days`,
    (body, value) =>
      body.steps.push({
        name: "probe",
        uses: "actions/upload-artifact@v7",
        with: { name: "x", path: "x", "retention-days": value },
      }),
  ],
};

const NumberPlace = Schema.Literals([
  "job limit",
  "step limit",
  "job env",
  "step env",
  "max-parallel",
  "retention",
  "workflow env",
  "vitest flag",
]);

const Flag = Schema.Literals([
  "maxWorkers",
  "minWorkers",
  "testTimeout",
  "hookTimeout",
  "teardownTimeout",
  "maxConcurrency",
]);

const R4_RUNS = runsFor({ fast: 150, full: 300 });

const r4 = { cases: 0, forms: new Set<string>(), places: new Set<string>(), files: new Set<string>() };

// Plants, each run once on config.ts and restored: `literal` reads strings as digits only (red: signed, decimal,
// exponent, hex); expressions not read (red: expression, negative, quoted, fallback); steps not read (red: step limit,
// step env, retention); the workflow's own env not read (red: workflow env); the vitest flags not read (red: each
// flag); retention not read (red: retention).
it.prop(
  "R4 refuses any number past 1 in any workflow, written as YAML, as a string Number() reads or inside an expression, in an env value, a limit, a leg limit, a retention or a vitest limit flag, naming the place",
  {
    number: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 50_000 })),
    form: NumberForm,
    place: NumberPlace,
    flag: Flag,
    at: Index,
    pick: Index,
  },
  ({ number, form, place, flag, at, pick }) => {
    r4.cases++;

    const { path, job } = jobAt(at, pick);
    const shown = written(form, number);

    r4.forms.add(form);
    r4.places.add(place);
    r4.files.add(name(path));

    const errors = refused((w) => {
      const body = w[path].jobs[job];

      if (place === "workflow env") {
        w[path].env = { ...w[path].env, EXTRA: shown };
      } else if (place === "vitest flag") {
        body.steps.push({ name: "probe", run: `pnpm exec vitest run --${flag}=${String(shown).trim()} x.test.ts` });
      } else {
        NUMBER_PLACES[place]!(job)[1](body, shown);
      }
    }, "R4");

    const expected = Match.value(place).pipe(
      Match.when("workflow env", () => "env.env.EXTRA"),
      Match.when("vitest flag", () => `${job}.steps[probe].run --${flag}`),
      Match.orElse((at) => NUMBER_PLACES[at]!(job)[0]),
    );

    expect(errors, `${place} ${String(shown)} at ${name(path)} ${job}`).toEqual([
      `${name(path)}: R4: ${expected} is a number written out; read it from CI_CONFIG (fromJSON(vars.CI_CONFIG).<key>)`,
    ]);
  },
  { arbitrary: { seed: 119120, runs: R4_RUNS, size: 100 } },
);

it("scenario: R4 allows 0 and 1, where they are a switch, an expression with no number, a key's read in a vitest flag, and structure: a shard count equal to the job's own matrix, and a job's own index", () => {
  const edits: ((w: Files) => void)[] = [
    (w) =>
      (w[".github/workflows/plants.yaml"].jobs.plant.env = { SWITCH: 1, OFF: "0", ON: `\${{ 1 }}`, NAME: "tooling 2" }),
    (w) =>
      (w[".github/workflows/plants.yaml"].jobs.plant.env = {
        OTHER: `\${{ github.run_attempt }}`,
        LEG: `\${{ matrix.leg-2 || 'x' }}`,
      }),
    (w) =>
      w[".github/workflows/host.yaml"].jobs.p8.steps.push({
        name: "probe",
        env: { MAX_WORKERS: key("host_max_workers") },
        run: 'pnpm exec vitest run --maxWorkers="$MAX_WORKERS" x.test.ts',
      }),
  ];

  for (const edit of edits) {
    expect(refused(edit, "R4")).toEqual([]);
  }

  // The structure the real tree keeps, held by its own value: a count that is not the matrix's is a number again.
  const sized = (w: Files) =>
    (w[".github/workflows/check.yaml"].jobs.next.steps as any[]).find((step) =>
      /vitest-legs/.test(step.env?.SHARD ?? ""),
    );

  expect(sized(files()), "check.yaml's next job has its sized vitest shard").toBeDefined();
  expect(
    refused((w) => {
      sized(w).env.SHARD = `\${{ matrix.shard }}/\${{ needs.changes.outputs.vitest-legs || 6 }}`;
    }, "R4"),
  ).toEqual([expect.stringContaining("check.yaml: R4: next.steps[")]);
  expect(
    refused((w) => {
      (w[".github/workflows/l11-exercise.yaml"].jobs["slot-3"].steps as any[]).find(
        (step) => step.id === "l11",
      ).env.L11_SLOT = "4";
    }, "R4"),
  ).toEqual([expect.stringContaining("l11-exercise.yaml: R4: slot-3.steps[l11].env.L11_SLOT")]);
});

// What `literals` reads: every job, its env values, `max-parallel` and `timeout-minutes`, steps, retention and vitest flags included.
it("scenario: literals reads every job and the workflow's own env, and reports the place of each number", () => {
  const workflow = {
    env: { TOP: 3 },
    jobs: {
      held: {
        "timeout-minutes": 20,
        env: { A: 2, B: "x", C: 1, D: 0 },
        strategy: { "max-parallel": 3 },
        steps: [
          { name: "go", env: { E: "4" }, "timeout-minutes": 5, run: "vitest run --maxWorkers=2 --testTimeout 9" },
          { id: "keep", with: { "retention-days": 7 } },
        ],
      },
      other: { "timeout-minutes": 20, env: { A: 2 } },
    },
  };

  expect(literals(workflow).toSorted()).toEqual(
    [
      "env.env.TOP",
      "held.timeout-minutes",
      "held.env.A",
      "held.strategy.max-parallel",
      "held.steps[go].env.E",
      "held.steps[go].timeout-minutes",
      "held.steps[go].run --maxWorkers",
      "held.steps[go].run --testTimeout",
      "held.steps[keep].with.retention-days",
      "other.env.A",
      "other.timeout-minutes",
    ].toSorted(),
  );
  expect(literals({})).toEqual([]);
});

// ---------------------------------------------------------------- R6, the schema

const SchemaFault = Schema.Literals([
  "drop a kept relation",
  "loosen a kept relation",
  "drop a job's relation",
  "relation of an unlisted key",
  "relation of an optional key",
  "range upside down",
  "a key of no type the schema knows",
  "not a schema",
]);

const R6_RUNS = runsFor({ fast: 80, full: 160 });

const r6 = { cases: 0, reached: new Set<string>() };

/** The relations PR 2362 set, by their place in the kept schema's list. */
const KEPT = [0, 1, 2, 3];

/** The relations R6 asks of a job whose own limit is one key read, its steps' limits under it: by their bound. */
const JOB_BOUNDS = new Set(
  Object.values(files()).flatMap((w) =>
    Object.values(w.jobs as Record<string, any>).flatMap((body) => {
      const bound = /fromJSON\(vars\.CI_CONFIG(?: \|\| '\{\}')?\)\.([a-z0-9_]+) \}\}$/.exec(
        String(body["timeout-minutes"]),
      )?.[1];

      const timed = (body.steps as any[]).some((step) => step["timeout-minutes"] !== undefined);

      return bound !== undefined && timed && /^\$\{\{ fromJSON/.test(String(body["timeout-minutes"])) ? [bound] : [];
    }),
  ),
);

/** The places of the relations R6 asks of a job, past PR 2362's four. */
const ASKED = schema()
  .relations.map((relation: any, index: number) => [relation, index] as const)
  .filter(([relation, index]: readonly [any, number]) => index >= KEPT.length && JOB_BOUNDS.has(relation.bound))
  .map(([, index]: readonly [any, number]) => index);

// Plants, each run once on config.ts and restored: the kept relations' check dropped (red: drop and loosen a kept
// relation); the per-job relation law dropped (red: a job's relation dropped); a relation's keys not checked (red: an
// unlisted or optional key); the range check dropped (red: range upside down); the schema's keys read with no decode (red:
// a key of no type the schema knows; a key map that is no map still breaks every relation's keys).
it.prop(
  "R6 refuses a schema that drops or loosens one of PR 2362's four relations, drops the relation a job's steps' limits need under its own, relates a key that is not a required count it lists, has a range upside down, or is no schema",
  { fault: SchemaFault, at: Index },
  ({ fault, at }) => {
    r6.cases++;
    r6.reached.add(fault);

    const errors = refused((_w, s) => {
      const kept = KEPT[at % KEPT.length]!;

      switch (fault) {
        case "drop a kept relation":
          s.relations.splice(kept, 1);
          break;
        case "loosen a kept relation":
          s.relations[kept].strict = !s.relations[kept].strict;
          break;
        case "drop a job's relation":
          s.relations.splice(ASKED[at % ASKED.length], 1);
          break;
        case "relation of an unlisted key":
          s.relations[at % s.relations.length].parts.push("probe_unlisted");
          break;
        case "relation of an optional key":
          s.relations[at % s.relations.length].parts.push(optional[at % optional.length]);
          break;
        case "range upside down":
          s.keys[required[at % required.length]!] = { type: "count", minimum: 9, maximum: 3 };
          break;
        case "a key of no type the schema knows":
          // A key no relation names, so only the decode can refuse its type.
          s.keys["host_l13_port"] = { type: "number" };
          break;
        case "not a schema":
          s.keys = [1, 2];
          break;
      }
    }, "R6");

    expect(errors.length, fault).toBeGreaterThan(0);
    expect(errors.every((error) => error.startsWith("ci-config.json: R6: "))).toBe(true);
  },
  { arbitrary: { seed: 119120, runs: R6_RUNS, size: 100 } },
);

afterAll(() => {
  // Each property drew its full count, or the box's cap; only a full count is long enough to reach every class.
  expect(r3.cases).toBe(capped(R3_RUNS));
  expect(keys.cases).toBe(capped(KEYS_RUNS));
  expect(places.cases).toBe(capped(PLACE_RUNS));
  expect(shapes.cases).toBe(capped(SHAPE_RUNS));
  expect(r4.cases).toBe(capped(R4_RUNS));
  expect(r6.cases).toBe(capped(R6_RUNS));

  expect(
    r3.cases === R3_RUNS
      ? unreached(
          [
            ...ReadForm.literals.flatMap((form) => [`${form} listed`, `${form} unlisted`]),
            ...Wrap.literals,
            ...PATHS.map(name),
          ],
          r3.reached,
        )
      : [],
  ).toEqual([]);
  expect(
    keys.cases === KEYS_RUNS
      ? unreached(
          [
            "unlist a read key",
            "drop an optional key",
            ...KeyType.literals.flatMap((type) => [`add a required key ${type}`, `add an optional key ${type}`]),
          ],
          keys.reached,
        )
      : [],
  ).toEqual([]);
  expect(
    places.cases === PLACE_RUNS
      ? unreached(
          [...Place.literals.flatMap((place) => [`${place} plain`, `${place} orNone`]), "optional orNone"],
          places.reached,
        )
      : [],
  ).toEqual([]);
  expect(shapes.cases === SHAPE_RUNS ? unreached(Misshape.literals, shapes.reached) : []).toEqual([]);
  expect(r4.cases === R4_RUNS ? unreached(NumberForm.literals, r4.forms) : []).toEqual([]);
  expect(r4.cases === R4_RUNS ? unreached(NumberPlace.literals, r4.places) : []).toEqual([]);
  expect(r4.cases === R4_RUNS ? unreached(PATHS.map(name), r4.files) : []).toEqual([]);
  expect(r6.cases === R6_RUNS ? unreached(SchemaFault.literals, r6.reached) : []).toEqual([]);
});
