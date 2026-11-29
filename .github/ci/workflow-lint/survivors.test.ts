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

// Coverage: each rule is drawn, or the file fails loudly. A fixed seed makes the draw the same each run.
const drawn = new Set<string>();

afterAll(() => {
  expect([...drawn].toSorted()).toEqual(RULES);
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

const operand = fc.constantFrom("github.event_name == 'workflow_dispatch'", "!cancelled()", "true", "always()");

// Plant: refuse every `if` that is not the bare guard, or call a note line a second call: a safe form fails.
it("safe forms pass: the guard joined by &&, a noted or split call, an input held in env", () => {
  const safe = fc.record({
    others: fc.array(operand, { maxLength: 3 }),
    at: fc.nat(3),
    wrap: fc.boolean(),
    spaced: fc.boolean(),
    note: fc.constantFrom("", "# survivors.ts --answered", "# node survivors.ts --head x", "# --base origin/main"),
    split: fc.boolean(),
    name: second,
    reverse: fc.boolean(),
  });

  fc.assert(
    fc.property(safe, ({ others, at, wrap, spaced, note, split, name, reverse }) => {
      const w = goodWorkflow(name);
      const parts: string[] = [...others];
      parts.splice(Math.min(at, parts.length), 0, GUARD);
      const joined = parts.join(spaced ? " && " : "&&");

      for (const job of Object.values(map(w["jobs"])).map(map)) {
        job["if"] = wrap ? expr(joined) : joined;
        editRun(job, (run) => {
          const call = split ? CALL.replace(" --answered", " \\\n  --answered") : CALL;

          return run.replace(CALL, `${note === "" ? "" : `${note}\n`}${call}`);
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
