/** A tiny implementation of the port, only to run the script. Plain TypeScript, one JSON file in the folder. */
import * as fs from "node:fs";
import * as path from "node:path";

import type { App, Open, Reply } from "../../port.ts";

export type Fault = "none" | "resend-runs-again" | "search-announces" | "late-connect-forgets";

interface Saved {
  notes: { id: number; text: string }[];
  /** `null` until `connect`. Then the lowest note id Brief knows. */
  from: number | null;
  answers: Record<string, { path: string; notes: number[] }>;
  events: { tag: string; data: unknown }[];
  replies: Record<string, Reply>;
}

export const make =
  (fault: Fault): Open =>
  async (dir) => {
    const file = path.join(dir, "record.json");
    const load = (): Saved =>
      fs.existsSync(file)
        ? (JSON.parse(fs.readFileSync(file, "utf8")) as Saved)
        : { notes: [], from: null, answers: {}, events: [], replies: {} };
    let s = load();
    const store = () => fs.writeFileSync(file, JSON.stringify(s));
    const holding = (word: string, from = 1) =>
      s.notes.filter((n) => n.id >= from && n.text.includes(word)).map((n) => n.id);

    const handle = (input: string, payload: unknown): Reply => {
      const p = (payload ?? {}) as { text?: string; path?: string };
      if (input === "save") {
        const text = p.text ?? "";
        if (text.trim() === "") return { failed: { tag: "Empty" } };
        const note = { id: s.notes.length + 1, text };
        s.notes.push(note);
        s.events.push({ tag: "saved", data: { id: note.id } });
        return { ok: note };
      }
      if (input === "connect") {
        if (s.from === null) s.from = fault === "late-connect-forgets" ? s.notes.length + 1 : 1;
        return { ok: { heard: s.notes.length - s.from + 1 } };
      }
      if (input === "changed") {
        if (s.from === null) return { failed: { tag: "NotConnected" } };
        const answer = { path: p.path ?? "", notes: holding(p.path ?? "", s.from) };
        s.answers[answer.path] = answer;
        s.events.push({ tag: "matched", data: answer });
        return { ok: answer };
      }
      return { failed: { tag: "UnknownInput" } };
    };

    const app: App = {
      send: async (id, input, payload) => {
        const first = s.replies[id];
        if (first !== undefined && fault !== "resend-runs-again") return first;
        const reply = handle(input, payload);
        s.replies[id] = reply;
        store();
        return reply;
      },
      read: async (name, argument) => {
        const a = (argument ?? {}) as { word?: string; path?: string };
        if (name === "search") {
          if (fault === "search-announces") {
            s.events.push({ tag: "searched", data: { word: a.word } });
            store();
          }
          return { ok: holding(a.word ?? "") };
        }
        if (name === "notes") return { ok: s.notes.map((n) => ({ id: n.id, text: n.text })) };
        if (name === "about") return { ok: s.answers[a.path ?? ""] ?? null };
        return { failed: { tag: "UnknownQuestion" } };
      },
      events: async () => s.events.map((e) => ({ tag: e.tag, data: e.data })),
      reopen: async () => {
        s = load();
      },
      close: async () => {},
    };
    return app;
  };

export const mine: Open = make("none");
