import { DatabaseSync } from "node:sqlite";

/**
 * A saved database, opened to read it, also when its writer was killed in the middle of a write. Such a writer leaves
 * a rollback journal beside the file, and SQLite must roll it back before anything reads. An open with
 * `readOnly: true` may not, so even a `SELECT` throws "attempt to write a readonly database" (ticket 4839). This open
 * may, and `query_only` then refuses every write of the test's own. The caller closes it.
 */
export const reading = (file: string): DatabaseSync => {
  const db = new DatabaseSync(file, { timeout: 5000 });

  try {
    db.exec("PRAGMA query_only=ON");
  } catch (error) {
    db.close();
    throw error;
  }

  return db;
};
