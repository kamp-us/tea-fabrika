// Today's CI, serving both versions. The tunables of check.yaml's select and related jobs (how many legs, how long a
// job or a step may run, how many legs run at once) are keys of one repository variable, `CI_CONFIG`, a JSON object, so
// changing a number needs no commit and no CI run. Two laws hold that: R3, every read of the variable is a key the
// select job's first step checks, and R4, no number written out in those jobs' env values, `max-parallel` or
// `timeout-minutes`.
import { Predicate } from "effect";
import { allSteps, compact, map, type Rule } from "./shared.ts";

/** The jobs of check.yaml whose tunables are configuration. Its other jobs keep their own limits (see R4). */
export const CONFIGURED = ["select", "related"] as const;

/** The step that checks the variable: first in the select job, and the only place its keys are listed. */
export const CHECK_STEP = "check CI_CONFIG";

/** What reads one key: `${{ fromJSON(vars.CI_CONFIG).<key> }}`, with nothing else in it, spaced any way around its operators. */
export const readsKey = (value: unknown, key: string): boolean => compact(value) === `fromJSON(vars.CI_CONFIG).${key}`;

/**
 * The select job's own `timeout-minutes` is read before any step runs, when the variable may be unset: `|| '{}'` lets the job
 * start so its first step can fail with the variable's name. It is the only read that may have it.
 */
export const readsKeyOrNone = (value: unknown, key: string): boolean =>
  compact(value) === `fromJSON(vars.CI_CONFIG||'{}').${key}`;

const KEYS = /fromJSON\(vars\.CI_CONFIG(?:\s*\|\|\s*'\{\}')?\)\.([a-z][a-z_]*)/g;

/** Every key the text reads from CI_CONFIG. */
export const keysRead = (text: string): string[] => [
  ...new Set([...text.matchAll(KEYS)].flatMap((found) => (found[1] === undefined ? [] : [found[1]]))),
];

/** The keys the check step's script lists, in the object it names `keys`. */
const keysListed = (script: unknown): string[] => {
  const body = Predicate.isString(script) ? /const keys = \{([^}]*)\}/.exec(script)?.[1] : undefined;

  return body === undefined
    ? []
    : [...body.matchAll(/^\s*([a-z][a-z_]*):\s*\d+,?\s*$/gm)].flatMap((found) =>
        found[1] === undefined ? [] : [found[1]],
      );
};

/** A number written out, as a YAML number or as a string of digits, other than 0 and 1, which are switches. */
const literal = (value: unknown): boolean => {
  const number = Predicate.isNumber(value)
    ? value
    : Predicate.isString(value) && /^\s*\d+(?:\.\d+)?\s*$/.test(value)
      ? Number(value)
      : undefined;

  return number !== undefined && number !== 0 && number !== 1;
};

/**
 * Every number written out in the env values, `strategy.max-parallel` and `timeout-minutes` of `names`' jobs, their steps
 * included, as `job.place` names. A workflow's other jobs and its top-level env are not read.
 */
export const literals = (workflow: Record<string, unknown>, names: readonly string[]): string[] =>
  names.flatMap((name) => {
    const job = map(map(workflow["jobs"])[name]);

    const at = (place: string, holder: Record<string, unknown>) => [
      ...Object.entries(map(holder["env"])).flatMap(([key, value]) => (literal(value) ? [`${place}.env.${key}`] : [])),
      ...(literal(holder["timeout-minutes"]) ? [`${place}.timeout-minutes`] : []),
    ];

    return [
      ...at(name, job),
      ...(literal(map(job["strategy"])["max-parallel"]) ? [`${name}.strategy.max-parallel`] : []),
      ...allSteps(job).flatMap((step, index) =>
        at(`${name}.steps[${String(step["name"] ?? step["id"] ?? index)}]`, step),
      ),
    ];
  });

export const configChecks: Rule = ({ jobs }, require) => {
  const select = map(jobs["select"]);

  const first = map(allSteps(select)[0]);

  // R3: the first step of the select job checks the variable, reading it with no other input, and lists exactly the keys the two jobs read.
  require(first["name"] === CHECK_STEP &&
    Object.keys(first).length === 3 &&
    JSON.stringify(first["env"]) === JSON.stringify({ CI_CONFIG: `\${{ vars.CI_CONFIG }}` }) &&
    Predicate.isString(first["run"]) &&
    first["run"].includes("repository variable is missing or lacks") &&
    first["run"].includes(
      "process.exit(1)",
    ), `R3: the select job's first step is "${CHECK_STEP}": it reads vars.CI_CONFIG and fails naming the variable`);

  const read = CONFIGURED.flatMap((name) => keysRead(JSON.stringify(jobs[name])));
  const listed = keysListed(first["run"]);

  require(listed.length > 0 &&
    new Set(listed).size === listed.length &&
    JSON.stringify([...new Set(read)].toSorted()) ===
      JSON.stringify(
        listed.toSorted(),
      ), `R3: the keys ${CHECK_STEP} lists are exactly the keys the select and related jobs read from CI_CONFIG`);

  // R4: no number written out in those jobs' env values, max-parallel and timeout-minutes, 0 and 1 aside.
  for (const found of literals({ jobs }, CONFIGURED)) {
    require(false, `R4: ${found} is a number written out; read it from CI_CONFIG (fromJSON(vars.CI_CONFIG).<key>)`);
  }
};
