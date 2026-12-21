import type { DatabaseSync } from "node:sqlite";

import { Schema } from "effect";

export const contentTable =
  "CREATE TABLE post_content (id TEXT PRIMARY KEY, words TEXT NOT NULL) STRICT";

export function memoryContent() {
  const entries = new Map<string, string>();
  return {
    get: (key: string) => entries.get(key),
    put: (key: string, value: string) => {
      if (entries.has(key)) throw new Error("content already exists");
      entries.set(key, value);
    },
    remove: (key: string) => {
      if (!entries.delete(key)) throw new Error("missing content");
    },
  };
}
export type Content = ReturnType<typeof memoryContent>;

/** Use the Ledger's open transaction. JSON preserves embedded NUL and lone surrogates. */
export function sqliteContent(db: DatabaseSync): Content {
  db.exec("PRAGMA secure_delete=ON");
  db.exec(contentTable.replace("CREATE TABLE", "CREATE TABLE IF NOT EXISTS"));
  const select = db.prepare("SELECT words FROM post_content WHERE id=?");
  const insert = db.prepare("INSERT INTO post_content (id,words) VALUES (?,?)");
  const remove = db.prepare("DELETE FROM post_content WHERE id=?");
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.String));
  return {
    get: (key) => {
      const row = select.get(key);
      return row ? decode(row.words) : undefined;
    },
    put: (key, value) => {
      if (insert.run(key, JSON.stringify(value)).changes !== 1)
        throw new Error("failed content insert");
    },
    remove: (key) => {
      if (remove.run(key).changes !== 1) throw new Error("missing content");
    },
  };
}
