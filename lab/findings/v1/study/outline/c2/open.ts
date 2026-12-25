/** Opens the outline for the public port. This is the only file that knows both the port and the program. */
import { Effect, Schema } from "effect";

import { open as start, said } from "../../../test/kit.ts";
import type { App, Open, Reply } from "../../port.ts";
import { Failure, Outline, OutlineLive } from "./outline.ts";

/** A declared failure as the port wants it: its name, and its fields when it has any. */
const failed = (error: unknown): Reply => {
  const { _tag: tag, ...data } = Schema.encodeUnknownSync(Failure)(error);
  return { failed: Object.keys(data).length === 0 ? { tag } : { tag, data } };
};

export const open: Open = async (dir) => {
  let copy = await start(dir, Outline, OutlineLive);
  const app: App = {
    send: (id, input, payload) =>
      copy.run(
        Effect.match(copy.p.send(input as never, payload as never, { id }), {
          onSuccess: (ok): Reply => ({ ok }),
          onFailure: failed,
        }),
      ),
    // A question with no argument still has a payload: the empty one.
    read: async (name, argument = {}) => ({
      ok: await copy.run(copy.p.view(`read:${name}` as never, argument as never)),
    }),
    // The announcements are read from the saved record itself.
    events: async () =>
      said(dir).map((event) => {
        const [[tag, data]] = Object.entries(event);
        return { tag, data };
      }),
    reopen: async () => {
      await copy.kill();
      copy = await start(dir, Outline, OutlineLive);
    },
    close: () => copy.kill(),
  };
  return app;
};
