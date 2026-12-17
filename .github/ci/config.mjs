// Both workflows run this with plain Node, without installing dependencies. The shared parser
// owns the schema; the CLI writes numeric step outputs, a summary and a status line.
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { optional, resolve } from "./config-value.mjs";

export { defaults, optional, relations, resolve } from "./config-value.mjs";

/** @typedef {import("./config-value.mjs").Resolved} Resolved */
/** @typedef {keyof typeof import("./config-value.mjs").defaults} NumberKey */
/** @typedef {keyof typeof optional} StringKey */

/**
 * The three texts the job writes for a resolved or refused config: `output`, the numbers alone as `key=value` lines for
 * `$GITHUB_OUTPUT`; `summary`, Markdown for `$GITHUB_STEP_SUMMARY`; and `lines` for the log. A resolved config shows
 * every known key, its value or `unset`, and whether the file set it or it took its default. No escaping: each value is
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
      summary: `### CI config, refused\n\n${resolved.error}\n`,
      lines: [`::error title=CI config::${resolved.error}`],
    };
  }

  const { values, strings, set } = resolved;

  const rows = [
    ...Object.entries(values).map(([key, value]) => ({ key, value: String(value) })),
    ...Object.keys(optional).map((key) => ({
      key,
      value: strings[/** @type {StringKey} */ (key)],
    })),
  ].map(({ key, value }) => ({
    key,
    value,
    from: set.includes(/** @type {NumberKey | StringKey} */ (key)) ? "file" : "default",
  }));

  return {
    code: 0,
    output: Object.entries(values)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(""),
    summary: [
      "### CI config, resolved",
      "",
      "| key | value | from |",
      "| --- | --- | --- |",
      ...rows.map(({ key, value, from }) => `| ${key} | ${value ?? "unset"} | ${from} |`),
      "",
    ].join("\n"),
    lines: ["config: resolved"],
  };
};

/** @param {readonly string[]} paths @returns {Resolved} */
const resolveFile = ([path, ...extra]) => {
  if (path === undefined || extra.length > 0) {
    return { _tag: "refused", error: "Pass exactly one CI config file path." };
  }

  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return { _tag: "refused", error: "Could not read the CI config file." };
  }

  if (text.trim() === "") {
    return { _tag: "refused", error: "CI config file is blank; use {} for defaults." };
  }

  return resolve(text);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { code, output, summary, lines } = report(resolveFile(process.argv.slice(2)));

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
