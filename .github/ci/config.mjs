// Today's CI, serving both versions. The one home of check.yaml's tunables: each key of the CI_CONFIG repository
// variable with its default beside it, the formats of the optional keys, and the relations the values keep. check.yaml's
// `config` job runs this file on the runner's own Node (no install, no type stripping, like required.mjs): it reads
// CI_CONFIG, refuses a key it does not know, resolves every key against its default, fails naming the key or the
// relation when a value is wrong, and
// writes each resolved number as a step output, which the job hands on as its outputs. The turbo job reads those
// outputs for its timeouts and counts, so check.yaml holds no number of its own. It also writes every key, optional ones
// included, with where its value came from: as a table to the step summary for a person on the run page, and as one
// `config: ` line each to the log, which an agent reads over the API (the API returns no step summary).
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

// A key an error may print: letters, digits, _ and -, at most 64. Anything else (a space, a quote, a newline, a `|`)
// could break the one ::error line or the summary's Markdown, so such a key is counted, never shown.
const PLAIN = /^[A-Za-z0-9_-]{1,64}$/;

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

/** @typedef {keyof typeof defaults} NumberKey */
/** @typedef {keyof typeof optional} StringKey */

/**
 * A resolved config: every number, set or default, which feeds the job's outputs; the optional strings CI_CONFIG set,
 * kept apart so none becomes an output; and the known keys CI_CONFIG set, in key order, since once folded together a
 * default and a set value look the same. Or a refusal's error.
 * @typedef {{
 *   _tag: "resolved",
 *   values: Record<NumberKey, number>,
 *   strings: Partial<Record<StringKey, string>>,
 *   set: readonly (NumberKey | StringKey)[],
 * } | { _tag: "refused", error: string }} Resolved
 */

/**
 * The error for keys CI_CONFIG holds that neither map knows: how many, each plain one quoted in sorted order, and how
 * many are no plain name, which it never prints.
 * @param {readonly string[]} unknown
 */
const unknownError = (unknown) => {
  const shown = unknown.filter((key) => PLAIN.test(key)).toSorted();
  const hidden = unknown.length - shown.length;
  const parts = [
    ...(shown.length > 0 ? [shown.map((key) => `"${key}"`).join(", ")] : []),
    ...(hidden > 0 ? [`${hidden} that ${hidden === 1 ? "is" : "are"} no plain name`] : []),
  ];

  return `CI_CONFIG repository variable holds ${unknown.length} ${unknown.length === 1 ? "key" : "keys"} config.mjs does not know (${parts.join("; ")}); remove ${unknown.length === 1 ? "it" : "them"}, or add each to defaults or optional in .github/ci/config.mjs`;
};

/**
 * CI_CONFIG's text, resolved: unset or blank is every default; else a JSON object of known keys only, whose set keys are
 * whole numbers from 1 (or an optional key in its format), with each missing key at its default, holding every
 * relation. A refusal names the unknown keys, the key or the relation, and never prints a value: a URL can carry a user
 * and a password, and the run log is public.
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

  const unknown = Object.keys(given).filter((key) => !Object.hasOwn(defaults, key) && !Object.hasOwn(optional, key));

  if (unknown.length > 0) {
    return { _tag: "refused", error: unknownError(unknown) };
  }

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

  const values = /** @type {Record<NumberKey, number>} */ (
    Object.fromEntries(
      Object.entries(defaults).map(([key, fallback]) => [
        key,
        given[key] === undefined ? fallback : Number(given[key]),
      ]),
    )
  );

  const broken = relations.find((relation) => !relation.holds(values));

  if (broken !== undefined) {
    return { _tag: "refused", error: `CI_CONFIG repository variable breaks ${broken.name}` };
  }

  /** @type {Partial<Record<StringKey, string>>} */
  const strings = Object.fromEntries(
    Object.keys(optional).flatMap((key) => (given[key] === undefined ? [] : [[key, String(given[key])]])),
  );

  const set = /** @type {(NumberKey | StringKey)[]} */ ([...Object.keys(defaults), ...Object.keys(optional)]).filter(
    (key) => given[key] !== undefined,
  );

  return { _tag: "resolved", values, strings, set };
};

/**
 * The three texts the job writes for a resolved or refused config: `output`, the numbers alone as `key=value` lines for
 * `$GITHUB_OUTPUT`; `summary`, Markdown for `$GITHUB_STEP_SUMMARY`; and `lines` for the log. A resolved config shows
 * every known key, its value or `unset`, and whether CI_CONFIG set it or it took its default. No escaping: each value is
 * a whole number or a string that passed its format, which holds no `|`, backtick or newline. A refusal writes no
 * output and shows only its error, which holds no value.
 * @param {Resolved} resolved
 * @returns {{ code: 0 | 1, output: string, summary: string, lines: readonly string[] }}
 */
export const report = (resolved) => {
  if (resolved._tag === "refused") {
    return {
      code: 1,
      output: "",
      summary: `### CI_CONFIG, refused\n\n${resolved.error}\n`,
      lines: [`::error title=CI_CONFIG::${resolved.error}`],
    };
  }

  const { values, strings, set } = resolved;

  const rows = [
    ...Object.entries(values).map(([key, value]) => ({ key, value: String(value) })),
    ...Object.keys(optional).map((key) => ({ key, value: strings[/** @type {StringKey} */ (key)] })),
  ].map(({ key, value }) => ({
    key,
    value,
    from: set.includes(/** @type {NumberKey | StringKey} */ (key)) ? "CI_CONFIG" : "default",
  }));

  return {
    code: 0,
    output: Object.entries(values)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(""),
    summary: [
      "### CI_CONFIG, resolved",
      "",
      "| key | value | from |",
      "| --- | --- | --- |",
      ...rows.map(({ key, value, from }) => `| ${key} | ${value ?? "unset"} | ${from} |`),
      "",
    ].join("\n"),
    lines: rows.map(({ key, value, from }) =>
      value === undefined ? `config: ${key} unset` : `config: ${key}=${value} (${from})`,
    ),
  };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { code, output, summary, lines } = report(resolve(process.env["CI_CONFIG"]));

  if (output !== "" && process.env["GITHUB_OUTPUT"]) {
    appendFileSync(process.env["GITHUB_OUTPUT"], output);
  }

  if (process.env["GITHUB_STEP_SUMMARY"]) {
    appendFileSync(process.env["GITHUB_STEP_SUMMARY"], summary);
  }

  // A refusal's error line goes to stderr, as gate.mjs's does.
  for (const line of lines) {
    if (code === 0) {
      console.log(line);
    } else {
      console.error(line);
    }
  }

  process.exitCode = code;
}
