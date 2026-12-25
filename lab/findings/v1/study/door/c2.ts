/**
 * One door for every program on candidate 2: the study's port, with no name of any application in it.
 * It is given the program and its layer. The four jobs: send by name, ask by name, name a failure, read what was said.
 */
import { Effect } from "effect";

import { open as start, said } from "../../test/kit.ts";
import type { App, Open, Reply } from "../port.ts";

/** A failure as the port wants it: its tag, and its own fields when it has any. An `Error`'s own parts are left out. */
export const failed = (error: unknown): Reply => {
  if (typeof error !== "object" || error === null || !("_tag" in error))
    return { failed: { tag: "Refused" } };
  const { _tag, ...fields } = JSON.parse(JSON.stringify({ ...error })) as Record<string, unknown>;
  for (const key of ["name", "message", "stack", "cause"]) delete fields[key];
  const tag = String(_tag);
  return { failed: Object.keys(fields).length === 0 ? { tag } : { tag, data: fields } };
};
const refused = (): Reply => ({ failed: { tag: "Refused" } });

export const door =
  (program: any, live: any): Open =>
  async (dir) => {
    let copy = await start(dir, program, live);
    const app: App = {
      send: (id, input, payload) =>
        copy
          .run(
            Effect.match(
              copy.p.send(input, payload as never, { id }) as Effect.Effect<unknown, unknown>,
              {
                onFailure: failed,
                onSuccess: (ok): Reply => ({ ok }),
              },
            ),
          )
          .catch(refused),
      read: (name, argument = {}) =>
        copy
          .run(
            Effect.match(copy.p.view(`read:${name}`, argument) as Effect.Effect<unknown, unknown>, {
              onFailure: failed,
              onSuccess: (ok): Reply => ({ ok }),
            }),
          )
          .catch(refused),
      events: async () =>
        said(dir).flatMap((event) => Object.entries(event).map(([tag, data]) => ({ tag, data }))),
      reopen: async () => {
        await copy.kill();
        copy = await start(dir, program, live);
      },
      close: () => copy.kill(),
    };
    return app;
  };
