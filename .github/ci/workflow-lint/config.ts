// Today's CI, serving both versions. Every tunable of every workflow (a time limit, a leg count, a retention, a vitest
// limit, a retry, a gap) is a key of one repository variable, `CI_CONFIG`, a JSON object, so changing a number needs no
// commit and no CI run. The keys, each key's type and the relations between keys are one schema kept in the repo,
// .github/ci/ci-config.json, which .github/ci/ci-config.mjs checks the variable against. The laws here hold that
// across every file in .github/workflows/:
//
//   R3  every mention of the variable is the check step's own read of it, or an exact read of a key the schema lists,
//       and the keys read are exactly the schema's required keys (an optional key may be listed and unread); the
//       `|| '{}'` form, which lets a read run while the variable is unset, is only for an optional key, or for the
//       time limits of a checking job and of its steps up to the check
//   R4  no number other than 0 or 1 is written out in an env value, `max-parallel`, `timeout-minutes`,
//       `retention-days` or a vitest limit flag of a `run:` line, structure aside
//   R5  the check runs before every read: a plain read sits in a step after the check of its own job, or in a job that
//       needs, at any depth, a job that runs it, and never at the workflow's top level
//   R6  the schema is well formed, keeps the four relations PR 2362 set, and holds, for each job whose own limit is one
//       key, the relation that its steps' limits add up to less than it
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { Predicate, Result, Schema } from "effect";
import { parse } from "yaml";
import { allSteps, compact, ends, fallbacks, isMap, map, numbered } from "./shared.ts";

/** The step that checks the variable: one shape, in every job that reads a key before another job could check it. */
export const CHECK_STEP = "check CI_CONFIG";

export const CHECK_RUN = "node .github/ci/ci-config.mjs";

const CHECK_ENV = { CI_CONFIG: `\${{ vars.CI_CONFIG }}` };

/** What reads one key: `${{ fromJSON(vars.CI_CONFIG).<key> }}`, with nothing else in it, spaced any way around its operators. */
export const readsKey = (value: unknown, key: string): boolean => compact(value) === `fromJSON(vars.CI_CONFIG).${key}`;

/** The read that may run while the variable is unset: `${{ fromJSON(vars.CI_CONFIG || '{}').<key> }}`. */
export const readsKeyOrNone = (value: unknown, key: string): boolean =>
  compact(value) === `fromJSON(vars.CI_CONFIG||'{}').${key}`;

/** The key a value reads whole, in either form, or undefined. */
export const keyOf = (value: unknown): string | undefined =>
  /^fromJSON\(vars\.CI_CONFIG(?:\|\|'\{\}')?\)\.([a-z][a-z0-9_]*)$/.exec(compact(value))?.[1];

/** A read of one key in the forms R3 knows, after `compact`: `fromJSON(vars.CI_CONFIG).<key>`, or its `|| '{}'` form. */
const READ = /fromJSON\(vars\.CI_CONFIG(\|\|'\{\}')?\)\.([a-z][a-z0-9_]*)(?![\w-])/g;

/** Any mention of the variable, in any letter case and spacing, by a dot or a bracket. */
const MENTION = /vars\s*(?:\.\s*ci_config|\[\s*'\s*ci_config\s*'\s*\])(?![\w-])/i;

// The schema's shape: each key a count (a whole number from 1, or from `minimum` up to `maximum`), a switch, or text
// in one format, optional or not; each relation a sum of keys under a bound, or at most it when not strict.
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]*$/));

const Least = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

const Key = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("count"),
    optional: Schema.optionalKey(Schema.Boolean),
    minimum: Schema.optionalKey(Least),
    maximum: Schema.optionalKey(Least),
  }),
  Schema.Struct({ type: Schema.Literal("switch"), optional: Schema.optionalKey(Schema.Boolean) }),
  Schema.Struct({
    type: Schema.Literal("text"),
    format: Schema.Literals(["url", "slug"]),
    optional: Schema.optionalKey(Schema.Boolean),
  }),
]);

const Relation = Schema.Struct({ parts: Schema.NonEmptyArray(Name), bound: Name, strict: Schema.Boolean });

const ConfigSchema = Schema.Struct({ keys: Schema.Record(Name, Key), relations: Schema.Array(Relation) });

const decodeSchema = Schema.decodeUnknownResult(Schema.fromJsonString(ConfigSchema));

/** The schema's text as the repository keeps it. */
export const SCHEMA_TEXT = readFileSync(new URL("../ci-config.json", import.meta.url), "utf8");

export type ConfigSchema = typeof ConfigSchema.Type;

/** A schema's text, decoded, or undefined when it does not decode (R6 then names it). */
export const schemaOf = (text: string): ConfigSchema | undefined => Result.getOrUndefined(decodeSchema(text));

/** The schema the repository keeps, decoded. */
export const SCHEMA = schemaOf(SCHEMA_TEXT);

/** The range `schema` gives a count key: from its minimum (1 by default) to its maximum, or none past it. */
export const rangeOf = (
  key: string,
  schema: ConfigSchema | undefined = SCHEMA,
): { readonly least: number; readonly most: number } | undefined => {
  const type = schema?.keys[key];

  return type?.type === "count" ? { least: type.minimum ?? 1, most: type.maximum ?? Infinity } : undefined;
};

/** The relations PR 2362 set, which the old fixed numbers kept (17 < 20, 30 < 33, 5 + 6 <= 11, 5 < 10). */
const KEPT_RELATIONS = [
  { parts: ["limit_integration"], bound: "related_integration_timeout_minutes", strict: true },
  { parts: ["limit_tooling"], bound: "related_tooling_timeout_minutes", strict: true },
  { parts: ["most_integration", "most_tooling"], bound: "max_parallel", strict: false },
  { parts: ["select_set_timeout_minutes"], bound: "select_timeout_minutes", strict: true },
] as const;

interface Sum {
  readonly parts: readonly string[];
  readonly bound: string;
  readonly strict: boolean;
}

/** Two relations say the same: the same bound, strictness and parts, the parts in any order. */
const sameRelation = (left: Sum, right: Sum) =>
  left.bound === right.bound &&
  left.strict === right.strict &&
  JSON.stringify(left.parts.toSorted()) === JSON.stringify(right.parts.toSorted());

/** Whether `schema` holds the sum of `parts` strictly under `bound`, the parts in any order. */
export const holdsUnder = (
  parts: readonly string[],
  bound: string,
  schema: ConfigSchema | undefined = SCHEMA,
): boolean => schema?.relations.some((relation) => sameRelation(relation, { parts, bound, strict: true })) === true;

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

/** The reads in `text`, each its key and whether it is the `|| '{}'` form. */
const readsIn = (text: string): { readonly key: string; readonly orNone: boolean }[] =>
  [...compact(text).matchAll(READ)].flatMap((found) =>
    found[2] === undefined ? [] : [{ key: found[2], orNone: found[1] !== undefined }],
  );

/** Whether `text` mentions the variable outside its exact reads. */
const oddRead = (text: string): boolean => MENTION.test(compact(text).replaceAll(READ, ""));

/** The check step exactly: its name, its read of the whole variable, its one command, and at most a time limit. */
export const isCheck = (step: Record<string, unknown>): boolean =>
  step["name"] === CHECK_STEP &&
  JSON.stringify(step["env"]) === JSON.stringify(CHECK_ENV) &&
  step["run"] === CHECK_RUN &&
  Object.keys(step).every((key) => ["name", "env", "run", "timeout-minutes"].includes(key));

/** A step that looks like the check, by its name or its command, whether or not it has the one shape. */
const likeCheck = (step: Record<string, unknown>): boolean =>
  step["name"] === CHECK_STEP || (Predicate.isString(step["run"]) && step["run"].includes("ci-config.mjs"));

const needsOf = (job: Record<string, unknown>): string[] => {
  const needs = job["needs"];

  return Predicate.isString(needs) ? [needs] : Array.isArray(needs) ? needs.filter(Predicate.isString) : [];
};

/** Whether `name` needs, at any depth, one of `checking`. A loop or a missing job reaches nothing more. */
const reaches = (
  jobs: Record<string, unknown>,
  name: string,
  checking: ReadonlySet<string>,
  seen: ReadonlySet<string> = new Set([name]),
): boolean =>
  needsOf(map(jobs[name])).some(
    (need) =>
      !seen.has(need) &&
      need in jobs &&
      (checking.has(need) || reaches(jobs, need, checking, new Set([...seen, need]))),
  );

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

/** Vitest's limit flags on a `run:` line, each with the value it is given. */
const LIMIT_FLAG =
  /--(maxWorkers|minWorkers|testTimeout|hookTimeout|teardownTimeout|maxConcurrency)(?:=|\s+)("[^"]*"|'[^']*'|\$\{\{[\s\S]*?\}\}|\S+)/g;

/** A leg's shard on check.yaml's sized matrix, spaces gone: `${{ matrix.shard }}/${{ needs.changes.outputs.<kind>-legs || <count> }}`. */
const SHARD_OF_KIND = /^\$\{\{matrix\.shard\}\}\/\$\{\{needs\.changes\.outputs\.(vitest|e2e)-legs\|\|(\d+)\}\}$/;

/**
 * Structure, not a tunable: a job's own index, a value equal to the number its job id ends with (`slot-3` sets 3); or a
 * shard's count of legs equal to its kind's count in the job's own literal matrix, which stays in the workflow with the
 * leg code.
 */
const structural = (name: string, job: Record<string, unknown>, value: unknown): boolean => {
  const own = /-(\d+)$/.exec(name)?.[1];

  if (own !== undefined && String(value) === own) {
    return true;
  }

  const shard = Predicate.isString(value) ? SHARD_OF_KIND.exec(value.replace(/\s+/g, "")) : null;

  if (shard === null) {
    return false;
  }

  const full = fallbacks(job).full;
  const count = shard[1] === "e2e" ? ends(full).length : numbered(full).length;

  return count > 0 && Number(shard[2]) === count;
};

/**
 * Every number written out in a workflow's env values (top level, job and step), each job's `strategy.max-parallel` and
 * `timeout-minutes`, its steps' `timeout-minutes` and `retention-days`, and the vitest limit flags of their `run:`
 * lines, as `place` names, structure aside.
 */
export const literals = (workflow: Record<string, unknown>): string[] => {
  const envOf = (place: string, holder: Record<string, unknown>, name: string, job: Record<string, unknown>) =>
    Object.entries(map(holder["env"])).flatMap(([key, value]) =>
      literal(value) && !structural(name, job, value) ? [`${place}.env.${key}`] : [],
    );

  return [
    ...envOf("env", workflow, "", {}),
    ...Object.entries(map(workflow["jobs"])).flatMap(([name, held]) => {
      const job = map(held);

      return [
        ...envOf(name, job, name, job),
        ...(literal(job["timeout-minutes"]) ? [`${name}.timeout-minutes`] : []),
        ...(literal(map(job["strategy"])["max-parallel"]) ? [`${name}.strategy.max-parallel`] : []),
        ...allSteps(job).flatMap((step, index) => {
          const place = `${name}.steps[${String(step["name"] ?? step["id"] ?? index)}]`;
          const run = Predicate.isString(step["run"]) ? step["run"] : "";

          return [
            ...envOf(place, step, name, job),
            ...(literal(step["timeout-minutes"]) ? [`${place}.timeout-minutes`] : []),
            ...(literal(map(step["with"])["retention-days"]) ? [`${place}.with.retention-days`] : []),
            ...[...run.matchAll(LIMIT_FLAG)]
              .filter((found) => /\d/.test(found[2] ?? ""))
              .map((found) => `${place}.run --${found[1]}`),
          ];
        }),
      ];
    }),
  ];
};

/** One read, where it sits, and what may read there. */
interface Read {
  readonly file: string;
  readonly place: string;
  readonly key: string;
  readonly orNone: boolean;
  /** A plain read may sit here: the check has run before it. */
  readonly afterCheck: boolean;
  /** An `|| '{}'` read of a required key may sit here: a checking job's limit, or a step's limit up to its check. */
  readonly beforeCheckLimit: boolean;
}

/** The reads of one workflow, with where each sits, and its R3 errors on odd mentions and on a misshapen check. */
const readsOf = (file: string, workflow: Record<string, unknown>) => {
  const jobs = map(workflow["jobs"]);
  const errors: string[] = [];
  const found: Read[] = [];

  const checking = new Set(
    Object.entries(jobs)
      .filter(([, job]) => allSteps(map(job)).some(isCheck))
      .map(([name]) => name),
  );

  const look = (
    texts: readonly { readonly place: string; readonly text: string }[],
    afterCheck: boolean,
    limits: readonly string[],
  ) => {
    for (const { place, text } of texts) {
      if (oddRead(text)) {
        errors.push(`${file}: R3: ${place} reads CI_CONFIG in another form than fromJSON(vars.CI_CONFIG).<key>`);
      }

      for (const read of readsIn(text)) {
        found.push({ file, place, ...read, afterCheck, beforeCheckLimit: limits.includes(place) });
      }
    }
  };

  // The workflow's own fields (its env, concurrency, name) are read before any job runs, so before any check.
  const { jobs: _jobs, ...top } = workflow;
  look(strings(top, "workflow"), false, []);

  for (const [name, held] of Object.entries(jobs)) {
    const job = map(held);
    const list = allSteps(job);
    const at = list.findIndex(isCheck);
    const behind = reaches(jobs, name, checking);
    const { steps: _steps, ...fields } = job;

    for (const step of list.filter((step) => likeCheck(step) && !isCheck(step))) {
      errors.push(
        `${file}: R3: ${name}'s step "${String(step["name"] ?? step["run"])}" is the check, written as name "${CHECK_STEP}", env CI_CONFIG: \${{ vars.CI_CONFIG }}, run ${CHECK_RUN} and at most a timeout-minutes`,
      );
    }

    look(strings(fields, name), behind, at >= 0 ? [`${name}.timeout-minutes`] : []);

    list.forEach((step, index) => {
      const place = `${name}.steps[${String(step["name"] ?? step["id"] ?? index)}]`;
      // The check's own read of the whole variable is the one mention that is no key's read.
      const { env: _env, ...rest } = step;

      look(
        strings(isCheck(step) ? rest : step, place),
        behind || (at >= 0 && index > at),
        at >= 0 && index <= at ? [`${place}.timeout-minutes`] : [],
      );
    });
  }

  return { errors, found };
};

/**
 * The laws R3 to R6 over every workflow, given as `[path, text]`, and the schema's text. Each message starts with its
 * workflow's file name, or `ci-config.json` for the schema's own.
 */
export const lintConfig = (workflows: readonly (readonly [string, string])[], schemaText: string): string[] => {
  const decoded = decodeSchema(schemaText);

  if (Result.isFailure(decoded)) {
    return [
      "ci-config.json: R6: the schema is keys, each a count, a switch or text in a format, and relations of keys",
    ];
  }

  const errors: string[] = [];
  const schema = decoded.success;

  const required = Object.entries(schema.keys)
    .filter(([, type]) => type.optional !== true)
    .map(([key]) => key);

  // R6: a relation adds up required counts the schema lists, and a count's range is not empty.
  for (const relation of schema.relations) {
    const fit = [...relation.parts, relation.bound].every((key) => {
      const type = schema.keys[key];

      return type !== undefined && type.type === "count" && type.optional !== true;
    });

    if (!fit) {
      errors.push(
        `ci-config.json: R6: every key of ${relation.parts.join(" + ")} and ${relation.bound} is a required count the schema lists`,
      );
    }
  }

  for (const [key, type] of Object.entries(schema.keys)) {
    if (type.type === "count" && (type.minimum ?? 1) > (type.maximum ?? Infinity)) {
      errors.push(`ci-config.json: R6: ${key}'s minimum is above its maximum`);
    }
  }

  for (const kept of KEPT_RELATIONS) {
    if (!schema.relations.some((relation) => sameRelation(relation, kept))) {
      errors.push(
        `ci-config.json: R6: the schema keeps ${kept.parts.join(" + ")} ${kept.strict ? "<" : "<="} ${kept.bound}`,
      );
    }
  }

  const reads: Read[] = [];

  for (const [path, text] of workflows) {
    const file = basename(path);
    const parsed = Result.try((): unknown => parse(text));

    if (Result.isFailure(parsed)) {
      errors.push(`${file}: invalid YAML`);
      continue;
    }

    const workflow = map(parsed.success);
    const own = readsOf(file, workflow);
    errors.push(...own.errors);
    reads.push(...own.found);

    // R4: no number written out where a tunable goes.
    for (const place of literals(workflow)) {
      errors.push(
        `${file}: R4: ${place} is a number written out; read it from CI_CONFIG (fromJSON(vars.CI_CONFIG).<key>)`,
      );
    }

    // R6: a job whose own limit is one key holds its steps' limits, added up, strictly under it.
    for (const [name, held] of Object.entries(map(workflow["jobs"]))) {
      const job = map(held);
      const bound = keyOf(job["timeout-minutes"]);

      const parts = allSteps(job).flatMap((step) => {
        const key = keyOf(step["timeout-minutes"]);

        return key === undefined ? [] : [key];
      });

      if (
        bound !== undefined &&
        parts.length > 0 &&
        !schema.relations.some((relation) => sameRelation(relation, { parts, bound, strict: true }))
      ) {
        errors.push(
          `ci-config.json: R6: ${file}'s ${name} holds its steps' limits under its own: ${parts.join(" + ")} < ${bound}`,
        );
      }
    }
  }

  // R3: each read is of a listed key, in the form its place allows. R5: a plain read runs after a check.
  for (const read of reads) {
    const type = schema.keys[read.key];

    if (type === undefined) {
      errors.push(`${read.file}: R3: ${read.place} reads ${read.key}, a key ci-config.json does not list`);
    } else if (read.orNone && type.optional !== true && !read.beforeCheckLimit) {
      errors.push(
        `${read.file}: R3: ${read.place} reads ${read.key} with || '{}', which only an optional key, or the limit of a checking job or of its steps up to the check, may`,
      );
    } else if (!read.orNone && !read.afterCheck) {
      errors.push(
        `${read.file}: R5: ${read.place} reads ${read.key} before CI_CONFIG is checked: read it after its job's "${CHECK_STEP}" step, or in a job that needs one that runs it`,
      );
    }
  }

  // R3: every required key the schema lists is read somewhere; an optional one may wait for its reader.
  const read = new Set(reads.map((found) => found.key));
  const unread = required.filter((key) => !read.has(key));

  if (unread.length > 0) {
    errors.push(
      `ci-config.json: R3: no workflow reads ${unread.join(", ")}: every required key the schema lists is read`,
    );
  }

  return errors;
};
