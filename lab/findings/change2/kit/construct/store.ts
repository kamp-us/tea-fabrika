// The saved data: one SQLite file, held by the product's Ledger. You should not need to change this file.
import { DatabaseSync } from "node:sqlite";

import { defaults, type Ledger, type RemoteLedger, type StorageFailed } from "@kalfa/ledger";
import * as SqliteLedger from "@kalfa/ledger/sqlite";
import type { Layer } from "effect";

export const open = (file: string) => {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA synchronous = OFF");
  const layer: Layer.Layer<Ledger | RemoteLedger, StorageFailed> = SqliteLedger.layer(
    SqliteLedger.fromNodeSqlite(db as never),
    { limits: { bytes: defaults.limits.bytes } },
  );
  return { layer, close: () => db.close() };
};

/** How many events each process has said so far. */
export const saidBefore = (file: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const count = (process: string) =>
      (db.prepare("SELECT body FROM ledger_entries WHERE stream = ?").all(`steps/${process}`) as Array<{ body: string }>)
        .reduce((n, row) => n + (JSON.parse(row.body).events?.length ?? 0), 0);
    return { notes: count("notes"), brief: count("brief") };
  } finally {
    db.close();
  }
};
