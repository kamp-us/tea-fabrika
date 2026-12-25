// The two saved commands, as plain data.
import { runId, runText } from "./command.ts";
import type { IdCommand, List, TextCommand } from "./command.ts";

export const textCommand: TextCommand = {
  name: "move",
  item: "book the room",
  from: "inbox",
  to: "today",
};
export const idCommand: IdCommand = { name: "move-by-id", fromSection: 1, place: 2, toSection: 2 };

export const controls = [
  {
    name: "text command",
    line: 'move "book the room" from "inbox" to "today"',
    run: (l: List) => runText(textCommand, l),
  },
  {
    name: "id command",
    line: "move item of section 1 at place 2 to section 2",
    run: (l: List) => runId(idCommand, l),
  },
];
