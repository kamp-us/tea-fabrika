/**
 * Opens the application for the port: the notebook and Brief, each on its own folder under `dir`.
 * Brief hears the notebook through `Listen`. This file starts the feed and waits for it before an input to Brief.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { Effect, Scope } from "effect";

import type { Machine } from "../../../rival/Machine.ts";
import type { App, Open, Reply } from "../../../study/port.ts";
import { open as start } from "../../../test/kit.ts";
import * as Listen from "../Listen.ts";
import { brief, ears } from "./brief.ts";
import { notebook } from "./notebook.ts";

const TAGS = ["Empty", "NoNote", "NotConnected"];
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
    p,
    send: (id: string, input: string, payload: unknown): Promise<Reply> =>
      p.ask(input, payload, id).then((ok) => ({ ok }), failed),
    out: async (output: string, argument?: unknown) =>
      machine.read(await p.read("model"), output, argument),
    kill: () => p.kill(),
  };
};

export const open: Open = async (dir) => {
  const start = async () => {
    const book = await run(join(dir, "notebook"), notebook);
    const listener = await run(join(dir, "brief"), brief);
    const feed = await listener.p.run(
      Effect.provideService(
        Listen.open(ears as never, book.p.p, listener.p.p),
        Scope.Scope,
        listener.p.scope,
      ),
    );
    return { book, listener, caughtUp: () => listener.p.run(feed.caughtUp) };
  };
  let { book, listener, caughtUp } = await start();
  const app: App = {
    send: async (id, input, payload) => {
      if (input === "save" || input === "edit") return book.send(id, input, payload);
      if (input === "connect" || input === "changed") {
        await caughtUp();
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
      ({ book, listener, caughtUp } = await start());
    },
    close: async () => {
      await book.kill();
      await listener.kill();
    },
  };
  return app;
};
