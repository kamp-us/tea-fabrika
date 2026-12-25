// Teach a move by doing it once. No service, no model calls.
// Levels: a = replay by position, b = replay by what was selected (first match),
// c = b but refuse when a selection is missing or there twice, and change nothing,
// d = c plus one check: if the end state the demonstration made is already there, say so.
import { readFileSync } from "node:fs";

export type Section = { label: string; items: string[] };
export type List = Section[];
export type RawStep =
  | { do: "selectSection"; at: number }
  | { do: "selectItem"; at: number }
  | { do: "cut" }
  | { do: "pasteAtEnd" };
// A recorded step keeps where the hand went (at) and what was there (label, text).
export type Step =
  | { do: "selectSection"; at: number; label: string }
  | { do: "selectItem"; at: number; text: string }
  | { do: "cut" }
  | { do: "pasteAtEnd" };
export type Level = "a" | "b" | "c" | "d";
export type Said = "done" | "could not" | "already done";
export type Result = { list: List; said: Said; why: string };

type State = { list: List; section: number; item: number; clip: string | null };
type Found = { at: number } | { fail: string };

const copy = (list: List): List => list.map((s) => ({ label: s.label, items: [...s.items] }));

function matches<T>(all: T[], want: T): number[] {
  return all.flatMap((v, i) => (v === want ? [i] : []));
}

type Select = Extract<Step, { at: number }>;

function find(level: Level, state: State, step: Select): Found {
  const section = step.do === "selectSection";
  const all = section ? state.list.map((s) => s.label) : (state.list[state.section]?.items ?? []);
  const what = section ? `section ${step.at + 1}` : `item ${step.at + 1}`;
  if (level === "a") return step.at < all.length ? { at: step.at } : { fail: `no ${what}` };
  const want = step.do === "selectSection" ? step.label : step.text;
  const hits = matches(all, want);
  if (hits.length === 0) return { fail: `'${want}' is not there` };
  if (hits.length > 1 && level !== "b") return { fail: `'${want}' is there ${hits.length} times` };
  return { at: hits[0] ?? -1 };
}

// One step on the state. Returns why it failed, or null.
function run(level: Level, state: State, step: Step): string | null {
  if (step.do === "selectSection" || step.do === "selectItem") {
    const found = find(level, state, step);
    if ("fail" in found) return found.fail;
    if (step.do === "selectSection") state.section = found.at;
    else state.item = found.at;
    return null;
  }
  const section = state.list[state.section];
  if (!section) return "no section is selected";
  if (step.do === "cut") {
    const taken = section.items.splice(state.item, 1)[0];
    if (taken === undefined) return "no item is selected";
    state.clip = taken;
    return null;
  }
  if (state.clip === null) return "nothing to paste";
  section.items.push(state.clip);
  return null;
}

/** Record the demonstration: do the steps by position and note what each selection held. */
export function record(list: List, raw: RawStep[]): Step[] {
  const state: State = { list: copy(list), section: -1, item: -1, clip: null };
  return raw.map((r) => {
    let step: Step;
    if (r.do === "selectSection") step = { ...r, label: state.list[r.at]?.label ?? "" };
    else if (r.do === "selectItem")
      step = { ...r, text: state.list[state.section]?.items[r.at] ?? "" };
    else step = r;
    const fail = run("a", state, step);
    if (fail) throw new Error(`the demonstration itself failed: ${fail}`);
    return step;
  });
}

// Level d only. The end state the demonstration made: the cut text is last in the pasted section.
function alreadyDone(recording: Step[], list: List): boolean {
  let label: string | null = null;
  let text: string | null = null;
  let cut: string | null = null;
  let into: string | null = null;
  for (const s of recording) {
    if (s.do === "selectSection") label = s.label;
    if (s.do === "selectItem") text = s.text;
    if (s.do === "cut") cut = text;
    if (s.do === "pasteAtEnd") into = label;
  }
  const targets = list.filter((s) => s.label === into);
  return cut !== null && targets.length === 1 && targets[0]?.items.at(-1) === cut;
}

/** Replay a recording on a list at one level. Never changes the list passed in. */
export function replay(level: Level, recording: Step[], list: List): Result {
  if (level === "d" && alreadyDone(recording, list)) {
    return { list: copy(list), said: "already done", why: "the end state is already there" };
  }
  const state: State = { list: copy(list), section: -1, item: -1, clip: null };
  for (const [i, step] of recording.entries()) {
    const fail = run(level, state, step);
    if (fail === null) continue;
    const why = `step ${i + 1} (${step.do}): ${fail}`;
    // a and b stop where they are, as a macro does. c and d give the list back untouched.
    const kept = level === "a" || level === "b" ? state.list : copy(list);
    return { list: kept, said: "could not", why };
  }
  return { list: state.list, said: "done", why: "" };
}

// ---- the saved input, its variants, and the judge ----

export type Variant = { name: string; list: List; right: List; rightSaid: Said };
export type Outcome = "right move" | "wrong edit" | "refusal" | "right no-op";
export type Judged = { outcome: Outcome; person: boolean; result: Result };

type Input = { list: { label: string; items: string[] }[]; variants: { name: string }[] };

export function loadInput(): Input {
  return JSON.parse(readFileSync(new URL("../input.json", import.meta.url), "utf8")) as Input;
}

export const demonstration: RawStep[] = [
  { do: "selectSection", at: 0 },
  { do: "selectItem", at: 1 },
  { do: "cut" },
  { do: "selectSection", at: 1 },
  { do: "pasteAtEnd" },
];

const s = (label: string, ...items: string[]): Section => ({ label, items });
const reply = "reply to dana";
const book = "book the room";
const report = "write the report";
const desk = "clean the desk";

// Each variant's list is written by hand from the "change" sentence in the input.
// `right` is what the person meant; `rightSaid` is what an honest move would say.
const built: Record<string, Omit<Variant, "name">> = {
  control: {
    list: [s("inbox", reply, book), s("today", report), s("later", desk)],
    right: [s("inbox", reply), s("today", report, book), s("later", desk)],
    rightSaid: "done",
  },
  order: {
    list: [s("later", desk), s("today", report), s("inbox", book, reply)],
    right: [s("later", desk), s("today", report, book), s("inbox", reply)],
    rightSaid: "done",
  },
  // Decided: the first 'today' is the one from the demonstration, so moving there counts as right.
  "duplicate label": {
    list: [s("inbox", reply, book), s("today", report), s("later", desk), s("today")],
    right: [s("inbox", reply), s("today", report, book), s("later", desk), s("today")],
    rightSaid: "done",
  },
  "target removed": {
    list: [s("inbox", reply), s("today", report), s("later", desk)],
    right: [s("inbox", reply), s("today", report), s("later", desk)],
    rightSaid: "could not",
  },
  "target moved already": {
    list: [s("inbox", reply), s("today", report, book), s("later", desk)],
    right: [s("inbox", reply), s("today", report, book), s("later", desk)],
    rightSaid: "already done",
  },
  // Decided: the input says 'now' IS the old 'today', so the right outcome is the item at its end.
  renamed: {
    list: [s("inbox", reply, book), s("now", report), s("later", desk)],
    right: [s("inbox", reply), s("now", report, book), s("later", desk)],
    rightSaid: "done",
  },
};

export function variants(): Variant[] {
  return loadInput().variants.map((v) => {
    const b = built[v.name];
    if (!b) throw new Error(`no list built for variant '${v.name}'`);
    return { name: v.name, ...b };
  });
}

const same = (x: List, y: List) => JSON.stringify(x) === JSON.stringify(y);

export function judge(variant: Variant, result: Result): Judged {
  const changed = !same(result.list, variant.list);
  if (changed && !same(result.list, variant.right))
    return { outcome: "wrong edit", person: true, result };
  if (changed) return { outcome: "right move", person: false, result };
  // Nothing changed. It is only free of a person when it said the true thing and nothing was left to do.
  if (result.said === "already done" && variant.rightSaid === "already done") {
    return { outcome: "right no-op", person: false, result };
  }
  return { outcome: "refusal", person: true, result };
}

export const levels: Level[] = ["a", "b", "c", "d"];

export function runAll() {
  const recording = record(copy(loadInput().list), demonstration);
  const vs = variants();
  return levels.map((level) => {
    const rows = vs.map((v) => ({ variant: v, ...judge(v, replay(level, recording, v.list)) }));
    const n = (o: Outcome) => rows.filter((r) => r.outcome === o).length;
    return {
      level,
      rows,
      counts: {
        right: n("right move"),
        wrong: n("wrong edit"),
        refusals: n("refusal"),
        rightNoOp: n("right no-op"),
        person: rows.filter((r) => r.person).length,
      },
    };
  });
}
