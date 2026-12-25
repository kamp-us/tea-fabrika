/**
 * Opens the application for the port: the notebook and Brief, each on its own folder under `dir`.
 * This file is the only place that knows both. It sends Brief the notebook's public `notes` output
 * before each `connect` and `changed`, so Brief knows every note before it answers.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { Machine } from "../../../rival/Machine.ts";
import type { App, Open, Reply } from "../../../study/port.ts";
import { open as start, said } from "../../../test/kit.ts";
import { brief } from "./brief.ts";
import { notebook } from "./notebook.ts";

const TAGS = ["Empty", "NotConnected", "NoNote"];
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
      if (input === "save" || input === "edit") return book.send(id, input, payload);
      if (input === "connect" || input === "changed") {
        // Brief hears the notebook first. The kernel refuses a message id sent again with other content, so the
        // id is named by the count of the notebook's announcements: every change announces, so the same count
        // is the same content. (The count of notes was the name before, and an edit keeps that count.)
        const notes = await book.out("notes");
        const seen = said(join(dir, "notebook")).length;
        await listener.send(`hear:at:${seen}`, "hear", { notes, seen });
        return listener.send(id, input, payload);
      }
      return { failed: { tag: "UnknownInput", data: { input } } };
    },
    read: async (name, argument) => {
      if (name === "search" || name === "notes") return { ok: await book.out(name, argument) };
      if (name === "about") return { ok: await listener.out(name, argument) };
      return { failed: { tag: "UnknownQuestion", data: { name } } };
    },
    events: async () => {
      const told: ReadonlyArray<Record<string, unknown>> = said(join(dir, "notebook"));
      const log = (await listener.out("log")) as ReadonlyArray<{ after: number; match: unknown }>;
      // A match was made when Brief had heard `after` announcements of the notebook, so it comes after that many.
      const matchedAfter = (count: number) =>
        log
          .filter(({ after }) => after === count)
          .map(({ match }) => ({ tag: "matched", data: match }));
      return [
        ...matchedAfter(0),
        ...told.flatMap((one, at) => {
          const [tag, data] = Object.entries(one)[0]!;
          return [{ tag, data }, ...matchedAfter(at + 1)];
        }),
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
