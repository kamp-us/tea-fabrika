/** The two builds' own `open` functions, with the program given from outside. Copied from the authors' files. */
import { Cause, Exit, type Schema } from "effect";

import { open as start, said } from "../../test/kit.ts";
import type { App, Open, Reply } from "../port.ts";
import * as C2 from "./c2.ts";
import * as Rival from "./rival.ts";

type Hold = { readonly room: string; readonly hour: number; readonly who: string };
type Answer<S extends Schema.Top> = (hold: Hold, holds: ReadonlyArray<Hold>) => S["Type"];

const events = (dir: string) => async () =>
  said(dir).flatMap((event) => Object.entries(event).map(([tag, data]) => ({ tag, data })));

/** The rival's `open`, as its author wrote it. */
export const rival = <S extends Schema.Top>(
  success: S,
  answer: Answer<S>,
  taken?: Rival.Refusal,
): Open => {
  const reservations = Rival.make(success, answer, taken);
  const failed = (error: unknown): Reply => {
    const { _tag, ...fields } = { ...(error as Record<string, unknown>) };
    const tag = typeof _tag === "string" ? _tag : "Unknown";
    return { failed: Object.keys(fields).length === 0 ? { tag } : { tag, data: fields } };
  };
  return async (dir) => {
    let running = await start(dir, reservations, reservations.layer);
    const app: App = {
      send: async (id, input, payload) => {
        const exit: Exit.Exit<unknown, unknown> = await running.exit(input, payload, id);
        return Exit.isSuccess(exit) ? { ok: exit.value } : failed(Cause.squash(exit.cause));
      },
      read: async (name, argument) => ({
        ok: reservations.read(await running.read("model"), name as "holder", argument as never),
      }),
      events: events(dir),
      reopen: async () => {
        await running.kill();
        running = await start(dir, reservations, reservations.layer);
      },
      close: () => running.kill(),
    };
    return app;
  };
};

/** Candidate 2's `open`, as its author wrote it. */
export const c2 = <S extends Schema.Top>(
  success: S,
  answer: Answer<S>,
  taken?: C2.Refusal,
): Open => {
  const { Reservations, ReservationsLive } = C2.make(success, answer, taken);
  const failure = (error: unknown, depth = 0): Reply | undefined => {
    if (typeof error !== "object" || error === null || depth > 6) return undefined;
    const { _tag: tag, ...data } = error as { readonly _tag?: unknown };
    if (typeof tag === "string" && ["Taken", "Closed", "NotHeld", "NotYours"].includes(tag))
      return { failed: { tag, data: JSON.parse(JSON.stringify(data)) } };
    for (const inner of Object.values(error)) {
      const found = failure(inner, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const reply = (work: Promise<unknown>): Promise<Reply> =>
    work.then(
      (ok) => ({ ok }),
      (error) => failure(error) ?? { failed: { tag: "Refused", data: String(error) } },
    );
  return async (dir) => {
    let copy = await start(dir, Reservations, ReservationsLive);
    const app: App = {
      send: (id, input, payload) => reply(copy.ask(input, payload, id)),
      read: (name, argument = {}) =>
        reply(copy.run((copy.p.view as any)(`read:${name}`, argument)) as Promise<unknown>),
      events: events(dir),
      reopen: async () => {
        await copy.kill();
        copy = await start(dir, Reservations, ReservationsLive);
      },
      close: () => copy.stop(),
    };
    return app;
  };
};
