// PROTOTYPE, throwaway, never merged. The grader. A line is right when the checker finds no error and its flow data is
// the same flow as a reference's (shape.ts: same up to step names, statement order, route order and a plain
// `-> stopped`). A `cannot` or an `ask` is right when the task expects it. Fixes tryout 3's grader (D127): its step and
// gate names no longer leak into the comparison.
import { check, type Checked, type Options, render, visible } from "./check.ts";
import type { Loaded } from "../published.ts";
import { type Expect, type Task, TASKS, T17 } from "./refs.ts";
import { shape } from "./shape.ts";
import { synthesize } from "./script.ts";
import { world } from "./world.ts";

/** What a condition changes in the checker: the severity of an answer no route takes. `keySign` is how a family key is spelled. */
export interface Armed { readonly unrouted: "warning" | "error"; readonly keySign: "bare" | "dollar" }

export const options = (arm: Armed, script = false): Options => ({ strategy: "S5", unrouted: arm.unrouted, keySign: arm.keySign, argsLine: "required", script });

/** The world a line is checked in. `land` is the reference T5a made into a program, for the tryout's T5b. */
export const worldFor = (arm: Armed): ReadonlyMap<string, Loaded> => {
  const w = new Map(world);
  const t5a = TASKS.find((t) => t.id === "T5a")!.refs[0]!;
  w.set("land", synthesize("land", t5a, world, { by: "ref", version: "0" }, "S5", options({ ...arm, keySign: "bare" }, true)).loaded);
  return w;
};

/** Warnings a model is not shown in round 2. `route-refine` fires on every `ci` route (the 40 character pattern), is never an error, and is not what the pilot measures. */
const QUIET: ReadonlySet<string> = new Set(["flow/route-refine"]);

export type Verdict = "missing" | "right" | "wrong-line" | "silent-wrong" | "false-cannot" | "false-ask" | "right-cannot" | "right-ask" | "wrong-cannot" | "wrong-ask";
export interface Graded {
  readonly id: string;
  readonly verdict: Verdict;
  /** Codes of the errors the checker found (with the condition's severity). */
  readonly errors: ReadonlyArray<string>;
  /** Answers on a card that no route takes (`flow/unrouted-answer`), whatever their severity. */
  readonly unrouted: number;
  /** Capped routes with no `limit` route (`flow/unrouted-limit`): a warning in both conditions. */
  readonly unroutedLimit: number;
  /** What the checker would show the model: errors by tier, else everything. */
  readonly shown: ReadonlyArray<string>;
  readonly shape?: string;
  readonly checked?: Checked;
}

/** `cannot: why`, `ask: question`, or a line. */
export const kindOf = (answer: string): Expect => (/^cannot\b/i.test(answer.trim()) ? "cannot" : /^ask\b/i.test(answer.trim()) ? "ask" : "line");

export const grade = (task: Task, answer: string, arm: Armed): Graded => {
  const text = answer.trim();
  const kind = kindOf(text);
  if (kind !== "line") {
    const v: Verdict = kind === task.expect ? (kind === "cannot" ? "right-cannot" : "right-ask") : task.expect === "line" ? (kind === "ask" ? "false-ask" : "false-cannot") : kind === "cannot" ? "wrong-cannot" : "wrong-ask";
    return { id: task.id, verdict: v, errors: [], unrouted: 0, unroutedLimit: 0, shown: [] };
  }
  const script = task.script === true;
  const checked = check(text, worldFor(arm), options(arm, script));
  const errors = checked.diagnostics.filter((d) => d.severity === "error").map((d) => d.code);
  const unrouted = checked.diagnostics.filter((d) => d.code === "flow/unrouted-answer").length;
  const unroutedLimit = checked.diagnostics.filter((d) => d.code === "flow/unrouted-limit").length;
  const shown = visible(checked.diagnostics).filter((d) => !QUIET.has(d.code)).map((d) => render(text, d));
  if (errors.length) return { id: task.id, verdict: "wrong-line", errors, unrouted, unroutedLimit, shown, checked };
  if (task.expect !== "line") return { id: task.id, verdict: "silent-wrong", errors, unrouted, unroutedLimit, shown, checked };
  const mine = checked.flow ? shape(checked.flow) : "";
  const refs = task.refs.map((r) => {
    const rc = check(r, worldFor(arm), options({ unrouted: "warning", keySign: arm.keySign }, script));
    return rc.flow ? shape(rc.flow) : "";
  });
  return { id: task.id, verdict: mine !== "" && refs.includes(mine) ? "right" : "silent-wrong", errors, unrouted, unroutedLimit, shown, shape: mine, checked };
};

export const ALL_TRYOUT3: ReadonlyArray<Task> = [...TASKS, T17];
