/**
 * The reference: what the world must say for a list of operations, as plain data and plain functions.
 * It knows nothing of any contender. Note ids are not predicted: an operation names a note by the order it was saved
 * in, and the runner binds that to the id the contender really gave.
 */
import type { Change } from "./driver.ts";

export type Op =
  | { readonly on: "notes-a" | "notes-b"; readonly tag: "save"; readonly text: string }
  | { readonly on: "notes-a" | "notes-b"; readonly tag: "find"; readonly text: string }
  /** `note` counts the saves of that process from 0, undone ones included. */
  | { readonly on: "notes-a" | "notes-b"; readonly tag: "archive"; readonly note: number }
  | { readonly on: "notes-a" | "notes-b"; readonly tag: "undo" }
  | { readonly on: "notes-a" | "notes-b"; readonly tag: "redo" }
  | { readonly on: "watch"; readonly tag: "scan"; readonly host: ReadonlyArray<Change> }
  | { readonly on: "watch"; readonly tag: "poll"; readonly host: ReadonlyArray<Change> }
  | { readonly on: "brief"; readonly tag: "changed"; readonly path: string; readonly change: string };

/** A note named by its save order in its process, so that the model never guesses an id. */
export interface NoteRef {
  readonly ref: number;
  readonly text: string;
}

export type Expected =
  | { readonly tag: "saved"; readonly note: NoteRef }
  | { readonly tag: "found"; readonly text: string; readonly notes: ReadonlyArray<NoteRef> }
  | { readonly tag: "archived"; readonly ref: number }
  | { readonly tag: "missing"; readonly ref: number }
  | { readonly tag: "scanned"; readonly changes: ReadonlyArray<Change> }
  | { readonly tag: "changed"; readonly path: string; readonly change: string }
  | { readonly tag: "matched"; readonly path: string; readonly notes: ReadonlyArray<NoteRef> }
  | { readonly tag: "unmatched"; readonly path: string }
  | { readonly tag: "repeated"; readonly path: string };

interface Note extends NoteRef {
  readonly archived: boolean;
}

interface NotesState {
  /** Every state the process went through that undo can return to, and where it stands now. */
  history: Array<ReadonlyArray<Note>>;
  at: number;
  saves: number;
}

export interface World {
  readonly notes: Record<"notes-a" | "notes-b", NotesState>;
  /** Watch: the change it last told for each path. */
  readonly told: Map<string, string>;
  /** Brief: the last full list it heard, and what it last said for each path. */
  heard: ReadonlyArray<NoteRef>;
  readonly briefed: Map<string, { readonly change: string; readonly refs: string }>;
  /** What each process must have said so far, in order. */
  readonly said: Record<string, Array<Expected>>;
}

export const empty = (): World => ({
  notes: {
    "notes-a": { history: [[]], at: 0, saves: 0 },
    "notes-b": { history: [[]], at: 0, saves: 0 },
  },
  told: new Map(),
  heard: [],
  briefed: new Map(),
  said: { "notes-a": [], "notes-b": [], watch: [], brief: [] },
});

const now = (state: NotesState): ReadonlyArray<Note> => state.history[state.at] ?? [];

const change = (state: NotesState, next: ReadonlyArray<Note>): void => {
  state.history = [...state.history.slice(0, state.at + 1), next];
  state.at += 1;
};

const brief = (world: World, path: string, changeName: string): void => {
  const about = world.heard.filter((note) => note.text.includes(path));
  const refs = about.map((note) => note.ref).join();
  const last = world.briefed.get(path);
  world.briefed.set(path, { change: changeName, refs });
  const said = world.said["brief"]!;
  if (last !== undefined && last.change === changeName && last.refs === refs) said.push({ tag: "repeated", path });
  else if (about.length === 0) said.push({ tag: "unmatched", path });
  else said.push({ tag: "matched", path, notes: about });
};

/** Applies one operation, and everything the connections then carry. */
export const apply = (world: World, op: Op): void => {
  if (op.on === "watch") {
    const said = world.said["watch"]!;
    if (op.tag === "scan") {
      said.push({ tag: "scanned", changes: op.host });
      return;
    }
    for (const each of op.host) {
      if (world.told.get(each.path) === each.change) continue;
      world.told.set(each.path, each.change);
      said.push({ tag: "changed", path: each.path, change: each.change });
      brief(world, each.path, each.change);
    }
    return;
  }
  if (op.on === "brief") {
    brief(world, op.path, op.change);
    return;
  }
  const state = world.notes[op.on];
  const said = world.said[op.on]!;
  switch (op.tag) {
    case "save": {
      const note: Note = { ref: state.saves, text: op.text, archived: false };
      state.saves += 1;
      change(state, [...now(state), note]);
      said.push({ tag: "saved", note: { ref: note.ref, text: note.text } });
      return;
    }
    case "find": {
      const notes = now(state)
        .filter((note) => !note.archived && note.text.includes(op.text))
        .map(({ ref, text }) => ({ ref, text }));
      said.push({ tag: "found", text: op.text, notes });
      // Only notes-a is connected to Brief, and Brief keeps only a full list.
      if (op.on === "notes-a" && op.text === "") world.heard = notes;
      return;
    }
    case "archive": {
      const note = now(state).find((each) => each.ref === op.note && !each.archived);
      if (note === undefined) {
        said.push({ tag: "missing", ref: op.note });
        return;
      }
      change(
        state,
        now(state).map((each) => (each.ref === op.note ? { ...each, archived: true } : each)),
      );
      said.push({ tag: "archived", ref: op.note });
      return;
    }
    case "undo": {
      if (state.at > 0) state.at -= 1;
      return;
    }
    case "redo": {
      if (state.at < state.history.length - 1) state.at += 1;
      return;
    }
  }
};

/** A small seeded generator, so that every failing case can be run again from its seed. */
export const random = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const paths = ["readme.md", "src/a.ts", "src/b.ts", "docs/guide.md"];
const words = ["fix", "check", "rewrite", "split", "read"];

export interface Mix {
  readonly undo: boolean;
  readonly watch: boolean;
  readonly brief: boolean;
}

/**
 * Draws a list of operations. An undo or redo is only drawn inside a row of saves with nothing between them, so that a
 * model which counts a `find` as a step to undo and one which does not both give the same answer.
 */
export const draw = (seed: number, length: number, mix: Mix): ReadonlyArray<Op> => {
  const next = random(seed);
  const pick = <A>(from: ReadonlyArray<A>): A => from[Math.floor(next() * from.length)]!;
  const ops: Array<Op> = [];
  const saves = { "notes-a": 0, "notes-b": 0 };
  // For each process: how many changing steps stand in a row with nothing else between, and how many of them are
  // still done. Undo and redo are drawn only inside that row.
  const row = { "notes-a": { length: 0, at: 0 }, "notes-b": { length: 0, at: 0 } };
  let changeCount = 0;
  while (ops.length < length) {
    const on = next() < 0.75 ? "notes-a" : "notes-b";
    const roll = next();
    if (roll < 0.3) {
      ops.push({ on, tag: "save", text: `${pick(words)} ${pick(paths)} ${ops.length}` });
      saves[on] += 1;
      row[on] = { length: row[on].at + 1, at: row[on].at + 1 };
    } else if (roll < 0.45) {
      ops.push({ on, tag: "find", text: next() < 0.6 ? "" : pick([...paths, ...words]) });
      row[on] = { length: 0, at: 0 };
    } else if (roll < 0.57 && saves[on] > 0) {
      ops.push({ on, tag: "archive", note: Math.floor(next() * saves[on]) });
      // An archive may find nothing and change nothing, so it ends the row.
      row[on] = { length: 0, at: 0 };
    } else if (roll < 0.72 && mix.undo) {
      if (next() < 0.65 && row[on].at > 0) {
        ops.push({ on, tag: "undo" });
        row[on].at -= 1;
      } else if (row[on].at < row[on].length) {
        ops.push({ on, tag: "redo" });
        row[on].at += 1;
      }
    } else if (roll < 0.84 && mix.watch) {
      const host = paths
        .filter(() => next() < 0.5)
        .map((path) => ({ path, change: `c${next() < 0.5 ? changeCount : (changeCount += 1)}` }));
      ops.push({ on: "watch", tag: next() < 0.8 ? "poll" : "scan", host });
    } else if (roll < 0.92 && mix.brief) {
      ops.push({ on: "brief", tag: "changed", path: pick(paths), change: `c${Math.floor(next() * 3)}` });
    }
  }
  return ops;
};
