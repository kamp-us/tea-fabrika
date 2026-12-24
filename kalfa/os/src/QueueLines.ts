/** What a person reads of a change in the queue of its code host. */
import type { Outside } from "./Job.ts";

type Fact = Extract<Outside, { readonly _tag: "queue" }>;
type Action = "stop" | "kill";

/** An entry only moves on in this list. The last three are its end: from there it can no longer merge. */
export const states = ["unknown", "queued", "withdrawing", "over", "withdrawn", "merged"] as const;
export const mayMerge = (state: Fact["state"]) => states.indexOf(state) < 3;

const short = (commit: string) => commit.slice(0, 7);
const may = "It may still merge.";
const effect = (action: Action, theirs: boolean) =>
  action === "kill"
    ? "Kill leaves it there."
    : theirs
      ? "Stop leaves it there."
      : "Stop tries to take it out.";

/** The sentences about one entry. `isEnded`: the stop or the kill has happened. */
function sentences(fact: Fact, action: Action, isEnded: boolean): readonly string[] {
  const { state, account, merged, theirs = false } = fact;
  const its = `${fact.change} (${short(fact.head)})`;
  switch (state) {
    case "queued":
      return [`Change ${its} is queued.`, `${effect(action, theirs)} ${may}`];
    case "unknown":
      return [`Can't tell if change ${its} is queued. ${may}`];
    case "withdrawing":
      return [`Taking change ${its} out of the queue. ${may}`];
    case "withdrawn":
      return account === undefined
        ? [`Change ${its} is out of the queue. It did not merge.`]
        : [`${account ?? "Someone"} took change ${its} out of the queue.`];
    case "over":
      return [`Change ${its} did not merge.`];
    case "merged": {
      // It came first only where a stop tried to take it out.
      const isFirst = isEnded && action === "stop" && !theirs;
      const as = merged === undefined ? "" : `${isFirst ? "," : ""} as ${short(merged)}`;
      return [`Change ${its} merged${isFirst ? " first" : ""}${as}.`];
    }
  }
}

/**
 * Which entry speaks for a change: a merge first, then one that may still merge, so that no line says it is over too early. Of two alike the
 * one that was seen last, since a change has one entry at a time. So a request that never came does not hide the entry that stays.
 */
const weight = ({ state }: Fact) =>
  state === "merged" ? states.length + 1 : mayMerge(state) ? states.length : states.indexOf(state);
const speaksFirst = (a: Fact, b: Fact) =>
  weight(b) - weight(a) || Number(b.revision) - Number(a.revision) || 0;

/**
 * The lines of each commit that waits. In a question each sentence is a line of its own: the prompt draws a line whole or not at all, and takes
 * no yes to a question that it could not draw on its pane.
 */
export function queueLines(facts: readonly Fact[], action: Action, isEnded: boolean) {
  const commits = new Map<string, Fact>();
  for (const fact of facts.toSorted(speaksFirst)) {
    const key = JSON.stringify([fact.change, fact.head]);
    if (!commits.has(key)) commits.set(key, fact);
  }
  return [...commits.values()].flatMap((fact) => {
    const all = sentences(fact, action, isEnded);
    return isEnded ? [all.join(" ")] : all;
  });
}
