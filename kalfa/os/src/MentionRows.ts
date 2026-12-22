import type { PostRow } from "./RoutingLedger.ts";
import { keyOf } from "./Send.ts";

const remedies = {
  NoProcess: "No recipient. Check the name.",
  invalid: "This recipient cannot take mentions. Try another.",
  denied: "Use denied. Ask the owner for access.",
  removed: "Post removed. Write a new post.",
};

/** A result can change without a new room entry. Neither the body nor the
 * recipient's address belongs in the terminal's private row key. */
export function mentionRows(row: PostRow) {
  if (row._tag !== "posted") return [];
  return (row.mentions ?? []).map((item, index) => {
    const id = JSON.stringify(["mention", keyOf(row.send), keyOf(item.send)]);
    const hidden = "state" in item;
    const name = hidden || row.removed !== undefined ? "Mention " + (index + 1) : "@" + item.name;
    const state = hidden ? item.state : item.result._tag;
    const remedy =
      !hidden && item.result._tag === "refused" ? ". " + remedies[item.result.reason] : "";
    return { id, text: name + " " + state + remedy };
  });
}
