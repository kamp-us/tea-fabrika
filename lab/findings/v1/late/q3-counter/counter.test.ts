// Counter for question 3: two tasks with the same words, one of them moved.
// Items in the teach study are plain strings, so a twin has no name of its own.
import { expect, it } from "vitest";

import { demonstration, record, replay, type List } from "../../study/futures/teach/builder/teach.ts";
import { runText } from "../../study/futures/teach/skeptic/command.ts";

const book = "book the room";
const base: List = [
  { label: "inbox", items: ["reply to dana", book] },
  { label: "today", items: ["write the report"] },
  { label: "later", items: ["clean the desk"] },
];
const recording = record(base, demonstration);

// One twin was moved to 'today' before. The other twin is still in 'inbox' and should move now.
const twins: List = [
  { label: "inbox", items: ["reply to dana", book] },
  { label: "today", items: ["write the report", book] },
  { label: "later", items: ["clean the desk"] },
];

it("level d takes the moved twin for the one still waiting", () => {
  const result = replay("d", recording, twins);
  expect(result.said).toBe("already done");
  expect(result.list).toEqual(twins); // the inbox twin never moves
});

it("level c and the text command do move the waiting twin here", () => {
  expect(replay("c", recording, twins).list[1]!.items).toEqual(["write the report", book, book]);
  const ids = twins.map((s, i) => ({ id: i + 1, ...s }));
  expect(runText({ name: "move", item: book, from: "inbox", to: "today" }, ids).did).toBe("moved");
});

it("the text command says nothing to do when the waiting twin was deleted", () => {
  const gone = twins.map((s, i) => ({ id: i + 1, label: s.label, items: s.items.filter((t) => i !== 0 || t !== book) }));
  const result = runText({ name: "move", item: book, from: "inbox", to: "today" }, gone);
  expect(result.did).toBe("nothing to do"); // it reads the other twin as this one
  expect(replay("d", recording, gone).said).toBe("already done");
});

it("two twins side by side: which one moved cannot be read from the list", () => {
  const side: List = [{ label: "inbox", items: [book, book] }, { label: "today", items: [] }];
  const cut = (at: number) => {
    const list = side.map((s) => ({ label: s.label, items: [...s.items] }));
    list[1]!.items.push(list[0]!.items.splice(at, 1)[0]!);
    return list;
  };
  expect(cut(0)).toEqual(cut(1));
});
