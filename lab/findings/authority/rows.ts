/** Prints every row today's product stores for one save. Run from lab/: node --no-warnings findings/authority/rows.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { driver } from "../../contenders/today/test/adapter.ts";

const dir = mkdtempSync(join(tmpdir(), "rows-"));
const app = await driver().start(dir, { changes: async () => [] });
const look = () => {
  const db = new DatabaseSync(join(dir, "ledger.db"), { readOnly: true });
  const tables = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name: string; sql: string }>;
  const rows = Object.fromEntries(
    tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
  );
  db.close();
  return { tables, rows };
};
const before = look();
await app.send("notes-a", { id: "one", tag: "save", data: { text: "first" } });
await app.settle();
await new Promise((resolve) => setTimeout(resolve, 300));
const after = look();
for (const { name, sql } of after.tables) console.log(sql ?? name);
for (const [name, rows] of Object.entries(after.rows))
  for (const row of rows) {
    const text = JSON.stringify(row);
    const old = (before.rows[name] ?? []).some((each) => JSON.stringify(each) === text);
    console.log(`${old ? "before" : "SAVE  "} ${name}: ${text.slice(0, 700)}`);
  }
await app.kill();
rmSync(dir, { recursive: true, force: true });
process.exit(0);
