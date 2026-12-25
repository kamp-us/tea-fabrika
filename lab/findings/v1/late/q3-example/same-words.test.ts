// Two tasks with the same words, one moved. Run on the lab's teach code as it is. Made-up data.
import { expect, it } from "vitest";

import { demonstration, record, replay } from "../../study/futures/teach/builder/teach.ts";
import { runId, runText, type List } from "../../study/futures/teach/skeptic/command.ts";

const words = "book the room";
const start = (): List => [
  { id: 1, label: "inbox", items: [words, words] },
  { id: 2, label: "today", items: [] },
];

it("seen: the text command refuses when the words are there twice", () => {
  const result = runText({ name: "move", item: words, from: "inbox", to: "today" }, start());
  expect(result.did).toBe("refused");
  expect(result.why).toBe(`"${words}" is in "inbox" 2 times`);
});

it("seen: the taught move at level c refuses too, and changes nothing", () => {
  const base = [
    { label: "inbox", items: ["reply to dana", words] },
    { label: "today", items: ["write the report"] },
    { label: "later", items: ["clean the desk"] },
  ];
  const twice = [{ label: "inbox", items: [words, words] }, base[1]!, base[2]!];
  const result = replay("c", record(base, demonstration), twice);
  expect(result.said).toBe("could not");
  expect(result.list).toEqual(twice);
});

it("wanted: after the first is moved out and back, the two are still told apart", () => {
  const before = start();
  // Move the first one out by place, then back to the end. It now sits after the second one.
  const out = runId({ name: "move-by-id", fromSection: 1, place: 1, toSection: 2 }, before);
  expect(out.did).toBe("moved");
  const back = runId({ name: "move-by-id", fromSection: 2, place: 1, toSection: 1 }, out.list);
  expect(back.did).toBe("moved");
  // The two tasks swapped places. A list that tells them apart must differ from the start.
  expect(back.list).not.toEqual(before);
});
