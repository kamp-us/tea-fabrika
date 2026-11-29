// Today's CI, serving both versions. check.yaml's ci-required job, the one required check, and the token every job
// holds: read-only, and out of every checkout's .git/config.
import { Predicate, Record as Rec } from "effect";
import { allSteps, cancels, compact, map, type Rule, steps } from "./shared.ts";

export const ciRequired: Rule = ({ workflow, jobs }, require) => {
  // The one required check: it waits on every other job, never skips, and judges them all.
  const summary = map(jobs["ci-required"]),
    others = Rec.keys(jobs).filter((name) => name !== "ci-required");

  const needed = Array.isArray(summary["needs"]) ? summary["needs"] : [];
  require(needed.length === others.length &&
    others.every((name) => needed.includes(name)), "ci-required needs every other job");
  require(compact(summary["if"]) === "always()" &&
    summary["continue-on-error"] === undefined, "ci-required runs after any result and its failure blocks");
  const judged = steps(summary).filter((s) => "run" in s);
  require(judged.length === 1 &&
    judged[0]?.["run"] === "node .github/ci/required.mjs" &&
    compact(map(judged[0]?.["env"])["NEEDS"]) === "toJSON(needs)" &&
    !("if" in (judged[0] ?? {})) &&
    judged[0]?.["continue-on-error"] === undefined, "ci-required judges toJSON(needs) with required.mjs");

  // No job cancels, pushes or asks GitHub for anything, so the token reads contents alone and no job sets its own.
  require(JSON.stringify(workflow["permissions"]) ===
    JSON.stringify({ contents: "read" }), "the workflow's token reads contents alone");

  for (const [name, job] of Rec.toEntries(jobs)) {
    require(!("permissions" in map(job)), `${name} keeps the workflow's token`);
    // No step cancels the run (`gh run cancel`, or the REST call): GitHub then ends the red job `cancelled`, not
    // `failure`, so a real test failure reads as an outside cancel (run 46238042172). ci-required names the red job.
    require(!allSteps(map(job)).some(cancels), `${name} has no step that cancels the run, so a failure shows as one`);

    // A checkout keeps the token in .git/config unless told not to, where any test or install script could read it.
    for (const step of allSteps(map(job)).filter(
      (s) => Predicate.isString(s["uses"]) && s["uses"].startsWith("actions/checkout@"),
    )) {
      require(map(step["with"])["persist-credentials"] === false, `${name}'s checkout sets persist-credentials: false`);
    }
  }
};
