import { Record as Rec } from "effect";
// Today's CI, serving both versions. check.yaml's M1: changes' classify step is the step but the stop
// steps that gets the token.
import { map, type Rule, steps, TOKEN } from "./shared.ts";

export const token: Rule = ({ jobs }, require) => {
  const changeSteps = steps(map(jobs["changes"]));

  // M1. A push that a merge queue run already tested skips next (changes.mjs's
  // `tested`). The classify step asks GitHub with the job's own token, the workflow's (F3 holds
  // that map to actions and contents, and changes' stop step needs it whole). It is the step in the
  // workflow but the stop steps that gets the token: ticket 2496 took out the test legs' time tables,
  // which had it too.
  const classify = changeSteps.find((s) => s["id"] === "diff");

  require(map(classify?.["env"])["GITHUB_TOKEN"] === TOKEN, "M1: changes' classify step gets the token");
  require(Rec.toEntries(jobs).every(([, job]) =>
    steps(map(job)).every((s) => s === classify || !/github\.token|secrets\.GITHUB_TOKEN/.test(JSON.stringify(s))),
  ), "M1: only changes' classify step gets the token");
};
