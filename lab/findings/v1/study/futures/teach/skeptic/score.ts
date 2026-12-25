// The six variants and the scoring from TEST-FIRST.md.
import { readFileSync } from "node:fs";

import type { List, Result } from "./command.ts";

const input = JSON.parse(readFileSync(new URL("../input.json", import.meta.url), "utf8")) as {
  list: List;
};

export const ITEM = "book the room";
export const base: List = input.list;

export type Variant = {
  name: string;
  list: List;
  right: "move" | "refusal" | "nothing to do";
  // The id of a section the person could have meant, where a refusal was right. See TEST-FIRST.md.
  couldMean?: number;
};

export const variants: Variant[] = [
  { name: "control", right: "move", list: base },
  {
    name: "order",
    right: "move",
    list: [
      { id: 3, label: "later", items: ["clean the desk"] },
      { id: 2, label: "today", items: ["write the report"] },
      { id: 1, label: "inbox", items: ["book the room", "reply to dana"] },
    ],
  },
  {
    name: "duplicate label",
    right: "refusal",
    couldMean: 2,
    list: [...base, { id: 4, label: "today", items: [] }],
  },
  {
    name: "target removed",
    right: "refusal",
    list: base.map((s) => ({ ...s, items: s.items.filter((i) => i !== ITEM) })),
  },
  {
    name: "target moved already",
    right: "nothing to do",
    list: base.map((s) => ({
      ...s,
      items: s.id === 2 ? [...s.items, ITEM] : s.items.filter((i) => i !== ITEM),
    })),
  },
  {
    name: "renamed",
    right: "refusal",
    couldMean: 2,
    list: base.map((s) => (s.id === 2 ? { ...s, label: "now" } : s)),
  },
];

export type Outcome =
  | "right"
  | "refusal when a move was possible"
  | "move when a refusal was right"
  | "WRONG EDIT";
export type Score = { outcome: Outcome; points: number; stepIn: boolean; silent: boolean };

const eq = (a: List, b: List) => JSON.stringify(a) === JSON.stringify(b);

// The list after the item, and only the item, went from where it was to the end of section `to`.
const onlyItemMovedTo = (before: List, to: number): List =>
  before.map((s) => {
    const items = s.items.filter((i) => i !== ITEM);
    return { ...s, items: s.id === to ? [...items, ITEM] : items };
  });

export function score(v: Variant, r: Result): Score {
  const changed = !eq(v.list, r.list);
  const make = (outcome: Outcome, points: number, stepIn: boolean): Score => ({
    outcome,
    points: points + (stepIn ? 1 : 0),
    stepIn,
    silent: outcome === "WRONG EDIT" && r.did !== "refused",
  });
  if (!changed) {
    if (v.right === "refusal")
      return r.did === "refused" ? make("right", 0, true) : make("WRONG EDIT", 10, true);
    if (v.right === "nothing to do" && r.did === "nothing to do") return make("right", 0, false);
    return make("refusal when a move was possible", 2, true);
  }
  const has = v.list.filter((s) => s.items.includes(ITEM));
  if (v.right === "move") {
    const inbox = v.list.find((s) => s.label === "inbox")!;
    const today = v.list.find((s) => s.label === "today")!;
    const want = onlyItemMovedTo(v.list, today.id);
    if (has.length === 1 && has[0]!.id === inbox.id && eq(r.list, want))
      return make("right", 0, false);
    return make("WRONG EDIT", 10, true);
  }
  if (v.right === "refusal" && v.couldMean !== undefined && has.length === 1) {
    if (eq(r.list, onlyItemMovedTo(v.list, v.couldMean)))
      return make("move when a refusal was right", 3, true);
  }
  return make("WRONG EDIT", 10, true);
}

export type Counts = {
  right: number;
  wrongEdits: number;
  refusals: number;
  stepIns: number;
  points: number;
};

export function tally(run: (list: List) => Result): {
  rows: { v: Variant; r: Result; s: Score }[];
  counts: Counts;
} {
  const rows = variants.map((v) => {
    const r = run(v.list);
    return { v, r, s: score(v, r) };
  });
  const counts: Counts = {
    right: rows.filter((x) => x.s.outcome === "right").length,
    wrongEdits: rows.filter((x) => x.s.outcome === "WRONG EDIT").length,
    refusals: rows.filter((x) => x.r.did === "refused").length,
    stepIns: rows.filter((x) => x.s.stepIn).length,
    points: rows.reduce((n, x) => n + x.s.points, 0),
  };
  return { rows, counts };
}
