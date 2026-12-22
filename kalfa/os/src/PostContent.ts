import type { DatabaseSync } from "node:sqlite";

import { Schema } from "effect";

export const contentTable =
  "CREATE TABLE post_content (id TEXT PRIMARY KEY, words TEXT NOT NULL) STRICT";
export const fileTable = contentTable.replace("post_content", "personal_content");

export interface Content {
  get: (key: string) => string | undefined;
  put: (key: string, value: string) => void;
  remove: (key: string) => void;
}
export interface PrivateRows extends Content {
  keys: () => string[];
  stage: <A>(step: (rows: Content) => A) => A;
}

export function memoryContent(): PrivateRows {
  let entries = new Map<string, string>();
  return {
    get: (key) => entries.get(key),
    put: (key, value) => {
      if (entries.has(key)) throw new Error("content already exists");
      entries.set(key, value);
    },
    remove: (key) => {
      if (!entries.delete(key)) throw new Error("missing content");
    },
    keys: () => [...entries.keys()],
    stage(step) {
      const draft = memoryContent();
      for (const [key, value] of entries) draft.put(key, value);
      const result = step(draft);
      entries = new Map(draft.keys().map((key) => [key, draft.get(key)!]));
      return result;
    },
  };
}

/** Use the Ledger's open transaction. JSON preserves embedded NUL and lone surrogates. */
export function sqliteContent(
  db: DatabaseSync,
  table: "post_content" | "personal_content" = "post_content",
): PrivateRows {
  db.exec("PRAGMA secure_delete=ON");
  db.exec(
    (table === "post_content" ? contentTable : fileTable).replace(
      "CREATE TABLE",
      "CREATE TABLE IF NOT EXISTS",
    ),
  );
  const select = db.prepare("SELECT words FROM " + table + " WHERE id=?");
  const insert = db.prepare("INSERT INTO " + table + " (id,words) VALUES (?,?)");
  const remove = db.prepare("DELETE FROM " + table + " WHERE id=?");
  const list = db.prepare("SELECT id FROM " + table);
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.String));
  const rows: PrivateRows = {
    keys: () => list.all().map((row) => Schema.decodeUnknownSync(Schema.String)(row.id)),
    stage: (step) => step(rows),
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
  return rows;
}
