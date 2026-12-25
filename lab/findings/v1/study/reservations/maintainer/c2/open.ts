/** The port's `open` for the reservations program. It turns the kit's answers into the port's `Reply`. */
import { open as start, said } from "../../../../test/kit.ts";
import type { App, Open, Reply } from "../../../port.ts";
import { Reservations, ReservationsLive } from "./program.ts";

/** Finds the declared failure inside whatever was thrown: an object with a `_tag`. */
const failure = (error: unknown, depth = 0): Reply | undefined => {
  if (typeof error !== "object" || error === null || depth > 6) return undefined;
  const { _tag: tag, ...data } = error as { readonly _tag?: unknown };
  if (
    typeof tag === "string" &&
    ["Taken", "Closed", "NotHeld", "NotYours", "Free", "Yours"].includes(tag)
  )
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

export const open: Open = async (dir) => {
  let copy = await start(dir, Reservations, ReservationsLive);
  const app: App = {
    send: (id, input, payload) => reply(copy.ask(input, payload, id)),
    read: (name, argument = {}) =>
      reply(copy.run((copy.p.view as any)(`read:${name}`, argument)) as Promise<unknown>),
    events: async () =>
      // The kit gives each announcement as `{ [tag]: data }`.
      said(dir).flatMap((event) => Object.entries(event).map(([tag, data]) => ({ tag, data }))),
    reopen: async () => {
      await copy.kill();
      copy = await start(dir, Reservations, ReservationsLive);
    },
    close: () => copy.stop(),
  };
  return app;
};
