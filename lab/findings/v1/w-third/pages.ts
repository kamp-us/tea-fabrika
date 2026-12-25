/** The pages of the third design: Notes, a second Notes that satisfies the same contract, and Bank. */
import { Schema } from "effect";

import * as C from "./contracts.ts";
import { audit, search, undo } from "./libs.ts";
import * as Pact from "./Pact.ts";

// ---- Notes ----
type Note = typeof C.Note.Type;
/** A test sets this: saving the text `b` then answers with a bad id, or throws. */
export const fault: { kind: "value" | "die" | "mended" } = { kind: "mended" };
const change = (notes: ReadonlyArray<Note>, id: number, to: Partial<Note>) => {
  const note = notes.find((note) => note.id === id && !note.archived);
  if (note === undefined) return Pact.fail(new C.Missing({ id }));
  const next = { ...note, ...to };
  return { model: { notes: notes.map((each) => (each.id === id ? next : each)) }, answer: next };
};
export const notes = ({
  auditLimit,
  strict = false,
}: { auditLimit?: number; strict?: boolean } = {}) =>
  Pact.program("notes", C.Notes)
    .model({ notes: C.List, next: Schema.Int }, () => ({ notes: [], next: 1 }))
    .use(undo(["notes"]))
    .use(audit(auditLimit === undefined ? {} : { limit: auditLimit }))
    .use(
      search<Note>({
        id: (note) => note.id,
        text: (note) => (note.archived ? undefined : note.text),
      }),
    )
    .handlers({
      inputs: {
        save: (model, { text }) => {
          if (text.trim() === "") return Pact.fail(new C.EmptyNote());
          // The page, and only the page, may let a library's quota refuse a step. The slice is typed.
          if (strict && model.audit.full) return Pact.fail(new C.TrailFull());
          if (text === "b" && fault.kind === "die") throw new Error("a bug");
          const note = { id: model.next, text, archived: false, pinned: false };
          return {
            model: { notes: [...model.notes, note], next: model.next + 1 },
            answer: text === "b" && fault.kind === "value" ? { ...note, id: note.id + 0.5 } : note,
            events: [["saved", { id: note.id }]],
          };
        },
        archive: (model, { id }) => {
          const next = change(model.notes, id, { archived: true });
          return next instanceof Pact.Failed ? next : { ...next, events: [["archived", { id }]] };
        },
        pin: (model, { id, pinned }) => change(model.notes, id, { pinned }),
      },
      outputs: { active: (model) => model.notes.filter((note) => !note.archived) },
    });

/** A second program for the same contract: the notes are kept newest first, and ids are counted from the list. */
export const notesNewestFirst = () =>
  Pact.program("notes", C.Notes)
    .model({ notes: C.List }, () => ({ notes: [] }))
    .use(undo(["notes"]))
    .use(audit())
    .use(
      search<Note>({
        id: (note) => note.id,
        text: (note) => (note.archived ? undefined : note.text),
      }),
    )
    .handlers({
      inputs: {
        save: (model, { text }) => {
          if (text.trim() === "") return Pact.fail(new C.EmptyNote());
          const note = { id: model.notes.length + 1, text, archived: false, pinned: false };
          return {
            model: { notes: [note, ...model.notes] },
            answer: note,
            events: [["saved", { id: note.id }]],
          };
        },
        archive: (model, { id }) => {
          const next = change(model.notes, id, { archived: true });
          return next instanceof Pact.Failed ? next : { ...next, events: [["archived", { id }]] };
        },
        pin: (model, { id, pinned }) => change(model.notes, id, { pinned }),
      },
      outputs: { active: (model) => model.notes.filter((note) => !note.archived).toReversed() },
    });

/** For the tests of order and of a library that is away: the same parts, put together in the order given. */
export type Line = "undo" | "audit" | "search";
export const notesIn = (lines: ReadonlyArray<Line>, retired?: ReadonlyArray<string>) => {
  const whole = notes();
  const parts = {
    undo: [C.Undo, undo(["notes"])],
    audit: [C.Audit, audit()],
    search: [
      C.Search,
      search<Note>({
        id: (note) => note.id,
        text: (note) => (note.archived ? undefined : note.text),
      }),
    ],
  } as const;
  const own = Object.keys(C.NotesOwn.inputs);
  return Pact.assemble(
    "notes",
    lines.reduce<Pact.Program["contract"]>(
      (contract, line) => merged(contract, parts[line][0]),
      C.NotesOwn,
    ),
    { notes: C.List, next: Schema.Int },
    () => ({ notes: [], next: 1 }),
    lines.map((line) => parts[line][1]),
    {
      inputs: Object.fromEntries(own.map((tag) => [tag, whole.handlers.inputs[tag]!])),
      outputs: { active: whole.handlers.outputs.active! },
      ...(retired === undefined ? {} : { retired }),
    },
  );
};
const merged = (a: Pact.Program["contract"], b: Pact.Program["contract"]) => ({
  inputs: { ...a.inputs, ...b.inputs },
  outputs: { ...a.outputs, ...b.outputs },
  events: { ...a.events, ...b.events },
});

// ---- Bank ----
export const bankFault = { mints: false };
const total = (accounts: Readonly<Record<string, number>>) =>
  Object.values(accounts).reduce((sum, amount) => sum + amount, 0);
export const bank = Pact.program("bank", C.Bank)
  .model({ accounts: Schema.Record(Schema.String, Schema.Int) }, () => ({ accounts: {} }))
  .use(undo(["accounts"]))
  .handlers({
    inputs: {
      open: (model, { amount, id }) => ({
        model: { accounts: { ...model.accounts, [id]: amount } },
        answer: amount,
      }),
      transfer: (model, { amount, from, to }) => {
        const [has, into] = [model.accounts[from], model.accounts[to]];
        if (has === undefined) return Pact.fail(new C.NoAccount({ id: from }));
        if (into === undefined) return Pact.fail(new C.NoAccount({ id: to }));
        if (has < amount) return Pact.fail(new C.Short({ has }));
        const accounts = {
          ...model.accounts,
          [from]: bankFault.mints ? has : has - amount,
          [to]: into + amount,
        };
        // The rule, with its declared failure: a transfer keeps the total.
        const [was, now] = [total(model.accounts), total(accounts)];
        if (now !== was)
          return Pact.fail(
            new C.Broken({ rule: `a transfer changed the total from ${was} to ${now}` }),
          );
        return { model: { accounts }, answer: has - amount };
      },
    },
    outputs: {
      total: (model) => total(model.accounts),
      balance: (model, id) => model.accounts[id],
    },
  });
