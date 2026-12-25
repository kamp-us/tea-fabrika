/**
 * The inbox behind the public port (`../../../port.ts`). This file knows the port and the test kit, and no rule of the
 * inbox. A new input, question or announcement needs no change here.
 */
import { Effect } from "effect";

import { open as openProgram, rows } from "../../../../test/kit.ts";
import type { App, Open, Reply } from "../../../port.ts";
import { Inbox } from "./contract.ts";
import { InboxLive } from "./program.ts";

/** What a caller sees of a failure: its name, and its fields when it has any. */
const failed = (error: unknown): Reply => {
  if (typeof error !== "object" || error === null || !("_tag" in error))
    return { failed: { tag: "Refused" } };
  const { _tag, ...fields } = error;
  return Object.keys(fields).length === 0
    ? { failed: { tag: String(_tag) } }
    : { failed: { tag: String(_tag), data: fields } };
};
/** A message or a question the program could not take at all, such as a wrong name or a wrong payload. */
const refused = (): Reply => ({ failed: { tag: "Refused" } });

export const open: Open = async (dir) => {
  let copy = await openProgram(dir, Inbox, InboxLive);
  const app: App = {
    send: (id, input, payload) =>
      copy
        .run(
          Effect.match(copy.p.send(input as never, payload as never, { id }), {
            onFailure: failed,
            onSuccess: (ok): Reply => ({ ok }),
          }),
        )
        .catch(refused),
    read: (name, argument) =>
      Inbox.declaration.reads?.requests.has(name) !== true
        ? Promise.resolve(refused())
        : copy
            .run((copy.p.view as any)(`read:${name}`, argument))
            .then((ok): Reply => ({ ok }), refused),
    // The announcements are read from the saved record itself, oldest first.
    events: async () =>
      rows(dir, "steps/p").flatMap(({ body }) =>
        ((body.events ?? []) as ReadonlyArray<{ tag: string; event: unknown }>).map(
          ({ event, tag }) => ({ tag, data: event }),
        ),
      ),
    reopen: async () => {
      await copy.kill();
      copy = await openProgram(dir, Inbox, InboxLive);
    },
    close: () => copy.kill(),
  };
  return app;
};
