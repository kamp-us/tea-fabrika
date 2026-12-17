/**
 * Each number the CI jobs read, with the value it takes when the config leaves the key out. M1's first measures: the
 * whole-repo measure's 60 and the affected run's 30, rounded up, and two test tasks of two vitest workers each on the
 * runner's 4 cores, which #3370 measured fastest.
 */
export const defaults = /** @type {const} */ ({
  // The plan, test and checks jobs' own timeout.
  turbo_timeout_minutes: 90,
  // A turbo step's timeout.
  turbo_run_timeout_minutes: 30,
  // The scheduled run's test job's own timeout, a backstop past its turbo step's.
  scheduled_timeout_minutes: 120,
  // The scheduled run's turbo step's timeout. Its own key, so the pull request jobs' short limit never reaches it
  // (issue 3562). That run puts every integration test on one runner, 28 to 40 minutes, and an uncached `test` leg
  // took up to 78 minutes, in the seven full runs before the limit fell to 30 (run 48006336589 and earlier).
  scheduled_run_timeout_minutes: 90,
  // The `fast-times` label's whole-repo measure's timeout.
  turbo_times_timeout_minutes: 60,
  // The fast-times tables step's timeout.
  turbo_tables_timeout_minutes: 2,
  // turbo's `--concurrency` for the test run: how many package test tasks run at once. Kept at 2 by #3370's measure
  // (https://github.com/kamp-us/tea-fabrika/issues/3370#issuecomment-7445157077). Median job time, tasks x workers:
  // 2x2 821 s, 1x4 880 s, 4x1 1383 s. 2x2 also swung least run to run (slowest over fastest run per file: 1.20,
  // against 1.75 and 1.68).
  turbo_test_concurrency: 2,
  // vitest's `--maxWorkers` inside each package test task. Kept at 2 by the same measure: 1x4 lost to 2x2 even on the
  // same CPU model.
  turbo_test_max_workers: 2,
  // The most test jobs one run starts (ticket 3552). The plan job splits turbo's test tasks over up to this many
  // runners; the plan's estimate puts 8 and 10 within 15 s of each other, so 8 spends fewer runners.
  turbo_test_jobs: 8,
  // The seconds of tests one test job aims for, which sets how many jobs a run starts, up to `turbo_test_jobs`.
  turbo_test_job_seconds: 240,
  // turbo's `--concurrency` inside one test job: how many tasks run at once on that runner. A job that holds one slow
  // package needs all 4 cores for it, so 1 task of 4 workers (#3370 measured 1x4 about 7% slower than 2x2 over a whole
  // run on one runner; the ticket's two forced runs pick the default).
  turbo_test_job_concurrency: 1,
  // vitest's `--maxWorkers` inside each task of a test job.
  turbo_test_job_max_workers: 4,
  // How many days the fast-times tables are kept.
  fast_times_retention_days: 90,
});

/** The runner's cores: the test tasks at once times each one's vitest workers may not pass it, in one job or a test job. */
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
    holds: (value) =>
      (value["turbo_run_timeout_minutes"] ?? 0) < (value["turbo_timeout_minutes"] ?? 0),
  },
  {
    name: "scheduled_run_timeout_minutes < scheduled_timeout_minutes",
    keys: ["scheduled_run_timeout_minutes", "scheduled_timeout_minutes"],
    holds: (value) =>
      (value["scheduled_run_timeout_minutes"] ?? 0) < (value["scheduled_timeout_minutes"] ?? 0),
  },
  {
    name: "turbo_times_timeout_minutes < turbo_timeout_minutes",
    keys: ["turbo_times_timeout_minutes", "turbo_timeout_minutes"],
    holds: (value) =>
      (value["turbo_times_timeout_minutes"] ?? 0) < (value["turbo_timeout_minutes"] ?? 0),
  },
  {
    name: `turbo_test_concurrency * turbo_test_max_workers <= ${CORES}`,
    keys: ["turbo_test_concurrency", "turbo_test_max_workers"],
    holds: (value) =>
      (value["turbo_test_concurrency"] ?? 0) * (value["turbo_test_max_workers"] ?? 0) <= CORES,
  },
  {
    name: `turbo_test_job_concurrency * turbo_test_job_max_workers <= ${CORES}`,
    keys: ["turbo_test_job_concurrency", "turbo_test_job_max_workers"],
    holds: (value) =>
      (value["turbo_test_job_concurrency"] ?? 0) * (value["turbo_test_job_max_workers"] ?? 0) <=
      CORES,
  },
];

/** @typedef {keyof typeof defaults} NumberKey */
/** @typedef {keyof typeof optional} StringKey */

/**
 * A resolved config: every number, set or default, which feeds the job's outputs; the optional strings the input set,
 * kept apart so none becomes an output; and the known keys the input set, in key order, since once folded together a
 * default and a set value look the same. Or a refusal's error.
 * @typedef {{
 *   _tag: "resolved",
 *   values: Record<NumberKey, number>,
 *   strings: Partial<Record<StringKey, string>>,
 *   set: readonly (NumberKey | StringKey)[],
 * } | { _tag: "refused", error: string }} Resolved
 */

/**
 * Config text, resolved: unset or blank is every default; else a JSON object whose set keys are whole numbers from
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
      error: "CI config is not a JSON object; use {} for defaults",
    };
  }

  /** @type {Record<string, unknown>} */
  const given = Object.fromEntries(Object.entries(config));

  const unknown = Object.keys(given).filter(
    (key) => !Object.hasOwn(defaults, key) && !Object.hasOwn(optional, key),
  );

  if (unknown.length > 0) {
    const safe = unknown.filter((key) => /^[a-z][a-z0-9_]{0,63}$/u.test(key)).sort();
    const hidden = unknown.length - safe.length;
    const names = safe.map((key) => `"${key}"`).join(", ");
    const count = `${unknown.length} unknown key${unknown.length === 1 ? "" : "s"}`;
    const hiddenCount = hidden === 0 ? "" : `; ${hidden} name${hidden === 1 ? "" : "s"} not shown`;
    const fix =
      "Remove unknown keys, or declare a supported key in defaults or optional in .github/ci/config-value.mjs.";

    return {
      _tag: "refused",
      error: `CI config holds ${count}${names === "" ? "" : `: ${names}`}${hiddenCount}. ${fix}`,
    };
  }

  const wrong = Object.keys(defaults).find(
    (key) => given[key] !== undefined && !(Number.isInteger(given[key]) && Number(given[key]) >= 1),
  );

  if (wrong !== undefined) {
    return {
      _tag: "refused",
      error: `CI config holds "${wrong}" that is no whole number from 1; leave it out for its default`,
    };
  }

  const bad = Object.entries(optional).find(
    ([key, format]) =>
      given[key] !== undefined &&
      !(typeof given[key] === "string" && FORMATS[format].test(String(given[key]))),
  );

  if (bad !== undefined) {
    const kind =
      bad[1] === "url"
        ? "an https URL of a lowercase host and a plain path alone"
        : "a slug of a-z, 0-9 and -";

    return { _tag: "refused", error: `CI config holds "${bad[0]}" that is not ${kind}` };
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
    return { _tag: "refused", error: `CI config breaks ${broken.name}` };
  }

  /** @type {Partial<Record<StringKey, string>>} */
  const strings = Object.fromEntries(
    Object.keys(optional).flatMap((key) =>
      given[key] === undefined ? [] : [[key, String(given[key])]],
    ),
  );

  const set = /** @type {(NumberKey | StringKey)[]} */ ([
    ...Object.keys(defaults),
    ...Object.keys(optional),
  ]).filter((key) => given[key] !== undefined);

  return { _tag: "resolved", values, strings, set };
};
