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

// One concurrency group per head: GitHub keeps one pending run per group, so a shared group drops waiting runs.
const GROUP = `survivors-${expr("inputs.head")}`;

const BASE = 'base=$(git merge-base origin/main "$head")';

// The line that fails the run when the head is already on main, where the merge base is the head and nothing is checked.
const ON_MAIN = `if git merge-base --is-ancestor "$head" origin/main; then echo "head is on main; pass the PR's head sha" >&2; exit 1; fi`;

// The call is written with its flags in line, so the lint reads the call itself.
const CALL = `node .agents/skills/mutation/scripts/survivors.ts --head "$head" --base "$base" --answered --out "$OUT" "\${files[@]}"`;

const RUN = [
  'if ! git rev-parse --verify --quiet "origin/$HEAD_INPUT^{commit}" > /dev/null; then',
  '  git fetch --no-tags origin -- "$HEAD_INPUT:refs/survivors/head"',
  '  head=$(git rev-parse --verify "FETCH_HEAD^{commit}")',
  "else",
  '  head=$(git rev-parse --verify "origin/$HEAD_INPUT^{commit}")',
  "fi",
  BASE,
  ON_MAIN,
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
  concurrency: { group: GROUP, "cancel-in-progress": false },
  jobs: { survivors: goodJob(), [second]: goodJob() },
});

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

/** The classes of `all` a property never drew: empty when it reached every one. */
const unreached = (all: readonly string[], reached: ReadonlySet<string>) => all.filter((name) => !reached.has(name));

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

// An env name the shell, node or git reads as it starts, or a lowercase name, which the run's own variables use.
const SHELL_KEYS = [
  "PATH",
  "BASH_ENV",
  "ENV",
  "BASH_FUNC_f%%",
  "SHELLOPTS",
  "BASHOPTS",
  "PS4",
  "IFS",
  "CDPATH",
  "GLOBIGNORE",
  "HOME",
  "NODE_OPTIONS",
  "NODE_PATH",
  "GIT_DIR",
  "GIT_CONFIG_PARAMETERS",
  "LD_PRELOAD",
  "files",
  "base",
];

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
    shape: fc.constantFrom(
      "dropped",
      "before",
      "after",
      "echoed",
      "lookalike",
      "none",
      "dashes",
      "answers",
      "answers-equals",
      "answers-quoted",
      "answers-late",
    ),
    flag: fc.constantFrom("--answer", "--answered-all", "--no-answered"),
    where,
  }),
  fc.record({
    rule: fc.constantFrom("SV5"),
    place: fc.constantFrom(
      "run",
      "with",
      "nested",
      "shell",
      "name",
      "dir",
      "workflow-shell",
      "job-shell",
      "concurrency",
    ),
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
    rule: fc.constantFrom("SV13"),
    shape: fc.constantFrom(
      "extra-run",
      "extra-uses",
      "order",
      "no-install",
      "install",
      "checkout",
      "upload",
      "pnpm",
      "twice",
      "container",
      "services",
    ),
    where,
  }),
  fc.record({
    rule: fc.constantFrom("SV12"),
    shape: fc.constantFrom("shared", "files", "bare", "ref", "cancel", "no-cancel", "none", "job"),
    where,
  }),
  fc.record({
    rule: fc.constantFrom("SV11"),
    shape: fc.constantFrom(
      "dropped",
      "after-call",
      "before-base",
      "wrapped",
      "joined",
      "exit0",
      "no-exit",
      "negated",
      "base",
      "ref",
      "message",
      "else",
    ),
    where,
  }),
  fc.record({
    rule: fc.constantFrom("SV10"),
    place: fc.constantFrom("env", "shell", "dir", "github-env"),
    level: fc.constantFrom("workflow", "job", "step"),
    key: fc.constantFrom(...SHELL_KEYS),
    shell: fc.constantFrom("sh", "bash {0}", "bash --rcfile x {0}", "bash -e {0}", "pwsh", "python", "Bash"),
    file: fc.constantFrom("GITHUB_ENV", "GITHUB_PATH"),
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
          case "answers":
            return run.replace(CALL, CALL.replace("--answered", "--answers x --answered"));
          case "answers-equals":
            return run.replace(CALL, CALL.replace("--answered", "--answers=x --answered"));
          case "answers-quoted":
            return run.replace(CALL, CALL.replace("--answered", '"--answers" x --answered'));
          case "answers-late":
            return run.replace(CALL, () => `${CALL} --answers x`);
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
        case "concurrency":
          w["concurrency"] = { ...map(w["concurrency"]), [form.key]: form.input };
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

    case "SV10": {
      const job = target(form.where);
      const holders = { workflow: w, job, step: survivorsStep(job) };
      const holder = holders[form.level];

      const runDefaults = (key: string, value: string) => {
        holder["defaults"] = { run: { ...map(map(holder["defaults"])["run"]), [key]: value } };
      };

      switch (form.place) {
        case "env":
          holder["env"] = { ...map(holder["env"]), [form.key]: "x" };
          break;
        case "shell":
          if (form.level === "step") {
            holder["shell"] = form.shell;
          } else {
            runDefaults("shell", form.shell);
          }

          break;
        case "dir":
          if (form.level === "step") {
            holder["working-directory"] = "x";
          } else {
            runDefaults("working-directory", "x");
          }

          break;
        case "github-env": {
          const steps = allSteps(job);

          const line =
            form.file === "GITHUB_ENV" ? 'echo "BASH_ENV=x" >> "$GITHUB_ENV"' : 'echo /tmp >> "$GITHUB_PATH"';

          steps.splice(steps.indexOf(survivorsStep(job)), 0, { run: line });

          job["steps"] = steps;
          break;
        }
      }

      break;
    }

    case "SV13": {
      const job = target(form.where);
      const steps = allSteps(job);
      const install = steps.findIndex((step) => step["run"] === "pnpm install --frozen-lockfile");
      const at = (uses: string) => steps.find((step) => step["uses"] === uses)!;

      switch (form.shape) {
        case "extra-run":
          steps.splice(install + 1, 0, { run: "echo x" });
          break;
        case "extra-uses":
          steps.splice(install + 1, 0, { uses: "actions/cache@v4" });
          break;
        case "order":
          steps.splice(install - 1, 2, steps[install]!, steps[install - 1]!);
          break;
        case "no-install":
          steps.splice(install, 1);
          break;
        case "install":
          steps[install] = { run: "pnpm install" };
          break;
        case "checkout":
          at("actions/checkout@v7")["uses"] = "actions/checkout@v6";
          break;
        case "upload":
          at("actions/upload-artifact@v7")["uses"] = "actions/upload-artifact@v6";
          break;
        case "pnpm":
          at("./.github/actions/pnpm")["uses"] = "./.github/actions/other";
          break;
        case "twice":
          steps.push({ uses: "actions/upload-artifact@v7", with: { name: "x", path: "x" } });
          break;
        case "container":
          job["container"] = "node:26";
          break;
        case "services":
          job["services"] = { db: { image: "x" } };
          break;
      }

      job["steps"] = steps;
      break;
    }

    case "SV12": {
      const concurrency = map(w["concurrency"]);

      switch (form.shape) {
        case "shared":
          concurrency["group"] = "survivors";
          break;
        case "files":
          concurrency["group"] = `survivors-${expr("inputs.files")}`;
          break;
        case "bare":
          concurrency["group"] = expr("inputs.head");
          break;
        case "ref":
          concurrency["group"] = `survivors-${expr("github.ref")}`;
          break;
        case "cancel":
          concurrency["cancel-in-progress"] = true;
          break;
        case "no-cancel":
          delete concurrency["cancel-in-progress"];
          break;
        case "none":
          delete w["concurrency"];
          break;
        case "job":
          target(form.where)["concurrency"] = { group: "survivors", "cancel-in-progress": false };
          break;
      }

      break;
    }

    case "SV11":
      editRun(target(form.where), (run) => {
        const without = run.replace(`${ON_MAIN}\n`, "");

        switch (form.shape) {
          case "dropped":
            return without;
          case "after-call":
            return without.replace(CALL, `${CALL}\n${ON_MAIN}`);
          case "before-base":
            return without.replace(BASE, `${ON_MAIN}\n${BASE}`);
          case "wrapped":
            return run.replace(ON_MAIN, () => `if [ -n "$FILES" ]; then\n${ON_MAIN}\nfi`);
          case "joined":
            return run.replace(ON_MAIN, () => `git rev-parse x &&\n${ON_MAIN}`);
          case "exit0":
            return run.replace(ON_MAIN, () => ON_MAIN.replace("exit 1", "exit 0"));
          case "no-exit":
            return run.replace(ON_MAIN, () => ON_MAIN.replace("exit 1", "echo x"));
          case "negated":
            return run.replace(ON_MAIN, () => ON_MAIN.replace("if git", "if ! git"));
          case "base":
            return run.replace(ON_MAIN, () => ON_MAIN.replace('"$head" origin', '"$base" origin'));
          case "ref":
            return run.replace(ON_MAIN, () => ON_MAIN.replace("origin/main;", "origin/dev;"));
          case "message":
            return run.replace(ON_MAIN, () => ON_MAIN.replace("head is on main", "skipped"));
          case "else":
            return run.replace(ON_MAIN, () => ON_MAIN.replace("exit 1; fi", "echo x; else exit 1; fi"));
        }
      });
      break;

    case "SV9": {
      const holders = { workflow: w, job: target(form.where), step: survivorsStep(target(form.where)) };
      const holder = holders[form.level];

      holder["env"] = { ...map(holder["env"]), [form.key]: form.value };
      break;
    }
  }
};

const RULES = ["SV1", "SV10", "SV11", "SV12", "SV13", "SV2", "SV3", "SV4", "SV5", "SV6", "SV7", "SV8", "SV9"];

// A shell or working directory set with an input breaks both SV5 and SV10; every other form breaks one rule.
const SHELL_PLACES = ["shell", "dir", "workflow-shell", "job-shell"];

// An `exit 0` is off the list, so it breaks SV6 as well; a second checkout or a step that writes GITHUB_ENV is a step
// off the known list, so it breaks SV13 as well.
const rulesOf = (form: Form) => {
  if (form.rule === "SV5" && SHELL_PLACES.includes(form.place)) {
    return ["SV10", "SV5"];
  }

  if ((form.rule === "SV8" && form.value === "extra") || (form.rule === "SV10" && form.place === "github-env")) {
    return [form.rule, "SV13"].toSorted();
  }

  return form.rule === "SV11" && form.shape === "exit0" ? ["SV11", "SV6"] : [form.rule];
};

// Coverage: each rule, each kind of SV6 setter and each kind of end of flags is drawn, or the file fails loudly. A
// fixed seed makes the draw the same each run.
const drawn = new Set<string>();

const setterKinds = new Set<string>();

const endKinds = new Set<string>();

const SKIP_RUNS = runsFor({ fast: 400, full: 400 });

const MOVE_RUNS = runsFor({ fast: 3000, full: 3000 });

const HIDDEN_RUNS = runsFor({ fast: 300, full: 300 });

const REDIRECT_RUNS = runsFor({ fast: 400, full: 400 });

const skipped = { cases: 0, reached: new Set<string>() };

const moved = { cases: 0, reached: new Set<string>() };

const hidden = { cases: 0, reached: new Set<string>() };

const redirected = { cases: 0, reached: new Set<string>() };

afterAll(() => {
  expect([...drawn].toSorted()).toEqual(RULES);
  expect([...setterKinds].toSorted()).toEqual(
    ["base", "head"].flatMap((name) => ["computed", "earlier", "plain"].map((kind) => `${name} ${kind}`)),
  );
  expect([...endKinds].toSorted()).toEqual(
    ["--answered", "--base"].flatMap((flag) => ["end", "quoted", "separator"].map((shape) => `${flag} ${shape}`)),
  );

  // Each property drew its full count, or the box's cap; only a full count is long enough to reach every class.
  expect(skipped.cases).toBe(capped(SKIP_RUNS));
  expect(moved.cases).toBe(capped(MOVE_RUNS));
  expect(hidden.cases).toBe(capped(HIDDEN_RUNS));
  expect(redirected.cases).toBe(capped(REDIRECT_RUNS));

  expect(skipped.cases === SKIP_RUNS ? unreached(Object.keys(SKIPS), skipped.reached) : []).toEqual([]);
  expect(
    moved.cases === MOVE_RUNS
      ? unreached(
          MOVES.flatMap((_, index) => [`${index} before`, `${index} after`]),
          moved.reached,
        )
      : [],
  ).toEqual([]);
  expect(hidden.cases === HIDDEN_RUNS ? unreached(Object.keys(HIDDEN), hidden.reached) : []).toEqual([]);
  expect(
    redirected.cases === REDIRECT_RUNS
      ? unreached(
          REDIRECTS.flatMap((op) => [`${op} --answered`, `${op} --base`]),
          redirected.reached,
        )
      : [],
  ).toEqual([]);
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
// merge-base line, drop the permissions, persist-credentials, env or --base check, read env keys only on the step,
// read no defaults, accept any shell that starts with bash, drop the working-directory or GITHUB_ENV check, drop the
// on-main line's check, its depth, its separator or its place between the merge-base line and the call, read the
// group by substring or drop the cancel-in-progress or job check, or leave every concurrency key unread for inputs):
// its form passes.
it("each broken form, in the job named survivors or a second one and in any key order, is named by its rules", () => {
  fc.assert(
    fc.property(forms, second, fc.boolean(), (form, name, reverse) => {
      drawn.add(form.rule);

      const w = goodWorkflow(name);
      plant(w, form, name);

      expect(
        lint(w, reverse)
          .map((error) => error.split(" ")[1])
          .toSorted(),
      ).toEqual(rulesOf(form));
    }),
    { seed: 119120, numRuns: runsFor({ fast: 2000, full: 2000 }) },
  );
});

// The command word spelled as the shell still runs it: quoted, split by an empty quote, or behind a backslash.
type Spelling = "plain" | "double" | "split" | "backslash";

const spell = (line: string, how: Spelling) => {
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
// computed name, or an arithmetic context (a parameter's offset, length or subscript, a numeric test), which assigns
// what a variable's value names. `setter` is the command the law spells as the shell still runs it.
const computed = (name: string, how: Spelling) =>
  [
    { setup: "", setter: 'printf -v "$a$b" %s x' },
    { setup: "", setter: 'eval "$a$b=x"' },
    { setup: "", setter: 'declare "$a$b=x"' },
    { setup: "", setter: 'typeset "$a$b=x"' },
    { setup: "", setter: 'local "$a$b=x"' },
    { setup: "", setter: 'readonly "$a$b=x"' },
    { setup: "", setter: 'export "$a$b=x"' },
    { setup: "", setter: 'read -r "$a$b"' },
    { setup: "", setter: 'mapfile -t "$a$b" < /dev/null' },
    { setup: "", setter: 'readarray "$a$b" < /dev/null' },
    { setup: "", setter: 'unset "$a$b"' },
    { setup: "", setter: 'let "$a$b=1"' },
    { setup: "", setter: 'getopts x "$a$b"' },
    { setup: "", setter: 'wait -n -p "$a$b"' },
    { setup: "git rev-parse x & ", setter: 'wait -n -p "$a$b"' },
    { setup: "", setter: "(( $a$b = 1 ))" },
    { setup: "", setter: "echo $[ $a$b = 1 ]" },
    { setup: "", setter: "echo $(( $a$b = 1 ))" },
    { setup: "", setter: "files[$a$b=1]=x" },
    { setup: "v=$a$b=1; ", setter: "[[ $v -eq 1 ]]" },
    { setup: "v=$a$b=1; x=abc; ", setter: `echo "\${x:v}"` },
    { setup: "v=$a$b=1; x=abc; ", setter: `echo "\${x:0:v}"` },
    { setup: "v=$a$b=1; x=abc; ", setter: `echo \${x: -1:v}` },
    { setup: "v=$a$b=1; x=(a); ", setter: `echo "\${x[v]}"` },
    { setup: "v=$a$b=1; x=(a); ", setter: `echo "\${x[@]:v}"` },
    { setup: "x=(a); ", setter: `echo "\${#x[$a$b=1]}"` },
    { setup: "x=(a); ", setter: '[ -v "x[$a$b=1]" ]' },
    { setup: "x=(a); ", setter: '[ -n x -o -v "x[$a$b=1]" ]' },
    { setup: 'echo "$a$b=x" > x.sh; ', setter: "source x.sh" },
    { setup: 'echo "$a$b=x" > x.sh; ', setter: ". ./x.sh" },
  ].map(({ setup, setter }) => `a=${name.slice(0, 2)} b=${name.slice(2)}; ${setup}${spell(setter, how)}`);

// A line before the merge-base line that sets `name` later on, and the line after it that sets it off.
const earlier = (name: string) => [
  { before: `declare -n r=${name}`, after: "r=x" },
  { before: `f() { ${name}=x; }`, after: "f" },
  { before: `function f { ${name}=x; }`, after: "f" },
  { before: `trap '${name}=x' DEBUG`, after: ":" },
  { before: `shopt -s expand_aliases; alias f='${name}=x'`, after: "f" },
];

const setters = fc.record({
  name: fc.constantFrom("base", "head"),
  kind: fc.constantFrom("plain", "computed", "earlier"),
  at: fc.nat(40),
  how: fc.constantFrom("plain", "double", "split", "backslash"),
  where,
});

// Plant: drop the check that no command after the merge-base line assigns base or head, let a run start a command off
// the list (wait, printf, eval, a `[` with any operand or a second one), or read a parameter expansion with an offset,
// length or subscript: a setter passes.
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

        const lines = kind === "plain" ? sets(name).map((line) => spell(line, how)) : computed(name, how);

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
        end: without.replace(' --out "$OUT"', () => ` ${end}${given} --out "$OUT"`),
        separator: without.replace(' --out "$OUT"', ` ${separator} echo${given} --out "$OUT"`),
        quoted: without.replace(
          '--out "$OUT"',
          quote === "escaped" ? `--out "x\\"${given} y"` : `--out ${quote}x${given} y${quote}`,
        ),
      }[shape];

      editRun(job, (run) => run.replace(CALL, () => call));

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
// not as the shell unquotes them, end the command at a redirection's `&`, refuse a read of base or head, refuse a
// redirection to an fd or /dev/null, refuse a `shell: bash` written out, refuse every env key, or read a quoted
// command word as written and not as the shell unquotes it: a safe form fails.
it("safe forms pass: the guard joined by &&, a noted or split call, an input held in env, a quoted flag or a redirection in the call (SV4, SV6), a read of base or head (SV6), shell: bash and a plain env name (SV10)", () => {
  const safe = fc.record({
    others: fc.array(operand, { maxLength: 3 }),
    at: fc.nat(3),
    wrap: fc.boolean(),
    spaced: fc.boolean(),
    note: fc.constantFrom("", "# survivors.ts --answered", "# node survivors.ts --head x", "# --base origin/main"),
    split: fc.boolean(),
    quoted: fc.constantFrom("", '"', "'"),
    redirect: fc.constantFrom("", " 2>&1", " &> log", " > log 2>&1", " <&0", " 2>/dev/null", " >&2", " 3>&-"),
    inside: fc.boolean(),
    spelled: fc.constantFrom("plain", "double", "single", "split"),
    shell: fc.constantFrom("none", "workflow", "job", "step"),
    env: fc.boolean(),
    reads: fc.boolean(),
    name: second,
    reverse: fc.boolean(),
  });

  fc.assert(
    fc.property(
      safe,
      ({
        others,
        at,
        wrap,
        spaced,
        note,
        split,
        quoted,
        redirect,
        inside,
        spelled,
        shell,
        env,
        reads,
        name,
        reverse,
      }) => {
        const w = goodWorkflow(name);

        if (shell === "workflow") {
          w["defaults"] = { run: { shell: "bash" } };
        }

        if (env) {
          w["env"] = { NOTE: "x", LANG_NOTE: "y" };
        }

        const parts: string[] = [...others];
        parts.splice(Math.min(at, parts.length), 0, GUARD);
        const joined = parts.join(spaced ? " && " : "&&");

        for (const job of Object.values(map(w["jobs"])).map(map)) {
          job["if"] = wrap ? expr(joined) : joined;

          if (shell === "job") {
            job["defaults"] = { run: { shell: "bash" } };
          } else if (shell === "step") {
            survivorsStep(job)["shell"] = "bash";
          }

          editRun(job, (run) => {
            const flagged = CALL.replace("--answered", `${quoted}--answered${quoted}`)
              .replace("--base", `${quoted}--base${quoted}`)
              .replace(inside ? '"$base"' : '"$head"', (value) =>
                inside ? `${redirect} ${value}` : `${value}${redirect}`,
              );

            const call = split ? flagged.replace(` ${quoted}--answered`, ` \\\n  ${quoted}--answered`) : flagged;
            const read = reads ? `${BASE}\necho "$base" "\${head}" $base` : BASE;

            const git = { plain: "git", double: '"git"', single: "'git'", split: 'g""it' }[spelled];

            return run
              .replace(CALL, `${note === "" ? "" : `${note}\n`}${call}`)
              .replace(BASE, read)
              .replace("if ! git rev-parse", `if ! ${git} rev-parse`);
          });
        }

        expect(lint(w, reverse)).toEqual([]);
      },
    ),
    { seed: 119120, numRuns: runsFor({ fast: 100, full: 100 }) },
  );
});

// How the merge-base line can be written on its own line and still not run, or not run in the run's own shell: in a
// branch, after an operator that joins it to the line before, before an operator that sends it to the background or
// into a pipeline (after an earlier line set base, which then keeps its old value), inside a quote, a here-document
// or a substitution, or in a subshell, a group, a loop, a case or a function.
const EARLIER = 'base=$(git rev-parse "$head")';

const SKIPS: Record<string, { before: string; after: string; tail?: string }> = {
  background: { before: EARLIER, after: "", tail: " &" },
  "background-echo": { before: EARLIER, after: "", tail: " & echo x" },
  "pipe-after": { before: EARLIER, after: "", tail: " | echo x" },
  "pipe-both": { before: EARLIER, after: "", tail: " |& echo x" },
  "pipe-joined": { before: EARLIER, after: "echo x", tail: " |" },
  branch: { before: 'if [ -z "$head" ]; then', after: "fi" },
  else: { before: 'if [ -n "$head" ]; then\necho x\nelse', after: "fi" },
  elif: { before: 'if [ -n "$head" ]; then\necho x\nelif [ -n "$head" ]; then', after: "fi" },
  and: { before: "git rev-parse x &&", after: "" },
  or: { before: "git rev-parse x ||", after: "" },
  pipe: { before: "git rev-parse x |", after: "" },
  double: { before: 'echo "', after: '"' },
  single: { before: "echo '", after: "'" },
  heredoc: { before: "echo <<EOF", after: "EOF" },
  "heredoc-listed": { before: "echo <<echo", after: "echo" },
  substitution: { before: "x=$(", after: ")" },
  subshell: { before: "(", after: ")" },
  group: { before: "{", after: "}" },
  while: { before: "while false; do", after: "done" },
  for: { before: "for x in; do", after: "done" },
  case: { before: "case x in y)", after: ";; esac" },
  function: { before: "f() {", after: "}" },
};

// Plant: drop the depth count of if and fi, read the separator before or after the merge-base line as a new line always,
// let a quote or a substitution run past a line's end, or read a here-document's body as commands: the skipped
// merge-base line passes.
it("SV6: the merge-base line runs at the top level of the run, unconditionally and in the run's own shell, before the first call", () => {
  fc.assert(
    fc.property(fc.constantFrom(...Object.keys(SKIPS)), where, second, fc.boolean(), (skip, place, other, reverse) => {
      skipped.cases++;
      skipped.reached.add(skip);

      const w = goodWorkflow(other);
      const job = map(map(w["jobs"])[place === "first" ? "survivors" : other]);
      const { before, after, tail = "" } = SKIPS[skip]!;

      editRun(job, (run) =>
        run.replace(BASE, () => [before, `${BASE}${tail}`, after].filter((line) => line !== "").join("\n")),
      );

      expect(lint(w, reverse)).toEqual([expect.stringContaining("survivors.yaml: SV6 ")]);
    }),
    { seed: 119120, numRuns: SKIP_RUNS },
  );
});

// A line that changes which node, git or survivors.ts the call runs, or the folder it runs in: a search path, a
// working folder, a tool table, a git that writes the tree or reads another folder, a write into the tooling, or a
// node that is not the call.
const MOVES = [
  "PATH=/tmp:$PATH",
  "PATH=./bin",
  "IFS=-",
  "CDPATH=/tmp",
  "export PATH=/tmp",
  "GIT_DIR=/tmp git rev-parse x",
  "cd /tmp",
  "cd .agents",
  "pushd /tmp",
  "popd",
  "hash -p /tmp/node node",
  "enable -n echo",
  "command -p git rev-parse x",
  "builtin cd /tmp",
  'git checkout "$head" -- .agents',
  "git -C /tmp rev-parse x",
  "git -c core.fsmonitor=x rev-parse x",
  "echo x > .agents/skills/mutation/scripts/answer.ts",
  'echo x > "$OUT"',
  "echo x >> ../x",
  "node -e 'process.exit(0)'",
  "node ./x.js",
  "git fetch --upload-pack=x origin main",
  "git fetch origin main:refs/remotes/origin/main",
  'git fetch --no-tags origin "$HEAD_INPUT"',
  'git fetch --no-tags origin -- "$HEAD_INPUT"',
  'git fetch --no-tags origin -- "$HEAD_INPUT:refs/remotes/origin/main"',
  "head=origin/main",
  "head=$(git rev-parse origin/main)",
  'head="$HEAD_INPUT"',
  'head=$(git rev-parse --verify "origin/main^{commit}")',
  'head=$(git rev-parse --verify "$HEAD_INPUT^{commit}")',
  'x=$(git checkout "$head" -- .agents)',
  "x=`node -e 1`",
  "node --require ./x.js x.ts",
  "[ -v x ]",
];

// Plant: let a run assign an uppercase name, start any command, start git with any subcommand or fetch with any
// arguments, start node on any file, set head by any form, or write a redirection to any path: the line passes.
it("SV6: before the call the run keeps the runner's search path, working folder and tooling: it uses only plain assignments, if, [ -n or -z, echo, git rev-parse, fetch or merge-base, and node on survivors.ts", () => {
  fc.assert(
    fc.property(
      fc.nat(MOVES.length - 1),
      fc.constantFrom("before", "after"),
      where,
      second,
      fc.boolean(),
      (index, at, place, other, reverse) => {
        moved.cases++;
        moved.reached.add(`${index} ${at}`);

        const w = goodWorkflow(other);
        const job = map(map(w["jobs"])[place === "first" ? "survivors" : other]);
        const line = MOVES[index]!;

        editRun(job, (run) => run.replace(BASE, at === "before" ? `${line}\n${BASE}` : `${BASE}\n${line}`));

        expect(lint(w, reverse)).toEqual([expect.stringContaining("survivors.yaml: SV6 ")]);
      },
    ),
    { seed: 119120, numRuns: MOVE_RUNS },
  );
});

// An array or a name the call expands that can hold a flag: an array assigned more than --files "$FILES", an array
// assigned a plain value, a second array, or an env name, which a dispatch input fills.
const HIDDEN = {
  base: (run: string) => run.replace("files=()", "files=(--base origin/main)"),
  head: (run: string) => run.replace("files=()", "files=(--head origin/main)"),
  answered: (run: string) => run.replace("files=()", "files=(--answered)"),
  more: (run: string) => run.replace('files=(--files "$FILES")', 'files=(--files "$FILES" --base origin/main)'),
  quoted: (run: string) => run.replace("files=()", 'files=("--base" origin/main)'),
  scalar: (run: string) => run.replace("files=()", "files=--base=origin/main"),
  late: (run: string) => run.replace(CALL, `files=(--base origin/main)\n${CALL}`),
  other: (run: string) => run.replace(CALL, `more=(--base origin/main)\n${CALL} "\${more[@]}"`),
  env: (run: string) => run.replace(CALL, CALL.replace(`\${files[@]}`, `\${FILES[@]}`)),
  "read-plain": (run: string) => run.replace(CALL, () => `more=(--base origin/main)\n${CALL} $more`),
  "read-quoted": (run: string) => run.replace(CALL, () => `more=(--base origin/main)\n${CALL} "$more"`),
  "read-braced": (run: string) => run.replace(CALL, () => `more=(--base origin/main)\n${CALL} \${more}`),
  "read-braced-quoted": (run: string) => run.replace(CALL, () => `more=(--base origin/main)\n${CALL} "\${more}"`),
  "read-unquoted": (run: string) => run.replace(CALL, () => `more=(--base origin/main)\n${CALL} \${more[@]}`),
  "files-unquoted": (run: string) => run.replace(CALL, () => CALL.replace(`"\${files[@]}"`, `\${files[@]}`)),
  "files-plain": (run: string) => run.replace(CALL, () => `${CALL} "$files"`),
  unassigned: (run: string) =>
    run.replace(CALL, `${CALL} "\${extra[@]}"`).replace("files=()", "files=()\nextra=(--base x)"),
};

// Plant: read no array the call expands, or accept any array value, or let an array be assigned a plain value, or
// accept an uppercase array name, or read only the "${name[@]}" form of an array: the hidden flag passes.
it(`SV6: an array the call expands is assigned only () or (--files "$FILES"), and is read only as "\${name[@]}", so it hides no --base, --head or --answered`, () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...(Object.keys(HIDDEN) as Array<keyof typeof HIDDEN>)),
      where,
      second,
      fc.boolean(),
      (shape, place, other, reverse) => {
        hidden.cases++;
        hidden.reached.add(shape);

        const w = goodWorkflow(other);
        const job = map(map(w["jobs"])[place === "first" ? "survivors" : other]);

        editRun(job, HIDDEN[shape]);

        expect(lint(w, reverse)).toEqual([expect.stringContaining("survivors.yaml: SV6 ")]);
      },
    ),
    { seed: 119120, numRuns: HIDDEN_RUNS },
  );
});

// A redirection operator, whose next word is the file it opens and never an argument of the call.
const REDIRECTS = [">", ">>", "<", "2>", "1>", "2>>", "&>", "&>>", ">|", "<<<", "<>", ">&", "0<"];

// Plant: read a redirection's operator as a word of its own, or keep its target as a word of the call, or keep an
// fd number before it as a word: the flag behind it is counted.
it("SV4, SV6: a redirection and the file it opens are not words of the call, so --answered or --base as its target is not a flag", () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...REDIRECTS),
      fc.constantFrom("--answered", "--base"),
      fc.boolean(),
      where,
      second,
      fc.boolean(),
      (op, flag, attached, place, other, reverse) => {
        redirected.cases++;
        redirected.reached.add(`${op} ${flag}`);

        const w = goodWorkflow(other);
        const job = map(map(w["jobs"])[place === "first" ? "survivors" : other]);
        const given = flag === "--answered" ? " --answered" : ' --base "$base"';
        const without = CALL.replace(given, "");

        editRun(job, (run) =>
          run.replace(
            CALL,
            without.replace(' --out "$OUT"', ` ${op}${attached ? "" : " "}${given.trim()} --out "$OUT"`),
          ),
        );

        expect(lint(w, reverse)).toEqual([
          expect.stringContaining(`survivors.yaml: ${flag === "--answered" ? "SV4" : "SV6"} `),
        ]);
      },
    ),
    { seed: 119120, numRuns: REDIRECT_RUNS },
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
