/** What a person reads of a change in the queue of its code host. */
import type { Outside } from "./Job.ts";

type Fact = Extract<Outside, { readonly _tag: "queue" }>;
type Action = "stop" | "kill";

const short = (commit: string) => commit.slice(0, 7);
const mayMerge = "It may still merge.";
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
      return [`Change ${its} is queued.`, `${effect(action, theirs)} ${mayMerge}`];
    case "unknown":
      return [`Can't tell if change ${its} is queued. ${mayMerge}`];
    case "withdrawing":
      return [`Taking change ${its} out of the queue. ${mayMerge}`];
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
 * The lines of one entry. In a question each sentence is a line of its own: the prompt draws a line whole or not at all, and takes no yes to a
 * question that it could not draw on its pane.
 */
export const queueLines = (fact: Fact, action: Action, isEnded: boolean): readonly string[] => {
  const all = sentences(fact, action, isEnded);
  return isEnded ? [all.join(" ")] : all;
};
