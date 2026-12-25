/**
 * The hand-made door of `../../study/door/c2.ts` on the kernel copy of this folder, with no test kit in it.
 * It opens the program itself, on the product's SQLite ledger, and asks the process what was said.
 */
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import * as SqliteLedger from "@kalfa/ledger/sqlite";
import { Effect, Exit, Layer, ManagedRuntime, Scope } from "effect";

import type { App, Open, Reply } from "../../study/port.ts";
import { Process } from "./kernel/index.ts";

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

/** What the test kit's `open` did for the door: the file, the runtime, the scope, and an end with no goodbye. */
export const start = async (dir: string, program: any, live: any) => {
  const db = new DatabaseSync(join(dir, "ledger.db"));
  const runtime = ManagedRuntime.make(
    Layer.provideMerge(live, SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db as never))),
  );
  const scope = Effect.runSync(Scope.make());
  const run = (effect: Effect.Effect<any, any, any>): Promise<any> =>
    runtime.runPromise(effect as never);
  const p: Process.Process<any> = await run(
    Scope.provide(Process.make(program.program, { id: "p" } as never) as never, scope),
  );
  return {
    p,
    run,
    kill: async () => {
      if (db.isOpen) db.close();
      await Effect.runPromise(
        Scope.close(scope, Exit.void).pipe(Effect.timeout("500 millis"), Effect.ignore),
      );
    },
  };
};

export const door =
  (program: any, live: any): Open =>
  async (dir) => {
    let copy = await start(dir, program, live);
    const answer = (effect: unknown) =>
      copy
        .run(
          Effect.match(effect as Effect.Effect<unknown, unknown>, {
            onFailure: failed,
            onSuccess: (ok): Reply => ({ ok }),
          }),
        )
        .catch(refused);
    const app: App = {
      send: (id, input, payload) => answer(copy.p.send(input, payload as never, { id })),
      read: (name, argument = {}) => answer(copy.p.view(`read:${name}`, argument)),
      events: async () => {
        const { events } = await copy.run(copy.p.said());
        return events.map(({ tag, saved: data }: any) => ({ tag, data }));
      },
      reopen: async () => {
        await copy.kill();
        copy = await start(dir, program, live);
      },
      close: () => copy.kill(),
    };
    return app;
  };
