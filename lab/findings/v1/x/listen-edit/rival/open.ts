/**
 * Opens the application for the port: the notebook and Brief, each on its own folder under `dir`.
 * Brief hears the notebook through `Listen`. This file starts the feed and waits for it before an input to Brief.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { Effect, Scope, Stream } from "effect";

import type { Machine } from "../../../rival/Machine.ts";
import type { App, Open, Reply } from "../../../study/port.ts";
import { open as start, type Opened } from "../../../test/kit.ts";
import * as Listen from "../../listen/Listen.ts";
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

/** Every event a program has said, each with its place in the record. */
const placed = async ({ p, run }: Opened) => {
  const newest = await run(p.store.place);
  const steps = p.store.said(0).pipe(Stream.takeUntil(({ at }) => at >= newest));
  return (await run(Stream.runCollect(steps))).flatMap(({ at, events }) =>
    events.map(({ tag, event }, index) => ({ at, index, tag, said: { tag, data: event } })),
  );
};

export const open: Open = async (dir) => {
  const start = async () => {
    const book = await run(join(dir, "notebook"), notebook);
    const listener = await run(join(dir, "brief"), brief);
    await book.send("retell", "retell", {}); // Runs once in the life of a record.
    const feed = await listener.p.run(
      Effect.provideService(
        Listen.open(ears, book.p.p, listener.p.p),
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
      const told = (await placed(book.p)).filter(({ tag }) => tag !== ears.event);
      const log = (await listener.out("log")) as ReadonlyArray<{
        after: Listen.Place | number;
        match: unknown;
      }>;
      const out: Array<{ tag: string; data: unknown }> = [];
      let next = 0;
      // A match comes after every announcement of the notebook that Brief had heard by then.
      // Before `Listen` every announcement was a `saved`, so the count of notes was the count heard.
      for (const { after, match } of log) {
        while (
          next < told.length &&
          (typeof after === "number" ? next < after : !Listen.past(told[next]!, after))
        )
          out.push(told[next++]!.said);
        out.push({ tag: "matched", data: match });
      }
      return [...out, ...told.slice(next).map(({ said }) => said)];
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
