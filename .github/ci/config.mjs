// Today's CI, serving both versions. The one home of check.yaml's tunables: each key of the CI_CONFIG repository
// variable with its default beside it, the formats of the optional keys, and the relations the values keep. check.yaml's
// `config` job runs this file on the runner's own Node (no install, no type stripping, like required.mjs): it reads
// CI_CONFIG, resolves every key against its default, fails naming the key or the relation when a value is wrong, and
// writes each resolved number as a step output, which the job hands on as its outputs. The turbo job reads those
// outputs for its timeouts and counts, so check.yaml holds no number of its own (workflow-lint's config.ts, R3 and R4).
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Each number the turbo job reads, with the value it takes when CI_CONFIG leaves the key out. M1's first measures: the
 * whole-repo measure's 60 and the affected run's 30, rounded up, and two test tasks of two vitest workers each on the
 * runner's 4 cores.
 */
export const defaults = /** @type {const} */ ({
  // The turbo job's own timeout.
  turbo_timeout_minutes: 90,
  // The turbo step's timeout.
  turbo_run_timeout_minutes: 30,
  // The `fast-times` label's whole-repo measure's timeout.
  turbo_times_timeout_minutes: 60,
  // The fast-times tables step's timeout.
  turbo_tables_timeout_minutes: 2,
  // turbo's `--concurrency` for the test run: how many package test tasks run at once.
  turbo_test_concurrency: 2,
  // vitest's `--maxWorkers` inside each package test task.
  turbo_test_max_workers: 2,
  // How many days the fast-times tables are kept.
  fast_times_retention_days: 90,
});

/** The runner's cores: the test tasks at once times each one's vitest workers may not pass it. */
const CORES = 4;

/** The keys taken as optional strings, each in its format, for a turbo remote cache no step reads yet (M9). */
export const optional = /** @type {const} */ ({ turbo_api: "url", turbo_team: "slug" });

// One exact pattern on the raw string each: an https URL with a lowercase host of at least one dot and an optional plain
// path, and no port, user, password, query or whitespace; a slug of a-z, 0-9 and -.
const FORMATS = {
  url: /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(\/[A-Za-z0-9._~/-]*)?$/,
  slug: /^[a-z0-9-]+$/,
};

/**
 * The relations the resolved values keep, each with the name the error prints, which holds its keys.
 * @type {readonly { name: string, keys: readonly string[], holds: (value: Record<string, number>) => boolean }[]}
 */
export const relations = [
  {
    name: "turbo_run_timeout_minutes < turbo_timeout_minutes",
    keys: ["turbo_run_timeout_minutes", "turbo_timeout_minutes"],
    holds: (value) => (value["turbo_run_timeout_minutes"] ?? 0) < (value["turbo_timeout_minutes"] ?? 0),
  },
  {
    name: "turbo_times_timeout_minutes < turbo_timeout_minutes",
    keys: ["turbo_times_timeout_minutes", "turbo_timeout_minutes"],
    holds: (value) => (value["turbo_times_timeout_minutes"] ?? 0) < (value["turbo_timeout_minutes"] ?? 0),
  },
  {
    name: `turbo_test_concurrency * turbo_test_max_workers <= ${CORES}`,
    keys: ["turbo_test_concurrency", "turbo_test_max_workers"],
    holds: (value) => (value["turbo_test_concurrency"] ?? 0) * (value["turbo_test_max_workers"] ?? 0) <= CORES,
  },
];

/** @typedef {{ _tag: "resolved", values: Record<string, number> } | { _tag: "refused", error: string }} Resolved */

/**
 * CI_CONFIG's text, resolved: unset or blank is every default; else a JSON object whose set keys are whole numbers from
 * 1 (or an optional key in its format), with each missing key at its default, holding every relation. A refusal names
 * the key or the relation, and never prints a value: a URL can carry a user and a password, and the run log is public.
 * @param {string | undefined} text
 * @returns {Resolved}
 */
export const resolve = (text) => {
  /** @type {unknown} */
  let config;

  try {
    config = JSON.parse(text === undefined || text.trim() === "" ? "{}" : text);
  } catch {
    config = undefined;
  }

  if (typeof config !== "object" || config === null || Array.isArray(config)) {
    return {
      _tag: "refused",
      error: "CI_CONFIG repository variable is no JSON object; leave it unset or set it to an object",
    };
  }

  /** @type {Record<string, unknown>} */
  const given = Object.fromEntries(Object.entries(config));

  const wrong = Object.keys(defaults).find(
    (key) => given[key] !== undefined && !(Number.isInteger(given[key]) && Number(given[key]) >= 1),
  );

  if (wrong !== undefined) {
    return {
      _tag: "refused",
      error: `CI_CONFIG repository variable holds "${wrong}" that is no whole number from 1; leave it out for its default`,
    };
  }

  const bad = Object.entries(optional).find(
    ([key, format]) =>
      given[key] !== undefined && !(typeof given[key] === "string" && FORMATS[format].test(String(given[key]))),
  );

  if (bad !== undefined) {
    const kind =
      bad[1] === "url" ? "an https URL of a lowercase host and a plain path alone" : "a slug of a-z, 0-9 and -";

    return { _tag: "refused", error: `CI_CONFIG repository variable holds "${bad[0]}" that is not ${kind}` };
  }

  /** @type {Record<string, number>} */
  const values = Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => [key, given[key] === undefined ? fallback : Number(given[key])]),
  );

  const broken = relations.find((relation) => !relation.holds(values));

  return broken === undefined
    ? { _tag: "resolved", values }
    : { _tag: "refused", error: `CI_CONFIG repository variable breaks ${broken.name}` };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const resolved = resolve(process.env["CI_CONFIG"]);

  if (resolved._tag === "refused") {
    console.error(`::error title=CI_CONFIG::${resolved.error}`);
    process.exitCode = 1;
  } else {
    const lines = Object.entries(resolved.values).map(([key, value]) => `${key}=${value}`);
    const output = process.env["GITHUB_OUTPUT"];

    if (output) {
      appendFileSync(output, `${lines.join("\n")}\n`);
    }

    console.log(lines.join("\n"));
  }
}
