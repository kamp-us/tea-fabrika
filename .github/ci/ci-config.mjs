// Today's CI, serving both versions. Every tunable of every workflow (a time limit, a leg count, a retention, a
// retry, a gap) is one key of the `CI_CONFIG` repository variable, a JSON object, so changing a number needs no
// commit. The keys, each key's type and the relations between keys are the schema beside this file,
// ci-config.json: code holds the schema, the environment holds the values. Each workflow runs this check as the
// first step that matters, before any step reads a key, and the run fails here naming the first key that is
// missing or bad, or the relation the values break (workflow-lint's config laws hold where it runs).
//
//   node .github/ci/ci-config.mjs        reads CI_CONFIG from the environment
//
// A key the schema does not list is ignored, so the owner can set a larger value before the workflows that read
// its new keys land. No installed dependency and no type stripping, so it runs on the runner's own Node after a
// checkout, as gate.mjs does.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * One key's type: `count`, a whole number from 1 (or from `minimum`, up to `maximum`); `switch`, true or false;
 * or `text` in one `format`, an `https` URL or a slug of lowercase letters, digits and dashes. An `optional` key
 * may be left out, and then reads as missing.
 * @typedef {{ type: "count", optional?: boolean, minimum?: number, maximum?: number }
 *   | { type: "switch", optional?: boolean }
 *   | { type: "text", format: "url" | "slug", optional?: boolean }} Key
 */

/**
 * The sum of `parts` is under `bound`, or at most `bound` when not `strict`. A part may repeat: a job whose two
 * steps share one limit counts it twice.
 * @typedef {{ parts: string[], bound: string, strict: boolean }} Relation
 */

/** @typedef {{ keys: Record<string, Key>, relations: Relation[] }} Schema */

/**
 * What the check found: every key fits and every relation holds, or the first thing that does not, with the
 * words the error line says it in.
 * @typedef {{ ok: true } | { ok: false, reason: string }} Checked
 */

/** The schema this repository keeps. */
export const SCHEMA = /** @type {Schema} */ (
  JSON.parse(readFileSync(new URL("./ci-config.json", import.meta.url), "utf8"))
);

/** A slug: lowercase letters, digits and dashes, at least one. */
const SLUG = /^[a-z0-9-]+$/;

/** Whether `text` is an absolute `https` URL with a host. */
const secure = (/** @type {string} */ text) => {
  try {
    const url = new URL(text);

    return url.protocol === "https:" && url.hostname !== "" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
};

/** @param {Key} key */
const kind = (key) => {
  if (key.type === "switch") {
    return "true or false";
  }

  if (key.type === "text") {
    return key.format === "url" ? "an https URL" : "a slug of a-z, 0-9 and -";
  }

  const least = key.minimum ?? 1;

  return key.maximum === undefined ? `a whole number from ${least}` : `a whole number from ${least} to ${key.maximum}`;
};

/** @param {Key} key @param {unknown} value */
const fits = (key, value) => {
  if (key.type === "switch") {
    return typeof value === "boolean";
  }

  if (key.type === "text") {
    return typeof value === "string" && (key.format === "url" ? secure(value) : SLUG.test(value));
  }

  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= Math.max(1, key.minimum ?? 1) &&
    (key.maximum === undefined || value <= key.maximum)
  );
};

/** A relation as the error line names it: `a + b < c`. */
export const named = (/** @type {Relation} */ relation) =>
  `${relation.parts.join(" + ")} ${relation.strict ? "<" : "<="} ${relation.bound}`;

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isMap = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Checks `text`, the variable's value, against `schema`: first that it is a JSON object, then each key in the
 * schema's order, then each relation in order. Unset reads as empty text, as GitHub gives an unset variable.
 * @param {Schema} schema
 * @param {string | undefined} text
 * @returns {Checked}
 */
export const check = (schema, text) => {
  /** @type {unknown} */
  let config;

  try {
    config = JSON.parse(text ?? "");
  } catch {
    config = undefined;
  }

  if (!isMap(config)) {
    return {
      ok: false,
      reason: "is unset or not a JSON object; set it to an object holding each key ci-config.json lists",
    };
  }

  for (const [name, key] of Object.entries(schema.keys)) {
    const value = config[name];

    if (value === undefined) {
      if (key.optional === true) {
        continue;
      }

      return { ok: false, reason: `lacks "${name}", ${kind(key)}` };
    }

    if (!fits(key, value)) {
      return { ok: false, reason: `holds "${name}" as ${JSON.stringify(value)}, not ${kind(key)}` };
    }
  }

  for (const relation of schema.relations) {
    const sum = relation.parts.reduce((total, part) => total + Number(config[part]), 0);
    const bound = Number(config[relation.bound]);

    if (!(relation.strict ? sum < bound : sum <= bound)) {
      return { ok: false, reason: `breaks ${named(relation)}` };
    }
  }

  return { ok: true };
};

/**
 * The whole step: the exit code and the one line it prints, a GitHub error annotation when the check fails.
 * @param {Record<string, string | undefined>} env
 * @param {Schema} [schema]
 * @returns {{ code: 0 | 1, line: string }}
 */
export const run = (env, schema = SCHEMA) => {
  const checked = check(schema, env["CI_CONFIG"]);

  return checked.ok
    ? {
        code: 0,
        line: `CI_CONFIG: ${Object.keys(schema.keys).length} keys and ${schema.relations.length} relations hold`,
      }
    : { code: 1, line: `::error title=CI_CONFIG::CI_CONFIG repository variable ${checked.reason}` };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { code, line } = run(process.env);

  if (code === 0) {
    console.log(line);
  } else {
    console.error(line);
  }

  process.exitCode = code;
}
