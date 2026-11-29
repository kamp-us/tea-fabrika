import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { parse } from "yaml";
import { lintWorkflow } from "../workflow-lint.ts";
import { literals } from "./config.ts";

const text = readFileSync(new URL("../../workflows/check.yaml", import.meta.url), "utf8");

type Edit = (workflow: any) => void;

const stepOf = (workflow: any, job: string, name: string) => {
  const found = workflow.jobs[job].steps.filter(
    (step: Record<string, unknown>) => step["name"] === name || step["id"] === name,
  );

  expect(found, `${job} needs exactly one step named "${name}"`).toHaveLength(1);

  return found[0];
};

const refused = (apply: Edit, guard: string) => {
  expect(lintWorkflow(text), "the real workflow is accepted before the fault").toEqual([]);

  const workflow = parse(text);

  apply(workflow);

  return lintWorkflow(JSON.stringify(workflow)).filter((error) => error.startsWith(`check.yaml: ${guard}:`));
};

// R4. Each fault writes a number out where the real workflow reads CI_CONFIG, and the law must refuse it, naming the place.
// Plants, each run once on config.ts and restored: `literal` always false (red: every case below), `0 and 1` not
// exempt (red: the switch case), the numbers of a string left out (red: the string cases), steps not read (red: the step cases).
const R4_FAULTS: Record<string, [Edit, string]> = {
  select_job: [(w) => (w.jobs.select["timeout-minutes"] = 10), "select.timeout-minutes"],
  select_step_timeout: [
    (w) => (stepOf(w, "select", "set")["timeout-minutes"] = 5),
    "select.steps[set].timeout-minutes",
  ],
  select_env: [(w) => (stepOf(w, "select", "set").env.MOST_TOOLING = 6), "select.steps[set].env.MOST_TOOLING"],
  select_env_text: [
    (w) => (stepOf(w, "select", "set").env.LIMIT_TOOLING = "30"),
    "select.steps[set].env.LIMIT_TOOLING",
  ],
  select_new_env: [(w) => (stepOf(w, "select", "set").env.EXTRA = 7), "select.steps[set].env.EXTRA"],
  related_parallel: [(w) => (w.jobs.related.strategy["max-parallel"] = 11), "related.strategy.max-parallel"],
  related_job: [(w) => (w.jobs.related["timeout-minutes"] = 33), "related.timeout-minutes"],
  related_step: [
    (w) => (stepOf(w, "related", "tooling")["timeout-minutes"] = 30),
    "related.steps[tooling].timeout-minutes",
  ],
  related_env: [(w) => (stepOf(w, "related", "integration").env.WIDTH = 4), "related.steps[integration].env.WIDTH"],
};

it.each(Object.entries(R4_FAULTS))("scenario: R4 refuses a number written out, %s", (_name, [apply, place]) => {
  const errors = refused(apply, "R4");

  expect(errors).toHaveLength(1);
  expect(errors[0]).toContain(place);
});

it("scenario: R4 allows 0 and 1, where they are a switch, and an expression, anywhere", () => {
  const edits: Edit[] = [
    (w) => (stepOf(w, "select", "set").env.SWITCH = 1),
    (w) => (stepOf(w, "select", "set").env.SWITCH = 0),
    (w) => (stepOf(w, "related", "time table")["timeout-minutes"] = 1),
    (w) => (stepOf(w, "select", "set").env.OTHER = `\${{ github.run_attempt }}`),
  ];

  for (const apply of edits) {
    expect(refused(apply, "R4")).toEqual([]);
  }
});

it.prop(
  "R4 refuses any number past 1 in an env value, a timeout or a leg limit of the select and related jobs, and no other value",
  {
    number: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 500 })),
    place: Schema.Literals(["select job", "select env", "related job", "related step", "related parallel"]),
  },
  ({ number, place }) => {
    const apply: Edit = (w) => {
      if (place === "select job") {
        w.jobs.select["timeout-minutes"] = number;
      } else if (place === "select env") {
        stepOf(w, "select", "set").env.MAX_PARALLEL = String(number);
      } else if (place === "related job") {
        w.jobs.related["timeout-minutes"] = number;
      } else if (place === "related step") {
        stepOf(w, "related", "integration")["timeout-minutes"] = number;
      } else {
        w.jobs.related.strategy["max-parallel"] = number;
      }
    };

    expect(refused(apply, "R4")).toHaveLength(1);
  },
  { arbitrary: { seed: 119120, runs: 100, size: 100 } },
);

// R3. The variable's one check step: first, reading `vars.CI_CONFIG`, failing with its name, and listing exactly the keys read.
const R3_FAULTS: Record<string, Edit> = {
  check_missing: (w) => w.jobs.select.steps.shift(),
  check_not_first: (w) => w.jobs.select.steps.splice(1, 0, w.jobs.select.steps.shift()),
  check_other_variable: (w) => (w.jobs.select.steps[0].env = { CI_CONFIG: `\${{ vars.OTHER }}` }),
  check_no_exit: (w) => (w.jobs.select.steps[0].run = w.jobs.select.steps[0].run.replace("process.exit(1)", "")),
  check_no_name: (w) =>
    (w.jobs.select.steps[0].run = w.jobs.select.steps[0].run.replace(
      "repository variable is missing or lacks",
      "is wrong",
    )),
  key_unlisted: (w) => (stepOf(w, "select", "set").env.MOST_TOOLING = `\${{ fromJSON(vars.CI_CONFIG).most_extra }}`),
  key_listed_unread: (w) =>
    (w.jobs.select.steps[0].run = w.jobs.select.steps[0].run.replace(
      "max_parallel: 11,",
      "max_parallel: 11,\n  idle: 3,",
    )),
  key_dropped_from_list: (w) =>
    (w.jobs.select.steps[0].run = w.jobs.select.steps[0].run.replace("limit_tooling: 30,\n", "")),
};

it.each(Object.entries(R3_FAULTS))("scenario: R3 refuses the check step fault %s", (_name, apply) => {
  expect(refused(apply, "R3").length).toBeGreaterThan(0);
});

// R1, the shape of each read: every slot reads its own key, so a swap of two keys is red where the old law's swap of two numbers was.
const R1_SLOTS: Record<string, Edit> = {
  select_job_key: (w) =>
    (w.jobs.select["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).select_set_timeout_minutes }}`),
  select_job_unguarded: (w) =>
    (w.jobs.select["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).select_timeout_minutes }}`),
  step_key: (w) =>
    (stepOf(w, "select", "set")["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).select_timeout_minutes }}`),
  env_most_integration: (w) =>
    (stepOf(w, "select", "set").env.MOST_INTEGRATION = `\${{ fromJSON(vars.CI_CONFIG).most_tooling }}`),
  env_most_tooling: (w) =>
    (stepOf(w, "select", "set").env.MOST_TOOLING = `\${{ fromJSON(vars.CI_CONFIG).most_integration }}`),
  env_limit_integration: (w) =>
    (stepOf(w, "select", "set").env.LIMIT_INTEGRATION = `\${{ fromJSON(vars.CI_CONFIG).limit_tooling }}`),
  env_limit_tooling: (w) =>
    (stepOf(w, "select", "set").env.LIMIT_TOOLING = `\${{ fromJSON(vars.CI_CONFIG).limit_integration }}`),
  env_parallel_missing: (w) => delete stepOf(w, "select", "set").env.MAX_PARALLEL,
  env_parallel_key: (w) =>
    (stepOf(w, "select", "set").env.MAX_PARALLEL = `\${{ fromJSON(vars.CI_CONFIG).most_tooling }}`),
  related_parallel_key: (w) =>
    (w.jobs.related.strategy["max-parallel"] = `\${{ fromJSON(vars.CI_CONFIG).most_tooling }}`),
  related_integration_step: (w) =>
    (stepOf(w, "related", "integration")["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).limit_tooling }}`),
  related_tooling_step: (w) =>
    (stepOf(w, "related", "tooling")["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).limit_integration }}`),
  related_fault_step: (w) =>
    (stepOf(w, "related", "consumer fault")["timeout-minutes"] = `\${{ fromJSON(vars.CI_CONFIG).limit_integration }}`),
  related_job_swapped: (w) =>
    (w.jobs.related["timeout-minutes"] =
      `\${{ fromJSON(needs.select.outputs.projects)[matrix.shard] == 'tooling' && fromJSON(vars.CI_CONFIG).related_integration_timeout_minutes || fromJSON(vars.CI_CONFIG).related_tooling_timeout_minutes }}`),
};

it.each(Object.entries(R1_SLOTS))(
  "scenario: R1 or the job-limit law refuses a slot that reads another key, %s",
  (_name, apply) => {
    expect(lintWorkflow(text)).toEqual([]);

    const workflow = parse(text);

    apply(workflow);

    expect(lintWorkflow(JSON.stringify(workflow)).length).toBeGreaterThan(0);
  },
);

// What `literals` reads: the jobs it is given, their env values, `max-parallel` and `timeout-minutes`, steps included, and nothing else.
it("scenario: literals reads only the named jobs, and reports the place of each number", () => {
  const workflow = {
    jobs: {
      held: {
        "timeout-minutes": 20,
        env: { A: 2, B: "x", C: 1, D: 0 },
        strategy: { "max-parallel": 3 },
        steps: [
          { name: "go", env: { E: "4" }, "timeout-minutes": 5 },
          { id: "stop", "timeout-minutes": 1 },
        ],
      },
      other: { "timeout-minutes": 20, env: { A: 2 } },
    },
  };

  expect(literals(workflow, ["held"]).toSorted()).toEqual(
    [
      "held.timeout-minutes",
      "held.env.A",
      "held.strategy.max-parallel",
      "held.steps[go].env.E",
      "held.steps[go].timeout-minutes",
    ].toSorted(),
  );
  expect(literals(workflow, ["other"]).toSorted()).toEqual(["other.env.A", "other.timeout-minutes"]);
  expect(literals(workflow, [])).toEqual([]);
});
