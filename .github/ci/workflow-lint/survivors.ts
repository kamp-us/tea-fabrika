// Today's CI, serving both versions. survivors.yaml runs the guard check for a branch on the arm64
// runner, because cloud sessions have no Docker box that mutbox accepts. Every job of it must start
// by hand only, run main's copy of the tooling, use the arm64 runner, run the check with
// `--answered` and a base that is the merge base of the branch, hold a token that can only read and
// never keep it on disk, and never put a dispatch input into a shell line (inputs go through `env`).
// The run that calls survivors.ts is read as bash reads it, and may use only a short list of commands,
// so no line can change base or head, the search path, the working folder or the tooling by a name or
// a path the lint cannot read.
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

/** A redirection operator at the start of `rest`: `<`, `>`, `>>`, `>|`, `<>`, `<<<`, `&>`, `&>>`, `>&`, `<&`, or `>&-`. */
const REDIRECTION = /^(?:&>>?|<<<|<<-?|<>|>>|>\||[<>]&-?|[<>])/;

/**
 * The words of a command's first simple command, cut at whitespace outside quotes, with quotes and backslashes
 * taken out as the shell does. A word may be `--` when it unquotes to it, when it holds an expansion, glob or brace
 * outside double quotes (the shell may split it into more words), or when its text before its first expansion is
 * empty, `-` or `--`. An unquoted `;`, `|`, `&`, `(` or `)` ends the command. A redirection is no word of the
 * command: its operator, the fd number written before it and the word it opens are all dropped.
 */
const words = (command: string): Word[] => {
  const found: Word[] = [];
  let start = -1;
  let text = "";
  let lead: string | undefined;
  let splits = false;
  let quote = "";
  let target = false;

  const push = (end: number) => {
    if (start !== -1) {
      const dashes = text === "--" || splits || (lead !== undefined && "--".startsWith(lead));

      if (target) {
        target = false;
      } else {
        found.push({ raw: command.slice(start, end), text, dashes });
      }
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
    } else if (char === "<" || char === ">" || (char === "&" && next === ">")) {
      const operator = REDIRECTION.exec(command.slice(at))?.[0] ?? char;

      if (start !== -1 && /^\d+$/.test(command.slice(start, at))) {
        start = -1;
        text = "";
      }

      push(at);
      target = !operator.endsWith("-");
      at += operator.length - 1;
    } else if (";|&()".includes(char)) {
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

/** The one concurrency group: a run per head, so a dispatch for one head never drops a waiting run of another. */
const GROUP = `survivors-\${{ inputs.head }}`;

/** The workflow as SV5 reads it: its concurrency group names a group and is no shell line, so it may read an input. */
const withoutGroup = (workflow: Record<string, unknown>) => {
  const { group: _group, ...concurrency } = map(workflow["concurrency"]);

  return isMap(workflow["concurrency"]) ? { ...workflow, concurrency } : workflow;
};

/** The workflow's concurrency is the per-head group, a waiting run is never cancelled, and no job sets its own. */
const queuesPerHead = (workflow: Record<string, unknown>, jobs: ReadonlyArray<Record<string, unknown>>) => {
  const concurrency = map(workflow["concurrency"]);

  return (
    concurrency["group"] === GROUP &&
    concurrency["cancel-in-progress"] === false &&
    !jobs.some((job) => Object.hasOwn(job, "concurrency"))
  );
};

/** Each step a job holds, in order: the checkout, the pnpm action, the install, the survivors run, the upload. */
const STEPS: ReadonlyArray<(step: Record<string, unknown>) => boolean> = [
  (step) => step["uses"] === "actions/checkout@v7" && !Object.hasOwn(step, "run"),
  (step) => step["uses"] === "./.github/actions/pnpm" && !Object.hasOwn(step, "run"),
  (step) => step["run"] === "pnpm install --frozen-lockfile" && !Object.hasOwn(step, "uses"),
  (step) => Predicate.isString(step["run"]) && step["run"].includes("survivors.ts") && !Object.hasOwn(step, "uses"),
  (step) => step["uses"] === "actions/upload-artifact@v7" && !Object.hasOwn(step, "run"),
];

/** A job holds exactly the known steps in order, and no container or service, which would change what runs them. */
const knownSteps = (job: Record<string, unknown>) => {
  const steps = allSteps(job);

  return (
    Array.isArray(job["steps"]) &&
    job["steps"].length === STEPS.length &&
    steps.length === STEPS.length &&
    STEPS.every((known, index) => known(steps[index] ?? {})) &&
    !Object.hasOwn(job, "container") &&
    !Object.hasOwn(job, "services")
  );
};

/** A token or a secret read into an environment. */
const holdsToken = (env: unknown) => strings(env).some((text) => /\$\{\{[\s\S]*(?:secrets|token|toJSON)/i.test(text));

/** One word of a run as bash reads it: as written, unquoted, and the elements of an array it assigns. */
interface Token {
  readonly raw: string;
  readonly text: string;
  readonly elements?: ReadonlyArray<string>;
}

/** One simple command of a run: its words less redirections, the operators around it, and whether a substitution holds it. */
interface Simple {
  readonly words: ReadonlyArray<Token>;
  readonly before: string;
  readonly after: string;
  readonly nested: boolean;
  readonly raw: string;
}

/** An expansion the lint reads: `${name}` or `${name[@]}`. Any other `${` may assign, by an offset, a length or a subscript. */
const BRACED = /^\$\{[A-Za-z_]\w*(?:\[@\])?\}/;

/** A file a redirection may write: /dev/null, or a plain name in the working folder, never a path into the tooling. */
const WRITABLE = /^(?:\/dev\/null|[\w-][\w.-]*)$/;

/** The words that end a word outside quotes. */
const ENDS = " \t\n;&|()<>";

/** A cut that sets no variable of its own: a new command, or a list that only goes on. */
const JOINS = ["&&", "||", "|", "|&"];

/**
 * The simple commands of a run as bash reads it, those inside a `$( )` or backticks included and marked nested, or
 * `undefined` for a shape the lint does not read: an open quote or substitution, a here-document, a `(` or `)` that
 * is not an array or a substitution (so no subshell, `$(( ))`, `(( ))` or case), a `$[ ]` or a `${` other than
 * `${name}` or `${name[@]}`, a redirection with no word, or one that writes a file other than /dev/null or a plain
 * name. An fd number before a redirection stays a word.
 */
const script = (source: string): Simple[] | undefined => {
  const found: Simple[] = [];
  let at = 0;

  const expansion = (): string | undefined => {
    const rest = source.slice(at);

    if (rest.startsWith("$[")) {
      return undefined;
    }

    if (rest.startsWith("$(")) {
      const start = at;
      at += 2;

      return list(")", true) ? source.slice(start, ++at) : undefined;
    }

    if (rest.startsWith("${")) {
      const braced = BRACED.exec(rest)?.[0];
      at += braced?.length ?? 0;

      return braced;
    }

    at++;

    return "$";
  };

  const ticks = (): string | undefined => {
    const start = at++;

    return list("`", true) ? source.slice(start, ++at) : undefined;
  };

  const doubled = (): string | undefined => {
    let text = "";

    while (at < source.length) {
      const char = source.charAt(at);
      const next = source.charAt(at + 1);

      if (char === '"') {
        at++;

        return text;
      }

      if (char === "\\" && '$`"\\\n'.includes(next)) {
        text += next === "\n" ? "" : next;
        at += 2;
        continue;
      }

      let read: string | undefined = char;

      if (char === "$") {
        read = expansion();
      } else if (char === "`") {
        read = ticks();
      } else {
        at++;
      }

      if (read === undefined) {
        return undefined;
      }

      text += read;
    }

    return undefined;
  };

  const word = (close: string): Token | undefined => {
    const start = at;
    let text = "";

    while (at < source.length && !ENDS.includes(source.charAt(at)) && source.charAt(at) !== close) {
      const char = source.charAt(at);
      const next = source.charAt(at + 1);
      let read: string | undefined;

      if (char === "\\") {
        read = next === "\n" ? "" : next;
        at += 2;
      } else if (char === "'") {
        const end = source.indexOf("'", at + 1);
        read = end === -1 ? undefined : source.slice(at + 1, end);
        at = end + 1;
      } else if (char === "$" && next === "'") {
        const quoted = /^(?:[^'\\]|\\[\s\S])*'/.exec(source.slice(at + 2))?.[0];
        read = quoted?.slice(0, -1);
        at += 2 + (quoted?.length ?? 0);
      } else if (char === '"' || (char === "$" && next === '"')) {
        at += char === "$" ? 2 : 1;
        read = doubled();
      } else if (char === "$") {
        read = expansion();
      } else if (char === "`") {
        read = ticks();
      } else {
        read = char;
        at++;
      }

      if (read === undefined) {
        return undefined;
      }

      text += read;
    }

    return { raw: source.slice(start, at), text };
  };

  const blanks = (also: string) => {
    while (at < source.length && (" \t".includes(source.charAt(at)) || also.includes(source.charAt(at)))) {
      at++;
    }
  };

  const elements = (close: string): string[] | undefined => {
    const read: string[] = [];
    at++;

    for (;;) {
      blanks("\n");

      if (source.charAt(at) === ")") {
        at++;

        return read;
      }

      const element = word(close);

      if (element === undefined || element.raw === "") {
        return undefined;
      }

      read.push(element.raw);
    }
  };

  const redirection = (close: string): boolean => {
    const operator = REDIRECTION.exec(source.slice(at))?.[0] ?? "";
    at += operator.length;

    if (operator.startsWith("<<") && operator !== "<<<") {
      return false;
    }

    if (operator.endsWith("-")) {
      return true;
    }

    blanks("");

    const target = word(close);

    return (
      target !== undefined &&
      (!operator.includes(">") || WRITABLE.test(target.raw) || (operator.endsWith("&") && /^\d+$/.test(target.raw)))
    );
  };

  const list = (close: string, nested: boolean): boolean => {
    let words: Token[] = [];
    let before = "start";
    let begin = at;
    let end = at;

    const cut = (operator: string) => {
      if (words.length > 0) {
        found.push({ words, before, after: operator, nested, raw: source.slice(begin, end) });
        before = operator;
      } else if (!(operator === "\n" && JOINS.includes(before))) {
        before = operator;
      }

      words = [];
    };

    while (at < source.length) {
      const char = source.charAt(at);
      const next = source.charAt(at + 1);
      const last = words.at(-1);

      if (char === close) {
        cut("end");

        return true;
      }

      if (char === " " || char === "\t") {
        at++;
      } else if (char === "\n") {
        cut("\n");
        at++;
      } else if (char === "#") {
        const line = source.indexOf("\n", at);
        at = line === -1 ? source.length : line;
      } else if (char === "<" || char === ">" || (char === "&" && next === ">")) {
        if (!redirection(close)) {
          return false;
        }
      } else if (";&|".includes(char)) {
        const operator = /^(?:&&|\|\||\|&|[;&|])/.exec(source.slice(at))?.[0] ?? char;

        cut(operator);
        at += operator.length;
      } else if (char === "(" && last !== undefined && end === at && /^[a-z_][a-z0-9_]*=$/.test(last.raw)) {
        const open = at;
        const read = elements(close);

        if (read === undefined) {
          return false;
        }

        words[words.length - 1] = { raw: last.raw + source.slice(open, at), text: last.text, elements: read };
        end = at;
      } else if (char === "(" || char === ")") {
        return false;
      } else {
        begin = words.length === 0 ? at : begin;

        const read = word(close);

        if (read === undefined) {
          return false;
        }

        words.push(read);
        end = at;
      }
    }

    cut("end");

    return close === "";
  };

  return list("", false) ? found : undefined;
};

/** The words that open, go on or close an `if`, and `!`, which a command may start with. */
const RESERVED = ["if", "then", "elif", "else", "fi", "!"];

/** An assignment of a lowercase name: uppercase names are the runner's, the shell's and the env's, and stay as they are. */
const ASSIGNMENT = /^[a-z_][a-z0-9_]*=/;

/** The words of a command after its reserved words, and the assignments before its command word. */
const parts = (command: Simple) => {
  const rest = Arr.dropWhile(command.words, (word) => RESERVED.includes(word.raw));
  const assignments = Arr.takeWhile(rest, (word) => ASSIGNMENT.test(word.raw));

  return { assignments, called: rest.slice(assignments.length) };
};

/** The path of the tool, the one file node may run. */
const TOOL = ".agents/skills/mutation/scripts/survivors.ts";

/** What git may do: read refs and objects, or fetch them, never write the working tree or read another folder. */
const GIT = ["rev-parse", "merge-base"];

/**
 * The one fetch the run may make: options end before the input, so a value that starts with `-` is no option, and the
 * input is the source of a refspec whose destination is fixed, so an input that names a destination of its own is
 * not a refspec git takes.
 */
const FETCH = 'fetch --no-tags origin -- "$HEAD_INPUT:refs/survivors/head"';

/** The two ways the run may set head: the commit of the fetched head, or of the branch already fetched. */
const HEADS = [
  'head=$(git rev-parse --verify "FETCH_HEAD^{commit}")',
  'head=$(git rev-parse --verify "origin/$HEAD_INPUT^{commit}")',
];

/**
 * A command on the list a run that calls survivors.ts may use: plain assignments of lowercase names, `if`, `[ -n x ]`
 * or `[ -z x ]` (one operand, so no `-o` joins a `-v`), `echo`, git rev-parse or merge-base, the one FETCH, node on
 * survivors.ts, and `exit 1`, which only fails the run. None of them sets a variable by
 * a computed name, evaluates arithmetic, changes the search path or the working folder, or runs other code.
 */
const listed = (command: Simple) => {
  const [name, ...args] = parts(command).called;

  return (
    name === undefined ||
    name.text === "echo" ||
    (name.text === "git" && (GIT.includes(args[0]?.text ?? "") || args.map((word) => word.raw).join(" ") === FETCH)) ||
    (name.text === "node" && args[0]?.text === TOOL) ||
    (name.text === "[" && args.length === 3 && ["-n", "-z"].includes(args[0]?.raw ?? "")) ||
    (name.text === "exit" && args.length === 1 && args[0]?.raw === "1")
  );
};

/** How many `if`s are open at each command, counting those its own reserved words open or close. */
const depths = (commands: ReadonlyArray<Simple>) => {
  let open = 0;

  return commands.map((command) => {
    for (const word of Arr.takeWhile(command.words, (each) => RESERVED.includes(each.raw))) {
      if (word.raw === "if") {
        open++;
      } else if (word.raw === "fi") {
        open--;
      }
    }

    return open;
  });
};

/** A GitHub expression, which SV5 refuses in a run, read by SV6 as a plain word. */
const literal = (run: string) => run.replaceAll(/\$\{\{[\s\S]*?\}\}/g, "x");

/** An array the call expands: `${name[@]}`. */
const ARRAY = /\$\{([A-Za-z_]\w*)\[@\]\}/g;

/** What an array the call expands may hold: nothing, or the files flag with the files input. */
const ELEMENTS = ["", '--files "$FILES"'];

/** An assignment of base or head. */
const SETS = /^(?:base|head)=/;

/**
 * The run holds the merge-base line as a command of its own at the top level, before its first call: no `if` is
 * open around it, no `&&`, `||` or `|` joins it to the line before, and no `&`, `|` or `|&` sends it to the background
 * or into a pipeline, where base would keep its old value. Every command of the run is on the list, so the only way
 * to set a variable is a plain assignment; head is set only by one of HEADS, and no command after the merge-base line
 * assigns base or head.
 */
const keepsBase = (commands: ReadonlyArray<Simple>) => {
  const top = commands.filter((command) => !command.nested);
  const open = depths(top);
  const at = top.findIndex((command) => command.raw === BASE);
  const base = top[at];

  return (
    base !== undefined &&
    open[at] === 0 &&
    ["start", "\n", ";"].includes(base.before) &&
    ["\n", ";", "end"].includes(base.after) &&
    at < top.findIndex((command) => CALL.test(command.raw)) &&
    commands.every(listed) &&
    commands.every((command) =>
      parts(command).assignments.every((word) => !word.raw.startsWith("head=") || HEADS.includes(word.raw)),
    ) &&
    !commands
      .slice(commands.indexOf(base) + 1)
      .some((command) => parts(command).assignments.some((word) => SETS.test(word.raw)))
  );
};

/**
 * The commands of the on-main line, which fails the run when the head is already on main: the merge base is then the
 * head itself, and the call would check nothing and pass.
 */
const ON_MAIN = [
  'if git merge-base --is-ancestor "$head" origin/main',
  `then echo "head is on main; pass the PR's head sha"`,
  "exit 1",
  "fi",
];

/**
 * The run holds the on-main line's commands in order, its `if` at the top level and on a line of its own, before the
 * first call and after the merge-base line. Where the merge-base line is missing or follows the call, SV6 says so.
 */
const failsOnMain = (commands: ReadonlyArray<Simple>) => {
  const top = commands.filter((command) => !command.nested);
  const open = depths(top);
  const at = top.findIndex((command) => command.raw === ON_MAIN[0]);
  const call = top.findIndex((command) => CALL.test(command.raw));
  const base = top.findIndex((command) => command.raw === BASE);

  return (
    ON_MAIN.every((raw, index) => top[at + index]?.raw === raw) &&
    open[at] === 1 &&
    ["start", "\n", ";"].includes(top[at]?.before ?? "") &&
    at < call &&
    (base < at || base > call)
  );
};

/** Each array the call expands has a lowercase name, the run's own, and every assignment of it is one of ELEMENTS. */
const keepsArrays = (call: string, commands: ReadonlyArray<Simple>) =>
  [...call.matchAll(ARRAY)].every(([, name = ""]) => {
    const assigned = commands.flatMap((command) =>
      parts(command).assignments.filter((word) => word.raw.startsWith(`${name}=`)),
    );

    return (
      ASSIGNMENT.test(`${name}=`) &&
      assigned.every((word) => word.elements !== undefined && ELEMENTS.includes(word.elements.join(" ")))
    );
  });

/**
 * The call reads each array of the run only as `"${name[@]}"`, quoted: a plain read gives one element, which
 * keepsArrays never sees, and an unquoted one splits the elements' values into more words.
 */
const readsWhole = (call: string, commands: ReadonlyArray<Simple>) => {
  const arrays = commands.flatMap((command) =>
    parts(command).assignments.flatMap((word) => (word.elements === undefined ? [] : [word.raw.split("=")[0] ?? ""])),
  );

  return [...arrays, ...[...call.matchAll(ARRAY)].map(([, name = ""]) => name)].every(
    (name) => !new RegExp(`\\$\\{?[#!]?${name}(?!\\w)`).test(call.replaceAll(`"\${${name}[@]}"`, "")),
  );
};

/** A call's flags hold one `--base` or `--base=<value>`, and it is `--base "$base"`. */
const passesBase = (call: string) => {
  const before = flagWords(call);
  const bases = before.flatMap((word, at) => (word.text === "--base" || word.text.startsWith("--base=") ? [at] : []));
  const at = bases[0] ?? -1;

  return bases.length === 1 && before[at]?.text === "--base" && before[at + 1]?.raw === '"$base"';
};

/**
 * An env name the shell, node, git or the loader reads as it starts, which can change the search path, the working
 * folder, the shell's setup or the code that runs: the run's search path and shell setup stay the runner's.
 */
const SHELL_NAME =
  /^(?:PATH|ENV|IFS|CDPATH|HOME|SHELLOPTS|BASHOPTS|PS4|GLOBIGNORE|EXECIGNORE|POSIXLY_CORRECT|PROMPT_COMMAND|NODE_OPTIONS|NODE_PATH|(?:BASH|GIT|LD|DYLD)_\w*)$/;

/** An env key the run may read: an uppercase name the shell, node and git leave alone. A lowercase one is the run's own. */
const plainKey = (key: string) => /^[A-Z][A-Z0-9_]*$/.test(key) && !SHELL_NAME.test(key);

/** A holder's `defaults.run`. */
const runDefaults = (holder: Record<string, unknown>) => map(map(holder["defaults"])["run"]);

/** A shell the runner starts as it does by default: none named, or `bash`, with no command line of its own. */
const bash = (shell: unknown) => shell === undefined || shell === "bash";

/**
 * Every step runs in bash as the runner starts it, in the runner's working folder, with no env key that changes how
 * bash, node or git start, and no step adds to the env or search path of the steps after it. `defaults` is read on
 * the workflow and its jobs, and `env` on those and on every step.
 */
const keepsShell = (holders: ReadonlyArray<Record<string, unknown>>, steps: ReadonlyArray<Record<string, unknown>>) =>
  [...holders, ...steps].every((holder) => Object.keys(map(holder["env"])).every(plainKey)) &&
  holders.every(
    (holder) => bash(runDefaults(holder)["shell"]) && !Object.hasOwn(runDefaults(holder), "working-directory"),
  ) &&
  steps.every(
    (step) =>
      bash(step["shell"]) &&
      !Object.hasOwn(step, "working-directory") &&
      !(Predicate.isString(step["run"]) && /GITHUB_(?:ENV|PATH)\b/.test(step["run"])),
  );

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
      (line) =>
        CALL.test(line) &&
        JSON.stringify(flags(line, "--answered")) === JSON.stringify(["--answered"]) &&
        !words(line).some((word) => word.text.startsWith("--answers")),
    )
  ) {
    errors.push(
      "survivors.yaml: SV4 the job runs survivors.ts, and each call passes --answered and no --answers, since the answers are the commit bodies'",
    );
  }

  const sv5 = withoutGroup(workflow);

  if (inputsOutsideEnv(sv5, "", [sv5, ...jobs, ...steps])) {
    errors.push("survivors.yaml: SV5 an input reaches a step only through env, and no run line holds an expression");
  }

  const based = steps.every((step) => {
    const source = Predicate.isString(step["run"]) ? step["run"] : "";
    const calls = commands(source).filter((line) => CALL.test(line));
    const read = script(literal(source));

    return (
      calls.length === 0 ||
      (read !== undefined &&
        keepsBase(read) &&
        calls.every((call) => passesBase(call) && keepsArrays(call, read) && readsWhole(call, read)))
    );
  });

  // A run the lint cannot read is SV6's to name.
  const onMain = steps.every((step) => {
    const source = Predicate.isString(step["run"]) ? step["run"] : "";
    const read = script(literal(source));

    return !commands(source).some((line) => CALL.test(line)) || read === undefined || failsOnMain(read);
  });

  if (!based) {
    errors.push(
      'survivors.yaml: SV6 each call passes --base "$base", the merge base of main and the branch, set at the top level of the run before the call, by a run that uses only the listed commands and expands no array but --files "$FILES", or a branch behind main is scored on main\'s newer files',
    );
  }

  if (!jobs.every(knownSteps)) {
    errors.push(
      "survivors.yaml: SV13 each job holds only the checkout, the pnpm action, the install, the survivors run and the upload, in that order, with no container or service",
    );
  }

  if (!queuesPerHead(workflow, jobs)) {
    errors.push(
      "survivors.yaml: SV12 each head has its own concurrency group and a waiting run is never cancelled, since GitHub keeps one pending run per group",
    );
  }

  if (!onMain) {
    errors.push(
      "survivors.yaml: SV11 the run fails before the call when the head is already on main, where the merge base is the head and nothing would be checked",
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

  if (!keepsShell([workflow, ...jobs], steps)) {
    errors.push(
      "survivors.yaml: SV10 the call runs with the runner's search path, working folder and bash: no env key that bash, node or git reads as it starts and no lowercase one, no shell but bash, no working-directory, and no write to GITHUB_ENV or GITHUB_PATH",
    );
  }

  return errors;
};
