import { DatabaseSync } from "node:sqlite";

import { Ledger, Revision, type Transaction } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Context, Effect, Layer, Schema } from "effect";

import { delivery } from "./node.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { lab, read, wrap } from "./Send.test-support.ts";
import { SendDoor } from "./Tree.ts";
import { stamped } from "./Writers.ts";

/** Counts what each transaction takes from the Ledger, and hands on all the Ledger gives a step. */
export function counted(ledger: Ledger["Service"]) {
  const cost = { rows: 0, bytes: 0 };
  const take = (rows: readonly { readonly body: Schema.Json }[]) => {
    cost.rows += rows.length;
    for (const { body } of rows) cost.bytes += JSON.stringify(body).length;
  };
  return {
    cost,
    ledger: Ledger.of({
      ...ledger,
      transaction: (step) =>
        ledger.transaction((tx, ...rest) =>
          step(
            {
              ...tx,
              read: (...args) => {
                const page = tx.read(...args);
                take(page.entries);
                return page;
              },
              get: (...args) => {
                const row = tx.get(...args);
                if (row._tag === "Some") take([row.value]);
                return row;
              },
            },
            ...rest,
          ),
        ),
    }),
  };
}

/** A step here gets the Ledger alone, so it must read the whole history each time: the answer to compare with. */
export const whole = (ledger: Ledger["Service"]) => wrap(ledger, (tx: Transaction) => tx);

/** One project's file, with as many Ledgers open on it as a law asks for, and people who post there. */
export const shared = Effect.fnUntraced(function* (draw: Parameters<typeof lab>[0]) {
  const f = yield* lab(draw);
  const db = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(":memory:")),
    (db) => Effect.sync(() => db.close()),
  );
  const reopen = Layer.build(Sqlite.layer(Sqlite.fromNodeSqlite(db))).pipe(
    Effect.map(Context.get(Ledger)),
  );
  const copied = new Map<string, number>();
  /** Bring over what the people and folders of the project changed since the last call. */
  const follow = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
    const rows = [];
    for (const stream of ["identity/membership", "os/tree", "permissions/relationships"])
      for (const row of yield* read(f.ledger, stream))
        if (row.revision > (copied.get(stream) ?? 0)) rows.push(row);
    for (const { stream, id, type, body, metadata, revision } of rows.toSorted(
      (a, b) => a.position - b.position,
    )) {
      yield* ledger.append(stream, id, { type, body, metadata });
      copied.set(stream, revision);
    }
  });
  yield* follow(yield* reopen);
  const content = memoryContent();
  const origin = { _tag: "project", project: f.project, root: f.root } as const;
  const person = Effect.fnUntraced(function* (ledger: Ledger["Service"], sender: typeof f.guest) {
    const { runner } = yield* stamped(Context.make(Ledger, ledger), [sender]);
    const door = SendDoor.bound(f.project, f.computer, [sender]);
    const posts = projectPosts(runner, f.computer, origin, [sender], content);
    const run = <A, E, R>(effect: Effect.Effect<A, E, SendDoor | R>) =>
      Effect.provideService(effect, SendDoor, door);
    return { runner, run, posts, client: posts.client };
  });
  return { ...f, content, origin, reopen, follow, person, zero: Revision.make(0), delivery };
});
