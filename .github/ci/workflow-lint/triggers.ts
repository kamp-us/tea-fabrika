import { Predicate } from "effect";
// Today's CI, serving both versions. check.yaml's triggers: the events that start a run, the paths a pull request
// ignores, and what cancels a run.
import { compact, map, type Rule } from "./shared.ts";

/**
 * The paths a pull request ignores: signed plans alone start no run (ticket 988). GitHub compares the whole pull
 * request with its base, so one more path starts it again.
 */
const IGNORED = [".kalfa/quests/*.md"];

// Marking a draft ready runs the check on the head a person now asks to land.
const TYPES = ["opened", "synchronize", "reopened", "ready_for_review"];

// Only a new head cancels the run before it.
const CANCEL = "github.event_name=='pull_request'&&github.event.action=='synchronize'";

export const triggers: Rule = ({ workflow, on }, require) => {
  const push = map(on["push"]),
    pr = map(on["pull_request"]),
    queue = map(on["merge_group"]);

  require("pull_request" in on &&
    "push" in on &&
    JSON.stringify(push["branches"]) === '["main"]', "run every PR and main push");

  for (const trigger of [on, push, pr, queue]) {
    require(!["paths", "branches-ignore", "tags", "tags-ignore"].some((key) => key in trigger) &&
      (trigger === pr || !("paths-ignore" in trigger)), "no workflow path or branch exclusions");
  }

  require(JSON.stringify(pr["paths-ignore"]) ===
    JSON.stringify(IGNORED), "pull requests ignore exactly the signed plans");
  require(!("branches" in pr), "all PR bases remain enabled");
  // A merge queue takes a required check only from a `merge_group` run, so without this trigger
  // `ci-required` never reports there and nothing can merge.
  require(JSON.stringify(queue["types"]) === '["checks_requested"]', "the merge queue's group runs the checks");
  const types = pr["types"];
  require(Array.isArray(types) &&
    types.length === TYPES.length &&
    TYPES.every(
      (type) => Predicate.isString(type) && types.includes(type),
    ), "pull requests run on open, push, reopen and ready for review");
  require(compact(map(workflow["concurrency"])["cancel-in-progress"]) === CANCEL, "only a new head cancels a run");
};
