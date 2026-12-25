/**
 * The rules of Notes with Undo and Redo, as a pure function over plain data: `(world, move) -> (world, reply, events)`.
 * Written from the contract (`candidate2/pages.ts` top part, `UndoContract.ts`) and plain sense, before reading how the
 * program or its Undo library decide. It imports nothing.
 *
 * The rules marked MY RULE are choices the contract does not state. A disagreement on one of them is a question first.
 */
export interface Note {
  readonly id: number;
  readonly text: string;
  readonly archived: boolean;
}
/** One edit that can be taken back. `key` is the model's name for its button. */
export interface Edit {
  readonly key: number;
  readonly of: "save" | "archive";
  /** The note the edit made (save) or put away (archive). An edit is kept as its change, not as a whole list. */
  readonly note: Note;
}
export type Reply = string;
export interface World {
  readonly notes: ReadonlyArray<Note>;
  /** Ids are never used again, also not after an undo of a save. MY RULE (the contract is silent). */
  readonly nextId: number;
  readonly undo: ReadonlyArray<Edit>;
  readonly redo: ReadonlyArray<Edit>;
  readonly nextKey: number;
  /** The saved answer of every message id. */
  readonly answers: Readonly<Record<string, Reply>>;
}
export type Move =
  | { readonly t: "save"; readonly text: string; readonly msg: string }
  | { readonly t: "archive"; readonly id: number; readonly msg: string }
  /** `key` is the model's name of the button sent, or undefined for a button the program never gave. */
  | { readonly t: "undo"; readonly key: number | undefined; readonly msg: string }
  | { readonly t: "redo"; readonly key: number | undefined; readonly msg: string };
export interface Event {
  readonly saved: { readonly id: number };
}
export interface Rules {
  /** MY RULE: a redo gives the edit back under the same undo button it had. */
  readonly sameButtonAfterRedo: boolean;
  /** MY RULE: an undone edit's redo button is a new one each time it is undone. False: the same each time. */
  readonly freshRedoButton: boolean;
  /** MY RULE: a new edit empties the redo list. False is the other reading: the redo list stays (see LOG, question 1). */
  readonly newEditClearsRedo: boolean;
}
export const rules: Rules = {
  sameButtonAfterRedo: true,
  freshRedoButton: false,
  newEditClearsRedo: true,
};
/**
 * What a new edit does to the redo list. Under my rule it empties it. Under the rule as seen (fifth form, see
 * LOG), a save gives up every undone edit, and an archive gives up what the comment below says.
 */
const redoAfter = (
  world: World,
  of: Edit["of"],
  id: number,
  rule: Rules,
  third = process.env.REDO === "third",
): ReadonlyArray<Edit> => {
  if (rule.newEditClearsRedo || of === "save") return [];
  const meets = (edit: Edit) => edit.of === "save" || edit.note.id === id;
  // The third form, kept for the runs made under it: all undone edits made after one that is met go too.
  if (third) return world.redo.slice(world.redo.findLastIndex(meets) + 1);
  // The fifth form: every undone edit made after an undone save goes with that save, and of the rest, the undone
  // archive of the same note goes. Undone archives of other notes stay.
  return world.redo
    .slice(world.redo.findLastIndex((edit) => edit.of === "save") + 1)
    .filter((edit) => edit.note.id !== id);
};
/** The rules as the program was seen to read them, used to look past question 1. */
export const asSeen: Rules = { ...rules, newEditClearsRedo: false };
/** Does an edit's change again: a save puts its note at the end if it is not there, an archive puts its note away. */
const forth = (notes: ReadonlyArray<Note>, edit: Edit): ReadonlyArray<Note> =>
  edit.of === "save"
    ? notes.some((note) => note.id === edit.note.id)
      ? notes
      : [...notes, edit.note]
    : notes.map((note) => (note.id === edit.note.id ? { ...note, archived: true } : note));
/** Takes an edit's change back. */
const back = (notes: ReadonlyArray<Note>, edit: Edit): ReadonlyArray<Note> =>
  edit.of === "save"
    ? notes.filter((note) => note.id !== edit.note.id)
    : notes.map((note) => (note.id === edit.note.id ? { ...note, archived: false } : note));

export const empty: World = { notes: [], nextId: 1, undo: [], redo: [], nextKey: 1, answers: {} };
export const ok = (value: unknown): Reply => `ok ${JSON.stringify(value)}`;
export const failed = (tag: string): Reply => `failed ${tag}`;

export const step = (
  world: World,
  move: Move,
  rule: Rules = rules,
): { readonly world: World; readonly reply: Reply; readonly events: ReadonlyArray<Event> } => {
  // The same message id again: the saved answer, no new step, no new event.
  const saved = world.answers[move.msg];
  if (saved !== undefined) return { world, reply: saved, events: [] };
  const done = (next: Omit<World, "answers">, reply: Reply, events: ReadonlyArray<Event> = []) => ({
    world: { ...next, answers: { ...world.answers, [move.msg]: reply } },
    reply,
    events,
  });
  switch (move.t) {
    case "save": {
      const note = { id: world.nextId, text: move.text, archived: false };
      return done(
        {
          ...world,
          notes: [...world.notes, note],
          nextId: world.nextId + 1,
          undo: [...world.undo, { key: world.nextKey, of: "save", note }],
          // MY RULE: a new edit empties the redo list.
          redo: redoAfter(world, "save", note.id, rule),
          nextKey: world.nextKey + 1,
        },
        ok(note),
        [{ saved: { id: note.id } }],
      );
    }
    case "archive": {
      const note = world.notes.find((each) => each.id === move.id && !each.archived);
      // A refused archive changes nothing: no undo entry, and the redo list stays. MY RULE for the redo list.
      if (note === undefined) return done(world, failed("Missing"));
      const edit: Edit = { key: world.nextKey, of: "archive", note };
      return done(
        {
          ...world,
          notes: forth(world.notes, edit),
          undo: [...world.undo, edit],
          redo: redoAfter(world, "archive", note.id, rule),
          nextKey: world.nextKey + 1,
        },
        ok({ ...note, archived: true }),
      );
    }
    case "undo": {
      const top = world.undo.at(-1);
      // MY RULE: a button works only while its edit is the next one to undo. Any other button, an old one, one
      // already used, or one never given, answers `changed` and changes nothing. `blocked` never comes in Notes.
      if (top === undefined || top.key !== move.key) return done(world, ok("changed"));
      return done(
        {
          ...world,
          notes: back(world.notes, top),
          undo: world.undo.slice(0, -1),
          redo: [...world.redo, rule.freshRedoButton ? { ...top, key: world.nextKey } : top],
          nextKey: world.nextKey + 1,
        },
        // An undo of a save announces nothing. MY RULE.
        ok("undone"),
      );
    }
    case "redo": {
      const top = world.redo.at(-1);
      if (top === undefined || top.key !== move.key) return done(world, ok("changed"));
      return done(
        {
          ...world,
          notes: forth(world.notes, top),
          undo: [...world.undo, rule.sameButtonAfterRedo ? top : { ...top, key: world.nextKey }],
          redo: world.redo.slice(0, -1),
          nextKey: world.nextKey + 1,
        },
        // A redo of a save does not announce `saved` a second time. MY RULE.
        ok("redone"),
      );
    }
  }
};

// ---- what a caller can see ----
export const active = (world: World) => world.notes.filter((note) => !note.archived);
export const choice = (list: ReadonlyArray<Edit>) => {
  const top = list.at(-1);
  return top === undefined
    ? { _tag: "Empty" as const }
    : { _tag: "Ready" as const, of: top.of, key: top.key };
};
export const nextUndo = (world: World) => choice(world.undo);
export const nextRedo = (world: World) => choice(world.redo);
/** The ids of the notes in view that hold the word, in the list's order. */
export const find = (world: World, word: string) =>
  active(world)
    .filter((note) => note.text.toLowerCase().split(/\W+/).includes(word.toLowerCase()))
    .map((note) => note.id);
