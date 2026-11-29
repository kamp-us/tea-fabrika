// The flow that lands a docs-only decision pull request (AGENTS.md: added to the merge queue on
// green CI with a clean leak grep, no plan, tests, review or field rows). Today's lead tooling
// (the lead drives work by writing a flow that one program runs, and no agent holds a loop). The lead writes a three-line flow file per decision and runs it:
//
//   // BOXES/flows/adr-0065.ts, importing landDecision from this module by its path
//   export default landDecision({ ticket: "660", dir: "<worktree>", branch: "fabrikalfa/adr-0065",
//     paths: [".kalfa/decisions/0065-x.md"], subject: "T660 lead: the count-not-clock rule, ...", title: "...", body: "..." });
//
// and runs that file with the flow runner and `--lead` (its usage is in the runner's header).
//
// Without `--lead` it formats and lints, then parks on the lead commit with `ask`.

import { String as Str, pipe } from "effect";
import * as Flow from "../Flow.ts";
import * as Step from "../Step.ts";

export type Decision = {
  readonly ticket: string;
  /** The worktree that holds the decision's branch. */
  readonly dir: string;
  readonly branch: string;
  /** The files the lead commit stages, by name. */
  readonly paths: readonly [string, ...ReadonlyArray<string>];
  /** The lead commit's subject, `T<ticket> lead: ...`. */
  readonly subject: string;
  readonly title: string;
  readonly body: string;
};

export const landDecision = (d: Decision): Flow.Flow =>
  Flow.make(`land-${pipe(d.branch, Str.replace(/^fabrikalfa\//, ""))}`, [
    Step.act("format", { dir: d.dir }),
    Step.check("lint", { dir: d.dir }),
    Step.act("lead-commit", { dir: d.dir, ticket: d.ticket, subject: d.subject, paths: d.paths }, { lead: true }),
    Step.check("leak-grep", { dir: d.dir }),
    Step.act("bot-push", { dir: d.dir, branch: d.branch }),
    Step.act("open-pr", { dir: d.dir, branch: d.branch, title: d.title, body: d.body }),
    Step.listen("ci", { dir: d.dir, branch: d.branch }),
    Step.act("queue", { dir: d.dir, branch: d.branch }, { lead: true }),
  ]);
