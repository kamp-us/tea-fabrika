// Today's CI, serving both versions. The tunables of check.yaml's turbo job (how long the job and each step may run,
// how many package test tasks run at once and how many workers each one's vitest takes) are keys of one repository
// variable, `CI_CONFIG`, a JSON object, so changing a number needs no commit and no CI run (monorepo M8 moved them here
// from the select and related jobs it deleted). Each key is optional: a read is `fromJSON(vars.CI_CONFIG || '{}').<key>
// || <default>`, so nothing waits on the variable being set, and the default is the one the check step lists. Two laws
// hold that: R3, every read of the variable is a key the turbo job's first step checks, in that one form with that
// step's default, and that step holds the relations between the keys; and R4, no number written out in the job's env
// values, `max-parallel`, `timeout-minutes` or a turbo or vitest count in a `run`, but a read's own default.
import { runInNewContext } from "node:vm";
import { Predicate, Result } from "effect";
import { allSteps, compact, isMap, map, type Rule } from "./shared.ts";

/** The jobs of check.yaml whose tunables are configuration. ci-required keeps its own limit (see R4). */
export const CONFIGURED = ["turbo"] as const;

/** The step that checks the variable: first in the turbo job, and the only place its keys and defaults are listed. */
export const CHECK_STEP = "check CI_CONFIG";

/** A read of one key in any form the key list sees, after `compact`. */
const READ = /fromJSON\(vars\.CI_CONFIG(?:\|\|'\{\}')?\)\.([a-z][a-z_]*)(?![\w-])/g;

/** The one form a read may take, after `compact`: `fromJSON(vars.CI_CONFIG||'{}').<key>||<default>`, a whole default. */
const DEFAULTED = /fromJSON\(vars\.CI_CONFIG\|\|'\{\}'\)\.([a-z][a-z_]*)\|\|(\d+)(?![\w.])/g;

/** Each read in `text` of the one defaulted form: its key and the default it writes. */
const defaultedReads = (text: string): [string, number][] =>
  [...compact(text).matchAll(DEFAULTED)].flatMap((found) =>
    found[1] === undefined ? [] : [[found[1], Number(found[2])] as [string, number]],
  );

/** Any mention of the variable, in any letter case and spacing, by a dot or a bracket. */
const MENTION = /vars\s*(?:\.\s*ci_config|\[\s*'\s*ci_config\s*'\s*\])(?![\w-])/i;

/** The check step's own read of the whole variable, its env value, after `compact`. */
const WHOLE = "vars.CI_CONFIG";

/** Every string in `value`, with the place it sits at, steps named by their name or id. */
const strings = (value: unknown, place: string): { readonly place: string; readonly text: string }[] => {
  if (Predicate.isString(value)) {
    return [{ place, text: value }];
  }

  if (Array.isArray(value)) {
    return value.flatMap((item: unknown, index) => {
      const name = isMap(item) ? (item["name"] ?? item["id"]) : undefined;

      return strings(item, `${place}[${Predicate.isString(name) ? name : String(index)}]`);
    });
  }

  return Object.entries(map(value)).flatMap(([key, item]) => strings(item, `${place}.${key}`));
};

/** The keys `text` reads from CI_CONFIG in the one form the key list sees. */
const keysRead = (text: string): string[] =>
  [...compact(text).matchAll(READ)].flatMap((found) => (found[1] === undefined ? [] : [found[1]]));

/** The keys the check step's script lists, with the default each shows, in the object it names `defaults`. */
const keysListed = (script: unknown): [string, number][] => {
  const body = Predicate.isString(script) ? /const defaults = \{([^}]*)\}/.exec(script)?.[1] : undefined;

  return body === undefined
    ? []
    : [...body.matchAll(/^\s*([a-z][a-z_]*):\s*(\d+),?\s*$/gm)].flatMap((found) =>
        found[1] === undefined ? [] : [[found[1], Number(found[2])]],
      );
};

/**
 * The relations the keys keep, on the values with each missing key at its default: each sum (or product) of `parts` is
 * under `bound`, or at most `bound` when not `strict`; a bound is a key or a fixed number. A step must end before its job
 * does, and the package test tasks at once times each one's vitest workers fit the runner's 4 cores.
 */
const RELATIONS: readonly {
  readonly parts: readonly string[];
  readonly join: "+" | "*";
  readonly bound: string | number;
  readonly strict: boolean;
}[] = [
  { parts: ["turbo_run_timeout_minutes"], join: "+", bound: "turbo_timeout_minutes", strict: true },
  { parts: ["turbo_times_timeout_minutes"], join: "+", bound: "turbo_timeout_minutes", strict: true },
  { parts: ["turbo_test_concurrency", "turbo_test_max_workers"], join: "*", bound: 4, strict: false },
];

/** A relation's keys: its parts, and its bound when that is a key. */
const keysOf = (relation: (typeof RELATIONS)[number]) => [
  ...relation.parts,
  ...(Predicate.isString(relation.bound) ? [relation.bound] : []),
];

/** A relation as the check step names it, `a * b <= 4`. */
const nameOf = (relation: (typeof RELATIONS)[number]) =>
  `${relation.parts.join(` ${relation.join} `)} ${relation.strict ? "<" : "<="} ${relation.bound}`;

/** What the check step's script did: the code it exited with, 0 when it ran to its end, and each line it wrote to stderr. */
interface Checked {
  readonly code: number;
  readonly errors: readonly string[];
}

/** The JavaScript of a step's `node <<'JS'` heredoc, or undefined when the step's run is not one. */
const heredoc = (run: unknown): string | undefined =>
  Predicate.isString(run) ? /^node <<'JS'\n([\s\S]*)\nJS\n?$/.exec(run)?.[1] : undefined;

/** How many answers runCheck keeps: one lint asks a few dozen, so this holds several lints' worth. */
const KEPT = 500;

/** The answers runCheck gave, by script and value, oldest first, so the oldest goes when the map is full. */
const kept = new Map<string, Checked>();

/**
 * Runs the check step's script, the `run` of the step as check.yaml has it, with `value` as `CI_CONFIG` (undefined for
 * unset), in a fresh context with no file system, network or real process, as the runner's Node would run it. The answer
 * depends on the script and the value alone, so a repeat call gives back the answer it kept, frozen.
 */
export const runCheck = (run: unknown, value: string | undefined): Checked => {
  const source = heredoc(run);

  if (source === undefined) {
    return { code: 1, errors: ["the check step's run is not a node <<'JS' heredoc"] };
  }

  const key = JSON.stringify([source, value ?? null]);
  const known = kept.get(key);

  if (known !== undefined) {
    return known;
  }

  const ran = runScript(source, value);
  const answer: Checked = Object.freeze({ code: ran.code, errors: Object.freeze([...ran.errors]) });

  kept.set(key, answer);

  const oldest = kept.keys().next();

  if (kept.size > KEPT && oldest.done !== true) {
    kept.delete(oldest.value);
  }

  return answer;
};

/** One run of the script in a fresh context, as runCheck describes. */
const runScript = (source: string, value: string | undefined): Checked => {
  const errors: string[] = [];

  const exit = { code: 0 };

  const exited = new Error("exit");

  const stand = {
    env: value === undefined ? {} : { CI_CONFIG: value },
    exit: (code: unknown) => {
      exit.code = Predicate.isNumber(code) ? code : 0;

      throw exited;
    },
  };

  const out = { error: (...parts: unknown[]) => errors.push(parts.map(String).join(" ")), log: () => undefined };

  const ran = Result.try((): unknown => runInNewContext(source, { process: stand, console: out }, { timeout: 1000 }));

  // A throw other than the stand-in's exit is the script failing, as the runner's Node would exit 1 on it.
  return Result.isFailure(ran) && ran.failure !== exited
    ? { code: 1, errors: [...errors, String(ran.failure)] }
    : { code: exit.code, errors };
};

/**
 * Whether the check step checks the variable: it passes the defaults it lists, an unset variable and an empty object,
 * and fails when the variable is not a JSON object; when one key is not a whole number from 1, naming that key (a half
 * less, or 0); and, for each relation, when only that relation is broken (its first part raised just past it), naming
 * that relation's keys and no other's.
 */
const holdsRelations = (run: unknown, listed: readonly [string, number][]): boolean => {
  const base: Record<string, number> = Object.fromEntries(listed);

  const broken = (relation: (typeof RELATIONS)[number]) => {
    const [first = "", ...rest] = relation.parts;
    const bound = Predicate.isString(relation.bound) ? (base[relation.bound] ?? 0) : relation.bound;
    const others = rest.map((part) => base[part] ?? 0);

    const past =
      relation.join === "+"
        ? bound - others.reduce((total, part) => total + part, 0) + (relation.strict ? 0 : 1)
        : Math.floor(bound / others.reduce((total, part) => total * part, 1)) + 1;

    return { ...base, [first]: past };
  };

  return (
    runCheck(run, JSON.stringify(base)).code === 0 &&
    runCheck(run, undefined).code === 0 &&
    runCheck(run, "{}").code === 0 &&
    runCheck(run, "[]").code !== 0 &&
    runCheck(run, "not json").code !== 0 &&
    listed.every(([key, value]) =>
      [value - 0.5, 0].every((wrong) => {
        const result = runCheck(run, JSON.stringify({ ...base, [key]: wrong }));

        return result.code !== 0 && result.errors.join("\n").includes(`"${key}"`);
      }),
    ) &&
    RELATIONS.every((relation) => {
      const result = runCheck(run, JSON.stringify(broken(relation)));
      const said = result.errors.join("\n");

      return (
        result.code !== 0 &&
        keysOf(relation).every((key) => said.includes(key)) &&
        RELATIONS.filter((other) => other !== relation).every((other) =>
          other.parts.every((key) => keysOf(relation).includes(key) || !said.includes(key)),
        )
      );
    })
  );
};

/**
 * The keys the check step takes as optional, each with its format, for a later turbo step (PR 2525) that reads them:
 * the cache's URL and its team. No job reads them yet, so a value without them passes.
 */
const OPTIONAL = { turbo_api: "url", turbo_team: "slug" } as const;

/**
 * A value of each format the check takes, and ones it refuses: among them the forms a URL parser would take and the raw
 * string is not, and a URL that carries a user and a password, which the step's output may never show.
 */
const SAMPLES = {
  url: {
    good: "https://turbo-cache.example.workers.dev",
    bad: [
      "http://cache.example.dev",
      "cache.example.dev",
      "https://user:hunter2@cache.example.dev",
      " https://cache.example.dev ",
      "https://cache.exa\tmple.dev",
      "https:cache.example.dev",
      "HTTPS://Cache.Example.DEV",
      "https://cache.example.dev:8443",
      5,
    ],
  },
  slug: { good: "a-team-1", bad: ["A_Team", "a team", 5] },
} as const;

/** The formats the check step knows, each a line `<key>: "<format>",` of its `optional` object. */
const OPTIONAL_LINE = /^([a-z][a-z0-9_]*):\s*"(url|slug)",?$/;

/**
 * The optional keys the check step's script lists, with the format each shows, in the object it names `optional`, and
 * each line of that object R3 cannot read: a key in a format it does not know, or a line in another shape.
 */
const optionalListed = (script: unknown): { readonly listed: [string, string][]; readonly odd: string[] } => {
  const body = Predicate.isString(script) ? /const optional = \{([^}]*)\}/.exec(script)?.[1] : undefined;

  const lines = (body ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

  return {
    listed: lines.flatMap((line) => {
      const found = OPTIONAL_LINE.exec(line);

      return found?.[1] === undefined || found[2] === undefined ? [] : [[found[1], found[2]] as [string, string]];
    }),
    odd: lines.filter((line) => !OPTIONAL_LINE.test(line)),
  };
};

/**
 * Whether the check step takes its optional keys as optional: the listed values pass with each optional key missing
 * or in its format, and fail, naming that key, with one in no format.
 */
const holdsOptional = (run: unknown, listed: readonly [string, number][], optional: readonly [string, string][]) => {
  const base: Record<string, unknown> = Object.fromEntries(listed);
  const format = (kind: string) => (kind === "url" ? SAMPLES.url : SAMPLES.slug);
  const good = Object.fromEntries(optional.map(([key, kind]) => [key, format(kind).good]));

  return (
    runCheck(run, JSON.stringify(base)).code === 0 &&
    runCheck(run, JSON.stringify({ ...base, ...good })).code === 0 &&
    optional.every(([key, kind]) =>
      format(kind).bad.every((bad) => {
        const result = runCheck(run, JSON.stringify({ ...base, ...good, [key]: bad }));
        const said = result.errors.join("\n");

        // The refused value never reaches the public run log, whole or by its user and password.
        const userinfo = Predicate.isString(bad) ? (/\/\/([^@/]*)@/.exec(bad)?.[1] ?? "") : "";

        const shown =
          Predicate.isString(bad) &&
          (said.includes(bad.trim()) || userinfo.split(":").some((part) => part !== "" && said.includes(part)));

        return result.code !== 0 && said.includes(`"${key}"`) && !shown;
      }),
    )
  );
};

/** A number other than 0 and 1, which are switches. */
const counts = (number: number): boolean => !Number.isNaN(number) && number !== 0 && number !== 1;

/** A string `Number()` reads as a number, blank aside. */
const numeric = (text: string): boolean => text.trim() !== "" && counts(Number(text));

/** A number in an expression: decimal, with a fraction or an exponent, or hex, and not part of a name such as `leg-2`. */
const NUMBER = /(?<![\w.]|\w-)(?:0x[0-9a-f]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(?![\w.])/gi;

/** A quoted string in an expression, its `''` an escaped quote. */
const QUOTED = /'((?:[^']|'')*)'/g;

/** Whether an expression's text writes a number out: as a number, or as a quoted string `Number()` reads. */
const numberIn = (expression: string): boolean =>
  [...expression.matchAll(QUOTED)].some((found) => numeric((found[1] ?? "").replaceAll("''", "'"))) ||
  [...expression.replaceAll(QUOTED, "''").matchAll(NUMBER)].some((found) => counts(Number(found[0])));

/**
 * An expression with each defaulted read whose default is the check step's own taken out, so that default is no number
 * written out. Any other default stays, and R4 names it.
 */
const withoutDefaults = (expression: string, defaults: ReadonlyMap<string, number>): string =>
  compact(expression).replaceAll(DEFAULTED, (whole, key: string, given: string) =>
    defaults.get(key) === Number(given) ? "''" : whole,
  );

/** A number written out: as a YAML number, as a string `Number()` reads, or inside an expression, 0 and 1 aside. */
const literal = (value: unknown, defaults: ReadonlyMap<string, number>): boolean =>
  Predicate.isNumber(value)
    ? counts(value)
    : Predicate.isString(value) &&
      (numeric(value) ||
        [...value.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].some((found) =>
          numberIn(withoutDefaults(found[1] ?? "", defaults)),
        ));

/** A turbo or vitest count written into a command: `--concurrency=2`, `--concurrency 2`, `--maxWorkers=2` and the like. */
const COUNT_FLAG = /--(?:concurrency|maxWorkers|max-workers|maxConcurrency|parallel)(?:=|\s+)['"]?\d/;

/**
 * Every number written out in the env values, `strategy.max-parallel` and `timeout-minutes` of `names`' jobs, their steps
 * included, and every count flag in their steps' commands, as `job.place` names, a read's own default aside (`defaults`,
 * the check step's). A workflow's other jobs and its top-level env are not read.
 */
export const literals = (
  workflow: Record<string, unknown>,
  names: readonly string[],
  defaults: ReadonlyMap<string, number> = new Map(),
): string[] =>
  names.flatMap((name) => {
    const job = map(map(workflow["jobs"])[name]);

    const at = (place: string, holder: Record<string, unknown>) => [
      ...Object.entries(map(holder["env"])).flatMap(([key, value]) =>
        literal(value, defaults) ? [`${place}.env.${key}`] : [],
      ),
      ...(literal(holder["timeout-minutes"], defaults) ? [`${place}.timeout-minutes`] : []),
      ...(Predicate.isString(holder["run"]) && COUNT_FLAG.test(holder["run"]) ? [`${place}.run`] : []),
    ];

    return [
      ...at(name, job),
      ...(literal(map(job["strategy"])["max-parallel"], defaults) ? [`${name}.strategy.max-parallel`] : []),
      ...allSteps(job).flatMap((step, index) =>
        at(`${name}.steps[${String(step["name"] ?? step["id"] ?? index)}]`, step),
      ),
    ];
  });

export const configChecks: Rule = ({ jobs }, require) => {
  const turbo = map(jobs["turbo"]);

  const first = map(allSteps(turbo)[0]);

  // R3: the first step of the turbo job checks the variable, reading it with no other input, and lists exactly the keys
  // the job reads, each with its default.
  require(first["name"] === CHECK_STEP &&
    Object.keys(first).length === 3 &&
    JSON.stringify(first["env"]) === JSON.stringify({ CI_CONFIG: `\${{ vars.CI_CONFIG }}` }) &&
    Predicate.isString(first["run"]) &&
    first["run"].includes("repository variable") &&
    first["run"].includes(
      "process.exit(1)",
    ), `R3: the turbo job's first step is "${CHECK_STEP}": it reads vars.CI_CONFIG and fails naming the variable`);

  const found = CONFIGURED.flatMap((name) => strings(jobs[name], name));
  const own = `turbo.steps[${CHECK_STEP}].env.CI_CONFIG`;
  const listed = keysListed(first["run"]);
  const defaults = new Map(listed);

  // R3: every mention of the variable is a defaulted read of a key the check step lists, with its default, so no key is
  // read that the check step does not check, and no read falls back to another number than the one it lists.
  for (const { place, text } of found) {
    const reads = defaultedReads(text);
    const bare = compact(text).replaceAll(DEFAULTED, "");

    require((!MENTION.test(bare) && reads.every(([key, given]) => defaults.get(key) === given)) ||
      (place === own &&
        compact(text) ===
          WHOLE), `R3: ${place} reads CI_CONFIG in another form than fromJSON(vars.CI_CONFIG || '{}').<key> || <the check step's default>`);
  }

  const read = found.flatMap(({ text }) => keysRead(text));
  const names = listed.map(([key]) => key);

  require(names.length > 0 &&
    new Set(names).size === names.length &&
    JSON.stringify([...new Set(read)].toSorted()) ===
      JSON.stringify(
        names.toSorted(),
      ), `R3: the keys ${CHECK_STEP} lists are exactly the keys the turbo job reads from CI_CONFIG`);

  // R3: the optional keys, listed with their format and read by no job yet, each checked only when present.
  // An optional key listed as required too is refused before this: the required list holds whole numbers, which no
  // optional format takes, so the step itself refuses that value and holdsRelations names it.
  const { listed: optional, odd } = optionalListed(first["run"]);

  for (const line of odd) {
    require(false, `R3: ${CHECK_STEP}'s optional list holds a line R3 cannot read, a key in no format it knows: ${line}`);
  }

  require(JSON.stringify(optional.toSorted()) === JSON.stringify(Object.entries(OPTIONAL).toSorted()) &&
    holdsOptional(
      first["run"],
      listed,
      optional,
    ), `R3: ${CHECK_STEP} lists turbo_api, an https URL, and turbo_team, a slug, as optional keys: a missing one passes, one in its format passes, one in no format fails naming it and printing no part of the value`);

  // R3: the check step holds the relations between the keys, failing with the name of the one broken.
  require(holdsRelations(
    first["run"],
    listed,
  ), `R3: ${CHECK_STEP} passes its defaults, an unset variable and an empty one, refuses one that is no JSON object, and fails, naming it, a key that is no whole number from 1 or a value that breaks one of ${RELATIONS.map(nameOf).join(", ")}`);

  // R4: no number written out in the job's env values, max-parallel, timeout-minutes or a command's count flag, 0, 1 and
  // a read's own default aside.
  for (const found of literals({ jobs }, CONFIGURED, defaults)) {
    require(false, `R4: ${found} is a number written out; read it from CI_CONFIG (fromJSON(vars.CI_CONFIG || '{}').<key> || <default>)`);
  }
};
