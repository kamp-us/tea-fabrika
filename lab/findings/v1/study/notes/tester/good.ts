/** A known-good control: the starting behavior in plain TypeScript, saved as JSON files in the folder. */
import fs from "node:fs";
import path from "node:path";

import type { App, Open, Reply } from "../../port.ts";

export interface Faults {
  /** 1: the starting layout. 2: the changed layout, with words. */
  readonly layout?: 1 | 2;
  readonly replaySavesAgain?: boolean;
  readonly reopenLosesBrief?: boolean;
  readonly lateConnectMisses?: boolean;
  readonly searchAnnounces?: boolean;
  readonly swapDropsReplies?: boolean;
}

interface Note {
  id: number;
  text: string;
  words?: string[];
}
interface Book {
  notes: Note[];
  events: { tag: string; data: unknown }[];
  replies: Record<string, Reply>;
}
interface Brief {
  connected: boolean;
  known: { id: number; text: string }[];
  last: Record<string, { path: string; notes: number[] }>;
}

const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(" ")
    .filter((w) => w !== "");
const readJson = <T>(file: string, otherwise: T): T =>
  fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as T) : otherwise;

export const make =
  (faults: Faults = {}): Open =>
  async (dir: string): Promise<App> => {
    const layout = faults.layout ?? 1;
    const oldFile = path.join(dir, "notebook.json");
    const newDir = path.join(dir, "notebook2");
    const briefFile = path.join(dir, "brief.json");
    let book: Book = { notes: [], events: [], replies: {} };
    let brief: Brief = { connected: false, known: [], last: {} };

    const saveAll = (): void => {
      if (layout === 1) fs.writeFileSync(oldFile, JSON.stringify(book));
      else {
        fs.mkdirSync(newDir, { recursive: true });
        fs.writeFileSync(path.join(newDir, "notes.json"), JSON.stringify(book.notes));
        fs.writeFileSync(
          path.join(newDir, "log.json"),
          JSON.stringify({ events: book.events, replies: book.replies }),
        );
      }
      fs.writeFileSync(briefFile, JSON.stringify(brief));
    };
    const load = (lose: boolean): void => {
      const empty: Book = { notes: [], events: [], replies: {} };
      if (layout === 1) book = readJson(oldFile, empty);
      else if (fs.existsSync(newDir)) {
        const log = readJson(path.join(newDir, "log.json"), { events: [], replies: {} });
        book = { notes: readJson(path.join(newDir, "notes.json"), []), ...log };
      } else {
        const old = readJson(oldFile, empty);
        book = {
          notes: old.notes.map((n) => ({ ...n, words: wordsOf(n.text) })),
          events: old.events,
          replies: faults.swapDropsReplies ? {} : old.replies,
        };
      }
      brief = lose
        ? { connected: false, known: [], last: {} }
        : readJson(briefFile, { connected: false, known: [], last: {} });
    };
    load(false);

    const act = (input: string, payload: unknown): Reply => {
      const p = (payload ?? {}) as { text?: string; path?: string };
      if (input === "save") {
        const text = p.text ?? "";
        if (text.trim() === "") return { failed: { tag: "Empty" } };
        const note: Note = { id: book.notes.length + 1, text };
        if (layout === 2) note.words = wordsOf(text);
        book.notes.push(note);
        book.events.push({ tag: "saved", data: { id: note.id } });
        if (brief.connected) brief.known.push({ id: note.id, text });
        return { ok: { id: note.id, text } };
      }
      if (input === "connect") {
        brief.connected = true;
        brief.known = faults.lateConnectMisses
          ? []
          : book.notes.map((n) => ({ id: n.id, text: n.text }));
        return { ok: { heard: brief.known.length } };
      }
      if (input === "changed") {
        if (!brief.connected) return { failed: { tag: "NotConnected" } };
        const file = p.path ?? "";
        const answer = {
          path: file,
          notes: brief.known.filter((n) => n.text.includes(file)).map((n) => n.id),
        };
        brief.last[file] = answer;
        book.events.push({ tag: "matched", data: answer });
        return { ok: answer };
      }
      return { failed: { tag: "UnknownInput" } };
    };

    return {
      send: async (id, input, payload) => {
        const first = book.replies[id];
        if (first !== undefined && !(faults.replaySavesAgain && input === "save")) return first;
        const reply = act(input, payload);
        book.replies[id] = reply;
        saveAll();
        return reply;
      },
      read: async (name, argument) => {
        const a = (argument ?? {}) as { word?: string; path?: string; id?: number };
        if (name === "search") {
          if (faults.searchAnnounces) {
            book.events.push({ tag: "searched", data: { word: a.word } });
            saveAll();
          }
          return {
            ok: book.notes.filter((n) => n.text.includes(a.word ?? "")).map((n) => n.id),
          };
        }
        if (name === "notes") return { ok: book.notes.map((n) => ({ id: n.id, text: n.text })) };
        if (name === "about") return { ok: brief.last[a.path ?? ""] ?? null };
        if (name === "words" && layout === 2) {
          const note = book.notes.find((n) => n.id === a.id);
          return note ? { ok: note.words ?? wordsOf(note.text) } : { failed: { tag: "NoNote" } };
        }
        return { failed: { tag: "UnknownQuestion" } };
      },
      events: async () => book.events.map((e) => ({ tag: e.tag, data: e.data })),
      reopen: async () => load(faults.reopenLosesBrief === true),
      close: async () => {},
    };
  };

export const open: Open = make();
