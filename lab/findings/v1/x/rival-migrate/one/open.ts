/**
 * Opens the application for the port: the notebook and Brief, each on its own folder under `dir`.
 * This file is the only place that knows both. It sends Brief the notebook's public `notes` output
 * before each `connect` and `changed`, so Brief knows every note before it answers.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { brief } from "../../../study/notes/rival/brief.ts";
import type { App, Open, Reply } from "../../../study/port.ts";
import { open as start } from "../../../test/kit.ts";
import type { Machine } from "../Machine.ts";
import { notebook } from "./notebook.ts";

const TAGS = ["Empty", "NotConnected"];
/** Turns a thrown failure into the port's `failed`. An unknown failure is thrown on. */
const failed = (error: unknown): Reply => {
  const text = JSON.stringify(error) + String(error);
  const tag = TAGS.find((name) => text.includes(name));
  if (tag === undefined) throw error;
  return { failed: { tag } };
};
const run = async (dir: string, machine: Machine) => {
  mkdirSync(dir, { recursive: true });
  const p = await start(dir, machine, machine.layer);
  return {
    send: (id: string, input: string, payload: unknown): Promise<Reply> =>
      p.ask(input, payload, id).then((ok) => ({ ok }), failed),
    out: async (output: string, argument?: unknown) =>
      machine.read(await p.read("model"), output, argument),
    kill: () => p.kill(),
  };
};

export const open: Open = async (dir) => {
  let book = await run(join(dir, "notebook"), notebook);
  let listener = await run(join(dir, "brief"), brief);
  const app: App = {
    send: async (id, input, payload) => {
      if (input === "save") return book.send(id, input, payload);
      if (input === "connect" || input === "changed") {
        // Brief hears the notebook's notes first. The kernel refuses a message id sent again with other content,
        // so the id is named by the count of notes: notes are only added, so the same count is the same content.
        const notes = (await book.out("notes")) as ReadonlyArray<unknown>;
        await listener.send(`hear:${notes.length}`, "hear", { notes });
        return listener.send(id, input, payload);
      }
      return { failed: { tag: "UnknownInput", data: { input } } };
    },
    read: async (name, argument) => {
      if (name === "search" || name === "notes") return { ok: await book.out(name, argument) };
      if (name === "words") {
        const words = await book.out(name, argument);
        return words === null ? { failed: { tag: "NoNote", data: {} } } : { ok: words };
      }
      if (name === "about") return { ok: await listener.out(name, argument) };
      return { failed: { tag: "UnknownQuestion", data: { name } } };
    },
    events: async () => {
      const notes = (await book.out("notes")) as ReadonlyArray<{ id: number }>;
      const log = (await listener.out("log")) as ReadonlyArray<{ after: number; match: unknown }>;
      // A match was made when Brief knew `after` notes, so it comes after that many `saved`.
      const matchedAfter = (count: number) =>
        log
          .filter(({ after }) => after === count)
          .map(({ match }) => ({ tag: "matched", data: match }));
      return [
        ...matchedAfter(0),
        ...notes.flatMap(({ id }, at) => [{ tag: "saved", data: { id } }, ...matchedAfter(at + 1)]),
      ];
    },
    reopen: async () => {
      await book.kill();
      await listener.kill();
      book = await run(join(dir, "notebook"), notebook);
      listener = await run(join(dir, "brief"), brief);
    },
    close: async () => {
      await book.kill();
      await listener.kill();
    },
  };
  return app;
};
