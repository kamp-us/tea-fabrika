/**
 * Every line `computers` and `remove` show a person, in one place, so a change of words is one edit here. The owner
 * approved each line as it stands.
 */
import type { Listed } from "./Removal.ts";

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** One computer in the list, with the date in the reader's own time zone. */
export const computer = ({ number, human, added, removed, connected, here }: Listed) =>
  [
    number,
    human,
    "added " + day.format(added),
    ...(removed === undefined ? [] : ["removed " + day.format(removed)]),
    ...(connected ? ["connected now"] : []),
    ...(here ? ["this computer"] : []),
  ].join(" · ");
const leaving = (agents: readonly string[]) =>
  agents.length === 0
    ? ""
    : agents.length === 1
      ? ` 1 agent leaves with it: ${agents[0]}.`
      : ` ${agents.length} agents leave with it: ${agents.join(", ")}.`;
export const confirm = ({ number, human }: Listed, agents: readonly string[]) => [
  `Remove computer ${number}, ${human}'s? It can't connect again.` + leaving(agents),
  `Type remove ${number} yes to do it.`,
];
export const removed = (number: number) => `Computer ${number} is removed.`;
export const already = (number: number) => `Computer ${number} was already removed.`;
export const notAllowed = ({ number, human, owner }: Listed) =>
  owner
    ? `Only the project's owner can remove computer ${number}.`
    : `Only ${human} or the project's owner can remove computer ${number}.`;
export const here = "This is the computer you're using. To remove it, type revoke-self.";
export const missing = (number: number) =>
  `There is no computer ${number}. Type computers to see the list.`;
export const noDevice = "This computer can't sign a removal. Use the one you set up first.";
export const unknown = "Can't tell yet. Type the same line again to see.";
