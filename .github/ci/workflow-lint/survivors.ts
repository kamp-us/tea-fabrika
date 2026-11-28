// Today's CI, serving both versions. survivors.yaml runs the guard check for a branch on the arm64
// runner, because cloud sessions have no Docker box that mutbox accepts. It must start by hand only,
// run main's copy of the tooling, use the arm64 runner, run the check with `--answered`, and never
// put a dispatch input into a shell line (inputs go through `env`).
import { Predicate, Result } from "effect";
import { parse } from "yaml";
import { allSteps, isMap, map } from "./shared.ts";

export const lintSurvivors = (text: string): ReadonlyArray<string> => {
  const read = Result.try(() => map(parse(text)));

  if (Result.isFailure(read)) {
    return ["survivors.yaml: SV0 cannot be read"];
  }

  const workflow = read.success;
  const on = map(workflow["on"]);
  const job = map(map(workflow["jobs"])["survivors"]);
  const steps = allSteps(job);
  const runs = steps.map((step) => (Predicate.isString(step["run"]) ? step["run"] : ""));
  const errors: string[] = [];

  if (!isMap(on) || JSON.stringify(Object.keys(on)) !== JSON.stringify(["workflow_dispatch"])) {
    errors.push("survivors.yaml: SV1 starts by hand and on nothing else");
  }

  if (!String(job["if"] ?? "").includes("github.ref == 'refs/heads/main'")) {
    errors.push("survivors.yaml: SV2 the job runs only on main, so it is main's tooling that runs");
  }

  if (job["runs-on"] !== "ubuntu-24.04-arm") {
    errors.push("survivors.yaml: SV3 the box measured only linux/arm64, so the job runs on the arm64 runner");
  }

  if (!runs.some((run) => run.includes("survivors.ts") && run.includes("--answered"))) {
    errors.push("survivors.yaml: SV4 the job runs survivors.ts with --answered");
  }

  if (runs.some((run) => run.includes("${{"))) {
    errors.push("survivors.yaml: SV5 an input reaches a shell line only through env");
  }

  return errors;
};
