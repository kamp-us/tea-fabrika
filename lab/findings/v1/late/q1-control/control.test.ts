/**
 * Control for question 1. A plain notebook and Brief on one JSON file, no kernel and no machine.
 * It adds an `edit` input, which the study's spec does not have. Replies are kept in a plain map by message id.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vitest";

import type { App, Open, Reply } from "../../study/port.ts";

type Note = { id: number; text: string };
type Saved = { notes: Note[]; connected: boolean; replies: Record<string, Reply> };

const open: Open = async (dir) => {
  const file = join(dir, "state.json");
  const load = (): Saved =>
    existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { notes: [], connected: false, replies: {} };
  let state = load();
  const act = (input: string, payload: any): Reply => {
    if (input === "save") {
      const note = { id: state.notes.length + 1, text: String(payload.text) };
      state.notes.push(note);
      return { ok: { id: note.id } };
    }
    if (input === "edit") {
      const note = state.notes.find(({ id }) => id === payload.id);
      if (note === undefined) return { failed: { tag: "NoNote" } };
      note.text = String(payload.text);
      return { ok: { id: note.id } };
    }
    if (input === "connect") {
      state.connected = true;
      return { ok: { heard: state.notes.length } };
    }
    if (input === "changed") {
      if (!state.connected) return { failed: { tag: "NotConnected" } };
      const notes = state.notes.filter(({ text }) => text.includes(payload.path)).map(({ id }) => id);
      return { ok: { path: payload.path, notes } };
    }
    return { failed: { tag: "UnknownInput", data: { input } } };
  };
  return {
    send: async (id, input, payload) => {
      const first = state.replies[id];
      if (first !== undefined) return first;
      const reply = act(input, payload);
      state.replies[id] = reply;
      writeFileSync(file, JSON.stringify(state));
      return reply;
    },
    read: async (name) =>
      name === "notes" ? { ok: state.notes } : { failed: { tag: "UnknownQuestion", data: { name } } },
    events: async () => [],
    reopen: async () => {
      state = load();
    },
    close: async () => {},
  } satisfies App;
};

test("a lost Brief reply is sent again after an edit, and the count of notes stays", async () => {
  const app = await open(mkdtempSync(join(tmpdir(), "q1-control-")));
  await app.send("m1", "save", { text: "see src/a.ts" });
  await app.send("m2", "save", { text: "see src/b.ts" });
  await app.send("m3", "connect", {});
  const first = await app.send("m4", "changed", { path: "src/a.ts" });
  expect(first).toEqual({ ok: { path: "src/a.ts", notes: [1] } });
  // The caller never saw that reply. Before it asks again, note 2 is edited to hold the same path.
  expect(await app.send("m5", "edit", { id: 2, text: "now src/a.ts" })).toEqual({ ok: { id: 2 } });
  const count = ((await app.read("notes")) as { ok: Note[] }).ok.length;
  expect(await app.send("m4", "changed", { path: "src/a.ts" })).toEqual(first);
  await app.reopen();
  expect(await app.send("m4", "changed", { path: "src/a.ts" })).toEqual(first);
  expect(((await app.read("notes")) as { ok: Note[] }).ok.length).toBe(count);
  expect(count).toBe(2);
  // A new id sees the edit, so the repeat above was the kept reply and not a fresh answer.
  expect(await app.send("m6", "changed", { path: "src/a.ts" })).toEqual({ ok: { path: "src/a.ts", notes: [1, 2] } });
  await app.close();
});
