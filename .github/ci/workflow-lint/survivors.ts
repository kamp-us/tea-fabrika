// Today's CI, serving both versions. survivors.yaml runs the guard check for a branch on the arm64
// runner, because cloud sessions have no Docker box that mutbox accepts. Every job of it must start
// by hand only, run main's copy of the tooling, use the arm64 runner, run the check with
// `--answered` and a base that is the merge base of the branch, hold a token that can only read and
// never keep it on disk, and never put a dispatch input into a shell line (inputs go through `env`).
import { Array as Arr, Predicate, Result } from "effect";
import { parse } from "yaml";
import { allSteps, compact, isMap, map, uses } from "./shared.ts";

const GUARD = compact("github.ref == 'refs/heads/main'");

const BASE = 'base=$(git merge-base origin/main "$head")';

/** `expression` cut at each `&&` outside a quoted string, or `undefined` when an `||` stands outside one. */
const operands = (expression: string): string[] | undefined => {
  const parts: string[] = [];
  let part = "";
  let quoted = false;

  for (let at = 0; at < expression.length; at++) {
    const char = expression.charAt(at);

    if (char === "'") {
      quoted = !quoted;
    } else if (!quoted && expression.startsWith("&&", at)) {
      parts.push(part);
      part = "";
      at++;
      continue;
    } else if (!quoted && expression.startsWith("||", at)) {
      return undefined;
    }

    part += char;
  }

  parts.push(part);

  return parts;
};

/** A job's `if` is the guard, or the guard among other conditions all joined by `&&`. */
const guarded = (job: Record<string, unknown>) => operands(compact(job["if"]))?.includes(GUARD) === true;

/** A line without its shell comment: the text from a `#` that starts a word, outside quotes, is dropped. */
const uncomment = (line: string) => {
  let quote = "";

  for (let at = 0; at < line.length; at++) {
    const char = line.charAt(at);

    if (quote !== "") {
      quote = char === quote ? "" : quote;
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (char === "#" && (at === 0 || /\s/.test(line.charAt(at - 1)))) {
      return line.slice(0, at);
    }
  }

  return line;
};

/** The commands of a run block: comments dropped, a line ending in a backslash joined to the next. */
const commands = (run: string) =>
  run
    .split("\n")
    .map(uncomment)
    .join("\n")
    .replaceAll(/\\\n\s*/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** A call of survivors.ts by node, the only form of a call the lint reads. */
const CALL = /^node(?:\s+-\S+)*\s+\S*survivors\.ts(?:\s|$)/;

/** The words of a command, before a bare `--`, that are `flag` or `flag=<value>`. */
const flags = (command: string, flag: string) =>
  Arr.takeWhile(command.split(/\s+/), (word) => word !== "--").filter(
    (word) => word === flag || word.startsWith(`${flag}=`),
  );

/** Every string held in a value, at any depth. */
const strings = (value: unknown): string[] =>
  Predicate.isString(value)
    ? [value]
    : Array.isArray(value)
      ? value.flatMap(strings)
      : isMap(value)
        ? Object.values(value).flatMap(strings)
        : [];

/**
 * A string of the workflow holds an input expression, or a `run` string holds any expression. Only the `env` of the
 * workflow, a job or a step, and the workflow's `on`, are left unread.
 */
const inputsOutsideEnv = (value: unknown, key: string, holders: ReadonlyArray<unknown>): boolean =>
  Predicate.isString(value)
    ? key === "run"
      ? value.includes("${{")
      : /\$\{\{[\s\S]*\binputs\b/.test(value)
    : Array.isArray(value)
      ? value.some((item) => inputsOutsideEnv(item, key, holders))
      : isMap(value) &&
        Object.entries(value).some(
          ([name, inner]) =>
            !(holders.includes(value) && (name === "env" || name === "on")) && inputsOutsideEnv(inner, name, holders),
        );

/** A token or a secret read into an environment. */
const holdsToken = (env: unknown) => strings(env).some((text) => /\$\{\{[\s\S]*(?:secrets|token|toJSON)/i.test(text));

/** A line that assigns `base` or `head`: `base=`, `base+=`, and the same after `export`, `declare -x`, `local` or `readonly`. */
const ASSIGNS = /(?:^|[\s;&|(){])(?:base|head)\+?=/;

/** A call passes `--base "$base"` once and no other `--base`. */
const passesBase = (call: string) => {
  const words = call.split(/\s+/);

  return (
    JSON.stringify(flags(call, "--base")) === JSON.stringify(["--base"]) &&
    words[words.indexOf("--base") + 1] === '"$base"'
  );
};

export const lintSurvivors = (text: string): ReadonlyArray<string> => {
  const read = Result.try(() => map(parse(text)));

  if (Result.isFailure(read)) {
    return ["survivors.yaml: SV0 cannot be read"];
  }

  const workflow = read.success;
  const on = map(workflow["on"]);
  const jobs = Object.values(map(workflow["jobs"])).map(map);
  const steps = jobs.flatMap(allSteps);
  const runs = steps.flatMap((step) => (Predicate.isString(step["run"]) ? [commands(step["run"])] : []));
  const mentions = runs.flat().filter((line) => line.includes("survivors.ts"));
  const errors: string[] = [];

  if (JSON.stringify(Object.keys(on)) !== JSON.stringify(["workflow_dispatch"])) {
    errors.push("survivors.yaml: SV1 starts by hand and on nothing else");
  }

  if (!jobs.every(guarded)) {
    errors.push("survivors.yaml: SV2 every job runs only on main, so it is main's tooling that runs");
  }

  if (!jobs.every((job) => job["runs-on"] === "ubuntu-24.04-arm")) {
    errors.push("survivors.yaml: SV3 the box measured only linux/arm64, so every job runs on the arm64 runner");
  }

  if (
    mentions.length === 0 ||
    !mentions.every(
      (line) => CALL.test(line) && JSON.stringify(flags(line, "--answered")) === JSON.stringify(["--answered"]),
    )
  ) {
    errors.push("survivors.yaml: SV4 the job runs survivors.ts, and each call passes --answered");
  }

  if (inputsOutsideEnv(workflow, "", [workflow, ...jobs, ...steps])) {
    errors.push("survivors.yaml: SV5 an input reaches a step only through env, and no run line holds an expression");
  }

  const based = runs.every((run) => {
    const calls = run.filter((line) => CALL.test(line));
    const first = run.findIndex((line) => CALL.test(line));

    return (
      calls.length === 0 ||
      (run.includes(BASE) &&
        run.indexOf(BASE) < first &&
        !run.slice(run.indexOf(BASE) + 1).some((line) => ASSIGNS.test(line)) &&
        calls.every(passesBase))
    );
  });

  if (!based) {
    errors.push(
      'survivors.yaml: SV6 each call passes --base "$base", the merge base of main and the branch, or a branch behind main is scored on main\'s newer files',
    );
  }

  if (
    JSON.stringify(workflow["permissions"]) !== JSON.stringify({ contents: "read" }) ||
    jobs.some((job) => Object.hasOwn(job, "permissions"))
  ) {
    errors.push("survivors.yaml: SV7 the token can only read contents, and no job asks for more");
  }

  if (steps.some((step) => uses(step, "actions/checkout") && map(step["with"])["persist-credentials"] !== false)) {
    errors.push("survivors.yaml: SV8 a checkout never keeps the token on disk");
  }

  if ([workflow, ...jobs, ...steps].some((holder) => holdsToken(holder["env"]))) {
    errors.push("survivors.yaml: SV9 no token or secret is read into the environment of a step");
  }

  return errors;
};
