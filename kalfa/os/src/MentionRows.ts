import type { MentionTurn, PostRow } from "./RoutingLedger.ts";
import { keyOf } from "./Send.ts";

const remedies = {
  NoProcess: "No recipient. Check the name.",
  invalid: "This recipient cannot take mentions. Try another.",
  denied: "Use denied. Ask the owner for access.",
  removed: "Post removed. Write a new post.",
};

/** What a line says of a turn. One that was answered needs no line beside the answer, and one of a removed post goes with it. */
const turns: Record<MentionTurn, string | undefined> = {
  working: " is working",
  queued: " received. It answers your earlier message first.",
  away: " received. The agent is away. This goes on by itself once it is back.",
  held: " is waiting. This room's budget for it is used up.",
  unstarted: " could not start. Nothing was paid.",
  signedOut: " is not signed in, so it did not start. Nothing was paid.",
  cut: " did not finish. It may have cost money. Ask again.",
  withheld:
    " cannot show its answer, because you may no longer use this agent. It may have cost money.",
  answered: undefined,
  removed: undefined,
};

/** A result can change without a new room entry. Neither the body nor the
 * recipient's address belongs in the terminal's private row key. */
export function mentionRows(row: PostRow) {
  if (row._tag !== "posted") return [];
  return (row.mentions ?? []).flatMap((item, index) => {
    const id = JSON.stringify(["mention", keyOf(row.send), keyOf(item.send)]);
    const hidden = "state" in item;
    const name = hidden || row.removed !== undefined ? "Mention " + (index + 1) : "@" + item.name;
    if (item.turn) {
      const said = turns[item.turn];
      return said === undefined ? [] : [{ id, text: name + said }];
    }
    const state = hidden ? item.state : item.result._tag;
    const remedy =
      !hidden && item.result._tag === "refused" ? ". " + remedies[item.result.reason] : "";
    return [{ id, text: name + " " + state + remedy }];
  });
}
