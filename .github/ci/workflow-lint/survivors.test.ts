import { readFileSync } from "node:fs";
import { afterAll, expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import * as fc from "fast-check";
import { stringify } from "yaml";
import { allSteps, map } from "./shared.ts";
import { lintSurvivors } from "./survivors.ts";

// Today's CI, serving both versions. Covers survivors.ts: the workflow that runs the guard check on
// the arm64 runner. The laws break a small good workflow (goodWorkflow below, which a pinned law
// holds beside the real file) in whole classes of ways: the same break in the job named survivors
// or in a second job, in any key order, and each rule must name its own break and no other.

const text = readFileSync(new URL("../../workflows/survivors.yaml", import.meta.url), "utf8");

const expr = (inner: string) => `\${{ ${inner} }}`;

const GUARD = "github.ref == 'refs/heads/main'";

const BASE = 'base=$(git merge-base origin/main "$head")';

// The call is written with its flags in line, so the lint reads the call itself.
const CALL = `node .agents/skills/mutation/scripts/survivors.ts --head "$head" --base "$base" --answered --out "$OUT" "\${files[@]}"`;

const RUN = [
  'if ! git rev-parse --verify --quiet "origin/$HEAD_INPUT^{commit}" > /dev/null; then',
  '  git fetch --no-tags origin "$HEAD_INPUT"',
  '  head=$(git rev-parse --verify "FETCH_HEAD^{commit}")',
  "else",
  '  head=$(git rev-parse --verify "origin/$HEAD_INPUT^{commit}")',
  "fi",
  BASE,
  "files=()",
  'if [ -n "$FILES" ]; then files=(--files "$FILES"); fi',
  CALL,
].join("\n");

const goodJob = (): Record<string, unknown> => ({
  if: GUARD,
  "runs-on": "ubuntu-24.04-arm",
  steps: [
    { uses: "actions/checkout@v7", with: { "persist-credentials": false, "fetch-depth": 0 } },
    { uses: "./.github/actions/pnpm" },
    { run: "pnpm install --frozen-lockfile" },
    {
      name: "survivors",
      env: { HEAD_INPUT: expr("inputs.head"), FILES: expr("inputs.files"), OUT: `${expr("runner.temp")}/survivors` },
      run: RUN,
    },
    {
      name: "survivors artifact",
      if: expr("!cancelled()"),
      uses: "actions/upload-artifact@v7",
      with: { name: "survivors", path: `${expr("runner.temp")}/survivors/mutbox.json` },
    },
  ],
});

const goodWorkflow = (second: string): Record<string, unknown> => ({
  name: "survivors",
  on: {
    workflow_dispatch: {
      inputs: {
        head: { required: true, type: "string" },
        files: { required: false, default: "", type: "string" },
      },
    },
  },
  permissions: { contents: "read" },
  jobs: { survivors: goodJob(), [second]: goodJob() },
});

const lint = (w: Record<string, unknown>, reverse: boolean) => {
  const jobs = reverse ? Object.fromEntries(Object.entries(map(w["jobs"])).toReversed()) : w["jobs"];
  const shaped = { ...w, jobs };

  return lintSurvivors(stringify(reverse ? Object.fromEntries(Object.entries(shaped).toReversed()) : shaped));
};

const survivorsStep = (job: Record<string, unknown>) => allSteps(job).find((s) => s["name"] === "survivors")!;

const editRun = (job: Record<string, unknown>, change: (run: string) => string) => {
  const step = survivorsStep(job);
  step["run"] = change(String(step["run"]));
};

const second = fc.constantFrom("check", "other", "again", "x86", "a-b-c");

const where = fc.constantFrom("first", "second");

const input = fc.constantFrom(
  expr("inputs.head"),
  expr("inputs.files"),
  expr("github.event.inputs.head"),
  expr("inputs.files || 'x'"),
  `\${{inputs.head}}`,
  expr("format('{0}', inputs.head)"),
);

const secret = fc.constantFrom(
  expr("github.token"),
  expr("secrets.GITHUB_TOKEN"),
  expr("secrets.DEPLOY_KEY"),
  `\${{secrets.X}}`,
  expr("toJSON(secrets)"),
  expr("github['token']"),
);

// A line right after BASE that assigns `base` or `head` again, which would change what the call scores.
const AFTER = {
  append: 'base+="~9"',
  export: 'export base="$head"',
  rehead: "head=$(git rev-parse origin/main)",
  declare: 'declare base="$head"',
  local: 'local base="$head"',
  readonly: 'readonly base="$head"',
};

const wider = fc.constantFrom<unknown>(
  { contents: "write" },
  { contents: "read", actions: "write" },
  { contents: "read", "id-token": "write" },
  { "pull-requests": "read" },
  {},
  "write-all",
  "read-all",
  undefined,
);

// One broken form of the workflow. `rule` names the one rule that must say so.
const forms = fc.oneof(
  fc.record({
    rule: fc.constantFrom("SV1"),
    event: fc.constantFrom("push", "pull_request", "pull_request_target", "schedule", "merge_group", "release"),
    swap: fc.boolean(),
  }),
  fc.record({
    rule: fc.constantFrom("SV2"),
    shape: fc.constantFrom(
      "none",
      "or-before",
      "or-after",
      "and-or",
      "or-and",
      "negated",
      "not-equal",
      "branch",
      "boolean",
    ),
    extra: fc.constantFrom("true", "always()", "github.event_name == 'workflow_dispatch'", "failure()"),
    wrap: fc.boolean(),
    where,
  }),
  fc.record({
    rule: fc.constantFrom("SV3"),
    runner: fc.constantFrom<unknown>(
      "ubuntu-latest",
      "ubuntu-24.04",
      "macos-latest",
      "self-hosted",
      ["ubuntu-24.04-arm", "ubuntu-latest"],
      { group: "x" },
    ),
    where,
  }),
  fc.record({
    rule: fc.constantFrom("SV4"),
    shape: fc.constantFrom("dropped", "before", "after", "echoed", "lookalike", "none", "dashes"),
    flag: fc.constantFrom("--answer", "--answered-all", "--no-answered"),
    where,
  }),
  fc.record({
    rule: fc.constantFrom("SV5"),
    place: fc.constantFrom("run", "with", "nested", "shell", "name", "dir", "workflow-shell", "job-shell"),
    input,
    step: fc.nat(4),
    key: fc.constantFrom("a", "token", "path"),
    where,
  }),
  fc.record({
    rule: fc.constantFrom("SV6"),
    shape: fc.constantFrom(
      "dropped",
      "main",
      "head",
      "equals",
      "twice",
      "commented",
      "tip",
      "gone",
      "runner-head",
      "reassigned",
      "late",
      "dashes",
      ...(Object.keys(AFTER) as Array<keyof typeof AFTER>),
    ),
    where,
  }),
  fc.record({
    rule: fc.constantFrom("SV7"),
    level: fc.constantFrom("top", "job"),
    grant: wider,
    equal: fc.boolean(),
    where,
  }),
  fc.record({
    rule: fc.constantFrom("SV8"),
    value: fc.constantFrom<unknown>(true, "true", 1, "delete", "no-with", "extra"),
    where,
  }),
  fc.record({
    rule: fc.constantFrom("SV9"),
    level: fc.constantFrom("workflow", "job", "step"),
    key: fc.constantFrom("GH_TOKEN", "GITHUB_TOKEN", "TOKEN", "NODE_AUTH_TOKEN", "X"),
    value: secret,
    where,
  }),
);

type Form = typeof forms extends fc.Arbitrary<infer T> ? T : never;

/** Breaks the good workflow `w` in the one way `form` says, in the job named survivors or in the second one. */
const plant = (w: Record<string, unknown>, form: Form, name: string) => {
  const jobs = map(w["jobs"]);
  const target = (at: "first" | "second") => map(jobs[at === "first" ? "survivors" : name]);

  switch (form.rule) {
    case "SV1": {
      const on = map(w["on"]);

      if (form.swap) {
        delete on["workflow_dispatch"];
      }

      on[form.event] = {};
      break;
    }

    case "SV2": {
      const job = target(form.where);
      const wrapped = (inner: string) => (form.wrap ? expr(inner) : inner);

      switch (form.shape) {
        case "none":
          delete job["if"];
          break;
        case "or-before":
          job["if"] = wrapped(`${form.extra} || ${GUARD}`);
          break;
        case "or-after":
          job["if"] = wrapped(`${GUARD} || ${form.extra}`);
          break;
        case "and-or":
          job["if"] = wrapped(`${GUARD} && ${form.extra} || ${form.extra}`);
          break;
        case "or-and":
          job["if"] = wrapped(`${form.extra} || ${form.extra} && ${GUARD}`);
          break;
        case "negated":
          job["if"] = wrapped(`!(${GUARD})`);
          break;
        case "not-equal":
          job["if"] = wrapped(GUARD.replace("==", "!="));
          break;
        case "branch":
          job["if"] = wrapped(GUARD.replace("main", "dev"));
          break;
        case "boolean":
          job["if"] = true;
          break;
      }

      break;
    }

    case "SV3":
      target(form.where)["runs-on"] = form.runner;
      break;

    case "SV4": {
      const without = CALL.replace(" --answered", "");

      editRun(target(form.where), (run) => {
        switch (form.shape) {
          case "dropped":
            return run.replace(CALL, without);
          case "before":
            return run.replace(CALL, `# ${CALL}\n${without}`);
          case "after":
            return run.replace(CALL, `${without} # --answered`);
          case "echoed":
            return run.replace(CALL, `${without}\necho 'survivors.ts --answered'`);
          case "lookalike":
            return run.replace(CALL, CALL.replace(" --answered", ` ${form.flag}`));
          case "none":
            return run.replace(CALL, `echo ${CALL}`);
          case "dashes":
            return run.replace(CALL, `${without} -- --answered`);
        }
      });
      break;
    }

    case "SV5": {
      const job = target(form.where);

      if (form.place === "run") {
        editRun(job, (run) => `${run}\necho ${form.input}`);
        break;
      }

      const steps = allSteps(job);
      const step = steps[form.step % steps.length]!;

      switch (form.place) {
        case "with":
          step["with"] = { ...map(step["with"]), [form.key]: form.input };
          break;
        case "nested":
          step["with"] = { ...map(step["with"]), [form.key]: [{ deep: ["x", [form.input]] }] };
          break;
        case "shell":
          step["shell"] = `bash ${form.input}`;
          break;
        case "name":
          step["name"] = `check ${form.input}`;
          break;
        case "dir":
          step["working-directory"] = form.input;
          break;
        case "workflow-shell":
          w["defaults"] = { run: { shell: `bash ${form.input}` } };
          break;
        case "job-shell":
          job["defaults"] = { run: { shell: `bash ${form.input}` } };
          break;
      }

      break;
    }

    case "SV6": {
      const dropped = CALL.replace(' --base "$base"', "");

      editRun(target(form.where), (run) => {
        switch (form.shape) {
          case "dropped":
            return run.replace(CALL, dropped);
          case "main":
            return run.replace(CALL, CALL.replace('--base "$base"', "--base origin/main"));
          case "head":
            return run.replace(CALL, CALL.replace('--base "$base"', '--base "$head"'));
          case "equals":
            return run.replace(CALL, CALL.replace('--base "$base"', '--base="$base"'));
          case "twice":
            return run.replace(CALL, CALL.replace("--answered", "--base origin/main --answered"));
          case "commented":
            return run.replace(CALL, `${dropped} # --base "$base"`);
          case "tip":
            return run.replace(BASE, "base=$(git rev-parse origin/main)");
          case "gone":
            return run.replace(`${BASE}\n`, "");
          case "runner-head":
            return run.replace(BASE, "base=$(git merge-base origin/main HEAD)");
          case "reassigned":
            return run.replace(BASE, `${BASE}\nbase=origin/main`);
          case "late":
            return `${run.replace(`${BASE}\n`, "")}\n${BASE}`;
          case "dashes":
            return run.replace(CALL, `${dropped} -- --base "$base"`);
          case "append":
          case "export":
          case "rehead":
          case "declare":
          case "local":
          case "readonly":
            return run.replace(BASE, `${BASE}\n${AFTER[form.shape]}`);
        }
      });
      break;
    }

    case "SV7": {
      if (form.level === "top") {
        if (form.grant === undefined) {
          delete w["permissions"];
        } else {
          w["permissions"] = form.grant;
        }
      } else {
        target(form.where)["permissions"] = form.equal ? { contents: "read" } : (form.grant ?? {});
      }

      break;
    }

    case "SV8": {
      const job = target(form.where);

      if (form.value === "extra") {
        job["steps"] = [...allSteps(job), { uses: "actions/checkout@v7", with: { "fetch-depth": 1 } }];
        break;
      }

      const checkout = allSteps(job)[0]!;

      if (form.value === "no-with") {
        delete checkout["with"];
      } else if (form.value === "delete") {
        delete map(checkout["with"])["persist-credentials"];
      } else {
        map(checkout["with"])["persist-credentials"] = form.value;
      }

      break;
    }

    case "SV9": {
      const holders = { workflow: w, job: target(form.where), step: survivorsStep(target(form.where)) };
      const holder = holders[form.level];

      holder["env"] = { ...map(holder["env"]), [form.key]: form.value };
      break;
    }
  }
};

const RULES = ["SV1", "SV2", "SV3", "SV4", "SV5", "SV6", "SV7", "SV8", "SV9"];

// Coverage: each rule, each kind of SV6 setter and each kind of end of flags is drawn, or the file fails loudly. A
// fixed seed makes the draw the same each run.
const drawn = new Set<string>();

const setterKinds = new Set<string>();

const endKinds = new Set<string>();

afterAll(() => {
  expect([...drawn].toSorted()).toEqual(RULES);
  expect([...setterKinds].toSorted()).toEqual(
    ["base", "head"].flatMap((name) => ["computed", "earlier", "plain"].map((kind) => `${name} ${kind}`)),
  );
  expect([...endKinds].toSorted()).toEqual(
    ["--answered", "--base"].flatMap((flag) => ["end", "quoted", "separator"].map((shape) => `${flag} ${shape}`)),
  );
});

it("pinned: the real survivors workflow passes", () => {
  expect(lintSurvivors(text)).toEqual([]);
});

it("pinned: the good workflow these laws break passes, in any key order", () => {
  expect(lint(goodWorkflow("check"), false)).toEqual([]);
  expect(lint(goodWorkflow("check"), true)).toEqual([]);
});

// Plant: weaken one rule's check (read only the job named survivors, match `if` by substring, find `--answered` or
// `--base` anywhere in a run or after a bare `--`, read only steps for inputs, count only `base=` lines after the
// merge-base line, drop the permissions, persist-credentials, env or --base check): its form passes.
it("each broken form, in the job named survivors or a second one and in any key order, is named by its one rule", () => {
  fc.assert(
    fc.property(forms, second, fc.boolean(), (form, name, reverse) => {
      drawn.add(form.rule);

      const w = goodWorkflow(name);
      plant(w, form, name);

      expect(lint(w, reverse)).toEqual([expect.stringContaining(`survivors.yaml: ${form.rule} `)]);
    }),
    { seed: 119120, numRuns: runsFor({ fast: 2000, full: 2000 }) },
  );
});

// A line that sets `name` with the name in plain sight: an assignment of any shape, or a builtin that sets the
// variable it is given. Each one must be refused after the merge-base line.
const sets = (name: string) => [
  `${name}[0]=x`,
  `${name}+=x`,
  `read ${name}`,
  `read -r ${name}`,
  `mapfile -t ${name} < /dev/null`,
  `readarray -t ${name} < /dev/null`,
  `printf -v ${name} %s x`,
  `eval "${name}=x"`,
  `for ${name} in x; do :; done`,
  `select ${name} in x; do break; done`,
  `unset ${name}`,
  `coproc ${name} { :; }`,
  `: "\${${name}:=x}"`,
  `export ${name}=x`,
  `(( ${name} = 1 ))`,
];

// A line that sets `name` by a name built from two halves, so the word never shows: a builtin that takes a
// computed name, or an arithmetic context, which assigns what a variable's value names.
const computed = (name: string) =>
  [
    'printf -v "$a$b" %s x',
    'eval "$a$b=x"',
    'declare "$a$b=x"',
    'typeset "$a$b=x"',
    'local "$a$b=x"',
    'readonly "$a$b=x"',
    'export "$a$b=x"',
    'read -r "$a$b"',
    'mapfile -t "$a$b" < /dev/null',
    'readarray "$a$b" < /dev/null',
    'unset "$a$b"',
    'let "$a$b=1"',
    'getopts x "$a$b"',
    "(( $a$b = 1 ))",
    "echo $[ $a$b = 1 ]",
    "files[$a$b=1]=x",
    "v=$a$b=1; [[ $v -eq 1 ]]",
    'echo "$a$b=x" > x.sh; source x.sh',
    'echo "$a$b=x" > x.sh; . ./x.sh',
  ].map((line) => `a=${name.slice(0, 2)} b=${name.slice(2)}; ${line}`);

// A line before the merge-base line that sets `name` later on, and the line after it that sets it off.
const earlier = (name: string) => [
  { before: `declare -n r=${name}`, after: "r=x" },
  { before: `f() { ${name}=x; }`, after: "f" },
  { before: `function f { ${name}=x; }`, after: "f" },
  { before: `trap '${name}=x' DEBUG`, after: ":" },
  { before: `shopt -s expand_aliases; alias f='${name}=x'`, after: "f" },
];

// The command word spelled as the shell still runs it: quoted, split by an empty quote, or behind a backslash.
const spell = (line: string, how: "plain" | "double" | "split" | "backslash") => {
  const cut = line.indexOf(" ");
  const word = cut === -1 ? line : line.slice(0, cut);
  const rest = cut === -1 ? "" : line.slice(cut);

  const spelled = {
    plain: word,
    double: `"${word}"`,
    split: `${word.charAt(0)}""${word.slice(1)}`,
    backslash: `\\${word}`,
  };

  return `${spelled[how]}${rest}`;
};

const setters = fc.record({
  name: fc.constantFrom("base", "head"),
  kind: fc.constantFrom("plain", "computed", "earlier"),
  at: fc.nat(40),
  how: fc.constantFrom("plain", "double", "split", "backslash"),
  where,
});

// Plant: count only `base=` and `head=` lines after the merge-base line (the lint as review sent it back), or read
// the words without taking out the shell's quotes, or look for the setting builtins only after the merge-base line:
// a setter passes.
it("SV6: after the merge-base line base and head are only read, and no line of the run sets a variable by a name the lint cannot read", () => {
  fc.assert(
    fc.property(setters, second, fc.boolean(), ({ name, kind, at, how, where: place }, other, reverse) => {
      setterKinds.add(`${name} ${kind}`);

      const w = goodWorkflow(other);
      const job = map(map(w["jobs"])[place === "first" ? "survivors" : other]);

      editRun(job, (run) => {
        if (kind === "earlier") {
          const pair = earlier(name)[at % earlier(name).length]!;

          return run.replace(BASE, `${pair.before}\n${BASE}\n${pair.after}`);
        }

        const lines = kind === "plain" ? sets(name).map((line) => spell(line, how)) : computed(name);

        return run.replace(BASE, `${BASE}\n${lines[at % lines.length]!}`);
      });

      expect(lint(w, reverse)).toEqual([expect.stringContaining("survivors.yaml: SV6 ")]);
    }),
    { seed: 119120, numRuns: runsFor({ fast: 1000, full: 1000 }) },
  );
});

// What ends the flags of a call: a word the shell unquotes to `--`, a word whose value the lint cannot know (an
// expansion, a glob), and a control operator that ends the command.
const ENDS = [
  "--",
  '"--"',
  "'--'",
  "\\--",
  '""--',
  "--''",
  "$'--'",
  '$"--"',
  "$x",
  '"$x"',
  `"\${files[@]}"`,
  "`echo --`",
  "$(echo --)",
  "-?",
];

const SEPARATORS = [";", "&&", "||", "|", "&"];

const ended = fc.record({
  flag: fc.constantFrom("--answered", "--base"),
  shape: fc.constantFrom("end", "separator", "quoted"),
  end: fc.constantFrom(...ENDS),
  separator: fc.constantFrom(...SEPARATORS),
  quote: fc.constantFrom('"', "'", "escaped"),
  where,
});

// A second --base the shell sees as one, however it is spelled.
const SPELLED_BASE = [
  '"--base" origin/main',
  "'--base' origin/main",
  '--"base" origin/main',
  "\\--base origin/main",
  '"--base=origin/main"',
];

// Plant: end the flags only at a bare `--`, split the call at every space (quotes or not), read every word of the line
// instead of the first command's, or find --base with indexOf over every word: a flag after the end is counted.
it("SV4, SV6: a word the shell unquotes to --, a word the lint cannot know, or the end of the command ends the flags, so --answered or --base after it is not a flag", () => {
  fc.assert(
    fc.property(ended, second, fc.boolean(), ({ flag, shape, end, separator, quote, where: place }, other, reverse) => {
      endKinds.add(`${flag} ${shape}`);

      const w = goodWorkflow(other);
      const job = map(map(w["jobs"])[place === "first" ? "survivors" : other]);
      const given = flag === "--answered" ? " --answered" : ' --base "$base"';
      const without = CALL.replace(given, "");

      // Each form sits before `--out "$OUT"`, whose expansion would end the flags anyway.
      const call = {
        end: without.replace(' --out "$OUT"', ` ${end}${given} --out "$OUT"`),
        separator: without.replace(' --out "$OUT"', ` ${separator} echo${given} --out "$OUT"`),
        quoted: without.replace(
          '--out "$OUT"',
          quote === "escaped" ? `--out "x\\"${given} y"` : `--out ${quote}x${given} y${quote}`,
        ),
      }[shape];

      editRun(job, (run) => run.replace(CALL, call));

      expect(lint(w, reverse)).toEqual([
        expect.stringContaining(`survivors.yaml: ${flag === "--answered" ? "SV4" : "SV6"} `),
      ]);
    }),
    { seed: 119120, numRuns: runsFor({ fast: 1000, full: 1000 }) },
  );
});

// Plant: compare the words as written, not as the shell unquotes them: a second --base in quotes is not counted.
it("SV6: a second --base is counted however the shell spells it", () => {
  fc.assert(
    fc.property(fc.constantFrom(...SPELLED_BASE), where, second, fc.boolean(), (spelled, place, other, reverse) => {
      const w = goodWorkflow(other);
      const job = map(map(w["jobs"])[place === "first" ? "survivors" : other]);

      editRun(job, (run) => run.replace(CALL, CALL.replace("--answered", `${spelled} --answered`)));

      expect(lint(w, reverse)).toEqual([expect.stringContaining("survivors.yaml: SV6 ")]);
    }),
    { seed: 119120, numRuns: runsFor({ fast: 100, full: 100 }) },
  );
});

const operand = fc.constantFrom("github.event_name == 'workflow_dispatch'", "!cancelled()", "true", "always()");

// Plant: refuse every `if` that is not the bare guard, call a note line a second call, compare flags as written and
// not as the shell unquotes them, end the command at a redirection's `&`, or refuse a read of base or head: a safe
// form fails.
it("safe forms pass: the guard joined by &&, a noted or split call, an input held in env, a quoted flag or a redirection in the call (SV4, SV6), a read of base or head (SV6)", () => {
  const safe = fc.record({
    others: fc.array(operand, { maxLength: 3 }),
    at: fc.nat(3),
    wrap: fc.boolean(),
    spaced: fc.boolean(),
    note: fc.constantFrom("", "# survivors.ts --answered", "# node survivors.ts --head x", "# --base origin/main"),
    split: fc.boolean(),
    quoted: fc.constantFrom("", '"', "'"),
    redirect: fc.constantFrom("", " 2>&1", " &> log", " > log 2>&1", " <&0"),
    reads: fc.boolean(),
    name: second,
    reverse: fc.boolean(),
  });

  fc.assert(
    fc.property(safe, ({ others, at, wrap, spaced, note, split, quoted, redirect, reads, name, reverse }) => {
      const w = goodWorkflow(name);
      const parts: string[] = [...others];
      parts.splice(Math.min(at, parts.length), 0, GUARD);
      const joined = parts.join(spaced ? " && " : "&&");

      for (const job of Object.values(map(w["jobs"])).map(map)) {
        job["if"] = wrap ? expr(joined) : joined;
        editRun(job, (run) => {
          const flagged = CALL.replace("--answered", `${quoted}--answered${quoted}`)
            .replace("--base", `${quoted}--base${quoted}`)
            .replace(' --head "$head"', ` --head "$head"${redirect}`);

          const call = split ? flagged.replace(` ${quoted}--answered`, ` \\\n  ${quoted}--answered`) : flagged;
          const read = reads ? `${BASE}\necho "$base" "\${head}" $base` : BASE;

          return run.replace(CALL, `${note === "" ? "" : `${note}\n`}${call}`).replace(BASE, read);
        });
      }

      expect(lint(w, reverse)).toEqual([]);
    }),
    { seed: 119120, numRuns: runsFor({ fast: 100, full: 100 }) },
  );
});

// Plant: return no SV0 error when the text does not parse (or let the other rules speak after it).
it("SV0: text that is not YAML is refused whole, with no other rule speaking", () => {
  const broken = fc
    .record({
      key: fc.constantFrom("on", "jobs", "name", "a"),
      word: fc.constantFrom("x", "survivors", "workflow_dispatch", "1"),
      shape: fc.constantFrom("list", "quote", "map", "mixed"),
    })
    .map(
      ({ key, word, shape }) =>
        ({
          list: `${key}: [${word}, ${word}`,
          quote: `${key}: "${word}`,
          map: `${key}: {${word}`,
          mixed: `${key}: [${word}\nname: survivors`,
        })[shape],
    );

  fc.assert(
    fc.property(broken, (given) => {
      expect(lintSurvivors(given)).toEqual(["survivors.yaml: SV0 cannot be read"]);
    }),
    { seed: 119120, numRuns: runsFor({ fast: 50, full: 50 }) },
  );
});
