// Today's CI, serving both versions. The one home of check.yaml's tunables: each key of the CI_CONFIG repository
// variable with its default beside it, the formats of the optional keys, and the relations the values keep. check.yaml's
// `config` job runs this file on the runner's own Node (no install, no type stripping, like required.mjs): it reads
// CI_CONFIG, resolves every key against its default, fails naming the key or the relation when a value is wrong, and
// writes each resolved number as a step output, which the job hands on as its outputs. The turbo job reads those
// outputs for its timeouts and counts, so check.yaml holds no number of its own. It also writes every key, optional ones
// included, with where its value came from: as a table to the step summary for a person on the run page, and as one
// `config: ` line each to the log, which an agent reads over the API (the API returns no step summary).
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { optional, resolve as resolveValue } from "./config-value.mjs";

export { defaults, optional, relations } from "./config-value.mjs";

/** @typedef {import("./config-value.mjs").Resolved} Resolved */
/** @typedef {keyof typeof import("./config-value.mjs").defaults} NumberKey */
/** @typedef {keyof typeof optional} StringKey */

/** @param {string | undefined} text */
export const resolve = (text) => resolveValue(text, { allowUnknownKeys: true });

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
