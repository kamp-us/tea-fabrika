/**
 * Control for question 3: the plainest way to tell two tasks with the same words apart after one is moved.
 * No special mechanism: each task gets a number when it is made, and a move carries the task, number and all.
 * Input: the teach study's list, plus a second task with the words "book the room". Made-up data.
 */
import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

type Input = { list: { id: number; label: string; items: string[] }[] };
type Task = { id: number; words: string };
type Section = { label: string; tasks: Task[] };

const input = JSON.parse(
  readFileSync(
    new URL("../../study/futures/teach/input.json", import.meta.url),
    "utf8",
  ),
) as Input;

const build = (): Section[] => {
  let next = 1;
  const sections = input.list.map(({ label, items }) => ({
    label,
    tasks: items.map((words) => ({ id: next++, words })),
  }));
  // The twin: the same words, made later, in the same section.
  sections[0]!.tasks.push({ id: next++, words: "book the room" });
  return sections;
};

const move = (list: Section[], id: number, to: string): void => {
  const from = list.find((section) =>
    section.tasks.some((task) => task.id === id),
  )!;
  const [task] = from.tasks.splice(
    from.tasks.findIndex((each) => each.id === id),
    1,
  );
  list.find((section) => section.label === to)!.tasks.push(task!);
};

const where = (list: Section[], id: number) =>
  list.find((s) => s.tasks.some((t) => t.id === id))!.label;

it("ids made at creation tell the twins apart after a move", () => {
  const list = build();
  const [first, twin] = list[0]!.tasks.filter(
    (task) => task.words === "book the room",
  );
  expect(first!.words).toBe(twin!.words);
  expect(first!.id).not.toBe(twin!.id);

  move(list, twin!.id, "today");
  expect(where(list, first!.id)).toBe("inbox");
  expect(where(list, twin!.id)).toBe("today");

  // Move the first one too: both now sit in "today", next to each other, and are still two tasks.
  move(list, first!.id, "today");
  expect(list[1]!.tasks.map((task) => task.id)).toEqual([3, 5, 2]);
  expect(list[1]!.tasks.map((task) => task.words)).toEqual([
    "write the report",
    "book the room",
    "book the room",
  ]);
});

it("words alone cannot: after the move, the two orders of moving look the same", () => {
  const words = (list: Section[]) =>
    JSON.stringify(list.map((s) => s.tasks.map((t) => t.words)));
  const a = build();
  const b = build();
  const twins = (list: Section[]) =>
    list[0]!.tasks.filter((task) => task.words === "book the room");
  move(a, twins(a)[0]!.id, "today");
  move(b, twins(b)[1]!.id, "today");
  // Different tasks moved, yet the lists read the same by words.
  expect(words(a)).toBe(words(b));
  expect(where(a, 2)).not.toBe(where(b, 2));
});
