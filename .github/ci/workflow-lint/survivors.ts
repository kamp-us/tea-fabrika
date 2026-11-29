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

/** One word of a command: as written, as the shell unquotes it, and whether the shell may turn it into `--`. */
interface Word {
  readonly raw: string;
  readonly text: string;
  readonly dashes: boolean;
}

/**
 * The words of a command's first simple command, cut at whitespace outside quotes, with quotes and backslashes
 * taken out as the shell does. A word may be `--` when it unquotes to it, when it holds an expansion, glob or brace
 * outside double quotes (the shell may split it into more words), or when its text before its first expansion is
 * empty, `-` or `--`. An unquoted `;`, `|`, `&`, `(` or `)` ends the command, except the `&` of a redirection.
 */
const words = (command: string): Word[] => {
  const found: Word[] = [];
  let start = -1;
  let text = "";
  let lead: string | undefined;
  let splits = false;
  let quote = "";

  const push = (end: number) => {
    if (start !== -1) {
      const dashes = text === "--" || splits || (lead !== undefined && "--".startsWith(lead));
      found.push({ raw: command.slice(start, end), text, dashes });
    }

    start = -1;
    text = "";
    lead = undefined;
    splits = false;
  };

  for (let at = 0; at < command.length; at++) {
    const char = command.charAt(at);
    const next = command.charAt(at + 1);

    if (quote === "'") {
      quote = char === "'" ? "" : quote;
      text += char === "'" ? "" : char;
    } else if (quote === '"') {
      if (char === '"') {
        quote = "";
      } else if (char === "\\" && next !== "" && '$`"\\'.includes(next)) {
        text += next;
        at++;
      } else {
        lead ??= char === "$" || char === "`" ? text : undefined;
        text += char;
      }
    } else if (/\s/.test(char)) {
      push(at);
    } else if (";|&()".includes(char) && !(char === "&" && (/[<>]/.test(command.charAt(at - 1)) || next === ">"))) {
      push(at);

      return found;
    } else {
      start = start === -1 ? at : start;

      if (char === "'" || char === '"') {
        quote = char;
      } else if (char === "\\") {
        text += next;
        at++;
      } else {
        splits = splits || "$`*?[{".includes(char);
        text += char;
      }
    }
  }

  push(command.length);

  return found;
};

/** Words the flags may run past although they may be `--`: the reads of the two values SV6 pins. */
const VALUES = ['"$head"', '"$base"'];

/** The words of a command that come before the end of its flags: the first word that may be `--`, or the end of the command. */
const flagWords = (command: string) =>
  Arr.takeWhile(words(command), (word) => !word.dashes || VALUES.includes(word.raw));

/** The flag words of a command that are `flag` or `flag=<value>`, as the shell unquotes them. */
const flags = (command: string, flag: string) =>
  flagWords(command)
    .map((word) => word.text)
    .filter((text) => text === flag || text.startsWith(`${flag}=`));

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

/** A run line as the lint reads it for SV6: quotes and backslashes taken out, since the shell runs `e""val` as eval. */
const unquote = (line: string) => line.replaceAll(/["'\\]/g, "");

/** A read of base or head, `$base` or `${base}`, and no other form: `${base:=x}` sets it. */
const READ = /\$(?:base|head)(?!\w)|\$\{(?:base|head)\}/g;

/** The word base or head as a name of its own: not part of a longer name or a dotted one, and not a flag such as `--base`. */
const NAME = /(?<![\w.-])(?:base|head)(?!\w)/;

/**
 * What sets a variable by a name the lint cannot read, or sets one at a later line. Each is refused on every line of
 * a run that calls survivors.ts, since a line before the merge-base line can set it off after it.
 */
const SETTERS = [
  // A builtin that sets the variable it is given, or runs text as commands; `trap`, `alias` and `function` run later.
  /(?<![\w-])(?:eval|source|declare|typeset|local|export|readonly|read|mapfile|readarray|unset|let|getopts|trap|alias|function)(?![\w-])/,
  // `printf -v name`.
  /(?<![\w-])printf\s+(?:\S+\s+)*?-\w*v/,
  // `.` as a command, which sources a file.
  /(?:^|[;&|({`]|\b(?:then|do|else|if|while|until))\s*\.\s/,
  // A function written `name()`.
  /[\w-]\s*\(\s*\)/,
  // Arithmetic, which assigns whatever name a value spells: `(( ))`, `$[ ]`, an array subscript, a numeric test.
  /\(\(|\$\[|\w\[(?![@*]\])/,
  /\s-(?:eq|ne|lt|le|gt|ge)\b/,
];

/**
 * The run holds the merge-base line before its first call, no line of it holds a setter, and after the merge-base
 * line base and head are only read. A line changes base or head by naming it, which NAME refuses after the
 * merge-base line, or through a name it builds, which only a setter can use.
 */
const keepsBase = (run: ReadonlyArray<string>, first: number) => {
  const at = run.indexOf(BASE);

  return (
    at !== -1 &&
    at < first &&
    !run.some((line) => SETTERS.some((setter) => setter.test(unquote(line)))) &&
    !run.slice(at + 1).some((line) => NAME.test(unquote(line).replaceAll(READ, " ")))
  );
};

/** A call's flags hold one `--base` or `--base=<value>`, and it is `--base "$base"`. */
const passesBase = (call: string) => {
  const before = flagWords(call);
  const bases = before.flatMap((word, at) => (word.text === "--base" || word.text.startsWith("--base=") ? [at] : []));
  const at = bases[0] ?? -1;

  return bases.length === 1 && before[at]?.text === "--base" && before[at + 1]?.raw === '"$base"';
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

    return calls.length === 0 || (keepsBase(run, first) && calls.every(passesBase));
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
