// Today's CI, serving both versions. check.yaml writes no number: each tunable is a key of the CI_CONFIG repository
// variable, with its default beside it in .github/ci/config.mjs, and the `config` job resolves them and hands each on as
// an output, which the turbo job reads (monorepo M8). Two laws hold that. R3: the config job reads the variable, runs
// config.mjs and outputs exactly its keys; no other place reads the variable; and every read of a config output names a
// key config.mjs resolves. R4: no number written out in any job's timeouts, `max-parallel`, env values or action
// inputs, in a command's count flag, or as a `||` fallback, 0 and 1 (switches) aside.
import { Predicate, Record as Rec } from "effect";
import { defaults } from "../config.mjs";
import { allSteps, compact, isMap, map, type Rule } from "./shared.ts";

/** The job that resolves CI_CONFIG, and its one step that runs config.mjs. */
export const CONFIG_JOB = "config";

const RESOLVE = "node .github/ci/config.mjs";

/** The keys config.mjs resolves, each with its default. */
const KEYS = Rec.keys(defaults);

/** Whether `text` names a key config.mjs resolves. */
const isKey = (text: string): text is (typeof KEYS)[number] => Object.hasOwn(defaults, text);

/** Any mention of the variable, in any letter case and spacing, by a dot or a bracket. */
const MENTION = /vars\s*(?:\.\s*ci_config|\[\s*'\s*ci_config\s*'\s*\])(?![\w-])/i;

/** A read of the config job's outputs, after `compact`, by a dot: the key it names. */
const OUTPUT = /needs\.config\.outputs\.([a-zA-Z_][\w-]*)/g;

/** Any read of the config job's outputs, by a dot or a bracket, whatever it names. */
const ANY_OUTPUT = /needs\s*(?:\.\s*config|\[\s*'config'\s*\])\s*(?:\.\s*outputs|\[\s*'outputs'\s*\])/i;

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

/** A number written out: as a YAML number, as a string `Number()` reads, or inside an expression, 0 and 1 aside. */
const literal = (value: unknown): boolean =>
  Predicate.isNumber(value)
    ? counts(value)
    : Predicate.isString(value) &&
      (numeric(value) || [...value.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].some((found) => numberIn(found[1] ?? "")));

/** A `||` that falls back to a number, in any expression: the default belongs in config.mjs. */
const FALLBACK = /\|\|\s*'?\s*[-+]?(?:\d|\.\d)/;

/** A turbo or vitest count written into a command: `--concurrency=2`, `--concurrency 2`, `--maxWorkers=2` and the like. */
const COUNT_FLAG = /--(?:concurrency|maxWorkers|max-workers|maxConcurrency|parallel)(?:=|\s+)['"]?\d/;

/**
 * Every number written out in a job of `workflow`: its and its steps' `timeout-minutes`, its `strategy.max-parallel`,
 * its and its steps' env values, its steps' action inputs (`with`), and a count flag in a step's command, as
 * `job.place` names; and every `||` that falls back to a number anywhere in the workflow.
 */
export const literals = (workflow: Record<string, unknown>): string[] => [
  ...Rec.toEntries(map(workflow["jobs"])).flatMap(([name, value]) => {
    const job = map(value);

    const at = (place: string, holder: Record<string, unknown>) => [
      ...Object.entries(map(holder["env"])).flatMap(([key, item]) => (literal(item) ? [`${place}.env.${key}`] : [])),
      ...Object.entries(map(holder["with"])).flatMap(([key, item]) => (literal(item) ? [`${place}.with.${key}`] : [])),
      ...(literal(holder["timeout-minutes"]) ? [`${place}.timeout-minutes`] : []),
      ...(Predicate.isString(holder["run"]) && COUNT_FLAG.test(holder["run"]) ? [`${place}.run`] : []),
    ];

    return [
      ...at(name, job),
      ...(literal(map(job["strategy"])["max-parallel"]) ? [`${name}.strategy.max-parallel`] : []),
      ...allSteps(job).flatMap((step, index) =>
        at(`${name}.steps[${String(step["name"] ?? step["id"] ?? index)}]`, step),
      ),
    ];
  }),
  ...strings(workflow, "check.yaml")
    .filter(({ text }) => [...text.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].some((found) => FALLBACK.test(found[1] ?? "")))
    .map(({ place }) => `${place} (a || fallback)`),
];

export const configChecks: Rule = ({ workflow, jobs }, require) => {
  const config = map(jobs[CONFIG_JOB]);
  const steps = allSteps(config);
  const resolve = steps.filter((step) => step["run"] === RESOLVE);
  const expected = Object.fromEntries(KEYS.map((key) => [key, `\${{ steps.resolve.outputs.${key} }}`]));

  // R3: the config job runs config.mjs once, as the step `resolve`, on the variable alone, with no other job before it and
  // no condition, and outputs exactly the keys config.mjs resolves.
  require(CONFIG_JOB in jobs &&
    !("needs" in config) &&
    !("if" in config) &&
    resolve.length === 1 &&
    resolve[0]?.["id"] === "resolve" &&
    JSON.stringify(resolve[0]?.["env"]) === JSON.stringify({ CI_CONFIG: `\${{ vars.CI_CONFIG }}` }) &&
    !("if" in (resolve[0] ?? {})) &&
    !(
      "continue-on-error" in (resolve[0] ?? {})
    ), `R3: the ${CONFIG_JOB} job runs ${RESOLVE} once, as the step resolve, on vars.CI_CONFIG alone, on every event`);
  require(JSON.stringify(map(config["outputs"])) ===
    JSON.stringify(
      expected,
    ), `R3: the ${CONFIG_JOB} job outputs exactly the keys config.mjs resolves: ${KEYS.join(", ")}`);

  // R3: no other place reads the variable, and every read of a config output names a key config.mjs resolves.
  const found = strings(workflow, "check.yaml");
  const label = resolve[0]?.["name"] ?? resolve[0]?.["id"];
  const own = `check.yaml.jobs.${CONFIG_JOB}.steps[${String(label)}].env.CI_CONFIG`;
  const read = new Set<string>();

  for (const { place, text } of found) {
    require(!MENTION.test(compact(text)) ||
      place === own, `R3: ${place} reads CI_CONFIG; only the ${CONFIG_JOB} job's resolve step may`);

    const keys = [...compact(text).matchAll(OUTPUT)].flatMap((match) => (match[1] === undefined ? [] : [match[1]]));
    const left = compact(text).replaceAll(OUTPUT, "");

    for (const key of keys) {
      read.add(key);
      require(isKey(key), `R3: ${place} reads the ${CONFIG_JOB} output ${key}, which config.mjs does not resolve`);
    }

    require(!ANY_OUTPUT.test(
      left,
    ), `R3: ${place} reads the ${CONFIG_JOB} outputs in another form than needs.config.outputs.<key>`);
  }

  // R3: every key config.mjs resolves is read somewhere, so no default sits unused.
  for (const key of KEYS) {
    require(read.has(key), `R3: no job reads the ${CONFIG_JOB} output ${key}`);
  }

  // R4: no number written out, 0 and 1 aside.
  for (const place of literals(workflow)) {
    require(false, `R4: ${place} is a number written out; make it a key of .github/ci/config.mjs and read needs.config.outputs.<key>`);
  }
};
